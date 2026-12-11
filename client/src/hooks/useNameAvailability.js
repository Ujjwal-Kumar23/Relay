import { useEffect, useState } from 'react'
import { normalizeUserName, userNameKey } from '../../../shared/user-name.mjs'
import { api } from '../services/api.js'

export function useNameAvailability(name, endpoint) {
  const normalized = normalizeUserName(name)
  const key = userNameKey(name)
  const [result, setResult] = useState(null)

  useEffect(() => {
    if (!endpoint || !key) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get(endpoint, { params: { name: normalized }, signal: controller.signal, timeout: 8_000 })
        const status = typeof data?.available !== 'boolean' ? 'error' : data.available ? 'available' : 'taken'
        if (!controller.signal.aborted) setResult({ key, status })
      } catch {
        if (!controller.signal.aborted) setResult({ key, status: 'error' })
      }
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [endpoint, key, normalized])

  const status = !endpoint || !key ? null : result?.key === key ? result.status : 'checking'
  return {
    status,
    markTaken: (submittedName) => setResult((current) => current?.key === userNameKey(submittedName)
      ? { ...current, status: 'taken' } : current),
  }
}
