import { describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_LRCLIB_RESULT_COUNT,
  LrcLibLyricsProvider,
  LrcLibLyricsUnavailableError,
  LrcLibPayloadError,
  LrcLibRequestError,
} from './LrcLibLyricsProvider'

function response(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Nope',
    json: vi.fn(async () => payload),
  } as unknown as Response
}

function result(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    trackName: 'Invented Track',
    artistName: 'Invented Artist',
    albumName: 'Invented Collection',
    instrumental: false,
    plainLyrics: null,
    syncedLyrics: null,
    ...overrides,
  }
}

describe('LrcLibLyricsProvider', () => {
  it('maps search results to stable summaries and bounds the result count', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      response([result(101), result(102), result(103)]),
    )
    const provider = new LrcLibLyricsProvider({ fetch, maxResults: 2 })

    const tracks = await provider.search('  invented artist  ')

    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        href: 'https://lrclib.net/api/search?q=invented+artist',
      }),
      expect.objectContaining({ method: 'GET', signal: undefined }),
    )
    expect(tracks).toEqual([
      expect.objectContaining({
        id: 'lrclib:101',
        title: 'Invented Track',
        artist: 'Invented Artist',
        collection: 'Invented Collection',
        source: 'lrclib',
      }),
      expect.objectContaining({ id: 'lrclib:102' }),
    ])
    expect(tracks).toHaveLength(2)
  })

  it('uses LRCLIB structured title retrieval while artist mode keeps its keyword endpoint', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response([result(104)]))
    const provider = new LrcLibLyricsProvider({ fetch })

    await provider.search('Fear SZA', undefined, 'title')
    await provider.search('Fear SZA', undefined, 'artist')

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ href: 'https://lrclib.net/api/search?track_name=Fear+SZA' }),
      expect.anything(),
    )
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ href: 'https://lrclib.net/api/search?q=Fear+SZA' }),
      expect.anything(),
    )
  })

  it('uses the public default result bound when no count is supplied', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      response(Array.from({ length: DEFAULT_LRCLIB_RESULT_COUNT + 3 }, (_, index) => result(index))),
    )
    const provider = new LrcLibLyricsProvider({ fetch })

    await expect(provider.search('many')).resolves.toHaveLength(DEFAULT_LRCLIB_RESULT_COUNT)
  })

  it('normalizes plain lyric text into trimmed semantic lines', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      response(
        result(201, {
          plainLyrics: '\uFEFF  Invented first line  \r\n\r\nInvented second line\n',
        }),
      ),
    )
    const provider = new LrcLibLyricsProvider({ fetch })

    await expect(provider.getLyrics('lrclib:201')).resolves.toMatchObject({
      track: { id: 'lrclib:201', title: 'Invented Track' },
      lines: [
        { id: '1', text: 'Invented first line' },
        { id: '2', text: 'Invented second line' },
      ],
    })
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({ href: 'https://lrclib.net/api/get/201' }),
      expect.anything(),
    )
  })

  it('prefers timed text without matching plain lines by index', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      response(
        result(202, {
          plainLyrics: 'Different version',
          syncedLyrics: '\uFEFF[ar:Invented Artist]\r\n[ti:Title]\r[00:00] Opening\n[00:01.20]  Invented synced line\n[01:02.3][01:04.5][00:04]Another synced line',
        }),
      ),
    )
    const provider = new LrcLibLyricsProvider({ fetch })

    await expect(provider.getLyrics('lrclib:202')).resolves.toMatchObject({
      lines: [
        { id: '1', text: 'Opening', timeMs: 0 },
        { id: '2', text: 'Invented synced line', timeMs: 1200 },
        { id: '3', text: 'Another synced line', timeMs: 62300, additionalTimesMs: [4000, 64500] },
      ],
    })
  })

  it('parses hours and fractional seconds exactly and drops invalid or empty lines', async () => {
    const syncedLyrics = [
      '[01:02.34] First', '[01:02.345]Second', '[1:02:03.4] Third', '[00:00.001]Fourth',
      '[01:60] bad seconds', '[1:64:04.2] bad minutes', 'unmarked', '[02:02.02] ',
      '[00:00][ar:metadata]', '[00:00][00:72] malformed', '[1:02.3456] bad precision',
    ].join('\n')
    const fetch = vi.fn().mockResolvedValue(response(result(203, { syncedLyrics })))
    expect((await new LrcLibLyricsProvider({ fetch }).getLyrics('lrclib:203')).lines).toEqual([
      { id: '1', text: 'First', timeMs: 62340 },
      { id: '2', text: 'Second', timeMs: 62345 },
      { id: '3', text: 'Third', timeMs: 3723400 },
      { id: '4', text: 'Fourth', timeMs: 1 },
    ])
  })

  it.each([
    ['+150', 250, 1150], ['-250', 0, 750], ['bad', 100, 1000],
  ])('applies a global offset of %s to every timestamp', async (offset, timeMs, repeat) => {
    const syncedLyrics = '[00:00.1][00:01]Test\n[offset:' + offset + ']'
    const fetch = vi.fn().mockResolvedValue(response(result(204, { syncedLyrics })))
    expect((await new LrcLibLyricsProvider({ fetch }).getLyrics('lrclib:204')).lines).toEqual([
      { id: '1', text: 'Test', timeMs, additionalTimesMs: [repeat] },
    ])
  })

  it.each([null, {}, 12, 'plain text', '[ar:Artist]\n[00:12]', '[1:xx] broken', '[00:99.44] bad'])
    ('falls back to plain text when timing is unusable (%j)', async (syncedLyrics) => {
      const fetch = vi.fn().mockResolvedValue(response(result(205, { syncedLyrics, plainLyrics: ' Plain ' })))
      expect((await new LrcLibLyricsProvider({ fetch }).getLyrics('lrclib:205')).lines)
        .toStrictEqual([{ id: '1', text: 'Plain' }])
    })

  it('reports instrumental and missing-lyrics results as unavailable', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(response(result(301, { instrumental: true })))
      .mockResolvedValueOnce(response(result(302)))
    const provider = new LrcLibLyricsProvider({ fetch })

    await expect(provider.getLyrics('lrclib:301')).rejects.toBeInstanceOf(LrcLibLyricsUnavailableError)
    await expect(provider.getLyrics('lrclib:302')).rejects.toThrow('returned no lyrics')
  })

  it('rejects non-2xx and malformed API responses', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(response({ message: 'not found' }, 404))
      .mockResolvedValueOnce(response({ nope: true }))
      .mockResolvedValueOnce(response([result(401, { trackName: 42 })]))
    const provider = new LrcLibLyricsProvider({ fetch })

    await expect(provider.getLyrics('lrclib:404')).rejects.toMatchObject({
      name: 'LrcLibRequestError',
      status: 404,
    } satisfies Partial<LrcLibRequestError>)
    await expect(provider.search('malformed')).rejects.toBeInstanceOf(LrcLibPayloadError)
    await expect(provider.search('malformed item')).rejects.toThrow('trackName')
  })

  it('honors an already-aborted signal and an abort during fetch', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetch = vi.fn<typeof globalThis.fetch>()
    const provider = new LrcLibLyricsProvider({ fetch })

    await expect(provider.search('cancelled', controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(fetch).not.toHaveBeenCalled()

    const inFlight = new AbortController()
    const delayedFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
      async () => {
        inFlight.abort()
        return response(result(501))
      },
    )
    const delayedProvider = new LrcLibLyricsProvider({ fetch: delayedFetch })
    await expect(delayedProvider.search('during', inFlight.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
  })
})

it('retains duration, lyric status and source attribution independently of search identity', async () => {
  const fetch=vi.fn().mockImplementation(async()=>response(result(301,{duration:241,plainLyrics:'Invented lyric line'})))
  const provider=new LrcLibLyricsProvider({fetch})
  expect((await provider.getLyrics('lrclib:301'))).toMatchObject({track:{durationSeconds:241,lyricsAvailability:'available'},attribution:{name:'LRCLIB',url:'https://lrclib.net'}})
})
