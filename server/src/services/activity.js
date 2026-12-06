import { ActivityLog, Notification, User } from '../models/index.js'

export function audit(actor, action, target, details) {
  return ActivityLog.create({ actor, action, target: String(target), details })
}

export async function notify(events, users, kind, text, target, dedupe, transient = false) {
  const recipients = await User.find({ _id: { $in: users }, disabled: false, notifications: true }).select('_id email emailNotifications emailVerifiedAt').lean()
  for (const { _id: user, email, emailNotifications, emailVerifiedAt } of recipients) {
    const record = { user, kind, text: text.slice(0, 220), target }
    let noticeId
    if (dedupe) {
      record.dedupe = dedupe + ':' + user
      const result = await Notification.updateOne({ dedupe: record.dedupe }, { $setOnInsert: record }, { upsert: true })
      if (!result.upsertedCount) continue
      noticeId = String(result.upsertedId)
    } else noticeId = (await Notification.create(record)).id
    events.publish([user], 'activity', {
      id: noticeId, kind, text: record.text, target, at: new Date(),
      alert: !transient && !['message', 'mention'].includes(kind),
    })
    if (events.email && emailNotifications && emailVerifiedAt && ['mention', 'team', 'meeting', 'reminder'].includes(kind)) {
      void events.email(email, record.text, target).catch((error) => console.error('Notification email failed:', error.code ?? error.name))
    }
  }
}
