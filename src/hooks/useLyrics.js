import { useEffect, useState } from 'react'

function cleanSyncedLyrics(lyrics) {
  return lyrics
    .split(/\r?\n/)
    .map(line => line.replace(/\[\d{1,}:\d{2}(?:[.,]\d+)?\]/g, '').trim())
    .filter(Boolean)
    .join('\n')
}

export function useLyrics(track) {
  const [loadedLyrics, setLoadedLyrics] = useState(null)
  const title = track.title?.trim()
  const artist = track.artist?.trim()
  const lookupKey = `${artist || ''}|${title || ''}`
  const unavailableTrack = !title || !artist || title === 'Ao Vivo' || title === 'Metadados indisponíveis'

  useEffect(() => {
    const controller = new AbortController()

    if (unavailableTrack) return () => controller.abort()

    const params = new URLSearchParams({ artist, track_name: title })
    fetch(`https://lrclib.net/api/search?${params}`, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(`LRCLIB request failed: ${response.status}`)
        return response.json()
      })
      .then(results => {
        if (!Array.isArray(results)) throw new Error('LRCLIB returned an invalid response')

        const plainMatch = results.find(item => typeof item.plainLyrics === 'string' && item.plainLyrics.trim())
        if (plainMatch) {
          setLoadedLyrics({ key: lookupKey, text: plainMatch.plainLyrics.trim(), status: 'ready' })
          return
        }

        const syncedMatch = results.find(item => typeof item.syncedLyrics === 'string' && cleanSyncedLyrics(item.syncedLyrics))
        if (syncedMatch) {
          setLoadedLyrics({ key: lookupKey, text: cleanSyncedLyrics(syncedMatch.syncedLyrics), status: 'ready' })
          return
        }

        setLoadedLyrics({ key: lookupKey, text: '', status: 'unavailable' })
      })
      .catch(error => {
        if (error.name === 'AbortError') return
        console.error('Unable to load lyrics:', error)
        setLoadedLyrics({ key: lookupKey, text: '', status: 'unavailable' })
      })

    return () => controller.abort()
  }, [lookupKey, title, artist, unavailableTrack])

  const lyrics = unavailableTrack
    ? { text: '', status: 'unavailable' }
    : loadedLyrics?.key === lookupKey
      ? loadedLyrics
      : { text: '', status: 'loading' }

  return lyrics
}
