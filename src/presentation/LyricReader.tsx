import { useEffect, useRef } from 'react'
import type { LyricDocument } from '../domain/lyrics'

/** The small state surface the app can own without coupling the reader to lookup. */
export interface PresentationState {
  focusMode: boolean
  /** Active synced lyric line ID only while synchronized playback is running. */
  activeLineId?: string | null
  /** Whether clicking a timed lyric line seeks the active player. */
  canSeek?: boolean
  /** Whether the viewport gently centers the active synced line. */
  autoFollow?: boolean
}

export interface LyricReaderProps {
  document: LyricDocument
  state: PresentationState
  onSeekLine?: (timeMs: number) => void
  className?: string
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value))
}

function formatDuration(seconds?: number): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null
  const rounded = Math.round(seconds)
  const mins = Math.floor(rounded / 60)
  const secs = rounded % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export function LyricReader({
  document,
  state,
  onSeekLine,
  className,
}: LyricReaderProps) {
  const readerRef = useRef<HTMLElement>(null)
  const identityRef = useRef<HTMLDivElement>(null)
  const tailRef = useRef<HTMLDivElement>(null)
  const lineRefs = useRef(new Map<string, HTMLLIElement>())

  const activeLineId = state.activeLineId ?? null
  const hasTimedLines = document.lines.some((line) => typeof line.timeMs === 'number')
  const durationLabel = formatDuration(document.track.durationSeconds)

  useEffect(() => {
    const reader = readerRef.current
    if (!reader) return undefined

    const reportProgress = () => {
      const identity = identityRef.current
      if (!identity) return

      const identityBounds = identity.getBoundingClientRect()
      const anchor = Math.max(72, Math.min(window.innerHeight * 0.18, 160))
      const lines = document.lines
        .map((line) => lineRefs.current.get(line.id))
        .filter((line): line is HTMLLIElement => Boolean(line))
      const lineBounds = lines.map((line) => line.getBoundingClientRect())

      const tail = tailRef.current
      const lastBounds = lineBounds.at(-1)
      if (tail && lastBounds) {
        const readerPaddingBottom = Number.parseFloat(getComputedStyle(reader).paddingBottom) || 0
        const tailHeight = Math.max(
          96,
          window.innerHeight - anchor - (lastBounds.bottom - lastBounds.top) - readerPaddingBottom,
        )
        const nextTailHeight = `${Math.round(tailHeight)}px`
        if (tail.style.blockSize !== nextTailHeight) tail.style.blockSize = nextTailHeight
      }

      if (state.focusMode) return

      const feather = Math.min(56, Math.max(32, identityBounds.height * 0.18))

      lines.forEach((line) => {
        const bounds = line.getBoundingClientRect()
        const center = (bounds.top + bounds.bottom) / 2
        const progress = clamp((center - identityBounds.bottom) / feather, 0, 1)
        const opacity = progress * progress * (3 - 2 * progress)

        line.style.setProperty('--lyric-reveal-opacity', opacity.toFixed(3))
      })
    }

    const resizeObserver = new ResizeObserver(reportProgress)
    resizeObserver.observe(reader)
    window.addEventListener('scroll', reportProgress, { passive: true })
    reportProgress()

    return () => {
      resizeObserver.disconnect()
      window.removeEventListener('scroll', reportProgress)
    }
  }, [document, state.focusMode])

  // Gently follow the active synced line when playback is running and autoFollow is enabled.
  useEffect(() => {
    if (!activeLineId || !state.autoFollow) return
    const element = lineRefs.current.get(activeLineId)
    if (!element) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    element.scrollIntoView({
      behavior: reduced ? 'auto' : 'smooth',
      block: 'center',
    })
  }, [activeLineId, state.autoFollow])

  const readerClassName = [
    'lyric-reader',
    state.focusMode ? 'lyric-reader--focus' : '',
    activeLineId ? 'lyric-reader--synced' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <article ref={readerRef} className={readerClassName} aria-labelledby="lyric-reader-title">
      <div ref={identityRef} className="lyric-reader__identity">
        <header className="lyric-reader__header">
          <h1 id="lyric-reader-title" className="lyric-reader__artist">
            {document.track.artist}
          </h1>
          <div className="lyric-reader__title-row">
            <h2 className="lyric-reader__title">{document.track.title}</h2>
            {(document.track.collection && document.track.collection !== 'Unknown album') || durationLabel || hasTimedLines ? (
              <p className="lyric-reader__meta">
                {document.track.collection && document.track.collection !== 'Unknown album' ? (
                  <span>{document.track.collection}</span>
                ) : null}
                {durationLabel ? <span className="tabular">{durationLabel}</span> : null}
                {hasTimedLines ? <span>timed sheet</span> : null}
              </p>
            ) : null}
          </div>
        </header>
      </div>

      <ol className="lyric-reader__lines" aria-label={`lyrics for ${document.track.title}`}>
        {document.lines.map((line) => {
          const isSyncedActive = activeLineId !== null && line.id === activeLineId
          const isSeekable = Boolean(state.canSeek && onSeekLine && typeof line.timeMs === 'number')
          return (
            <li
              ref={(element) => {
                if (element) lineRefs.current.set(line.id, element)
                else lineRefs.current.delete(line.id)
              }}
              key={line.id}
              id={`lyric-line-${line.id}`}
              className="lyric-reader__line"
              data-active={isSyncedActive ? 'true' : undefined}
              aria-current={isSyncedActive ? 'step' : undefined}
            >
              <p className="lyric-reader__line-text">
                {isSyncedActive ? (
                  <span className="lyric-reader__active-petal" aria-hidden="true">✦</span>
                ) : null}
                {isSeekable ? (
                  <button
                    type="button"
                    className="lyric-reader__line-button"
                    onClick={() => onSeekLine?.(line.timeMs!)}
                  >
                    <span className="lyric-reader__line-ink">
                      <span className="lyric-reader__line-ink-blend" aria-hidden="true" />
                      <span className="lyric-reader__line-ink-base">{line.text}</span>
                    </span>
                  </button>
                ) : (
                  <span className="lyric-reader__line-ink">
                    <span className="lyric-reader__line-ink-blend" aria-hidden="true" />
                    <span className="lyric-reader__line-ink-base">{line.text}</span>
                  </span>
                )}
              </p>
            </li>
          )
        })}
      </ol>

      {document.attribution ? (
        <p className="lyric-reader__source">
          lyrics from{' '}
          {document.attribution.url ? (
            <a href={document.attribution.url} target="_blank" rel="noopener noreferrer">
              {document.attribution.name} ↗
            </a>
          ) : (
            document.attribution.name
          )}
          {document.attribution.via ? ` via ${document.attribution.via}` : ''}
        </p>
      ) : null}

      <div ref={tailRef} className="lyric-reader__tail" aria-hidden="true" />
    </article>
  )
}
