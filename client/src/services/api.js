import axios from 'axios'

export const origin = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
export const api = axios.create({ baseURL: origin + '/api', timeout: 25_000 })
const sessionKey = 'relay.session'
export const getToken = () => sessionStorage.getItem(sessionKey)
export function setToken(token) {
  if (token) sessionStorage.setItem(sessionKey, token)
  else sessionStorage.removeItem(sessionKey)
}
export function errorText(error) {
  if (error.response?.status === 429) return 'Too many requests. Wait a moment and retry.'
  if (error.code === 'ECONNABORTED') return 'The request timed out. Check whether your changes were saved before retrying.'
  if (error.code === 'ERR_NETWORK') return 'Relay is unreachable. Check your connection and try again.'
  return error.response?.data?.error || error.message || 'Something went wrong'
}

api.interceptors.request.use((config) => {
  const token = getToken()
  if (token) config.headers.Authorization = 'Bearer ' + token
  return config
})
