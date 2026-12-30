import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import type { LocalAudioEngine, PlaybackStatus, ReactiveFrame, ReactivitySource } from '../playback'
import { createLocalAudioEngine } from '../playback'
import '../styles/companion.css'

export interface CompanionControlHandle {
  seekTo(ms: number): void
  sampleAudioFrame(): ReactiveFrame | null
}

export interface CompanionDockProps {
  hasTimedLyrics: boolean
  isOpen: boolean
  onClose: () => void
  autoFollow: boolean
  onAutoFollowChange: (follow: boolean) => void
  offsetMs: number
  onOffsetChange: (offsetMs: number) => void
  onPlaybackChange: (update: {
    active: boolean
    isPlaying: boolean
    positionMs: number
    durationMs: number | null
    reactivity: ReactivitySource
  }) => void
  controlRef: { current: CompanionControlHandle | null }
}

function formatMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function formatOffset(offsetMs: number): string {
  if (offsetMs === 0) return '0.00s'
  const sign = offsetMs > 0 ? '+' : '−'
  return `${sign}${(Math.abs(offsetMs) / 1000).toFixed(2)}s`
}

export function CompanionDock({
  hasTimedLyrics,
  isOpen,
  onClose,
  autoFollow,
  onAutoFollowChange,
  offsetMs,
  onOffsetChange,
  onPlaybackChange,
  controlRef,
}: CompanionDockProps) {
  const fileInputId = useId()
  const [localFileName, setLocalFileName] = useState<string | null>(null)
  const [localStatus, setLocalStatus] = useState<PlaybackStatus>('idle')
  const [localError, setLocalError] = useState<string | null>(null)
  const [positionMs, setPositionMs] = useState(0)
  const [durationMs, setDurationMs] = useState<number | null>(null)

  const localEngineRef = useRef<LocalAudioEngine | null>(null)
  const onPlaybackChangeRef = useRef(onPlaybackChange)

  useEffect(() => {
    onPlaybackChangeRef.current = onPlaybackChange
  }, [onPlaybackChange])

  const destroyLocal = useCallback(() => {
    localEngineRef.current?.dispose()
    localEngineRef.current = null
  }, [])

  // Clean up on unmount (parent keys CompanionDock by track.id to reset on navigation).
  useEffect(() => () => {
    destroyLocal()
  }, [destroyLocal])

  useEffect(() => {
    controlRef.current = {
      seekTo(ms: number) {
        const clamped = Math.max(0, ms)
        if (localEngineRef.current) {
          localEngineRef.current.seek(clamped)
          setPositionMs(clamped)
        }
      },
      sampleAudioFrame() {
        if (localEngineRef.current?.isPlaying()) {
          return localEngineRef.current.sampleReactiveFrame()
        }
        return null
      },
    }
    return () => {
      controlRef.current = null
    }
  }, [controlRef])

  const loadLocalFile = (file: File) => {
    destroyLocal()
    setLocalError(null)
    setLocalFileName(file.name)

    const engine = createLocalAudioEngine({
      onStateChange: (status, error) => {
        setLocalStatus(status)
        setLocalError(error ?? null)
        onPlaybackChangeRef.current({
          active: status !== 'idle' && status !== 'error',
          isPlaying: status === 'playing',
          positionMs: engine.getPositionMs(),
          durationMs: engine.getDurationMs(),
          reactivity: status === 'playing' ? 'audio' : 'idle',
        })
      },
      onTimeUpdate: (pos, dur) => {
        setPositionMs(pos)
        setDurationMs(dur)
        onPlaybackChangeRef.current({
          active: true,
          isPlaying: engine.isPlaying(),
          positionMs: pos,
          durationMs: dur,
          reactivity: engine.isPlaying() ? 'audio' : 'idle',
        })
      },
    })
    localEngineRef.current = engine
    engine.loadFile(file)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    const file = event.dataTransfer.files[0]
    if (file) loadLocalFile(file)
  }

  const nudgeOffset = (deltaMs: number) => {
    const next = deltaMs === 0 ? 0 : Math.max(-30_000, Math.min(30_000, offsetMs + deltaMs))
    onOffsetChange(next)
  }

  const isPlaying = localStatus === 'playing'
  const statusLabel = isPlaying
    ? 'live audio fft'
    : hasTimedLyrics
      ? 'timed sheet ready'
      : 'plain lyric sheet'

  return (
    <aside
      className="companion-dock"
      aria-label="Local audio player"
      hidden={!isOpen}
    >
      <div className="companion-dock__top">
        <span className="companion-dock__heading">local audio</span>
        <button
          type="button"
          className="companion-dock__close"
          aria-label="Hide audio panel"
          onClick={onClose}
        >
          ×
        </button>
      </div>

      <div className="companion-dock__status-row">
        <span className="companion-dock__signal">
          <span className="companion-dock__signal-dot" data-live={isPlaying ? 'true' : 'false'} aria-hidden="true" />
          <span>{statusLabel}</span>
        </span>
        {durationMs ? (
          <span className="tabular">{formatMs(positionMs)} / {formatMs(durationMs)}</span>
        ) : null}
      </div>

      <div
        className="companion-dock__drop"
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
      >
        <p>drop a track here to sync lyrics and drive halation with live FFT. stays on your device.</p>
        <label className="companion-dock__btn companion-dock__btn--primary" htmlFor={fileInputId}>
          Choose audio file
          <input
            id={fileInputId}
            type="file"
            accept="audio/*"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) loadLocalFile(file)
            }}
          />
        </label>
      </div>

      {localError ? (
        <p className="companion-dock__error" role="alert">
          {localError}
        </p>
      ) : null}

      {localFileName ? (
        <div className="companion-dock__audio-bar">
          <div className="companion-dock__audio-row">
            <span className="companion-dock__audio-name" title={localFileName}>
              {localFileName}
            </span>
            <button
              type="button"
              className="companion-dock__btn"
              onClick={() => {
                const engine = localEngineRef.current
                if (!engine) return
                if (engine.isPlaying()) engine.pause()
                else void engine.play()
              }}
            >
              {isPlaying ? 'Pause' : 'Play'}
            </button>
          </div>
          {durationMs ? (
            <input
              type="range"
              className="companion-dock__scrubber"
              aria-label="Playback position"
              min={0}
              max={durationMs}
              value={Math.min(positionMs, durationMs)}
              onChange={(event) => {
                const next = Number(event.target.value)
                localEngineRef.current?.seek(next)
                setPositionMs(next)
              }}
            />
          ) : null}
        </div>
      ) : null}

      {hasTimedLyrics ? (
        <div className="companion-dock__sync">
          <div className="companion-dock__sync-row">
            <span className="tabular">timing offset {formatOffset(offsetMs)}</span>
            <div className="companion-dock__nudge-group">
              <button type="button" onClick={() => nudgeOffset(-250)}>−0.25s</button>
              <button type="button" onClick={() => nudgeOffset(250)}>+0.25s</button>
              {offsetMs !== 0 ? (
                <button type="button" onClick={() => nudgeOffset(0)}>reset</button>
              ) : null}
            </div>
          </div>
          <div className="companion-dock__sync-row">
            <span>click any timed line to jump</span>
            <button
              type="button"
              className="companion-dock__follow-btn"
              aria-pressed={autoFollow}
              onClick={() => onAutoFollowChange(!autoFollow)}
            >
              <span>{autoFollow ? '●' : '○'}</span>
              <span>auto-follow</span>
            </button>
          </div>
        </div>
      ) : null}
    </aside>
  )
}
