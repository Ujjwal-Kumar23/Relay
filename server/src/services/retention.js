import mongoose from 'mongoose'
import { ActivityLog, Attachment, Channel, Conversation, Meeting, Message, Notification, Team, User } from '../models/index.js'

const hour = 3_600_000
const interval = 60_000
const batchSize = 250
const messageNotices = { kind: { $in: ['message', 'mention'] } }

export function retentionConfig(env = process.env) {
  const enabled = env.DATA_RETENTION_ENABLED === 'true'
  const hours = Number(env.DATA_RETENTION_HOURS ?? 24)
  if (!Number.isFinite(hours) || hours <= 0 || Math.round(hours * hour / 1000) < 1 || hours > 596_000) {
    throw new Error('DATA_RETENTION_HOURS must represent between one second and 596000 hours')
  }
  return { enabled, hours }
}

export function retentionCutoff(config = retentionConfig(), now = Date.now()) {
  return new Date(now - config.hours * hour)
}

export function liveContent(config = retentionConfig()) {
  return config.enabled ? { createdAt: { $gt: retentionCutoff(config) } } : {}
}

export function liveNotices(config = retentionConfig()) {
  return config.enabled ? { $or: [{ kind: { $nin: messageNotices.kind.$in } }, liveContent(config)] } : {}
}

export function liveMeetings(config = retentionConfig()) {
  return config.enabled ? { $nor: [expiredCalls(retentionCutoff(config), new Date())] } : {}
}

function expiredCalls(cutoff, now) {
  return { instant: true, createdAt: { $lte: cutoff }, endsAt: { $lte: now } }
}

function oldReceipts(cutoff) {
  return { $anyElementTrue: { $map: {
    input: { $objectToArray: { $ifNull: ['$reads', {}] } },
    as: 'receipt', in: { $lte: ['$$receipt.v', cutoff] },
  } } }
}

const ttlTargets = [
  { model: Message, name: 'retention_message_created' },
  { model: Notification, name: 'retention_message_notice_created', partial: messageNotices },
]

export async function configureRetentionIndexes(config) {
  if (!config.enabled) return
  const expireAfterSeconds = Math.round(config.hours * hour / 1000)
  for (const { model, name, partial } of ttlTargets) {
    await model.init()
    const existing = (await model.collection.indexes()).find((index) => index.name === name)
    if (!existing) await model.collection.createIndex({ createdAt: 1 }, {
      name, expireAfterSeconds, ...(partial && { partialFilterExpression: partial }),
    })
    else {
      const noticeKinds = existing.partialFilterExpression?.kind?.$in
      const matchesScope = partial
        ? Array.isArray(noticeKinds) && noticeKinds.length === 2 && noticeKinds.includes('message') && noticeKinds.includes('mention') &&
          Object.keys(existing.partialFilterExpression).length === 1 && Object.keys(existing.partialFilterExpression.kind).length === 1
        : !existing.partialFilterExpression
      if (existing.key.createdAt !== 1 || Object.keys(existing.key).length !== 1 || !matchesScope) {
        throw new Error('Unexpected key or filter for retention index ' + name)
      }
      if (existing.expireAfterSeconds !== expireAfterSeconds) {
        await mongoose.connection.db.command({ collMod: model.collection.name, index: { name, expireAfterSeconds } })
      }
    }
  }
}

export async function cleanupRetention(config, storage, now = Date.now()) {
  if (!config.enabled) return { attachments: 0, calls: 0, receiptConversations: 0 }
  const cutoff = retentionCutoff(config, now)
  const attachments = await Attachment.find({ createdAt: { $lte: cutoff }, cleanupRetryAt: { $not: { $gt: new Date(now) } } })
    .select('key storage').sort('createdAt').limit(batchSize).lean()
  const retained = new Set((await Message.distinct('attachments', {
    createdAt: { $gt: cutoff }, deletedAt: null, attachments: { $in: attachments.map(({ _id }) => _id) },
  })).map(String))
  let removed = 0
  for (const attachment of attachments) {
    try {
      if (retained.has(String(attachment._id))) {
        await deferAttachment(attachment, now)
        continue
      }
      if (attachment.storage === 'cloudinary') {
        // A shared provider key remains exclusively owned by its surviving metadata.
        if (!await Attachment.exists({ _id: { $ne: attachment._id }, storage: 'cloudinary', key: attachment.key })) await storage.remove(attachment)
      }
      removed += (await Attachment.deleteOne({ _id: attachment._id })).deletedCount
    } catch (error) {
      console.error('Retention attachment cleanup failed:', error.code ?? error.name)
      await deferAttachment(attachment, now)
    }
  }
  const calls = expiredCalls(cutoff, new Date(now))
  const oldestCalls = await Meeting.find(calls).select('_id').limit(batchSize).lean()
  const deleted = await Meeting.deleteMany({ ...calls, _id: { $in: oldestCalls.map(({ _id }) => _id) } })
  const stale = { $expr: oldReceipts(cutoff) }
  const conversations = await Conversation.find(stale).select('_id').limit(batchSize).lean()
  const receipts = await Conversation.updateMany({ ...stale, _id: { $in: conversations.map(({ _id }) => _id) } }, [
    { $set: { reads: { $arrayToObject: { $filter: {
      input: { $objectToArray: { $ifNull: ['$reads', {}] } }, as: 'receipt', cond: { $gt: ['$$receipt.v', cutoff] },
    } } } } },
  ], { timestamps: false, updatePipeline: true })
  return { attachments: removed, calls: deleted.deletedCount, receiptConversations: receipts.modifiedCount }
}

function deferAttachment(attachment, now) {
  return Attachment.updateOne({ _id: attachment._id }, { $set: { cleanupRetryAt: new Date(now + 5 * interval) } }, { timestamps: false })
}

export function startRetention(config, storage, events, { report = false } = {}) {
  if (!config.enabled) return
  let busy = false
  let indexed = false
  const tick = async () => {
    if (busy) return
    busy = true
    events.reconcileRetention(retentionCutoff(config))
    try {
      if (!indexed) {
        await configureRetentionIndexes(config)
        indexed = true
      }
    } catch (error) {
      console.error('Retention index setup failed:', error.code ?? error.name)
    }
    try {
      const removed = await cleanupRetention(config, storage)
      if (Object.values(removed).some(Boolean)) console.log('Retention cleanup %s', JSON.stringify(removed))
      if (report && indexed) console.log('Retention verification %s', JSON.stringify(await retentionReport(config)))
    } catch (error) {
      console.error('Retention cleanup failed:', error.code ?? error.name)
    } finally { busy = false }
  }
  void tick()
  const timer = setInterval(tick, interval)
  timer.unref()
  return () => clearInterval(timer)
}

export async function retentionReport(config, now = Date.now()) {
  const cutoff = retentionCutoff(config, now)
  const age = { createdAt: { $lte: cutoff } }
  const files = [age, { $lookup: {
    from: Message.collection.name, localField: '_id', foreignField: 'attachments',
    pipeline: [{ $match: { createdAt: { $gt: cutoff }, deletedAt: null } }, { $limit: 1 }, { $project: { _id: 1 } }],
    as: 'liveReferences',
  } }, { $match: { 'liveReferences.0': { $exists: false } } }, { $unset: 'liveReferences' }]
  const aggregate = async (model, filter, stages = []) => (await model.collection.aggregate([
    { $match: filter }, ...stages, { $group: {
      _id: null, count: { $sum: 1 }, logicalBsonBytes: { $sum: { $bsonSize: '$$ROOT' } },
      localPayloadBytes: { $sum: { $cond: [{ $eq: ['$storage', 'local'] }, '$size', 0] } },
      cloudPayloadBytes: { $sum: { $cond: [{ $eq: ['$storage', 'cloudinary'] }, '$size', 0] } },
    } }, { $unset: '_id' },
  ], { maxTimeMS: 30_000 }).toArray())[0] ?? { count: 0, logicalBsonBytes: 0, localPayloadBytes: 0, cloudPayloadBytes: 0 }
  const orphaned = Attachment.collection.aggregate([
    { $match: age }, { $lookup: {
      from: Message.collection.name, localField: '_id', foreignField: 'attachments',
      pipeline: [{ $limit: 1 }, { $project: { _id: 1 } }], as: 'references',
    } }, { $match: { 'references.0': { $exists: false } } }, { $count: 'count' },
  ], { maxTimeMS: 30_000 }).toArray().then((rows) => rows[0]?.count ?? 0)
  const collections = Promise.all([Attachment, Message, Notification, Meeting, Conversation, User, Team, Channel, ActivityLog]
    .map(async (model) => {
      const { count, logicalBsonBytes } = await aggregate(model, {})
      return { collection: model.collection.name, count, logicalBsonBytes }
    })).then((rows) => rows.sort((a, b) => b.logicalBsonBytes - a.logicalBsonBytes))
  const [messages, attachments, notifications, calls, receiptConversations, database, orphanedAttachments, collectionSizes, ttlIndexes] = await Promise.all([
    aggregate(Message, age), aggregate(Attachment, files[0], files.slice(1)),
    aggregate(Notification, { ...age, ...messageNotices }), aggregate(Meeting, expiredCalls(cutoff, new Date(now))),
    Conversation.collection.countDocuments({ $expr: oldReceipts(cutoff) }, { maxTimeMS: 30_000 }),
    mongoose.connection.db.command({ dbStats: 1 }).then(({ dataSize, storageSize, indexSize }) => ({ dataSize, storageSize, indexSize })).catch(() => null),
    orphaned, collections,
    Promise.all(ttlTargets.map(async ({ model, name }) => {
      const index = (await model.collection.indexes()).find((candidate) => candidate.name === name)
      return { name, present: Boolean(index), key: index?.key, expireAfterSeconds: index?.expireAfterSeconds, filter: index?.partialFilterExpression }
    })),
  ])
  return { cutoff, messages, attachments, notifications, calls, receiptConversations, database, orphanedAttachments, collectionSizes, ttlIndexes }
}
