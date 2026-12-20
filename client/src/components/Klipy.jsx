import { reduceMotion } from '../services/devicePreferences.js'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useDismissibleMenu } from '../hooks/useDismissibleMenu.js'
import { klipyRequest, resolveKlipyGif } from '../services/klipy.js'
import './Klipy.css'

const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
const prefersStill = reduceMotion
function subscribeMotion(update) {
  motion.addEventListener('change', update)
  window.addEventListener('relay-motion', update)
  return () => {
    motion.removeEventListener('change', update)
    window.removeEventListener('relay-motion', update)
  }
}

function Creator({ gif }) {
  const creator = gif?.username || gif?.source
  if (!creator) return null
  return gif.itemurl?.startsWith('https://klipy.com/')
    ? <a className="klipy-creator" href={gif.itemurl} target="_blank" rel="noreferrer">{creator}</a>
    : <span className="klipy-creator">{creator}</span>
}

function Credit({ gif }) {
  return <div className="klipy-credit">
    <Creator gif={gif} />
    <a href="https://klipy.com/" target="_blank" rel="noreferrer">Powered by KLIPY</a>
  </div>
}

function GifImage({ gif, preview = false }) {
  const still = useSyncExternalStore(subscribeMotion, prefersStill)
  const media = gif.media_formats || {}
  const rendition = still ? media.preview : preview ? media.nanogif || media.tinygif : media.tinygif || media.gif
  const source = rendition?.url
  const [failed, setFailed] = useState(null)
  const label = gif.content_description || gif.title || 'GIF'
  return !source || source === failed ? <span className="klipy-image-fallback">{label}</span> :
    <img className="klipy-image" src={source} alt={label} loading="lazy" decoding="async"
      referrerPolicy="no-referrer" onError={() => setFailed(source)} />
}

export function KlipyPicker({ trigger, dismiss, send, sending }) {
  const panel = useRef(null)
  const input = useRef(null)
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState({})
  const [pos, setPos] = useState('')
  const term = query
  const loading = result.pos !== pos || result.term !== term || result.attempt !== attempt
  useDismissibleMenu({ open: true, trigger, panel, dismiss })
  useEffect(() => { input.current?.focus({ preventScroll: true }) }, [])

  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])
        const { results, next } = await klipyRequest(term.trim() ? 'search' : 'featured',
          { ...(term && { q: term }), ...(pos && { pos }) }, signal)
        if (!controller.signal.aborted) setResult(previous => ({
          term, attempt, pos, next: results.length ? next : null, gifs: pos ? [...previous.gifs, ...results] : results,
        }))
      } catch (error) {
        if (!controller.signal.aborted) setResult(previous => ({ ...previous, term, pos, attempt, error: error.message }))
      }
    }, term.trim() && !pos ? 400 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [term, attempt, pos])

  return <section className="klipy-picker" ref={panel} role="dialog" aria-label="GIF picker">
    <input ref={input} type="search" aria-label="Search KLIPY" placeholder="Search KLIPY" value={query} maxLength={50}
      onChange={(event) => {
        setPos('')
        setResult({})
        setQuery(event.target.value)
      }} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} />
    <div className="klipy-results" aria-busy={loading}>
      {!term.trim() && <strong>Trending GIFs</strong>}
      {result.gifs?.length ? <div className="klipy-grid">{result.gifs.map((gif, index) => <div key={index + '-' + gif.id}>
          <button type="button" disabled={sending} onClick={() => send(String(gif.id), term)}><GifImage gif={gif} preview /></button>
          <Creator gif={gif} />
        </div>)}</div> :
        !loading && !result.error && <p role="status">No GIFs found.</p>}
      {loading ? <p role="status">Loading GIFs...</p> : result.error &&
        <div><p role="status">{result.error}</p><button type="button" onClick={() => setAttempt(attempt + 1)}>Retry</button></div>}
      {!loading && !result.error && Boolean(result.next) && result.next !== '0' && result.next !== pos &&
        <button type="button" onClick={() => setPos(result.next)}>Load more GIFs</button>}
    </div>
    <Credit />
  </section>
}

export function KlipyMessage({ id, enabled }) {
  const root = useRef(null)
  const [visible, setVisible] = useState(false)
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true)
        observer.disconnect()
      }
    }, { rootMargin: '96px' })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible || !enabled) return
    let active = true
    resolveKlipyGif(id).then((gif) => {
      if (active) setResult({ gif })
    }, (error) => {
      if (active) setResult({ error: error.message })
    })
    return () => { active = false }
  }, [visible, enabled, id, attempt])

  return <figure ref={root} className="klipy-message">
    {result?.gif ? <GifImage gif={result.gif} /> : result?.error ?
      <div><span role="status">{result.error}</span><button type="button" onClick={() => { setResult(null); setAttempt(attempt + 1) }}>Retry GIF</button></div> :
      <span>{result ? 'GIF unavailable' : enabled ? 'Loading GIF…' : 'GIF'}</span>}
    <figcaption><Credit gif={result?.gif} /></figcaption>
  </figure>
}
