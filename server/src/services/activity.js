import { ActivityLog, Conversation, Message, Notification, User } from '../models/index.js'
import { visibleHistory } from './access.js'
import { liveContent, liveNotices } from './retention.js'

const messageTarget = (conversation) => '/chat/' + conversation
const messageDedupe = (message) => 'chat:' + message

function markReadInConversation(filter) {
  return Notification.updateMany({ ...filter, readInConversation: { $ne: true } }, [
    { $set: { readAt: { $ifNull: ['$readAt', '$$NOW'] }, readInConversation: true } },
  ], { updatePipeline: true })
}

export async function readMessageNotices(conversation, user, through) {
  const filter = { ...liveNotices(), user, target: messageTarget(conversation.id),
    kind: { $in: ['message', 'mention'] }, readInConversation: { $ne: true } }
  const keys = await Notification.distinct('dedupe', filter)
  const messages = keys.flatMap((key) => {
    const match = /^chat:([a-f\d]{24}):([a-f\d]{24})$/.exec(key)
    return match?.[2] === user ? [match[1]] : []
  })
  if (!messages.length) return false
  const history = visibleHistory(conversation, user, liveContent())
  const seen = await Message.distinct('_id', {
    _id: { $in: messages }, conversation: conversation.id, author: { $ne: user }, deletedAt: null,
    createdAt: { ...history.createdAt, $lte: through },
  })
  if (!seen.length) return false
  const result = await markReadInConversation({ ...filter, dedupe: { $in: seen.map((id) => messageDedupe(id) + ':' + user) } })
  return result.modifiedCount > 0
}

export function notifyMessage(events, users, kind, text, message) {
  return notify(events, users, kind, text, messageTarget(message.conversation), messageDedupe(message.id), false, message)
}

export function audit(actor, action, target, details) {
  return ActivityLog.create({ actor, action, target: String(target), details })
}

export async function notify(events, users, kind, text, target, dedupe, transient = false, message) {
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
    // A recipient can read the message while its notification is being inserted.
    if (message && await Conversation.exists({ _id: message.conversation, ['reads.' + user]: { $gte: message.createdAt } })) {
      const result = await markReadInConversation({ _id: noticeId, user })
      if (result.modifiedCount) events.publish([user], 'activity', {})
    } else events.publish([user], 'activity', {
      id: noticeId, kind, text: record.text, target, at: new Date(),
      alert: !transient && !['message', 'mention'].includes(kind),
    })
    if (events.email && emailNotifications && emailVerifiedAt && ['mention', 'team', 'meeting', 'reminder'].includes(kind)) {
      void events.email(email, record.text, target).catch((error) => console.error('Notification email failed:', error.code ?? error.name))
    }
  }
}
