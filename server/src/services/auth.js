import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import { createHash, randomBytes } from 'node:crypto'
import { Session, User } from '../models/index.js'
import { HttpError } from '../middleware/http.js'

export const hashPassword = (password) => bcrypt.hash(password, 12)
export const comparePassword = bcrypt.compare
export const digest = (token) => createHash('sha256').update(token).digest('hex')
export const resetToken = () => randomBytes(32).toString('hex')

const lifetime = 12 * 60 * 60
const claimsOptions = { issuer: 'relay', audience: 'relay-web' }

export function publicUser(user) {
  const { id, name, email, role, avatar, status, theme, notifications, emailNotifications, emailVerifiedAt, statusMessage, department, onboarded, sound } = user
  return { workLocation: user.workLocation, statusUntil: user.statusUntil, statusMessageUntil: user.statusMessageUntil, workLocationUntil: user.workLocationUntil, id, name, email, role, avatar, status, theme, notifications, emailNotifications, emailVerified: Boolean(emailVerifiedAt), statusMessage, department, onboarded, sound }
}

export function createAuth(secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
    throw new Error('JWT_SECRET must be at least 32 bytes')
  }

  async function issue(user, version) {
    const session = await Session.create({ user: user.id, version, expiresAt: new Date(Date.now() + lifetime * 1000) })
    const token = jwt.sign({}, secret, {
      ...claimsOptions, algorithm: 'HS256', expiresIn: lifetime, subject: user.id, jwtid: session.id,
    })
    return { token, user: publicUser(user) }
  }

  async function authenticate(token) {
    let claims
    try {
      claims = jwt.verify(token, secret, { ...claimsOptions, algorithms: ['HS256'] })
    } catch {
      throw new HttpError(401, 'Sign in to continue')
    }
    const session = await Session.findOne({ _id: claims.jti, user: claims.sub, expiresAt: { $gt: new Date() } })
    if (!session) throw new HttpError(401, 'Session expired')
    const user = await User.findOne({ _id: claims.sub, disabled: false }).select('+credentialVersion')
    if (!user || user.credentialVersion !== session.version) throw new HttpError(401, 'Session expired')
    return { user, session }
  }

  async function required(request, _response, next) {
    Object.assign(request, await authenticate(request.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]))
    next()
  }

  return { issue, authenticate, required }
}

export function admin(request, _response, next) {
  if (request.user.role !== 'admin') throw new HttpError(403, 'Administrator access required')
  next()
}
