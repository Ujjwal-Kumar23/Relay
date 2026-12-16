import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { authRoutes } from './routes/auth.js'
import { errorHandler } from './middleware/http.js'

export function createApp({ clientOrigin, auth, sendReset, verification, workspace, trustProxy, onSessionRevoked, profileChanged, readiness } = {}) {
  const app = express()
  app.disable('x-powered-by')
  if (trustProxy) app.set('trust proxy', trustProxy)
  app.use(helmet())
  if (clientOrigin) app.use(cors({ origin: clientOrigin }))
  app.use(express.json({ limit: '128kb' }))

  app.get('/api/health', (_request, response) => {
    response.set('Cache-Control', 'no-store').json({ status: 'ok' })
  })

  app.get('/api/ready', async (_request, response) => {
    response.set('Cache-Control', 'no-store')
    const ready = readiness ? await readiness().catch(() => false) : true
    response.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'unavailable' })
  })

  if (auth) {
    app.use('/api', (_request, response, next) => {
      response.set('Cache-Control', 'no-store')
      next()
    })
    app.use('/api', rateLimit({ windowMs: 60_000, limit: 900, keyGenerator: (req) => ipKeyGenerator(req.ip ?? req.socket.remoteAddress ?? 'unknown'), standardHeaders: 'draft-8',
      legacyHeaders: false, message: { error: 'Too many requests. Try again shortly.' } }))
    app.use('/api/auth', authRoutes(auth, sendReset, onSessionRevoked, verification, profileChanged))
    if (workspace) app.use('/api', auth.required, rateLimit({
      windowMs: 60_000, limit: 300, keyGenerator: (req) => req.user.id, standardHeaders: 'draft-8',
      legacyHeaders: false, message: { error: 'Too many workspace requests. Try again shortly.' },
    }), workspace)
  }
  app.use((_request, response) => {
    response.status(404).json({ error: 'Route not found' })
  })
  app.use(errorHandler)
  return app
}
