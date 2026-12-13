import { createHmac, randomInt } from 'node:crypto'
import { PendingRegistration, User } from '../models/index.js'
import { HttpError } from '../middleware/http.js'
import { digest, resetToken } from './auth.js'
import { day, reserveMail } from './mail-limit.js'

const validity = 5 * 60_000
const cooldown = 60_000
const attempts = 5
const invalid = 'The code is incorrect, expired, or out of attempts. Request a new code.'

export function createRegistrationVerification({ secret, send, testRecipient, clock = Date.now }) {
  const keyed = (purpose, data) => createHmac('sha256', secret).update(purpose + ':' + data).digest('hex')
  const proof = (tokenHash, code) => keyed('registration-code', tokenHash + ':' + code)

  async function issue({ token, email, ip, previousHash, create }) {
    const now = clock()
    const tokenHash = digest(token)
    const [local, domain] = email.split('@')
    const mailbox = ['gmail.com', 'googlemail.com'].includes(domain)
      ? local.split('+')[0].replaceAll('.', '') + '@gmail.com'
      : email
    await reserveMail(keyed('registration-ip', ip), 10, 3_600_000, now)
    await reserveMail(keyed('registration-mailbox', mailbox), 4, day, now, cooldown)
    let code
    let codeHash
    do {
      code = String(randomInt(1_000_000)).padStart(6, '0')
      codeHash = proof(tokenHash, code)
    } while (codeHash === previousHash)
    const update = {
      codeHash, expiresAt: new Date(now + validity),
      resendAt: new Date(now + cooldown), attempts: 0,
    }
    const active = await create(tokenHash, update, now)
    if (!active) throw new HttpError(429, 'Please wait before requesting another code.')
    try {
      await send(email, code)
    } catch (error) {
      // A provider timeout may still result in delivery, so retain the cooldown and quota charge.
      // A rejected resend must never leave an undelivered code usable.
      await PendingRegistration.updateOne({ tokenHash, codeHash }, { $set: { expiresAt: new Date(now) } })
      if (error.status === 429) throw error
      throw new HttpError(503, 'Email delivery is temporarily unavailable.')
    }
    return { verificationId: token, email, expiresAt: update.expiresAt, resendAt: update.resendAt }
  }

  return {
    async cancel(token) {
      await PendingRegistration.deleteOne({ tokenHash: digest(token) })
    },
    async start(input, ip, hashPassword) {
      if (testRecipient && input.email !== testRecipient) throw new HttpError(403, 'Registration is limited in this test environment.')
      if (await User.exists({ email: input.email })) throw new HttpError(409, 'Unable to register with this email. Try signing in.')
      return issue({ token: resetToken(), email: input.email, ip,
        create: async (tokenHash, update, now) => PendingRegistration.create({
          tokenHash, email: input.email, name: input.name, password: await hashPassword(input.password),
          deleteAt: new Date(now + 30 * 60_000), ...update,
        }),
      })
    },
    async resend(token, ip) {
      const tokenHash = digest(token)
      const now = new Date(clock())
      const pending = await PendingRegistration.findOne({ tokenHash, deleteAt: { $gt: now }, codeHash: { $exists: true } })
      if (!pending) throw new HttpError(400, 'Start registration again to request a code.')
      if (pending.resendAt > now) throw new HttpError(429, 'Please wait before requesting another code.')
      if (await User.exists({ email: pending.email })) throw new HttpError(409, 'Unable to register with this email. Try signing in.')
      return issue({ token, email: pending.email, ip, previousHash: pending.codeHash,
        create: (_, update, time) => PendingRegistration.findOneAndUpdate({
          tokenHash, resendAt: { $lte: new Date(time) }, deleteAt: { $gt: new Date(time) }, codeHash: { $exists: true },
        }, { $set: update }),
      })
    },
    async claim(token, code) {
      const tokenHash = digest(token)
      const codeHash = proof(tokenHash, code)
      const filter = { tokenHash, expiresAt: { $gt: new Date(clock()) }, attempts: { $lt: attempts } }
      // Exactly one request may consume a matching proof. Incorrect requests never consume it.
      const pending = await PendingRegistration.findOneAndDelete({ ...filter, codeHash })
      if (pending) return pending
      await PendingRegistration.updateOne({ ...filter, codeHash: { $exists: true, $ne: codeHash } }, { $inc: { attempts: 1 } })
      throw new HttpError(400, invalid)
    },
  }
}
