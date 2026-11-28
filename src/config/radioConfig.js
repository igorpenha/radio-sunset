function resolveEndpointUrl(value, fallback) {
  const url = value || fallback
  if (!import.meta.env.DEV) return url

  const parsedUrl = new URL(url)
  if (parsedUrl.hostname !== 'localhost' && parsedUrl.hostname !== '127.0.0.1') return url

  return `${parsedUrl.pathname}${parsedUrl.search}${parsedUrl.hash}`
}

export const radioConfig = {
  STREAM_URL: resolveEndpointUrl(
    import.meta.env.VITE_STREAM_URL,
    'https://smoking-select-liberty-redhead.trycloudflare.com/stream.mp3',
  ),
  STATUS_JSON_URL: resolveEndpointUrl(
    import.meta.env.VITE_STATUS_JSON_URL,
    'https://smoking-select-liberty-redhead.trycloudflare.com/status-json.xsl',
  ),
  POLLING_INTERVAL: 3000,
  DEFAULT_COVER: 'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=600&q=80',
}
