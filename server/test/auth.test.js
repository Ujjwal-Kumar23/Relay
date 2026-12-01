import { test } from 'node:test'
import { equal, ok } from 'node:assert/strict'
import { once } from 'node:events'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { createAuth } from '../src/services/auth.js'
import { createApp } from '../src/app.js'
import { User } from '../src/models/index.js'

test('registration, login, profile, logout and one-time password recovery', async (context) => {
  const mongo = process.env.TEST_MONGODB_URI ? null : await MongoMemoryServer.create({ binary: { version: '8.0.12' } })
  context.after(async () => {
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
    await mongo?.stop()
  })
  await mongoose.connect(process.env.TEST_MONGODB_URI || mongo.getUri(), { dbName: 'relay_auth_' + Date.now() })
  await User.init()
  let reset
  const auth = createAuth('test-only-secret-that-is-longer-than-32-bytes')
  const app = createApp({ auth, sendReset: async (_email, token) => { reset = token } })
  const server = app.listen(0, '127.0.0.1')
  context.after(() => new Promise((resolve) => server.close(resolve)))
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api/auth'
  const call = (path, method = 'GET', body, token) => fetch(base + path, {
    method, headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
    }, body: body && JSON.stringify(body),
  })
  const credentials = { email: 'relay@example.test', password: 'only-a-test-password' }
  equal((await call('/me')).status, 401)
  const registration = await call('/register', 'POST', { ...credentials, name: 'Alex', role: 'admin' })
  equal(registration.status, 201)
  const first = await registration.json()
  equal(first.user.role, 'user')
  equal(first.user.password, undefined)
  equal((await call('/register', 'POST', { ...credentials, name: 'Alex' })).status, 409)
  equal((await call('/me', 'PATCH', { role: 'admin' }, first.token)).status, 400)
  equal((await call('/me', 'PATCH', { theme: 'dark' }, first.token)).status, 200)
  equal((await call('/logout', 'POST', undefined, first.token)).status, 204)
  equal((await call('/me', 'GET', undefined, first.token)).status, 401)

  const login = await call('/login', 'POST', credentials)
  equal(login.status, 200)
  const second = await login.json()
  equal(second.user.theme, 'dark')
  equal((await call('/forgot', 'POST', { email: credentials.email })).status, 202)
  ok(reset)
  const newPassword = 'only-a-new-test-password'
  equal((await call('/reset', 'POST', { token: reset, password: newPassword })).status, 204)
  equal((await call('/reset', 'POST', { token: reset, password: newPassword })).status, 400)
  equal((await call('/me', 'GET', undefined, second.token)).status, 401)
  equal((await call('/login', 'POST', credentials)).status, 401)
  const verifiedLogin = await call('/login', 'POST', { ...credentials, password: newPassword })
  equal(verifiedLogin.status, 200)
  equal((await verifiedLogin.json()).user.emailVerified, true)
})
