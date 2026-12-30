export type PlaybackStatus = 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'ended' | 'error'

export type ReactivitySource = 'idle' | 'audio'

export interface ReactiveFrame {
  /** 4-band energy [bass, low-mid, high-mid, treble], 0..1.18 */
  levels: [number, number, number, number]
  /** 4 orbs x 4 floats: [irradiance, thrust, tail, wave] */
  beats: Float32Array
  /** [macroFlash, macroTail, kick, edge] */
  pulse: Float32Array
}
