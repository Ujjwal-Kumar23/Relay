import mongoose from 'mongoose'
import { priorities } from '../services/message-priority.js'

const { Schema } = mongoose
const ref = (model, required = true) => ({ type: Schema.Types.ObjectId, ref: model, required })
const names = (max) => ({ type: String, trim: true, maxlength: max, required: true })
function model(name, fields, indexes = []) {
  const schema = new Schema(fields, { timestamps: true })
  for (const [keys, options] of indexes) schema.index(keys, options)
  return mongoose.model(name, schema)
}

export const User = model('User', {
  name: names(80), email: { ...names(254), lowercase: true, unique: true },
  nameKey: { type: String, required: true, select: false },
  password: { ...names(100), select: false }, role: { type: String, enum: ['user', 'admin'], default: 'user' },
  disabled: { type: Boolean, default: false }, avatar: String, avatarData: { type: Buffer, select: false }, avatarMime: { type: String, select: false },
  status: { type: String, enum: ['Available', 'Busy', 'Away', 'Do Not Disturb', 'Be right back', 'Appear offline'], default: 'Available' },
  statusMessage: { type: String, maxlength: 120, default: '' }, department: ref('Department', false),
  workLocation: { type: String, enum: ['', 'Office', 'Remote', 'Other location'], default: '' },
  statusUntil: { type: Date, index: true },
  statusMessageUntil: { type: Date, index: true },
  workLocationUntil: { type: Date, index: true },
  lastSeenAt: { type: Date, select: false },
  onboarded: { type: Boolean, default: false }, sound: { type: String, enum: ['off', 'soft', 'chime'], default: 'off' },
  theme: { type: String, enum: ['light', 'dark', 'system'], default: 'light' },
  notifications: { type: Boolean, default: true },
  emailNotifications: { type: Boolean, default: false }, emailVerifiedAt: Date,
  resetHash: { type: String, select: false }, resetExpires: { type: Date, select: false },
  credentialVersion: { type: Number, default: 0, select: false },
}, [[{ resetHash: 1 }, { sparse: true }]])

export const Session = model('Session', {
  user: ref('User'), expiresAt: { type: Date, required: true }, version: { type: Number, required: true },
}, [[{ expiresAt: 1 }, { expireAfterSeconds: 0 }], [{ user: 1 }]])

export const PendingRegistration = model('PendingRegistration', {
  tokenHash: { type: String, unique: true, required: true },
  email: names(254), name: names(80), password: names(100),
  codeHash: String, expiresAt: Date, resendAt: Date, attempts: Number,
  deleteAt: Date,
}, [[{ deleteAt: 1 }, { expireAfterSeconds: 0 }]])

export const MailLimit = model('MailLimit', {
  _id: String, events: [Date], deleteAt: Date,
}, [[{ deleteAt: 1 }, { expireAfterSeconds: 0 }]])

export const Conversation = model('Conversation', {
  title: { type: String, default: '', maxlength: 100 },
  kind: { type: String, enum: ['direct', 'group', 'channel', 'independent'], required: true },
  description: { type: String, maxlength: 500 },
  members: [ref('User')], directKey: String, channel: ref('Channel', false), creator: ref('User'),
  pinnedBy: [ref('User')], archivedBy: [ref('User')], mutedBy: [ref('User')],
  avatar: String, avatarData: { type: Buffer, select: false }, avatarMime: { type: String, select: false },
  groupDeletedAt: Date, groupAdmins: [ref('User')], clearedAt: { type: Map, of: Date, default: {} },
  reads: { type: Map, of: Date, default: {} },
  lastAllMentionAt: { type: Date, select: false },
}, [[{ members: 1, updatedAt: -1 }], [{ directKey: 1 }, { unique: true, sparse: true }], [{ channel: 1 }, { unique: true, sparse: true }],
  [{ kind: 1, groupDeletedAt: 1 }, { partialFilterExpression: { kind: 'independent' } }]])

export const Message = model('Message', {
  conversation: ref('Conversation'), author: ref('User'), body: { type: String, maxlength: 4000, default: '' },
  klipyId: { type: String, match: /^[a-zA-Z0-9_-]{1,128}$/ },
  replyTo: ref('Message', false), attachments: [ref('Attachment')], pinned: Boolean,
  editedAt: Date, deletedAt: Date, announcement: Boolean,
  priority: { type: String, enum: priorities, default: 'normal' },
  mentionedUsers: [ref('User')], mentionsAll: { type: Boolean, default: false },
  forwarded: Boolean,
  readBy: { type: Map, of: Date, select: false },
  reactions: { type: Map, of: [ref('User')], default: {} },
}, [[{ conversation: 1, _id: -1 }], [{ conversation: 1, deletedAt: 1, createdAt: -1 }], [{ attachments: 1, createdAt: -1 }]])

export const Team = model('Team', {
  name: names(100), description: { type: String, maxlength: 500 }, owner: ref('User'),
  avatar: String, avatarData: { type: Buffer, select: false }, avatarMime: { type: String, select: false },
  deletedAt: Date,
  members: [{ _id: false, user: ref('User'), role: { type: String, enum: ['owner', 'admin', 'member'], required: true } }],
}, [[{ 'members.user': 1 }], [{ deletedAt: 1 }]])

export const Channel = model('Channel', {
  team: ref('Team'), name: names(100), private: { type: Boolean, default: false }, members: [ref('User')],
  deletedAt: Date,
}, [[{ team: 1, name: 1 }, { unique: true }], [{ deletedAt: 1 }]])

export const Meeting = model('Meeting', {
  instant: Boolean, title: names(120), owner: ref('User'), participants: [ref('User')], startsAt: Date, endsAt: Date,
  channelConversation: ref('Conversation', false),
  video: { type: Boolean, default: true }, lobby: { type: Boolean, default: false }, reminderMinutes: Number, removed: [ref('User')], cancelled: Boolean, reminderAt: Date, joined: [ref('User')],
  responses: { type: Map, of: String, default: {} },
}, [[{ participants: 1, startsAt: 1 }], [{ reminderAt: 1 }], [{ instant: 1, createdAt: 1, endsAt: 1 }], [{ channelConversation: 1, endsAt: 1 }, { sparse: true }]])

export const Notification = model('Notification', {
  user: ref('User'), kind: names(40), text: names(220), target: String, readAt: Date, dedupe: String, readInConversation: Boolean,
}, [[{ user: 1, createdAt: -1 }], [{ dedupe: 1 }, { unique: true, sparse: true }]])

export const Attachment = model('Attachment', {
  owner: ref('User'), conversation: ref('Conversation', false), name: names(180), mime: names(120),
  size: { type: Number, required: true, min: 1 }, key: names(250), storage: { type: String, enum: ['local', 'cloudinary'], required: true },
  data: { type: Buffer, select: false }, cleanupRetryAt: { type: Date, select: false },
}, [[{ conversation: 1, createdAt: -1 }], [{ createdAt: 1 }], [{ storage: 1, key: 1 }]])

export const Invitation = model('Invitation', {
  team: ref('Team'), user: ref('User'), sender: ref('User'), status: { type: String, enum: ['pending', 'accepted', 'declined'], default: 'pending' },
}, [[{ team: 1, user: 1 }, { unique: true }], [{ user: 1, status: 1 }]])

export const ActivityLog = model('ActivityLog', {
  actor: ref('User'), action: names(80), target: names(100), details: { type: String, maxlength: 500 }, resolvedAt: Date,
}, [[{ action: 1, createdAt: -1 }]])


export const Organization = model('Organization', {
  key: { ...names(30), unique: true }, name: names(100),
})
export const Department = model('Department', {
  name: names(100), normalized: { ...names(100), unique: true },
})
