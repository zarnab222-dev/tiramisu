import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLocalAudioEngine, LocalAudioEngine } from './localAudio'

const file = new File([], 'test.wav', { type: 'audio/wav' })
let audio: HTMLAudioElement
const revoke = vi.fn()

beforeEach(() => {
  audio = document.createElement('audio')
  audio.play = vi.fn(async () => { audio.dispatchEvent(new Event('playing')) })
  audio.pause = vi.fn(() => { audio.dispatchEvent(new Event('pause')) })
  vi.stubGlobal('Audio', class { constructor() { return audio } })
  vi.stubGlobal('AudioContext', undefined)
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn().mockReturnValueOnce('blob:first').mockReturnValue('blob:second')
    static revokeObjectURL = revoke
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function installContext() {
  const source = { connect: vi.fn(), disconnect: vi.fn() }
  const spectrum = new Uint8Array(512)
  const analyser = {
    fftSize: 0, smoothingTimeConstant: 0, connect: vi.fn(), disconnect: vi.fn(),
    getByteFrequencyData: (data: Uint8Array) => data.set(spectrum),
  }
  const context = {
    sampleRate: 48000, currentTime: 0, state: 'suspended', destination: {},
    createAnalyser: vi.fn(() => analyser), createMediaElementSource: vi.fn(() => source),
    resume: vi.fn(async () => {}), close: vi.fn(async () => {}),
  }
  vi.stubGlobal('AudioContext', class { constructor() { return context } })
  return { source, spectrum, analyser, context }
}

describe('local audio', () => {
  it('plays, reports millisecond events and clamps seeking without Web Audio', async () => {
    const onStateChange = vi.fn()
    const onTimeUpdate = vi.fn()
    const engine = createLocalAudioEngine({ onStateChange, onTimeUpdate })
    engine.loadFile(file)
    expect(audio.src).toBe('blob:first')
    expect(engine.getDurationMs()).toBeNull()
    Object.defineProperty(audio, 'duration', { value: 12.5 })
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(onTimeUpdate).toHaveBeenLastCalledWith(0, 12500)
    await engine.play()
    expect(engine.isPlaying()).toBe(true)
    expect(engine.sampleReactiveFrame().levels).toEqual([0, 0, 0, 0])
    engine.seek(1025)
    expect(audio.currentTime).toBe(1.025)
    expect(engine.getPositionMs()).toBe(1025)
    engine.seek(-10)
    expect(audio.currentTime).toBe(0)
    engine.seek(99999)
    expect(onTimeUpdate).toHaveBeenLastCalledWith(12500, 12500)
    engine.pause()
    expect(engine.isPlaying()).toBe(false)
    audio.dispatchEvent(new Event('ended'))
    expect(onStateChange.mock.calls.map(([state]) => state)).toEqual(['loading', 'ready', 'playing', 'paused', 'ended'])
    engine.dispose()
  })

  it('creates one graph on play and releases files and nodes exactly once', async () => {
    const { context, source, analyser } = installContext()
    const engine = new LocalAudioEngine()
    engine.loadFile(file)
    expect(context.createAnalyser).not.toHaveBeenCalled()
    await engine.play()
    expect(context.resume).toHaveBeenCalledOnce()
    expect(context.createMediaElementSource).toHaveBeenCalledWith(audio)
    expect(source.connect).toHaveBeenCalledWith(analyser)
    expect(analyser.connect).toHaveBeenCalledWith(context.destination)
    expect(analyser).toMatchObject({ fftSize: 1024, smoothingTimeConstant: 0.72 })
    engine.loadFile(file)
    expect(revoke).toHaveBeenCalledWith('blob:first')
    await engine.play()
    expect(context.createMediaElementSource).toHaveBeenCalledOnce()
    engine.dispose()
    engine.dispose()
    expect(audio.pause).toHaveBeenCalled()
    expect(audio.hasAttribute('src')).toBe(false)
    expect(revoke.mock.calls).toEqual([['blob:first'], ['blob:second']])
    expect(analyser.disconnect).toHaveBeenCalledOnce()
    expect(source.disconnect).toHaveBeenCalledOnce()
    expect(context.close).toHaveBeenCalledOnce()
    expect(engine.isPlaying()).toBe(false)
    expect(engine.sampleReactiveFrame().pulse).toEqual(new Float32Array(4))
  })

  it.each([[0, 2], [1, 10], [2, 40], [3, 120]])('isolates band %i and lets sustained onsets decay', async (band, bin) => {
    const { context, spectrum } = installContext()
    const engine = new LocalAudioEngine()
    engine.loadFile(file)
    await engine.play()
    expect(engine.sampleReactiveFrame().pulse[0]).toBe(0)
    spectrum.fill(255, bin, bin + [1, 3, 10, 40][band])
    const hit = engine.sampleReactiveFrame()
    expect(hit.levels[band]).toBeGreaterThan(0)
    expect(hit.levels.every((level, i) => i === band ? level <= 1.18 : level === 0)).toBe(true)
    expect(hit.beats).toHaveLength(16)
    expect(hit.beats[4 * band + 1]).toBeGreaterThan(0)
    expect(hit.pulse).toHaveLength(4)
    context.currentTime = 1
    const held = engine.sampleReactiveFrame()
    expect(held.levels).toEqual(hit.levels)
    expect(held.pulse[0]).toBeLessThan(0.01)
    spectrum.fill(0)
    context.currentTime = 2
    expect(engine.sampleReactiveFrame().pulse[0]).toBeLessThan(0.01)
    engine.dispose()
  })

  it('falls back to direct playback if analysis cannot start and reports media failures', async () => {
    const { context } = installContext()
    context.createAnalyser.mockImplementation(() => { throw new Error('unavailable') })
    const onStateChange = vi.fn()
    const engine = createLocalAudioEngine({ onStateChange })
    engine.loadFile(file)
    await engine.play()
    expect(engine.isPlaying()).toBe(true)
    expect(context.close).toHaveBeenCalledOnce()
    audio.dispatchEvent(new Event('error'))
    expect(onStateChange).toHaveBeenLastCalledWith('error', expect.any(String))
    expect(engine.isPlaying()).toBe(false)
    engine.dispose()
    audio.dispatchEvent(new Event('playing'))
    expect(onStateChange).toHaveBeenLastCalledWith('error', expect.any(String))
  })
})
