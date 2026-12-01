import { createHmac } from 'node:crypto'

export function createIceConfig({ staticServers, turnUrls, turnSecret, now = Date.now } = {}) {
  let servers = [{ urls: 'stun:stun.l.google.com:19302' }]
  if (staticServers) {
    try {
      servers = JSON.parse(staticServers)
    } catch {
      throw new Error('ICE_SERVERS_JSON must be valid JSON')
    }
  }
  if (!Array.isArray(servers) || servers.some((server) => !server || !validUrls(server.urls, /^(stun|stuns|turn|turns):\S+$/))) {
    throw new Error('ICE_SERVERS_JSON must contain valid ICE server URLs')
  }
  if (Boolean(turnUrls) !== Boolean(turnSecret)) throw new Error('Configure both TURN_URLS and TURN_SHARED_SECRET')
  const relay = turnUrls?.split(',').map((url) => url.trim())
  if (relay && (!validUrls(relay, /^turns?:\S+$/) || Buffer.byteLength(turnSecret) < 32)) {
    throw new Error('TURN requires valid relay URLs and a shared secret of at least 32 bytes')
  }
  return (userId) => {
    if (!relay) return servers
    const username = Math.floor(now() / 1000 + 3600) + ':' + userId
    const credential = createHmac('sha1', turnSecret).update(username).digest('base64')
    return [...servers, { urls: relay, username, credential }]
  }
}

function validUrls(value, pattern) {
  const urls = Array.isArray(value) ? value : [value]
  return urls.length > 0 && urls.every((url) => typeof url === 'string' && pattern.test(url))
}
