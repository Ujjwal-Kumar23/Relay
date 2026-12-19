import { detectImage } from '../services/images.js'
import { Router, raw } from 'express'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { Session, User } from '../models/index.js'
import { HttpError, id, parse } from '../middleware/http.js'
import { comparePassword, digest, hashPassword, publicUser, resetToken } from '../services/auth.js'
import { nameTaken, normalizeUserName, userNameKey } from '../../../shared/user-name.mjs'

const email = z.email().max(254).transform((value) => value.toLowerCase())
const password = z.string().min(10).max(72).refine((value) => Buffer.byteLength(value) <= 72, 'Password exceeds 72 bytes')
const credentials = z.object({ email, password })
const nameInput = z.string().max(4096).transform(normalizeUserName).pipe(z.string().min(1).max(80))
const duration = z.enum(['hour', 'four', 'today', 'week', 'never'])
function deadline(value, offset = 0) {
  if (!value || value === 'never') return null
  if (value === 'hour' || value === 'four') return new Date(Date.now() + (value === 'hour' ? 1 : 4) * 3600000)
  const local = new Date(Date.now() - offset * 60000)
  local.setUTCHours(0, 0, 0, 0)
  local.setUTCDate(local.getUTCDate() + (value === 'today' ? 1 : 7 - ((local.getUTCDay() + 6) % 7)))
  return new Date(local.getTime() + offset * 60000)
}
const profile = z.object({
  name: z.string().max(4096).optional(), status: z.enum(['Available', 'Busy', 'Away', 'Do Not Disturb', 'Be right back', 'Appear offline']).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(), notifications: z.boolean().optional(), emailNotifications: z.boolean().optional(),
  statusMessage: z.string().trim().max(120).optional(), onboarded: z.literal(true).optional(),
  statusDuration: duration.optional(), statusMessageDuration: duration.or(z.literal('keep')).optional(),
  workLocation: z.enum(['', 'Office', 'Remote', 'Other location']).optional(),
  workLocationDuration: z.enum(['today', 'week', 'never']).optional(),
  offset: z.number().int().min(-840).max(720).optional(),
  sound: z.enum(['off', 'soft', 'chime']).optional(),
}).strict()

async function nameAvailable(name, except = undefined) {
  return !await User.exists({ nameKey: userNameKey(name), ...(except && { _id: { $ne: except } }) }).collation({ locale: 'simple' })
}

async function saveWithUniqueName(save) {
  try {
    return await save()
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.nameKey) throw new HttpError(409, nameTaken)
    throw error
  }
}

export function authRoutes(auth, sendReset, onSessionRevoked = () => {}, verification, profileChanged = () => {}) {
  const router = Router()
  const limit = rateLimit({ windowMs: 15 * 60_000, limit: 25, keyGenerator: (req) => ipKeyGenerator(req.ip ?? req.socket.remoteAddress ?? 'unknown'), standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many attempts. Try again later.' } })
  const dummyHash = hashPassword('unused-dummy-password')
  const availabilityLimit = rateLimit({
    windowMs: 60_000, limit: 60, keyGenerator: (req) => ipKeyGenerator(req.ip ?? 'unknown'),
    standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many name checks. Try again shortly.' },
  })

  router.get('/name-availability', availabilityLimit, async (req, res) => {
    res.json({ available: await nameAvailable(parse(nameInput, req.query.name)) })
  })

  router.post('/register', limit, async (req, res) => {
    const input = parse(credentials.extend({ name: nameInput }), req.body)
    if (!await nameAvailable(input.name)) throw new HttpError(409, nameTaken)
    if (verification) {
      return res.status(202).json(await verification.start(input, requestIp(req), hashPassword))
    }
    const hashed = await hashPassword(input.password)
    const user = await saveWithUniqueName(() => User.create({ ...input, nameKey: userNameKey(input.name), password: hashed }))
    res.status(201).json(await auth.issue(user, 0))
  })

  function requestIp(req) {
    return ipKeyGenerator(req.ip ?? req.socket.remoteAddress ?? 'unknown')
  }

  if (verification) {
    const challenge = z.object({ verificationId: z.string().regex(/^[a-f\d]{64}$/) })
    router.post('/register/cancel', limit, async (req, res) => {
      const { verificationId } = parse(challenge, req.body)
      await verification.cancel(verificationId)
      res.sendStatus(204)
    })
    router.post('/register/resend', limit, async (req, res) => {
      const { verificationId } = parse(challenge, req.body)
      res.json(await verification.resend(verificationId, requestIp(req)))
    })
    router.post('/register/verify', limit, async (req, res) => {
      const { verificationId, code } = parse(challenge.extend({ code: z.string().regex(/^\d{6}$/) }), req.body)
      const { email, name, password } = await verification.claim(verificationId, code)
      const user = await saveWithUniqueName(() => User.create({
        email, name, nameKey: userNameKey(name), password, emailVerifiedAt: new Date(),
      }))
      res.status(201).json(await auth.issue(user, 0))
    })
  }

  router.post('/login', limit, async (req, res) => {
    const input = parse(credentials, req.body)
    const user = await User.findOne({ email: input.email }).select('+password +credentialVersion')
    const valid = await comparePassword(input.password, user?.password ?? await dummyHash)
    if (!valid || !user || user.disabled) throw new HttpError(401, 'Email or password is incorrect')
    res.json(await auth.issue(user, user.credentialVersion))
  })

  router.post('/forgot', limit, async (req, res) => {
    const input = parse(z.object({ email }), req.body)
    if (!sendReset) throw new HttpError(503, 'Password recovery is unavailable')
    const token = resetToken()
    const user = await User.findOneAndUpdate({ email: input.email, disabled: false }, {
      resetHash: digest(token), resetExpires: new Date(Date.now() + 30 * 60_000),
    })
    if (user) await sendReset(user.email, token).catch((error) => console.error('Password reset delivery failed:', error.code ?? error.name))
    res.status(202).json({ message: 'If the account exists, a reset link will be sent.' })
  })

  router.post('/reset', limit, async (req, res) => {
    const input = parse(z.object({ token: z.string().regex(/^[a-f\d]{64}$/), password }), req.body)
    const user = await User.findOneAndUpdate({ resetHash: digest(input.token), resetExpires: { $gt: new Date() }, disabled: false }, {
      $set: { password: await hashPassword(input.password), emailVerifiedAt: new Date() }, $unset: { resetHash: '', resetExpires: '' },
      $inc: { credentialVersion: 1 },
    })
    if (!user) throw new HttpError(400, 'Reset link is invalid or expired')
    onSessionRevoked(user.id)
    res.sendStatus(204)
  })

  router.use(auth.required)
  router.get('/me', (req, res) => res.json(publicUser(req.user)))
  router.get('/me/name-availability', availabilityLimit, async (req, res) => {
    res.json({ available: await nameAvailable(parse(nameInput, req.query.name), req.user._id) })
  })
  router.patch('/me', async (req, res) => {
    const { name: nameCandidate, ...fields } = parse(profile, req.body)
    if (nameCandidate !== undefined && nameCandidate !== req.user.name) {
      const name = parse(nameInput, nameCandidate)
      if (!await nameAvailable(name, req.user._id)) throw new HttpError(409, nameTaken)
      req.user.set({ name, nameKey: userNameKey(name) })
    }
    for (const key of ['status', 'workLocation', 'statusMessage']) {
      const length = fields[key + 'Duration']
      if (length && fields[key] === undefined) throw new HttpError(400, 'Missing profile value')
      if (fields[key] !== undefined && (length || fields[key] !== req.user[key])) {
        if (!fields[key] || length !== 'keep') fields[key + 'Until'] = fields[key] ? deadline(length, fields.offset) : null
      }
      delete fields[key + 'Duration']
    }
    delete fields.offset
    req.user.set(fields)
    const changed = req.user.modifiedPaths()
    await saveWithUniqueName(() => req.user.save())
    profileChanged(req.user, changed)
    res.json(publicUser(req.user))
  })
  router.put('/me/avatar', raw({ type: 'image/*', limit: '1mb' }), async (req, res) => {
    const mime = await detectImage(Buffer.isBuffer(req.body) ? req.body : null)
    const avatar = '/auth/avatars/' + req.user.id + '?v=' + Date.now()
    await User.updateOne({ _id: req.user.id }, { avatar, avatarData: req.body, avatarMime: mime })
    profileChanged(req.user, ['avatar'])
    res.json({ ...publicUser(req.user), avatar })
  })
  router.get('/avatars/:userId', async (req, res) => {
    const user = await User.findOne({ _id: parse(id, req.params.userId), disabled: false }).select('+avatarData +avatarMime')
    if (!user?.avatarData) throw new HttpError(404, 'Profile image not found')
    res.type(user.avatarMime).send(user.avatarData)
  })
  router.post('/logout', async (req, res) => {
    await Session.deleteOne({ _id: req.session.id })
    onSessionRevoked(req.user.id, req.session.id)
    res.sendStatus(204)
  })
  router.post('/password', limit, async (req, res) => {
    const input = parse(z.object({ current: password, password }), req.body)
    const user = await User.findById(req.user.id).select('+password +credentialVersion')
    if (!await comparePassword(input.current, user.password)) throw new HttpError(400, 'Current password is incorrect')
    const result = await User.updateOne({ _id: user.id, credentialVersion: user.credentialVersion }, {
      $set: { password: await hashPassword(input.password) }, $inc: { credentialVersion: 1 },
      $unset: { resetHash: '', resetExpires: '' },
    })
    if (!result.matchedCount) throw new HttpError(409, 'Password changed during this request')
    onSessionRevoked(user.id)
    res.sendStatus(204)
  })
  return router
}
