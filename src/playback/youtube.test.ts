import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  describeYouTubeError, getFeaturedYouTubeVideo, loadYouTubeIframeApi,
  parseYouTubeVideoId, readTimingOffsetMs, saveTimingOffsetMs, youtubeSearchUrl, youtubeWatchUrl,
} from './youtube'

const id = 'ab_cd-12345'

describe('youtube links', () => {
  it.each([
    id, 'https://www.youtube.com/watch?t=30&v=' + id, 'm.youtube.com/watch?v=' + id,
    'music.youtube.com/watch?v=' + id + '&list=queue', 'https://youtu.be/' + id + '?si=share',
    'http://youtube.com/embed/' + id, 'youtube.com/shorts/' + id + '/',
    'https://www.youtube-nocookie.com/embed/' + id + '#t=1',
  ])('extracts one video id from %s', input => {
    expect(parseYouTubeVideoId(' ' + input + ' ')).toBe(id)
  })

  it.each([
    '', '1234567890', '123456789012', '1234567890%', 'youtube.com/watch?list=' + id,
    'https://youtube.com.example.org/watch?v=' + id, 'https://evil.example/youtu.be/' + id,
    'https://youtube.com@evil.test/watch?v=' + id, 'https://evil.test@youtube.com/watch?v=' + id,
    'javascript:alert(1)', 'ftp://youtube.com/watch?v=' + id, 'youtu.be/' + id + '/extra',
    'youtube.com/embed/short', 'youtube-nocookie.com/watch?v=' + id, 'youtube.com/watch?v=' + id + 'x',
  ])('rejects %s', input => {
    expect(parseYouTubeVideoId(input)).toBeNull()
  })

  it('keeps only verified track and artist pairs', () => {
    expect(getFeaturedYouTubeVideo(' Melancholy ', 'driveways')).toEqual({
      videoId: 'dvW5fnVP2bk', label: 'Driveways — Topic',
    })
    expect(getFeaturedYouTubeVideo('CBD', 'brakence')).toEqual({
      videoId: '3GKVF6KEOkw', label: 'brakenceVEVO (Official Audio)',
    })
    expect(getFeaturedYouTubeVideo('cbd', 'Driveways')).toBeNull()
    expect(getFeaturedYouTubeVideo('This Modern Love', 'Bloc Party')).toBeNull()
  })

  it('encodes user text as one search or watch parameter', () => {
    const search = new URL(youtubeSearchUrl('a&b?', 'c #1'))
    expect(search.origin + search.pathname).toBe('https://www.youtube.com/results')
    expect(search.searchParams.get('search_query')).toBe('c #1 a&b?')
    expect(youtubeWatchUrl(id)).toBe('https://www.youtube.com/watch?v=' + id)
    expect(new URL(youtubeWatchUrl(id + '&extra')).searchParams.get('v')).toBe(id + '&extra')
  })

  it.each([2, 5, 100, 101, 150, 153, -1])('describes error %s', code => {
    const message = describeYouTubeError(code)
    expect(message).toBe(message.toLowerCase())
    expect(message.length).toBeGreaterThan(15)
  })
})

describe('session offsets', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    sessionStorage.clear()
  })

  it('isolates track and video pairs, bounds values and ignores corrupted data', () => {
    saveTimingOffsetMs('track', id, 99000)
    saveTimingOffsetMs('other', id, -32000)
    expect(readTimingOffsetMs('track', id)).toBe(30000)
    expect(readTimingOffsetMs('track', 'other')).toBe(0)
    expect(readTimingOffsetMs('other', id)).toBe(-30000)
    sessionStorage.setItem(sessionStorage.key(0)!, 'invalid')
    expect(readTimingOffsetMs('track', id)).toBe(0)
  })

  it('retains offsets in memory if storage is denied', () => {
    vi.stubGlobal('sessionStorage', undefined)
    expect(readTimingOffsetMs('private', id)).toBe(0)
    saveTimingOffsetMs('private', id, 275)
    expect(readTimingOffsetMs('private', id)).toBe(275)
  })
})

describe('iframe api', () => {
  const selector = 'script[src="https://www.youtube.com/iframe_api"]'
  const host = window as Window & { onYouTubeIframeAPIReady?: () => void }
  afterEach(() => {
    document.querySelector(selector)?.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete host.onYouTubeIframeAPIReady
  })

  it('loads once, preserves an existing callback and reuses a ready API', async () => {
    const previous = vi.fn()
    host.onYouTubeIframeAPIReady = previous
    const first = loadYouTubeIframeApi()
    expect(loadYouTubeIframeApi()).toBe(first)
    expect(document.querySelectorAll(selector)).toHaveLength(1)
    const api = { Player: vi.fn(), PlayerState: { PLAYING: 1 } }
    vi.stubGlobal('YT', api)
    host.onYouTubeIframeAPIReady?.()
    await expect(first).resolves.toBe(api)
    expect(host.onYouTubeIframeAPIReady).toBe(previous)
    expect(previous).toHaveBeenCalledOnce()
    await expect(loadYouTubeIframeApi()).resolves.toBe(api)
  })

  it('cleans up failures and permits a retry after timeout', async () => {
    vi.useFakeTimers()
    const first = loadYouTubeIframeApi()
    vi.advanceTimersByTime(15000)
    await expect(first).rejects.toThrow('youtube')
    expect(document.querySelector(selector)).toBeNull()
    const retry = loadYouTubeIframeApi()
    document.querySelector(selector)!.dispatchEvent(new Event('error'))
    await expect(retry).rejects.toThrow('youtube')
    expect(host.onYouTubeIframeAPIReady).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })
})
