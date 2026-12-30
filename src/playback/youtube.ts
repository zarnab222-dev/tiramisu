const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const API_SRC = 'https://www.youtube.com/iframe_api'

export function parseYouTubeVideoId(input: string): string | null {
  const value = input.trim()
  if (VIDEO_ID.test(value)) return value
  if (/[\s\\]/.test(value)) return null
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value)
  } catch {
    return null
  }
  if (url.username || url.password || url.port) return null
  const host = url.hostname.replace(/^www\./, '')
  const path = url.pathname.replace(/\/$/, '')
  let id: string | null = null
  if (host === 'youtu.be') {
    id = path.slice(1)
  } else if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'm.youtube.com') {
    id = path === '/watch' ? url.searchParams.get('v') : path.match(/^\/(?:embed|shorts)\/([^/]+)$/)?.[1] ?? null
  } else if (host === 'youtube-nocookie.com') {
    id = path.match(/^\/embed\/([^/]+)$/)?.[1] ?? null
  }
  return id && VIDEO_ID.test(id) ? id : null
}

export interface FeaturedYouTubeEntry {
  videoId: string
  label: string
}

export function getFeaturedYouTubeVideo(title: string, artist: string): FeaturedYouTubeEntry | null {
  const song = title.trim().toLowerCase()
  const by = artist.trim().toLowerCase()
  if (song === 'melancholy' && by === 'driveways') return { videoId: 'dvW5fnVP2bk', label: 'Driveways — Topic' }
  if (song === 'cbd' && by === 'brakence') return { videoId: '3GKVF6KEOkw', label: 'brakenceVEVO (Official Audio)' }
  return null
}

export function youtubeSearchUrl(title: string, artist: string): string {
  const url = new URL('https://www.youtube.com/results')
  url.searchParams.set('search_query', [artist.trim(), title.trim()].join(' ').trim())
  return url.href
}

export function youtubeWatchUrl(videoId: string): string {
  return 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId)
}

const fallbackOffsets = new Map<string, number>()

function offsetKey(trackId: string, videoId: string): string {
  return 'tiramisu:offset:' + JSON.stringify([trackId, videoId])
}

function clampOffset(offsetMs: number): number {
  return Number.isFinite(offsetMs) ? Math.max(-30000, Math.min(30000, Math.round(offsetMs))) : 0
}

export function readTimingOffsetMs(trackId: string, videoId: string): number {
  const key = offsetKey(trackId, videoId)
  try {
    return fallbackOffsets.get(key) ?? clampOffset(Number(sessionStorage.getItem(key)))
  } catch {
    return fallbackOffsets.get(key) ?? 0
  }
}

export function saveTimingOffsetMs(trackId: string, videoId: string, offsetMs: number): void {
  const key = offsetKey(trackId, videoId)
  const offset = clampOffset(offsetMs)
  try {
    sessionStorage.setItem(key, String(offset))
    fallbackOffsets.delete(key)
  } catch {
    fallbackOffsets.set(key, offset)
  }
}

export function describeYouTubeError(code: number): string {
  switch (code) {
    case 2: return 'invalid video id. check the link and try again.'
    case 5: return 'this browser couldn’t play the video. try opening it on youtube.'
    case 100: return 'this video is private or unavailable. try another link.'
    case 101:
    case 150: return 'the owner disabled embedding. open this video on youtube.'
    case 153: return 'youtube couldn’t verify this page’s referrer. open the video on youtube.'
    default: return 'youtube playback failed. try another video or local audio.'
  }
}

export interface YouTubePlayer {
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead?: boolean): void
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  destroy(): void
}

export interface YouTubePlayerOptions {
  videoId: string
  host?: string
  width?: string | number
  height?: string | number
  playerVars?: Record<string, number | string>
  events?: {
    onReady?(event: { target: YouTubePlayer }): void
    onStateChange?(event: { target: YouTubePlayer; data: number }): void
    onError?(event: { target: YouTubePlayer; data: number }): void
  }
}

export interface YouTubeNamespace {
  Player: new (mount: string | HTMLElement, options: YouTubePlayerOptions) => YouTubePlayer
  PlayerState: { UNSTARTED: -1; ENDED: 0; PLAYING: 1; PAUSED: 2; BUFFERING: 3; CUED: 5 }
}

interface YouTubeWindow extends Window {
  YT?: YouTubeNamespace
  onYouTubeIframeAPIReady?: () => void
}

let pending: Promise<YouTubeNamespace> | undefined

export function loadYouTubeIframeApi(): Promise<YouTubeNamespace> {
  if (typeof window === 'undefined') return Promise.reject(new Error('youtube requires a browser'))
  const host: YouTubeWindow = window
  if (host.YT?.Player) return Promise.resolve(host.YT)
  if (pending) return pending

  pending = new Promise<YouTubeNamespace>((resolve, reject) => {
    const previous = host.onYouTubeIframeAPIReady
    const existing = document.querySelector<HTMLScriptElement>('script[src="' + API_SRC + '"]')
    const script = existing ?? document.createElement('script')
    const timeout = window.setTimeout(fail, 15000)
    function cleanup() {
      window.clearTimeout(timeout)
      script.removeEventListener('error', fail)
      if (host.onYouTubeIframeAPIReady === ready) host.onYouTubeIframeAPIReady = previous
    }
    function fail() {
      cleanup()
      if (!existing) script.remove()
      reject(new Error('couldn’t load the youtube player'))
    }
    function ready() {
      if (host.YT?.Player) {
        cleanup()
        resolve(host.YT)
      } else {
        fail()
      }
      previous?.call(host)
    }
    host.onYouTubeIframeAPIReady = ready
    script.addEventListener('error', fail)
    if (!existing) {
      script.async = true
      script.src = API_SRC
      document.head.append(script)
    }
  }).finally(() => { pending = undefined })
  return pending
}
