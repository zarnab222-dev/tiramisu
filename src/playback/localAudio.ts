import type { PlaybackStatus, ReactiveFrame } from './types'

export interface LocalAudioOptions {
  onStateChange?: (status: PlaybackStatus, error?: string) => void
  onTimeUpdate?: (positionMs: number, durationMs: number | null) => void
}

const BAND_EDGES_HZ = [20, 180, 800, 4000, 20000]

export class LocalAudioEngine {
  readonly #audio = new Audio()
  readonly #options: LocalAudioOptions
  #url?: string
  #disposed = false
  #status: PlaybackStatus = 'idle'
  #context?: AudioContext
  #source?: MediaElementAudioSourceNode
  #analyser?: AnalyserNode
  readonly #bins = new Uint8Array(512)
  readonly #previous = new Uint8Array(512)
  readonly #hits = new Float64Array(4).fill(-Infinity)
  readonly #strength = new Float32Array(4)
  readonly #averageFlux = new Float32Array(4)

  constructor(options: LocalAudioOptions = {}) {
    this.#options = options
    const audio = this.#audio
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => {
      if (this.#status === 'loading') this.#setStatus('ready')
      this.#updateTime()
    }
    audio.ontimeupdate = () => this.#updateTime()
    audio.onplaying = () => this.#setStatus('playing')
    audio.onwaiting = () => this.#setStatus('loading')
    audio.onpause = () => {
      if (!audio.ended && this.#status !== 'error') this.#setStatus('paused')
    }
    audio.onended = () => this.#setStatus('ended')
    audio.onerror = () => this.#setStatus('error', 'couldn’t read this audio file. try another format.')
  }

  #setStatus(status: PlaybackStatus, error?: string) {
    if (this.#disposed || status === this.#status) return
    this.#status = status
    this.#options.onStateChange?.(status, error)
  }

  #updateTime() {
    if (!this.#disposed) this.#options.onTimeUpdate?.(this.getPositionMs(), this.getDurationMs())
  }

  loadFile(file: File): void {
    if (this.#disposed) return
    if (this.#url) {
      this.#audio.pause()
      URL.revokeObjectURL(this.#url)
      this.#url = undefined
    }
    this.#resetSpectrum()
    try {
      this.#url = URL.createObjectURL(file)
      this.#audio.src = this.#url
      this.#setStatus('loading')
      this.#updateTime()
    } catch {
      this.#setStatus('error', 'couldn’t open this local file.')
    }
  }

  // Create the graph from a play gesture. The media element still works when
  // Web Audio is missing or the browser refuses to allocate a context.
  #connectAudio() {
    if (this.#context || typeof AudioContext === 'undefined') return
    try {
      const context = this.#context = new AudioContext()
      const analyser = this.#analyser = context.createAnalyser()
      analyser.fftSize = 1024
      analyser.smoothingTimeConstant = 0.72
      analyser.connect(context.destination)
      this.#source = context.createMediaElementSource(this.#audio)
      this.#source.connect(analyser)
    } catch {
      this.#disconnectAudio()
    }
  }

  async play(): Promise<void> {
    const url = this.#url
    if (this.#disposed || !url) return
    this.#connectAudio()
    try {
      const resume = this.#context?.state === 'suspended' ? this.#context.resume() : undefined
      await Promise.all([this.#audio.play(), resume])
    } catch (error) {
      if (url !== this.#url || (error instanceof DOMException && error.name === 'AbortError')) return
      this.#audio.pause()
      this.#setStatus('error', 'couldn’t play this audio file. try again or choose another file.')
    }
  }

  pause(): void {
    if (!this.#disposed) this.#audio.pause()
  }

  seek(ms: number): void {
    if (this.#disposed || !this.#url || !Number.isFinite(ms)) return
    this.#audio.currentTime = Math.max(0, Math.min(ms, this.getDurationMs() ?? Infinity)) / 1000
    this.#resetSpectrum()
    this.#updateTime()
  }

  getPositionMs(): number {
    return Math.round((this.#audio.currentTime || 0) * 1000)
  }

  getDurationMs(): number | null {
    const seconds = this.#audio.duration
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null
  }

  isPlaying(): boolean {
    return !this.#disposed && this.#status === 'playing'
  }

  #resetSpectrum() {
    this.#previous.fill(0)
    this.#hits.fill(-Infinity)
    this.#averageFlux.fill(0)
    this.#strength.fill(0)
  }

  sampleReactiveFrame(): ReactiveFrame {
    const levels: ReactiveFrame['levels'] = [0, 0, 0, 0]
    const beats = new Float32Array(16)
    const pulse = new Float32Array(4)
    const analyser = this.#analyser
    const context = this.#context
    if (!analyser || !context || !this.isPlaying()) return { levels, beats, pulse }

    analyser.getByteFrequencyData(this.#bins)
    const hzPerBin = context.sampleRate / analyser.fftSize
    const now = context.currentTime
    for (let band = 0; band < 4; band++) {
      const start = Math.ceil(BAND_EDGES_HZ[band] / hzPerBin)
      const stop = Math.min(this.#bins.length, Math.ceil(BAND_EDGES_HZ[band + 1] / hzPerBin))
      if (stop <= start) continue
      let energy = 0
      let flux = 0
      for (let i = start; i < stop; i++) {
        const value = this.#bins[i]
        energy += value * value
        flux += Math.max(0, value - this.#previous[i])
        this.#previous[i] = value
      }
      levels[band] = Math.min(1.18, Math.sqrt(energy / (stop - start)) / 215)
      // Detect positive spectral changes above the recent floor. Use audio
      // time for the refractory period and decay, independent of paint rate.
      flux /= (stop - start) * 255
      const threshold = 0.018 + 1.8 * this.#averageFlux[band]
      this.#averageFlux[band] += 0.08 * (flux - this.#averageFlux[band])
      if (flux > threshold && now - this.#hits[band] > 0.115) {
        this.#hits[band] = now
        this.#strength[band] = Math.min(1, flux * 6)
      }
      const age = now - this.#hits[band]
      const hit = this.#strength[band]
      const j = band * 4
      beats[j] = 0.34 * levels[band] + 0.58 * hit * Math.exp(-age * 4)
      beats[j + 1] = hit * Math.exp(-age * 14)
      beats[j + 2] = hit * Math.exp(-age * 3)
      beats[j + 3] = Math.min(1, age / 0.75)
      pulse[0] = Math.max(pulse[0], beats[j + 1])
      pulse[1] = Math.max(pulse[1], beats[j + 2])
      pulse[2] += levels[band] / 4.72
    }
    pulse[3] = beats[12]
    return { levels, beats, pulse }
  }

  #disconnectAudio() {
    this.#source?.disconnect()
    this.#analyser?.disconnect()
    if (this.#context) void this.#context.close().catch(() => {})
    this.#source = undefined
    this.#analyser = undefined
    this.#context = undefined
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    const audio = this.#audio
    audio.onloadedmetadata = audio.ontimeupdate = audio.onplaying = audio.onwaiting = null
    audio.onpause = audio.onended = audio.onerror = null
    audio.pause()
    audio.removeAttribute('src')
    if (this.#url) URL.revokeObjectURL(this.#url)
    this.#url = undefined
    this.#disconnectAudio()
  }
}

export function createLocalAudioEngine(options?: LocalAudioOptions): LocalAudioEngine {
  return new LocalAudioEngine(options)
}
