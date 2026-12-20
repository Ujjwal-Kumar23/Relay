import axios from 'axios'
import { origin } from './api.js'

// Probe without Relay's bearer-token interceptor. Only this read-only request
// may be repeated. A failed login response can still mean a session was created.
export async function waitForRelay(signal) {
  const deadline = Date.now() + 75_000
  let delay = 1000
  while (!signal.aborted && Date.now() < deadline) {
    if (!navigator.onLine) throw new Error('You appear to be offline. Reconnect and try again.')
    try {
      const { data } = await axios.get(origin + '/api/ready', {
        signal, timeout: Math.max(1, Math.min(30_000, deadline - Date.now())),
      })
      if (data?.status === 'ready') return
    } catch (error) {
      if (signal.aborted) throw error
      const status = error.response?.status
      if (status && status !== 408 && status < 500) throw error
    }
    const remaining = deadline - Date.now()
    if (remaining <= delay) break
    await new Promise(resolve => {
      const timer = setTimeout(done, delay)
      function done() {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        resolve()
      }
      signal.addEventListener('abort', done, { once: true })
    })
    delay = Math.min(delay * 2, 8000)
  }
  throw new Error('Relay is taking longer than expected to start. Please try again in a moment.')
}
