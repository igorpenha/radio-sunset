import { useState, useRef, useEffect, useCallback } from 'react'
import { Play, Pause, Volume2, VolumeX, RefreshCw, Share2, Loader2, Check } from 'lucide-react'
import { radioConfig } from './config/radioConfig.js'
import LyricsPanel from './components/LyricsPanel.jsx'
import { extractAlbumPalette } from './utils/extractAlbumPalette.js'

const { STREAM_URL, STATUS_JSON_URL, POLLING_INTERVAL, DEFAULT_COVER } = radioConfig
const DEFAULT_PALETTE = { accent: '#FF4FA3', secondary: '#00F0FF', tertiary: '#8B3DFF' }
const STATUS_FETCH_TIMEOUT = 5000
const FALLBACK_LOOKUP_INTERVAL = 30_000

function parseTitle(raw, sourceArtist = '') {
  if (!raw) return { artist: sourceArtist, track: '' }
  const parts = raw.split(' - ')
  if (parts.length >= 2) return { artist: sourceArtist || parts[0].trim(), track: parts.slice(1).join(' - ').trim() }
  return { artist: sourceArtist, track: raw.trim() }
}

async function fetchTrackInfo(searchTerm) {
  try {
    const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(searchTerm)}&media=music&limit=1`)
    if (!res.ok) return null
    const data = await res.json()
    const item = data?.results?.[0]
    if (!item) return null
    return {
      artist: item.artistName || '',
      album: item.collectionName || '',
      cover: item.artworkUrl100 ? item.artworkUrl100.replace('100x100bb', '600x600bb') : DEFAULT_COVER,
    }
  } catch {
    return null
  }
}

export default function App() {
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [volume, setVolume] = useState(() => parseFloat(localStorage.getItem('rs_vol') ?? '0.7'))
  const [muted, setMuted] = useState(false)
  const [listeners, setListeners] = useState(0)
  const [bitrate, setBitrate] = useState('')
  const [track, setTrack] = useState({ title: 'Ao Vivo', artist: 'Radio Sunset', album: '' })
  const [cover, setCover] = useState(DEFAULT_COVER)
  const [palette, setPalette] = useState(DEFAULT_PALETTE)
  const [status, setStatus] = useState('offline')
  const [copied, setCopied] = useState(false)
  const [metadataRefreshing, setMetadataRefreshing] = useState(false)
  const [lyricsRefreshToken, setLyricsRefreshToken] = useState(0)
  const canvasRef = useRef(null)
  const ambientRef = useRef(null)
  const ambientIntensityRef = useRef(0)
  const audioRef = useRef(null)
  const audioCtxRef = useRef(null)
  const analyserRef = useRef(null)
  const lastTitleRef = useRef('')
  const lastMetadataIdentityRef = useRef('')
  const metadataRefreshRef = useRef(null)
  const metadataRequestIdRef = useRef(0)

  useEffect(() => {
    let active = true
    extractAlbumPalette(cover || DEFAULT_COVER)
      .then(nextPalette => {
        if (active) setPalette(nextPalette)
      })
      .catch(error => {
        console.error('Unable to extract album colors:', error)
        if (active) setPalette(DEFAULT_PALETTE)
      })
    return () => { active = false }
  }, [cover])

  useEffect(() => {
    const audio = new Audio()
    audio.crossOrigin = 'anonymous'
    audio.preload = 'none'
    audioRef.current = audio
    audio.addEventListener('play', () => { setPlaying(true); setLoading(false); setStatus('online') })
    audio.addEventListener('pause', () => setPlaying(false))
    audio.addEventListener('waiting', () => setLoading(true))
    audio.addEventListener('canplay', () => setLoading(false))
    audio.addEventListener('error', () => { setStatus('offline'); setLoading(false) })
    audio.addEventListener('stalled', () => setStatus('offline'))
    return () => { audio.pause(); audio.src = '' }
  }, [])

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = muted ? 0 : volume
    localStorage.setItem('rs_vol', String(volume))
  }, [volume, muted])

  const setupAnalyser = useCallback(() => {
    if (audioCtxRef.current) return
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      const source = ctx.createMediaElementSource(audioRef.current)
      source.connect(analyser); analyser.connect(ctx.destination)
      audioCtxRef.current = ctx; analyserRef.current = analyser
    } catch (e) { console.warn(e) }
  }, [])

  const play = useCallback(async () => {
    const audio = audioRef.current
    if (!audio) return
    setLoading(true); setupAnalyser()
    if (audioCtxRef.current?.state === 'suspended') await audioCtxRef.current.resume()
    audio.src = STREAM_URL + '?t=' + Date.now()
    try { await audio.play() } catch (e) { console.error(e); setLoading(false) }
  }, [setupAnalyser])

  const pause = useCallback(() => audioRef.current?.pause(), [])
  const reconnect = useCallback(() => {
    if (playing) { audioRef.current.src = STREAM_URL + '?t=' + Date.now(); audioRef.current.play().catch(() => {}) }
  }, [playing])

  useEffect(() => {
    let timer
    let active = true
    let polling = false
    let activeController = null

    const poll = async (force = false) => {
      if (polling && !force) return
      if (polling) activeController?.abort()

      polling = true
      const requestId = ++metadataRequestIdRef.current
      const controller = new AbortController()
      activeController = controller
      const timeoutId = window.setTimeout(() => controller.abort(), STATUS_FETCH_TIMEOUT)
      if (force) setMetadataRefreshing(true)
      try {
        const res = await fetch(STATUS_JSON_URL, { signal: controller.signal, cache: 'no-store' })
        if (!res.ok) throw new Error(`Radio status request failed: ${res.status}`)
        const data = await res.json()
        window.clearTimeout(timeoutId)
        if (!active || requestId !== metadataRequestIdRef.current) return

        let src = data?.icestats?.source
        if (Array.isArray(src)) src = src.find(s => s.listenurl?.includes('/stream.mp3')) || src[0]

        if (src) {
          setStatus('online')
          if (src.listeners !== undefined) setListeners(src.listeners)
          if (src.bitrate) setBitrate(src.bitrate + 'kbps ' + (src.server_type || '').toUpperCase())
        } else {
          setStatus('offline')
        }

        const rawTitle = [src?.title, src?.yp_currently_playing]
          .find(value => typeof value === 'string' && value.trim())
          ?.trim() || ''
        const sourceArtist = typeof src?.artist === 'string' ? src.artist.trim() : ''
        const sourceAlbum = typeof src?.album === 'string' ? src.album.trim() : ''
        const { artist: parsedArtist, track: parsedTitle } = rawTitle
          ? parseTitle(rawTitle, sourceArtist)
          : { artist: sourceArtist || 'Radio Sunset', track: `Ao Vivo · ${sourceArtist || 'Radio Sunset'}` }
        const hasArtistMetadata = Boolean(sourceArtist || parsedArtist)
        const canUseCatalogArtist = Boolean(rawTitle && !hasArtistMetadata)
        const metadata = {
          title: parsedTitle || `Ao Vivo · ${parsedArtist || 'Radio Sunset'}`,
          artist: parsedArtist || 'Radio Sunset',
          album: sourceAlbum,
        }
        const metadataIdentity = `${metadata.artist}|${metadata.title}|${metadata.album}`
        const fallbackWindow = rawTitle ? '' : Math.floor(Date.now() / FALLBACK_LOOKUP_INTERVAL)
        const metadataKey = `${metadataIdentity}|${fallbackWindow}`
        const metadataChanged = metadataKey !== lastTitleRef.current
        const trackChanged = metadataIdentity !== lastMetadataIdentityRef.current
        const shouldRefreshTrack = metadataChanged || force

        if (!rawTitle && metadataChanged) {
          console.info('Icecast track metadata is missing; showing the live fallback.', {
            artist: sourceArtist || null,
            album: sourceAlbum || null,
          })
        }

        if (shouldRefreshTrack) {
          lastTitleRef.current = metadataKey
          lastMetadataIdentityRef.current = metadataIdentity
          setTrack(metadata)
          if (trackChanged) setCover(DEFAULT_COVER)
          if (!rawTitle && 'mediaSession' in navigator) navigator.mediaSession.metadata = null
          if (force || (!rawTitle && metadataChanged)) {
            setLyricsRefreshToken(value => value + 1)
          }
          const searchTerm = [rawTitle, sourceArtist, sourceAlbum].filter(Boolean).join(' ') || 'Radio Sunset'
          const result = await fetchTrackInfo(searchTerm)
          if (!active || requestId !== metadataRequestIdRef.current || lastTitleRef.current !== metadataKey) return
          if (result) {
            const resolved = {
              ...metadata,
              artist: canUseCatalogArtist ? result.artist || metadata.artist : metadata.artist,
              album: metadata.album || result.album,
            }
            setTrack(resolved)
            setCover(result.cover)
            if ('mediaSession' in navigator) {
              navigator.mediaSession.metadata = new MediaMetadata({
                title: resolved.title,
                artist: resolved.artist,
                album: resolved.album || 'Radio Sunset',
                artwork: [{ src: result.cover, sizes: '600x600', type: 'image/jpeg' }],
              })
            }
          }
        }
      } catch (error) {
        if (active && error.name !== 'AbortError' && requestId === metadataRequestIdRef.current) {
          setStatus('offline')
        }
      } finally {
        window.clearTimeout(timeoutId)
        if (activeController === controller) {
          activeController = null
          polling = false
          if (force) setMetadataRefreshing(false)
        }
      }
    }
    metadataRefreshRef.current = () => poll(true)
    poll(); timer = setInterval(poll, POLLING_INTERVAL)
    return () => {
      active = false
      clearInterval(timer)
      const controller = activeController
      activeController = null
      controller?.abort()
      if (metadataRefreshRef.current) metadataRefreshRef.current = null
    }
  }, [])

  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    let raf
    const resize = () => {
      const pixelRatio = window.devicePixelRatio || 1
      const { height } = c.getBoundingClientRect()
      c.width = Math.round(c.clientWidth * pixelRatio)
      c.height = Math.round(height * pixelRatio)
    }
    const resizeObserver = new ResizeObserver(resize)
    if (c.parentElement) resizeObserver.observe(c.parentElement)
    resize()
    window.addEventListener('resize', resize)
    const draw = () => {
      ctx.clearRect(0, 0, c.width, c.height)
      const analyser = analyserRef.current
      let data
      if (analyser && playing) { data = new Uint8Array(analyser.frequencyBinCount); analyser.getByteFrequencyData(data) }
      const average = data?.length
        ? data.reduce((sum, value) => sum + value, 0) / (data.length * 255)
        : 0
      const bassCount = data?.length ? Math.max(1, Math.floor(data.length * 0.12)) : 0
      const bass = bassCount ? data.slice(0, bassCount).reduce((sum, value) => sum + value, 0) / (bassCount * 255) : 0
      const intensity = Math.min(1, average * 0.45 + bass * 0.55)
      const smoothedIntensity = ambientIntensityRef.current += (intensity - ambientIntensityRef.current) * 0.12
      if (ambientRef.current) {
        ambientRef.current.style.setProperty('--audio-pulse', smoothedIntensity.toFixed(3))
        ambientRef.current.style.setProperty('--audio-scale', (1.1 + smoothedIntensity * 0.05).toFixed(3))
        ambientRef.current.style.setProperty('--audio-blur', `${80 - smoothedIntensity * 14}px`)
        ambientRef.current.style.setProperty('--audio-opacity', (0.62 + smoothedIntensity * 0.16).toFixed(3))
        ambientRef.current.style.setProperty('--smoke-opacity', (0.16 + smoothedIntensity * 0.22).toFixed(3))
      }
      const gradient = ctx.createLinearGradient(0, 0, c.width, 0)
      gradient.addColorStop(0, '#00F0FF')
      gradient.addColorStop(1, '#FF4FA3')
      const points = Math.max(128, Math.ceil(c.width / 8))
      const time = Date.now() / 350

      const drawWave = (scale, phase, opacity) => {
        ctx.beginPath()
        ctx.moveTo(0, c.height)

        for (let point = 0; point <= points; point++) {
          const progress = point / points
          const position = progress * c.width
          let energy

          if (data?.length) {
            const sample = Math.min(data.length - 1, progress * (data.length - 1) + phase)
            const lower = Math.floor(sample)
            const upper = Math.min(data.length - 1, lower + 1)
            const blend = sample - lower
            energy = (data[lower] * (1 - blend) + data[upper] * blend) / 255
          } else if (playing) {
            energy = 0.2 + (Math.sin(time + progress * 12 + phase) * 0.5 + 0.5) * 0.3
          } else {
            energy = 0.015
          }

          const envelope = Math.sin(progress * Math.PI)
          const ripple = playing ? Math.sin(time + progress * 22 + phase) * 0.06 : 0
          const amplitude = c.height * Math.max(0.015, 0.06 + energy * 0.62 + ripple) * envelope * scale
          ctx.lineTo(position, c.height - amplitude)
        }

        ctx.lineTo(c.width, c.height)
        ctx.closePath()
        ctx.globalAlpha = opacity
        ctx.fillStyle = gradient
        ctx.shadowBlur = opacity > 0.5 ? 14 : 4
        ctx.shadowColor = '#FF4FA3'
        ctx.fill()
      }

      drawWave(0.68, 5, 0.3)
      drawWave(1, 0, 1)
      ctx.globalAlpha = 1
      ctx.shadowBlur = 0
      raf = requestAnimationFrame(draw)
    }
    draw()
    return () => {
      cancelAnimationFrame(raf)
      resizeObserver.disconnect()
      window.removeEventListener('resize', resize)
    }
  }, [playing])

  return (
    <div
      className="app-shell relative min-h-screen flex flex-col overflow-hidden"
      style={{
        '--accent-color': palette.accent,
        '--accent-secondary': palette.secondary,
        '--accent-tertiary': palette.tertiary,
      }}
    >
      <div
        ref={ambientRef}
        className="ambient-background"
        aria-hidden="true"
      >
        <div
          className="ambient-background__art"
          style={{ backgroundImage: `url("${cover || DEFAULT_COVER}")` }}
        />
        <div className="ambient-smoke ambient-smoke--one" />
        <div className="ambient-smoke ambient-smoke--two" />
        <div className="ambient-smoke ambient-smoke--three" />
        <div className="ambient-background__shade" />
      </div>
      <div className="noise-overlay" aria-hidden="true" />

      <header className="relative z-10 glass glass-chrome flex items-center justify-between px-6 py-3">
        <div className="flex items-center gap-4">
          <h1 className="font-display text-2xl tracking-tight text-white" style={{ textShadow: '2px 2px 0 #000' }}>
            RADIO <span className="font-script text-3xl" style={{ color: '#FF4FA3', textShadow: '0 0 12px #FF4FA3, 0 0 24px #FF8A5B' }}>Sunset</span>
          </h1>
          <span className="flex items-center gap-1.5 text-xs font-bold text-white px-2.5 py-1 rounded-full" style={{ background: 'linear-gradient(90deg,#FF4FA3,#FF8A5B)' }}>
            <span className="live-dot w-2 h-2 rounded-full bg-white inline-block" /> AO VIVO
          </span>
        </div>
        <div className="flex items-center gap-6 text-sm">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full live-dot" style={{ background: '#00F0FF' }} />
            <span className="text-white/80">{listeners.toLocaleString()} ouvintes</span>
          </div>
          {bitrate && <span className="hidden md:inline text-white/50">{bitrate}</span>}
          <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: status === 'online' ? 'rgba(0,240,255,0.2)' : 'rgba(255,79,163,0.2)', color: status === 'online' ? '#00F0FF' : '#FF4FA3' }}>{status === 'online' ? 'Online' : 'Offline'}</span>
        </div>
      </header>

      <main className="relative z-10 flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 p-4 overflow-hidden">
        <section className="glass rounded-2xl p-6 flex flex-col items-center justify-center gap-4 overflow-hidden">
          <div className="relative">
            <div className="absolute inset-0 rounded-2xl blur-2xl opacity-60" style={{ background: `linear-gradient(135deg,${palette.accent},${palette.secondary})` }} />
            <img src={cover} alt="cover" className="album-cover relative rounded-2xl object-cover shadow-2xl" />
          </div>
          <div className="text-center w-full">
            <div className="w-full">
              <h2 className="font-display text-2xl track-title">{track.title}</h2>
            </div>
            <p className="text-white/70 mt-1">{track.artist}</p>
            <span className="inline-block mt-2 text-xs px-3 py-1 rounded-full font-semibold" style={{ background: 'rgba(139,61,255,0.3)', border: '1px solid #8B3DFF', color: '#c4a0ff' }}>
              {track.album || (track.title === 'Metadados indisponíveis' ? 'Ao Vivo · sem metadados' : 'Ao Vivo')}
            </span>
          </div>
        </section>

        <LyricsPanel track={track} refreshToken={lyricsRefreshToken} />
      </main>

      <footer className="relative z-10 glass glass-chrome">
        <div className="flex items-center justify-center gap-6 py-3 px-4">
          <button onClick={() => setMuted(!muted)} className="text-white/70 hover:text-white">
            {muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
          </button>
          <input type="range" min="0" max="1" step="0.01" value={muted ? 0 : volume} onChange={e => { setVolume(+e.target.value); setMuted(false) }} className="w-24 accent-pink-500" />
          <button onClick={() => playing ? pause() : play()} disabled={loading} className="w-14 h-14 rounded-full flex items-center justify-center text-white shadow-lg disabled:opacity-60" style={{ background: 'linear-gradient(135deg,#FF4FA3,#FF8A5B)' }}>
            {loading ? <Loader2 size={24} className="animate-spin" /> : playing ? <Pause size={24} /> : <Play size={24} />}
          </button>
          <button
            onClick={reconnect}
            className="text-white/70 hover:text-white"
            aria-label="Reconectar áudio"
            title="Reconectar áudio"
          >
            <RefreshCw size={20} />
          </button>
          <button
            onClick={() => metadataRefreshRef.current?.()}
            disabled={metadataRefreshing}
            className="text-white/70 hover:text-white disabled:opacity-60"
            aria-label="Atualizar metadados"
            title="Atualizar metadados"
          >
            <RefreshCw size={18} className={metadataRefreshing ? 'animate-spin' : ''} />
          </button>
          <button onClick={() => { navigator.clipboard?.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 2000) }} className="text-white/70 hover:text-white">{copied ? <Check size={20} /> : <Share2 size={20} />}</button>
        </div>
        <canvas ref={canvasRef} className="audio-visualizer" />
        <div className="py-2 text-center text-xs text-white/70">
          <a
            href="https://www.instagram.com/igorppenha/"
            target="_blank"
            rel="noopener noreferrer"
            className="transition-colors hover:text-[#00F0FF]"
          >
            Desenvolvido por igorppenha
          </a>
        </div>
      </footer>
    </div>
  )
}