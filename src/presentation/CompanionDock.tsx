import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { DragEvent, FormEvent } from 'react'
import type { TrackSummary } from '../domain'
import type {
  LocalAudioEngine,
  PlaybackSourceKind,
  PlaybackStatus,
  ReactiveFrame,
  ReactivitySource,
} from '../playback'
import {
  createLocalAudioEngine,
  describeYouTubeError,
  getFeaturedYouTubeVideo,
  loadYouTubeIframeApi,
  parseYouTubeVideoId,
  readTimingOffsetMs,
  saveTimingOffsetMs,
  youtubeSearchUrl,
  youtubeWatchUrl,
} from '../playback'
import '../styles/companion.css'

interface YouTubePlayerHandle {
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead?: boolean): void
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  destroy(): void
}

export interface CompanionControlHandle {
  seekTo(ms: number): void
  sampleAudioFrame(): ReactiveFrame | null
}

export interface CompanionDockProps {
  track: TrackSummary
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
  track,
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
  const [tab, setTab] = useState<PlaybackSourceKind>('youtube')
  const [videoInput, setVideoInput] = useState('')
  const [videoId, setVideoId] = useState<string | null>(null)
  const [ytStatus, setYtStatus] = useState<PlaybackStatus>('idle')
  const [ytError, setYtError] = useState<string | null>(null)
  const [positionMs, setPositionMs] = useState(0)
  const [durationMs, setDurationMs] = useState<number | null>(null)

  const [localFileName, setLocalFileName] = useState<string | null>(null)
  const [localStatus, setLocalStatus] = useState<PlaybackStatus>('idle')
  const [localError, setLocalError] = useState<string | null>(null)

  const ytHostRef = useRef<HTMLDivElement>(null)
  const ytPlayerRef = useRef<YouTubePlayerHandle | null>(null)
  const localEngineRef = useRef<LocalAudioEngine | null>(null)
  const onPlaybackChangeRef = useRef(onPlaybackChange)
  const onOffsetChangeRef = useRef(onOffsetChange)
  const hasTimedLyricsRef = useRef(hasTimedLyrics)

  useEffect(() => {
    onPlaybackChangeRef.current = onPlaybackChange
    onOffsetChangeRef.current = onOffsetChange
    hasTimedLyricsRef.current = hasTimedLyrics
  }, [onPlaybackChange, onOffsetChange, hasTimedLyrics])

  const featured = getFeaturedYouTubeVideo(track.title, track.artist)
  const searchHref = youtubeSearchUrl(track.title, track.artist)

  const destroyYouTube = useCallback(() => {
    try {
      ytPlayerRef.current?.destroy()
    } catch {
      // Ignore player teardown errors if iframe was detached.
    }
    ytPlayerRef.current = null
  }, [])

  const destroyLocal = useCallback(() => {
    localEngineRef.current?.dispose()
    localEngineRef.current = null
  }, [])

  // Clean up players on unmount (parent keys CompanionDock by track.id to reset state on navigation).
  useEffect(() => () => {
    destroyYouTube()
    destroyLocal()
  }, [destroyLocal, destroyYouTube])

  // Load YouTube IFrame player only after user explicitly chooses or submits a video.
  useEffect(() => {
    if (tab !== 'youtube' || !videoId) return undefined
    const host = ytHostRef.current
    if (!host) return undefined

    let disposed = false
    const storedOffset = readTimingOffsetMs(track.id, videoId)
    onOffsetChangeRef.current(storedOffset)

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (disposed || !ytHostRef.current) return
        destroyYouTube()

        const mount = document.createElement('div')
        ytHostRef.current.replaceChildren(mount)

        const player = new YT.Player(mount, {
          host: 'https://www.youtube-nocookie.com',
          videoId,
          playerVars: {
            enablejsapi: 1,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              if (disposed) return
              setYtStatus('ready')
              const dur = event.target.getDuration()
              const nextDuration = Number.isFinite(dur) && dur > 0 ? Math.round(dur * 1000) : null
              setDurationMs(nextDuration)
              onPlaybackChangeRef.current({
                active: true,
                isPlaying: false,
                positionMs: 0,
                durationMs: nextDuration,
                reactivity: hasTimedLyricsRef.current ? 'lyrics' : 'idle',
              })
            },
            onStateChange: (event) => {
              if (disposed) return
              const state = event.data
              const pos = Math.max(0, Math.round((event.target.getCurrentTime() || 0) * 1000))
              const dur = event.target.getDuration()
              const nextDuration = Number.isFinite(dur) && dur > 0 ? Math.round(dur * 1000) : null
              setPositionMs(pos)
              setDurationMs(nextDuration)
              if (state === YT.PlayerState.PLAYING) {
                setYtStatus('playing')
                onPlaybackChangeRef.current({
                  active: true,
                  isPlaying: true,
                  positionMs: pos,
                  durationMs: nextDuration,
                  reactivity: hasTimedLyricsRef.current ? 'lyrics' : 'idle',
                })
              } else if (state === YT.PlayerState.PAUSED) {
                setYtStatus('paused')
                onPlaybackChangeRef.current({
                  active: true,
                  isPlaying: false,
                  positionMs: pos,
                  durationMs: nextDuration,
                  reactivity: 'idle',
                })
              } else if (state === YT.PlayerState.ENDED) {
                setYtStatus('ended')
                onPlaybackChangeRef.current({
                  active: true,
                  isPlaying: false,
                  positionMs: pos,
                  durationMs: nextDuration,
                  reactivity: 'idle',
                })
              } else if (state === YT.PlayerState.BUFFERING) {
                setYtStatus('loading')
              }
            },
            onError: (event) => {
              if (disposed) return
              setYtStatus('error')
              setYtError(describeYouTubeError(event.data))
              onPlaybackChangeRef.current({
                active: false,
                isPlaying: false,
                positionMs: 0,
                durationMs: null,
                reactivity: 'idle',
              })
            },
          },
        })
        ytPlayerRef.current = player
      })
      .catch(() => {
        if (disposed) return
        setYtStatus('error')
        setYtError('couldn’t load the YouTube player script. you can open the song directly on YouTube.')
      })

    return () => {
      disposed = true
      destroyYouTube()
    }
  }, [tab, videoId, track.id, destroyYouTube])

  // Poll YouTube player at ~10 Hz ONLY while playing.
  useEffect(() => {
    if (tab !== 'youtube' || ytStatus !== 'playing') return undefined
    const timer = window.setInterval(() => {
      const player = ytPlayerRef.current
      if (!player) return
      const pos = Math.max(0, Math.round((player.getCurrentTime() || 0) * 1000))
      const dur = player.getDuration()
      const nextDuration = Number.isFinite(dur) && dur > 0 ? Math.round(dur * 1000) : null
      setPositionMs(pos)
      if (nextDuration !== null) setDurationMs(nextDuration)
      onPlaybackChangeRef.current({
        active: true,
        isPlaying: true,
        positionMs: pos,
        durationMs: nextDuration,
        reactivity: hasTimedLyricsRef.current ? 'lyrics' : 'idle',
      })
    }, 100)
    return () => window.clearInterval(timer)
  }, [tab, ytStatus])

  // Expose seek & audio FFT sampling to parent reader & Halation.
  useEffect(() => {
    controlRef.current = {
      seekTo(ms: number) {
        const clamped = Math.max(0, ms)
        if (tab === 'youtube' && ytPlayerRef.current) {
          ytPlayerRef.current.seekTo(clamped / 1000, true)
          setPositionMs(clamped)
          onPlaybackChange({
            active: true,
            isPlaying: ytStatus === 'playing',
            positionMs: clamped,
            durationMs,
            reactivity: ytStatus === 'playing' && hasTimedLyrics ? 'lyrics' : 'idle',
          })
        } else if (tab === 'local' && localEngineRef.current) {
          localEngineRef.current.seek(clamped)
          setPositionMs(clamped)
        }
      },
      sampleAudioFrame() {
        if (tab === 'local' && localEngineRef.current?.isPlaying()) {
          return localEngineRef.current.sampleReactiveFrame()
        }
        return null
      },
    }
    return () => {
      controlRef.current = null
    }
  }, [controlRef, tab, ytStatus, durationMs, hasTimedLyrics, onPlaybackChange])

  const selectTab = (next: PlaybackSourceKind) => {
    if (next === tab) return
    if (next === 'local') {
      destroyYouTube()
      setYtStatus('idle')
    } else {
      destroyLocal()
      setLocalStatus('idle')
    }
    setTab(next)
    onPlaybackChange({
      active: false,
      isPlaying: false,
      positionMs: 0,
      durationMs: null,
      reactivity: 'idle',
    })
  }

  const submitYouTube = (event: FormEvent) => {
    event.preventDefault()
    const parsed = parseYouTubeVideoId(videoInput)
    if (!parsed) {
      setYtError('paste a valid youtube.com, youtu.be, or 11-character video id.')
      return
    }
    setYtError(null)
    setYtStatus('loading')
    setVideoId(parsed)
  }

  const loadLocalFile = (file: File) => {
    destroyYouTube()
    destroyLocal()
    setLocalError(null)
    setLocalFileName(file.name)
    setTab('local')

    const engine = createLocalAudioEngine({
      onStateChange: (status, error) => {
        setLocalStatus(status)
        setLocalError(error ?? null)
        onPlaybackChange({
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
        onPlaybackChange({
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
    if (tab === 'youtube' && videoId) saveTimingOffsetMs(track.id, videoId, next)
  }

  const isPlaying = (tab === 'youtube' && ytStatus === 'playing') || (tab === 'local' && localStatus === 'playing')
  const reactivityLabel =
    tab === 'local' && localStatus === 'playing'
      ? 'live audio fft'
      : tab === 'youtube' && ytStatus === 'playing'
        ? hasTimedLyrics
          ? 'synced to lyrics'
          : 'ambient drift'
        : hasTimedLyrics
          ? 'timed sheet ready'
          : 'plain lyric sheet'

  return (
    <aside
      className="companion-dock"
      aria-label="Listening companion"
      hidden={!isOpen}
    >
      <div className="companion-dock__top">
        <div className="companion-dock__tabs" role="tablist" aria-label="Audio source">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'youtube'}
            onClick={() => selectTab('youtube')}
          >
            YouTube
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'local'}
            onClick={() => selectTab('local')}
          >
            Local audio
          </button>
        </div>
        <button
          type="button"
          className="companion-dock__close"
          aria-label="Hide listening panel"
          onClick={onClose}
        >
          ×
        </button>
      </div>

      <div className="companion-dock__status-row">
        <span className="companion-dock__signal">
          <span className="companion-dock__signal-dot" data-live={isPlaying ? 'true' : 'false'} aria-hidden="true" />
          <span>{reactivityLabel}</span>
        </span>
        {durationMs ? (
          <span className="tabular">{formatMs(positionMs)} / {formatMs(durationMs)}</span>
        ) : null}
      </div>

      {tab === 'youtube' ? (
        <div>
          {featured && videoId !== featured.videoId ? (
            <div className="companion-dock__featured">
              <div className="companion-dock__featured-copy">
                <strong>verified recording</strong>
                <span>{featured.label}</span>
              </div>
              <button
                type="button"
                className="companion-dock__btn companion-dock__btn--primary"
                onClick={() => {
                  setYtError(null)
                  setYtStatus('loading')
                  setVideoInput(featured.videoId)
                  setVideoId(featured.videoId)
                }}
              >
                Load
              </button>
            </div>
          ) : null}

          <form className="companion-dock__form" onSubmit={submitYouTube}>
            <label className="sr-only" htmlFor="youtube-url-input">
              YouTube link or video ID
            </label>
            <input
              id="youtube-url-input"
              type="text"
              value={videoInput}
              placeholder="paste a YouTube link or ID"
              autoComplete="off"
              onChange={(event) => setVideoInput(event.target.value)}
            />
            <button type="submit" className="companion-dock__btn companion-dock__btn--primary">
              Load
            </button>
          </form>

          {ytError ? (
            <p className="companion-dock__error" role="alert">
              {ytError}
            </p>
          ) : null}

          {videoId ? (
            <div className="companion-dock__yt-frame" ref={ytHostRef} />
          ) : null}

          <div className="companion-dock__links">
            <a href={searchHref} target="_blank" rel="noopener noreferrer">
              search on YouTube ↗
            </a>
            {videoId ? (
              <a href={youtubeWatchUrl(videoId)} target="_blank" rel="noopener noreferrer">
                open video ↗
              </a>
            ) : null}
          </div>
        </div>
      ) : (
        <div>
          <div
            className="companion-dock__drop"
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
          >
            <p>drop an audio file here for local playback and live FFT halation. nothing leaves your browser.</p>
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
                  {localStatus === 'playing' ? 'Pause' : 'Play'}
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
        </div>
      )}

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
