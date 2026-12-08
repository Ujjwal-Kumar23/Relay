import { Conversation, Message } from '../models/index.js'
import { liveContent } from './retention.js'

export function unreadByConversation(filter, user) {
  return Conversation.aggregate([
    { $match: filter },
    { $lookup: {
      from: Message.collection.name,
      localField: '_id', foreignField: 'conversation',
      let: { readAt: { $max: [{ $ifNull: ['$reads.' + user, new Date(0)] }, { $ifNull: ['$clearedAt.' + user, new Date(0)] }] } },
      pipeline: [
        { $match: { ...liveContent(), author: { $ne: user }, deletedAt: null, $expr: { $gt: ['$createdAt', '$$readAt'] } } },
        { $count: 'total' },
      ],
      as: 'unread',
    } },
    { $unwind: '$unread' },
    { $project: { kind: 1, total: '$unread.total' } },
  ])
}
