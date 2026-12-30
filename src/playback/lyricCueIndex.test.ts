import { describe, expect, it } from 'vitest'
import { buildLyricCueIndex, findActiveCue, sampleLyricReactiveFrame } from './lyricCueIndex'

const lines = [
  { id: 'a', text: 'Repeated', timeMs: 1000, endMs: 2000, additionalTimesMs: [12000, 500] },
  { id: 'b', text: 'Untimed' },
  { id: 'c', text: 'Middle', timeMs: 3000 },
]
const index = buildLyricCueIndex(lines)

describe('lyric cues', () => {
  it('sorts repeated cues without changing the visible lines or their identities', () => {
    expect(index.cues.map(c => [c.timeMs, c.endMs, c.lineId, c.lineIndex, c.text])).toEqual([
      [500, 1500, 'a', 0, 'Repeated'], [1000, 2000, 'a', 0, 'Repeated'],
      [3000, undefined, 'c', 2, 'Middle'], [12000, 13000, 'a', 0, 'Repeated'],
    ])
    expect(lines).toHaveLength(3)
    expect(lines[0].additionalTimesMs).toEqual([12000, 500])
    expect(index.durationMs).toBe(13000)
    expect(buildLyricCueIndex(lines, 30.5).durationMs).toBe(30500)
  })

  it('selects the last started cue across gaps, seeks, exact boundaries and signed offsets', () => {
    expect(findActiveCue(index, 499)).toBeNull()
    expect(findActiveCue(index, 500)).toBe(index.cues[0])
    expect(findActiveCue(index, 20000)).toBe(index.cues[3])
    expect(findActiveCue(index, 3200, 201)).toBe(index.cues[1])
    expect(findActiveCue(index, 2800, -200)).toBe(index.cues[2])
    expect(findActiveCue(index, NaN)).toBeNull()
  })

  it('handles zero, simultaneous starts, invalid times and untimed documents', () => {
    const untimed = buildLyricCueIndex([{ id: 'x', text: '', timeMs: NaN, additionalTimesMs: [-10, Infinity] }], 90)
    expect(untimed).toEqual({ cues: [], durationMs: 90000, hasTiming: false })
    expect(findActiveCue(untimed, 100)).toBeNull()
    const tied = buildLyricCueIndex(lines.map(line => ({ ...line, timeMs: 0 })))
    expect(findActiveCue(tied, 0)?.lineId).toBe('c')
  })

  it('produces repeatable, bounded envelopes that fade between phrases and settle on pause', () => {
    const sample = (t: number) => sampleLyricReactiveFrame(index, t, 0, true)
    const hit = sample(3000)
    expect(hit).toEqual(sampleLyricReactiveFrame(index, 3123, 123, true))
    expect(hit.pulse[1]).toBeGreaterThan(sample(3300).pulse[1])
    expect(sample(9000).pulse[1]).toBeLessThan(0.01)
    expect(sample(12000).pulse[1]).toBeGreaterThan(0.6)
    expect(sample(3250)).not.toEqual(sample(3350))
    expect(sampleLyricReactiveFrame(index, 3000, 0, false))
      .toEqual(sampleLyricReactiveFrame(buildLyricCueIndex([]), 3000, 0, true))
    for (const frame of [hit, sample(0), sample(9200), sample(NaN)]) {
      expect(frame.levels).toHaveLength(4)
      expect(frame.beats).toHaveLength(16)
      expect(frame.pulse).toHaveLength(4)
      expect([...frame.levels, ...frame.pulse, ...frame.beats].every(x => x >= 0 && x <= 1.18)).toBe(true)
    }
  })
})
