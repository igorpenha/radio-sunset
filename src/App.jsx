import { useState, useRef, useEffect, useCallback } from 'react'
import { Play, Pause, Volume2, VolumeX, RefreshCw, Share2, Loader2, Check } from 'lucide-react'
import { radioConfig } from './config/radioConfig.js'
import LyricsPanel from './components/LyricsPanel.jsx'
import { extractAlbumPalette } from './utils/extractAlbumPalette.js'

const { STREAM_URL, STATUS_JSON_URL, POLLING_INTERVAL, DEFAULT_COVER } = radioConfig
const DEFAULT_PALETTE = {
  accent: 'var(--color-sunset-pink)',
  secondary: 'var(--color-neon-blue)',
  tertiary: 'var(--color-electric-violet)',
}
const STATUS_FETCH_TIMEOUT = 8000
const LOCAL_TRACK_TIMEOUT = 3000
const FALLBACK_LOOKUP_INTERVAL = 30_000

function cleanMetadataText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function parseTitle(raw, sourceArtist = '') {
  if (!raw) return { artist: sourceArtist, track: '' }
  const parts = raw.split(' - ')
  if (parts.length >= 2) return { artist: sourceArtist || parts[0].trim(), track: parts.slice(1).join(' - ').trim() }
  return { artist: sourceArtist, track: raw.trim() }
}

function getSourceTitle(source) {
  const artist = cleanMetadataText(source?.artist)
  const isGeneric = value => /^(?:radio sunset|ao vivo|live|radio sunset\s*-\s*(?:ao vivo|live))$/i.test(value)
  const withArtist = value => {
    const title = cleanMetadataText(value)
    if (!title || isGeneric(title) || !artist || title.toLowerCase().startsWith(`${artist.toLowerCase()} -`)) return title
    return `${artist} - ${title}`
  }
  const candidates = [
    withArtist(source?.title),
    withArtist(source?.yp_currently_playing),
    withArtist(source?.song),
    withArtist(source?.track),
    withArtist(source?.['icy-title']),
    cleanMetadataText(source?.['icy-description']),
    cleanMetadataText(source?.['icy-name']),
  ]

  return candidates.find(value => value && !isGeneric(value)) || ''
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
  const [track, setTrack] = useState({ title: 'Ao Vivo', artist: 'Radio Sunset', album: '', hasMetadata: false })
  const [marqueeDistance, setMarqueeDistance] = useState(0)
  const [cover, setCover] = useState(DEFAULT_COVER)
  const [palette, setPalette] = useState(DEFAULT_PALETTE)
  const [status, setStatus] = useState('offline')
  const [copied, setCopied] = useState(false)
  const [metadataRefreshing, setMetadataRefreshing] = useState(false)
  const [lyricsRefreshToken, setLyricsRefreshToken] = useState(0)
  const trackTitleRef = useRef(null)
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
    const titleElement = trackTitleRef.current
    const titleText = titleElement?.firstElementChild
    if (!titleElement || !titleText) return

    const updateMarqueeDistance = () => {
      const nextDistance = Math.max(0, Math.ceil(titleText.scrollWidth - titleElement.clientWidth))
      setMarqueeDistance(current => current === nextDistance ? current : nextDistance)
    }

    const resizeObserver = new ResizeObserver(updateMarqueeDistance)
    resizeObserver.observe(titleElement)
    updateMarqueeDistance()

    return () => resizeObserver.disconnect()
  }, [track.title])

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
    let retryTimer = null

    const poll = async (force = false, retry = false) => {
      if (polling && !force) return
      if (polling) activeController?.abort()

      polling = true
      const requestId = ++metadataRequestIdRef.current
      const controller = new AbortController()
      activeController = controller
      let statusTimedOut = false
      let statusRequestFailed = false
      const timeoutId = window.setTimeout(() => {
        statusTimedOut = true
        controller.abort()
      }, STATUS_FETCH_TIMEOUT)
      if (force && !retry) setMetadataRefreshing(true)
      try {
        let data = null
        try {
          const res = await fetch(STATUS_JSON_URL, { signal: controller.signal, cache: 'no-store' })
          if (!res.ok) throw new Error(`Radio metadata request failed: HTTP ${res.status}`)
          data = await res.json()
          if (retryTimer !== null) {
            window.clearTimeout(retryTimer)
            retryTimer = null
          }
        } catch (error) {
          if (!active || requestId !== metadataRequestIdRef.current) return
          statusRequestFailed = true
          if (error.name !== 'AbortError' || statusTimedOut) {
            console.warn(
              '[radio] Icecast metadata request failed; trying local track fallback.',
              statusTimedOut ? new Error('Icecast metadata request timed out.') : error,
            )
          }
        }

        window.clearTimeout(timeoutId)
        if (!active || requestId !== metadataRequestIdRef.current) return

        const rawSource = data?.icestats?.source ?? null
        let src = rawSource
        if (Array.isArray(src)) {
          src = src.find(source => {
            const listenurl = cleanMetadataText(source?.listenurl).toLowerCase()
            return listenurl.includes('/stream') || listenurl.includes('/live')
          }) || src.find(Boolean) || null
        }

        if (src) {
          if (src.listeners !== undefined) setListeners(src.listeners)
          setBitrate(src.bitrate ? src.bitrate + 'kbps ' + (src.server_type || '').toUpperCase() : '')
        } else {
          setListeners(0)
          setBitrate('')
        }

        const rawTitle = getSourceTitle(src)
        let finalRawTitle = rawTitle
        if (!finalRawTitle) {
          const fallbackController = new AbortController()
          let fallbackTimedOut = false
          const fallbackTimeoutId = window.setTimeout(() => {
            fallbackTimedOut = true
            fallbackController.abort()
          }, LOCAL_TRACK_TIMEOUT)
          try {
            const txtRes = await fetch('/tocando.txt', {
              cache: 'no-store',
              signal: fallbackController.signal,
            })
            if (!txtRes.ok) throw new Error(`Local track metadata request failed: HTTP ${txtRes.status}`)
            const text = await txtRes.text()
            finalRawTitle = text.replace(/^\uFEFF/, '').trim()
          } catch (error) {
            if (active && requestId === metadataRequestIdRef.current && (error.name !== 'AbortError' || fallbackTimedOut)) {
              console.warn(
                '[radio] Local track fallback failed.',
                fallbackTimedOut ? new Error('Local track metadata request timed out.') : error,
              )
            }
          } finally {
            window.clearTimeout(fallbackTimeoutId)
          }
        }
        if (!active || requestId !== metadataRequestIdRef.current) return

        const { artist: parsedArtist, track: parsedTitle } = parseTitle(finalRawTitle)
        const canUseCatalogArtist = Boolean(finalRawTitle && !parsedArtist)
        const metadata = {
          title: parsedTitle || 'Ao Vivo',
          artist: parsedArtist || 'Radio Sunset',
          album: '',
          hasMetadata: Boolean(finalRawTitle),
        }
        const metadataIdentity = `${metadata.artist}|${metadata.title}|${metadata.album}`
        const fallbackWindow = finalRawTitle ? '' : Math.floor(Date.now() / FALLBACK_LOOKUP_INTERVAL)
        const metadataKey = `${metadataIdentity}|${fallbackWindow}`
        const metadataChanged = metadataKey !== lastTitleRef.current
        const trackChanged = metadataIdentity !== lastMetadataIdentityRef.current
        const shouldRefreshTrack = metadataChanged || (force && !retry)

        if (!finalRawTitle && metadataChanged) {
          console.info('Icecast track metadata is missing; showing the live fallback.')
        }

        if (shouldRefreshTrack) {
          lastTitleRef.current = metadataKey
          lastMetadataIdentityRef.current = metadataIdentity
          setTrack(metadata)
          if (trackChanged) setCover(DEFAULT_COVER)
          if (!finalRawTitle && 'mediaSession' in navigator) navigator.mediaSession.metadata = null
          if ((force && !retry) || (!finalRawTitle && metadataChanged)) {
            setLyricsRefreshToken(value => value + 1)
          }
          if (finalRawTitle) {
            const result = await fetchTrackInfo(finalRawTitle)
            if (!active || requestId !== metadataRequestIdRef.current || lastTitleRef.current !== metadataKey) return
            if (result) {
              const resolved = {
                ...metadata,
                artist: canUseCatalogArtist ? result.artist || metadata.artist : metadata.artist,
                album: result.album,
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
        }
      } catch (error) {
        if (active && error.name !== 'AbortError' && requestId === metadataRequestIdRef.current) {
          console.warn('[radio] Icecast metadata poll failed; playback status unchanged.', error)
        }
      } finally {
        window.clearTimeout(timeoutId)
        if (activeController === controller) {
          activeController = null
          polling = false
          if (force && !retry) setMetadataRefreshing(false)
        }
        if (statusRequestFailed && !force && active && requestId === metadataRequestIdRef.current && retryTimer === null) {
          retryTimer = window.setTimeout(() => {
            retryTimer = null
            if (active) poll(true, true)
          }, 2000)
        }
      }
    }
    metadataRefreshRef.current = () => poll(true)
    poll(); timer = setInterval(poll, POLLING_INTERVAL)
    return () => {
      active = false
      clearInterval(timer)
      if (retryTimer !== null) window.clearTimeout(retryTimer)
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
    const themeColors = getComputedStyle(c)
    const waveStartColor = themeColors.getPropertyValue('--color-neon-cyan').trim() || '#00FFFF'
    const waveEndColor = themeColors.getPropertyValue('--color-magenta').trim() || '#FF00FF'
    const waveGlowColor = themeColors.getPropertyValue('--color-sunset-pink').trim() || '#FF4FA3'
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
      gradient.addColorStop(0, waveStartColor)
      gradient.addColorStop(1, waveEndColor)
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
        ctx.shadowColor = waveGlowColor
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
      <div className="space-grid" aria-hidden="true" />
      <div className="scanlines" aria-hidden="true" />

      <header className="radio-header relative z-10 glass glass-chrome flex items-center justify-between px-6 py-3">
        <div className="radio-brand flex items-center gap-4">
          <span className="radio-brand__mark" aria-hidden="true" />
          <h1 className="radio-brand__title font-display text-2xl tracking-tight text-white glitch-text" data-text="RADIO SUNSET" aria-label="Radio Sunset">
            RADIO SUNSET
          </h1>
          <span className="live-badge flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full">
            <span className="live-badge__dot live-dot w-2 h-2 rounded-full inline-block" aria-hidden="true" /> AO VIVO
          </span>
        </div>
        <div className="radio-stats flex items-center gap-6 text-sm">
          <div className="stat-chip flex items-center gap-2">
            <span className="stat-chip__dot w-2 h-2 rounded-full live-dot" aria-hidden="true" />
            <span>{listeners.toLocaleString()} ouvintes</span>
          </div>
          {bitrate && <span className="stat-chip hidden md:inline-flex">{bitrate}</span>}
          <span className={`status-chip status-chip--${status} text-xs px-2 py-0.5 rounded-full`} role="status">
            {status === 'online' ? 'Online' : 'Offline'}
          </span>
        </div>
      </header>

      <main className="radio-main relative z-10 flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 p-4 overflow-hidden">
        <section className="track-card glass rounded-2xl p-6 flex flex-col items-center justify-center gap-4 overflow-hidden">
          <div className="album-art-frame">
            <div className="album-art-frame__glow" style={{ background: `linear-gradient(135deg,${palette.accent},${palette.secondary})` }} />
            <img
              src={cover}
              alt={track.hasMetadata ? `Capa de ${track.title} por ${track.artist}` : 'Capa padrão da Radio Sunset'}
              className="album-cover relative rounded-2xl object-cover shadow-2xl"
            />
            <span className="album-art-frame__ring" aria-hidden="true" />
          </div>
          <div className="track-info text-center w-full">
            <h2
              ref={trackTitleRef}
              className={`track-title font-display text-2xl${marqueeDistance ? ' track-title--overflow' : ''}`}
              style={{ '--marquee-offset': `-${marqueeDistance}px` }}
              title={track.title}
            >
              <span className="track-title__text">{track.title}</span>
            </h2>
            <p className="track-artist text-white/70 mt-1">{track.artist}</p>
            <span className="track-album-chip inline-block mt-2 text-xs px-3 py-1 rounded-full font-semibold">
              {track.album || (track.title === 'Metadados indisponíveis' ? 'Ao Vivo · sem metadados' : 'Ao Vivo')}
            </span>
          </div>
        </section>

        <LyricsPanel track={track} refreshToken={lyricsRefreshToken} />
      </main>

      <footer className="radio-footer relative z-10 glass glass-chrome">
        <div className="radio-controls flex items-center justify-center gap-6 py-3 px-4">
          <button
            onClick={() => setMuted(!muted)}
            className="control-button text-white/70 hover:text-white"
            aria-label={muted ? 'Ativar som' : 'Silenciar'}
            title={muted ? 'Ativar som' : 'Silenciar'}
          >
            {muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
          </button>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={muted ? 0 : volume}
            onChange={e => { setVolume(+e.target.value); setMuted(false) }}
            className="volume-control w-24"
            aria-label="Volume"
          />
          <button
            onClick={() => playing ? pause() : play()}
            disabled={loading}
            className="control-button play-button w-14 h-14 rounded-full flex items-center justify-center text-white shadow-lg disabled:opacity-60"
            aria-label={loading ? 'Carregando áudio' : playing ? 'Pausar rádio' : 'Tocar rádio'}
            title={loading ? 'Carregando áudio' : playing ? 'Pausar rádio' : 'Tocar rádio'}
          >
            {loading ? <Loader2 size={24} className="animate-spin" /> : playing ? <Pause size={24} /> : <Play size={24} />}
          </button>
          <button
            onClick={reconnect}
            className="control-button text-white/70 hover:text-white"
            aria-label="Reconectar áudio"
            title="Reconectar áudio"
          >
            <RefreshCw size={20} />
          </button>
          <button
            onClick={() => metadataRefreshRef.current?.()}
            disabled={metadataRefreshing}
            className="control-button text-white/70 hover:text-white disabled:opacity-60"
            aria-label="Atualizar metadados"
            title="Atualizar metadados"
          >
            <RefreshCw size={18} className={metadataRefreshing ? 'animate-spin' : ''} />
          </button>
          <button
            onClick={() => { navigator.clipboard?.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 2000) }}
            className="control-button text-white/70 hover:text-white"
            aria-label={copied ? 'Link copiado' : 'Compartilhar rádio'}
            title={copied ? 'Link copiado' : 'Compartilhar rádio'}
          >
            {copied ? <Check size={20} /> : <Share2 size={20} />}
          </button>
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