import { liveContent } from '../services/retention.js'
import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { fileTypeFromBuffer } from 'file-type'
import { rateLimit } from 'express-rate-limit'
import multer from 'multer'
import { Attachment, Conversation, Message } from '../models/index.js'
import { HttpError, id, parse } from '../middleware/http.js'
import { conversationAccess, conversationFilter, historyClauses, same, searchTerm, visibleHistory } from '../services/access.js'
import { imageTypes } from '../services/images.js'

export const maxFileSize = 8 * 1024 * 1024
const upload = multer({ limits: { fileSize: maxFileSize, files: 1, fields: 0, parts: 2 } })
const supported = new Set([...imageTypes, 'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
])
const summary = 'name mime size conversation owner createdAt'

export async function visibleFiles(user, conversations) {
  const history = await historyClauses(conversations, user)
  const shared = await Message.distinct('attachments', { ...liveContent(), $or: history, deletedAt: null, 'attachments.0': { $exists: true } })
  return { ...liveContent(), conversation: { $in: conversations },
    $or: [{ owner: user, $or: history }, { _id: { $in: shared } }] }
}

export function fileRoutes(storage) {
  const router = Router()
  const limits = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: (req) => req.user.id, message: { error: 'Too many uploads. Try again shortly.' } })

  router.get('/files', async (req, res) => {
    const conversations = await Conversation.distinct('_id', await conversationFilter(req.user.id))
    const filter = await visibleFiles(req.user.id, conversations)
    if (req.query.before) filter._id = { $lt: parse(id, req.query.before) }
    const term = searchTerm(req.query.q)
    if (term) filter.name = new RegExp(term, 'i')
    res.json(await Attachment.find(filter).select(summary).sort('-_id').limit(100))
  })

  router.post('/files/:conversationId', limits, async (req, _res, next) => {
    req.conversation = await conversationAccess(parse(id, req.params.conversationId), req.user.id)
    next()
  }, upload.single('file'), async (req, res) => {
    if (!req.file?.size) throw new HttpError(400, 'Choose a nonempty file')
    const detected = await fileTypeFromBuffer(req.file.buffer).catch(() => null)
    const voiceTypes = {
      'audio/webm': ['video/webm', 'audio/webm'],
      'audio/ogg': ['audio/ogg', 'application/ogg', 'audio/opus'],
      'audio/mp4': ['audio/mp4', 'video/mp4', 'audio/x-m4a'],
    }
    const audio = voiceTypes[req.file.mimetype]?.includes?.(detected?.mime) ? req.file.mimetype : null
    if (!detected || (!audio && !supported.has(detected.mime))) throw new HttpError(415, 'Choose an image, PDF, voice note or modern Office document')
    const name = req.file.originalname.replace(/\p{Cc}/gu, '').trim().slice(0, 180) || 'Attachment.' + detected.ext
    const stored = await storage.save('relay/' + randomUUID() + '.' + detected.ext, req.file.buffer)
    try {
      const file = await Attachment.create({
        ...stored, name, mime: audio ?? detected.mime, size: req.file.size, conversation: req.conversation.id, owner: req.user.id,
      })
      res.status(201).json({ _id: file.id, name, mime: file.mime, size: file.size, conversation: file.conversation })
    } catch (error) {
      await storage.remove(stored).catch(console.error)
      throw error
    }
  })

  router.get('/files/:fileId/content', async (req, res) => {
    const file = await Attachment.findOne({ _id: parse(id, req.params.fileId), ...liveContent() })
    if (!file) throw new HttpError(404, 'Attachment not found')
    const conversation = await conversationAccess(file.conversation, req.user.id)
    const age = visibleHistory(conversation, req.user.id, liveContent())
    const ownVisible = same(file.owner, req.user.id) && (!age.createdAt?.$gt || file.createdAt > age.createdAt.$gt)
    if (!ownVisible && !await Message.exists({ ...age, conversation: file.conversation, attachments: file.id, deletedAt: null })) {
      throw new HttpError(404, 'Attachment not found')
    }
    const blob = await Attachment.findOne({ _id: file.id, ...liveContent() }).select('+data')
    if (!blob) throw new HttpError(404, 'Attachment not found')
    const bytes = await storage.load(blob)
    if (!bytes || bytes.length !== file.size) throw new HttpError(502, 'Attachment content is unavailable')
    res.set('Content-Security-Policy', "default-src 'none'; sandbox")
    res.attachment(file.name)
    res.type(file.mime).send(bytes)
  })
  return router
}
