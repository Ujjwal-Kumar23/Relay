import { useEvent } from '../context/realtime.jsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errorText } from '../services/api.js'

export function useLoad(path) {
  const [result, setResult] = useState({})
  const [version, setVersion] = useState(0)
  const timer = useRef(null)
  const reload = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = null
    setVersion((value) => value + 1)
  }, [])
  const scheduleReload = useCallback(() => {
    if (timer.current === null) timer.current = setTimeout(reload, 150)
  }, [reload])
  useEffect(() => () => {
    clearTimeout(timer.current)
    timer.current = null
  }, [path])

  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    api.get(path, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setResult({ path, version, data }) })
      .catch((error) => {
        if (!controller.signal.aborted) setResult((previous) => ({ path, version, error: errorText(error), data: previous.path === path ? previous.data : undefined }))
      })
    return () => controller.abort()
  }, [path, version])

  useEffect(() => {
    if (!path || !result.error) return
    window.addEventListener('online', reload)
    return () => window.removeEventListener('online', reload)
  }, [path, result.error, reload])

  const refreshRetainedData = () => {
    if (path && /^\/(retention|conversations|files|activity|search|meetings)(?:\/|\?|$)/.test(path)) reload()
  }
  useEvent('retention', refreshRetainedData)
  useEvent('connect', refreshRetainedData)
  useEvent('conversation', (event) => {
    if (path && /^\/(files|search)(?:\?|$)/.test(path) && (event.removed || event.clearedAt)) reload()
  })

  return { ...(result.path === path && result), loading: Boolean(path && (result.path !== path || result.version !== version)), reload, scheduleReload }
}
