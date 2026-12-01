import { once } from 'node:events'
import { deepEqual, equal } from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.js'

test('HTTP health and unknown routes return JSON with the expected status', async (context) => {
  const clientOrigin = 'http://localhost:5173'
  const server = createApp({ clientOrigin }).listen(0, '127.0.0.1')
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve())
  }))
  await once(server, 'listening')

  const base = 'http://127.0.0.1:' + server.address().port
  const health = await fetch(base + '/api/health', { headers: { Origin: clientOrigin } })
  equal(health.status, 200)
  equal(health.headers.get('access-control-allow-origin'), clientOrigin)
  equal(health.headers.get('cache-control'), 'no-store')
  deepEqual(await health.json(), { status: 'ok' })

  const missing = await fetch(base + '/api/missing')
  equal(missing.status, 404)
  deepEqual(await missing.json(), { error: 'Route not found' })
})
