import { Music2 } from 'lucide-react'
import { useLyrics } from '../hooks/useLyrics.js'

export default function LyricsPanel({ track, refreshToken }) {
  const { text, status } = useLyrics(track.hasMetadata ? track : null, refreshToken)

  return (
    <section
      className="lyrics-panel glass rounded-2xl flex flex-1 min-h-0 flex-col overflow-hidden relative"
      aria-label="Letras da faixa"
    >
      <header className="lyrics-header flex items-center justify-between px-5 py-4 border-b border-white/10">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold tracking-wide">
            <Music2 size={16} className="text-cyan-300" />
            <h3>Letras</h3>
          </div>
          <p className="text-xs text-white/55 mt-1 truncate">{track.title} · {track.artist}</p>
        </div>
      </header>

      <div className="lyrics-scroll flex-1 overflow-y-auto overscroll-contain px-5 py-6" aria-live="polite">
        {status === 'loading' ? (
          <p className="lyrics-message">Buscando as letras...</p>
        ) : !text ? (
          <div className="lyrics-message">
            <Music2 size={28} className="mx-auto mb-3 text-pink-300/70" />
            <p>Letras indisponíveis para esta faixa</p>
          </div>
        ) : (
          <p className="lyrics-text">{text}</p>
        )}
      </div>
    </section>
  )
}
