function toHex({ r, g, b }) {
  return `#${[r, g, b].map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')}`
}

function blendWith(color, target, amount) {
  return {
    r: color.r + (target.r - color.r) * amount,
    g: color.g + (target.g - color.g) * amount,
    b: color.b + (target.b - color.b) * amount,
  }
}

export async function extractAlbumPalette(url) {
  const image = new Image()
  image.crossOrigin = 'anonymous'

  await new Promise((resolve, reject) => {
    image.onload = resolve
    image.onerror = () => reject(new Error(`Unable to load album cover: ${url}`))
    image.src = url
  })

  const canvas = document.createElement('canvas')
  canvas.width = 32
  canvas.height = 32
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Unable to create a canvas context for album colors')

  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
  const colors = new Map()
  const allColors = new Map()

  for (let i = 0; i < pixels.length; i += 16) {
    const r = pixels[i]
    const g = pixels[i + 1]
    const b = pixels[i + 2]
    const alpha = pixels[i + 3]
    if (alpha < 128) continue

    const key = `${r >> 4}:${g >> 4}:${b >> 4}`
    for (const histogram of [allColors, ...(Math.max(r, g, b) > 14 && Math.min(r, g, b) < 248 ? [colors] : [])]) {
      const sample = histogram.get(key) || { count: 0, r: 0, g: 0, b: 0 }
      sample.count += 1
      sample.r += r
      sample.g += g
      sample.b += b
      histogram.set(key, sample)
    }
  }

  const ranked = [...(colors.size ? colors : allColors).values()]
    .sort((a, b) => b.count - a.count)
    .map(sample => ({
      r: sample.r / sample.count,
      g: sample.g / sample.count,
      b: sample.b / sample.count,
    }))

  if (!ranked.length) throw new Error('No visible colors found in album cover')

  const accent = ranked[0]
  const distinct = ranked.filter(color => {
    const distance = (color.r - accent.r) ** 2 + (color.g - accent.g) ** 2 + (color.b - accent.b) ** 2
    return distance > 45 ** 2
  })
  const secondary = distinct[0] || blendWith(accent, { r: 255, g: 255, b: 255 }, 0.22)
  const tertiary = distinct[1] || blendWith(accent, { r: 0, g: 0, b: 0 }, 0.22)

  return {
    accent: toHex(accent),
    secondary: toHex(secondary),
    tertiary: toHex(tertiary),
  }
}
