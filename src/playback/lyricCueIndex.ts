import type { LyricLine } from '../domain'
import type { ReactiveFrame } from './types'

export interface LyricCue {
  timeMs: number
  endMs?: number
  lineId: string
  lineIndex: number
  text: string
}

export interface LyricCueIndex {
  cues: readonly LyricCue[]
  hasTiming: boolean
  durationMs: number
}

function validTime(t: number | undefined): t is number {
  return t !== undefined && Number.isFinite(t) && t >= 0
}

export function buildLyricCueIndex(
  lines: readonly LyricLine[],
  fallbackDurationSeconds?: number,
): LyricCueIndex {
  const cues: LyricCue[] = []
  let durationMs = validTime(fallbackDurationSeconds) ? Math.round(fallbackDurationSeconds * 1000) : 0
  lines.forEach(({ id, text, timeMs, additionalTimesMs, endMs }, lineIndex) => {
    const length = validTime(timeMs) && validTime(endMs) && endMs > timeMs ? endMs - timeMs : undefined
    for (const start of [timeMs, ...additionalTimesMs ?? []]) {
      if (!validTime(start)) continue
      const cue: LyricCue = { timeMs: start, lineId: id, lineIndex, text }
      if (length !== undefined) cue.endMs = start + length
      cues.push(cue)
      durationMs = Math.max(durationMs, cue.endMs ?? start)
    }
  })
  cues.sort((a, b) => a.timeMs - b.timeMs)
  return { cues, hasTiming: cues.length > 0, durationMs }
}

// Upper bound keeps ties in document order, even when seeking backwards.
function activePosition(index: LyricCueIndex, time: number): number {
  if (!index.hasTiming || !Number.isFinite(time)) return -1
  let lo = 0
  let hi = index.cues.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (index.cues[mid].timeMs <= time) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

export function findActiveCue(
  index: LyricCueIndex, playbackMs: number, offsetMs = 0,
): LyricCue | null {
  return index.cues[activePosition(index, playbackMs - offsetMs)] ?? null
}

export function sampleLyricReactiveFrame(
  index: LyricCueIndex, playbackMs: number, offsetMs: number, isPlaying: boolean,
): ReactiveFrame {
  const time = playbackMs - offsetMs
  const position = isPlaying ? activePosition(index, time) : -1
  const cue = index.cues[position]
  const levels: ReactiveFrame['levels'] = [0, 0, 0, 0]
  const beats = new Float32Array(16)
  const pulse = new Float32Array(4)
  const clock = Number.isFinite(time) ? time / 1000 : 0
  for (let i = 0; i < 4; i++) {
    levels[i] = 0.1 + 0.035 * Math.sin(clock * (0.63 + 0.11 * i) + 1.7 * i)
    beats[i * 4] = levels[i]
  }
  if (!cue) return { levels, beats, pulse }

  // Estimate a sung phrase from characters rather than assuming words separated
  // by spaces. Don't stretch a short phrase across a long instrumental break.
  const age = time - cue.timeMs
  const units = Math.max(1, Math.ceil(cue.text.replace(/\s/g, '').length / 3))
  const next = index.cues[position + 1]?.timeMs ?? Infinity
  const end = Math.min(next, cue.endMs ?? cue.timeMs + Math.min(7500, 650 + units * 320))
  const span = end - cue.timeMs
  const sustain = Math.exp(-Math.max(0, age - span) / 280)
  const onset = Math.exp(-age / 360)
  const step = Math.max(150, Math.min(520, span / units))
  const phase = 2 * Math.PI * age / step
  const accent = (0.5 + 0.5 * Math.cos(phase)) ** 2 * sustain
  for (let i = 0; i < 4; i++) {
    const j = 4 * i
    const cadence = (0.5 + 0.5 * Math.cos(phase - i * 0.6)) ** 2 * sustain
    const emphasis = (position + i) % 4 === 0 ? 1 : 0.72
    levels[i] += (0.26 * sustain + 0.42 * onset + 0.32 * cadence) * emphasis
    beats[j] += (0.56 * onset + 0.3 * cadence) * emphasis
    beats[j + 1] = Math.exp(-age / 100) * emphasis
    beats[j + 2] = Math.exp(-age / 500) * emphasis
    beats[j + 3] = Math.min(1, age / 850)
  }
  pulse.set([onset, 0.7 * onset + 0.26 * accent, sustain * 0.5, 0.5 * accent])
  return { levels, beats, pulse }
}
