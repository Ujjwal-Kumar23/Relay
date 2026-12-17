const key = import.meta.env.VITE_KLIPY_API_KEY

function validGif(gif) {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(gif?.id || '') &&
    (!gif.type || gif.type === 'gif') && !gif.ad && !gif.is_ad && !gif.sponsored && !gif.flags?.includes('ad') &&
    ['gif', 'tinygif', 'nanogif', 'preview'].every(name => {
      const url = gif.media_formats?.[name]?.url
      return !url || url.startsWith('https://static.klipy.com/')
    }) && (gif.media_formats?.tinygif || gif.media_formats?.gif)
}

export async function klipyRequest(endpoint, params, signal) {
  const share = endpoint === 'registershare'
  const options = share ? {} : endpoint === 'posts' ? { contentfilter: 'high' } :
    { contentfilter: 'high', limit: 24, media_filter: 'nanogif,tinygif,preview' }
  const url = new URL('https://api.klipy.com/v2/' + endpoint)
  url.search = new URLSearchParams({ ...options, ...params, key })
  const response = await fetch(url, { signal, cache: 'no-store', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (response.status === 429) throw new Error('GIF request limit reached. Try again later.')
  if (!response.ok) throw new Error('KLIPY is unavailable. Try again later.')
  if (share) return
  const data = await response.json()
  if (!Array.isArray(data.results) || !data.results.every(validGif)) throw new Error('Unsupported KLIPY results.')
  return data
}

let pending = []

export function resolveKlipyGif(id) {
  return new Promise((resolve, reject) => {
    if (!pending.length) setTimeout(resolvePending, 45)
    pending.push({ id, resolve, reject })
  })
}

async function resolvePending() {
  const batch = pending
  pending = []
  const ids = [...new Set(batch.map((item) => item.id))]
  for (let start = 0; start < ids.length; start += 20) {
    const chunk = ids.slice(start, start + 20)
    const requests = batch.filter((item) => chunk.includes(item.id))
    try {
      const { results } = await klipyRequest('posts', { ids: chunk.join(',') }, AbortSignal.timeout(12_000))
      const gifs = new Map(results.map((gif) => [String(gif.id), gif]))
      for (const item of requests) item.resolve(gifs.get(item.id))
    } catch (error) {
      for (const item of requests) item.reject(error)
    }
  }
}

export function registerKlipyShare(id, query) {
  return klipyRequest('registershare', { id, ...(query && { q: query }) }, AbortSignal.timeout(10_000))
}
