import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import express from 'express'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { createApp } from '../src/app.js'
import { workspaceRoutes } from '../src/routes/index.js'
import { createAuth } from '../src/services/auth.js'
import { createRealtime } from '../src/sockets/index.js'
import { ensureUserNameIndex } from '../src/services/user-names.js'
import * as models from '../src/models/index.js'

export async function fixture(context, { frontend, sendReset, verification } = {}) {
  const mongo = process.env.TEST_MONGODB_URI ? null : await MongoMemoryServer.create({ binary: { version: '8.0.12' } })
  let io, events, server
  context.after(async () => {
    const closing = io?.close()
    // Browsers can hold speculative HTTP connections open until their own cleanup hook.
    server?.closeAllConnections()
    await closing
    await events?.drainPresence()
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
    await mongo?.stop()
  })
  await mongoose.connect(process.env.TEST_MONGODB_URI || mongo.getUri(), { dbName: 'relay_test_' + randomUUID().replaceAll('-', '') })
  await Promise.all(Object.values(models).map((model) => model.init()))
  await ensureUserNameIndex(models.User.collection)
  const auth = createAuth('test-only-secret-that-is-longer-than-32-bytes')
  events = createRealtime({ auth })
  const app = express()
  if (frontend) {
    app.use(express.static(frontend))
    app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => res.sendFile('index.html', { root: frontend }))
  }
  app.use(createApp({ auth, sendReset, verification, profileChanged: events.profileChanged, onSessionRevoked: events.disconnect, workspace: workspaceRoutes(events) }))
  server = app.listen(0, '127.0.0.1')
  io = events.attach(server)
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  function call(path, { method = 'GET', token, body } = {}) {
    const json = body !== undefined && !(body instanceof FormData) && !(body instanceof Blob)
    return fetch(base + '/api' + path, {
      method, headers: {
        ...(json && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: 'Bearer ' + token }),
      }, body: json ? JSON.stringify(body) : body,
    })
  }
  return { events, auth, base, call, io }
}
