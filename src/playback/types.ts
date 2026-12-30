export type PlaybackSourceKind = 'youtube' | 'local'
export type PlaybackStatus = 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'ended' | 'error'
export type ReactivitySource = 'idle' | 'lyrics' | 'audio'

export interface ReactiveFrame {
  levels: [number, number, number, number]
  /** Four Halation vec4s, each carrying glow, shock, heat and wave progress. */
  beats: Float32Array
  pulse: Float32Array
}

export interface PlaybackSnapshot {
  kind: PlaybackSourceKind
  status: PlaybackStatus
  positionMs: number
  durationMs: number | null
  error?: string
  title?: string
  videoId?: string
}
