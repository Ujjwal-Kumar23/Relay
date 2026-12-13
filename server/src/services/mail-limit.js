import { MailLimit } from '../models/index.js'
import { HttpError } from '../middleware/http.js'

export const day = 86_400_000

// Store reservations before contacting the provider. Timeouts can still consume a send.
export async function reserveMail(key, max, window, now, cooldown = 0) {
  const cutoff = new Date(now - window)
  const recent = { $filter: { input: '$events', cond: { $gt: ['$$this', cutoff] } } }
  await MailLimit.collection.updateOne({ _id: key }, {
    $setOnInsert: { events: [], deleteAt: new Date(now + window + day) },
  }, { upsert: true }).catch((error) => {
    if (error.code !== 11000) throw error
  })
  const result = await MailLimit.collection.updateOne({
    _id: key,
    $expr: { $lt: [{ $size: recent }, max] },
    ...(cooldown && { events: { $not: { $elemMatch: { $gt: new Date(now - cooldown) } } } }),
  }, [{ $set: { events: { $concatArrays: [recent, [new Date(now)]] }, deleteAt: new Date(now + window + day) } }])
  if (!result.modifiedCount) throw new HttpError(429, 'Email limit reached. Please try again later.')
}
