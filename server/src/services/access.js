import { Channel, Conversation, Team, User } from '../models/index.js'
import { HttpError } from '../middleware/http.js'

export const same = (left, right) => String(left) === String(right)
export const includes = (values, value) => values.some((item) => same(item, value))
export const cardFields = 'name avatar status statusMessage workLocation'
export const isChannel = (conversation) => ['channel', 'independent'].includes(conversation.kind)

export async function activeUsers(values) {
  const users = [...new Set(values.map((value) => String(value).toLowerCase()))]
  if (await User.countDocuments({ _id: { $in: users }, disabled: false }) !== users.length) {
    throw new HttpError(400, 'One or more people are unavailable')
  }
  return users
}

export async function teamAccess(teamId, userId, allowed) {
  const team = await Team.findOne({ _id: teamId, deletedAt: null, 'members.user': userId })
  if (!team) throw new HttpError(404, 'Team not found')
  const role = team.members.find((member) => same(member.user, userId)).role
  if (allowed && !allowed.includes(role)) throw new HttpError(403, 'Team management permission required')
  return { team, role }
}

export async function channelIds(userId) {
  const teams = await Team.find({ deletedAt: null, 'members.user': userId }).distinct('_id')
  return Channel.find({ team: { $in: teams }, deletedAt: null, $or: [{ private: false }, { members: userId }] }).distinct('_id')
}

export async function conversationFilter(userId) {
  return { groupDeletedAt: null, $or: [
    { members: userId, kind: { $in: ['direct', 'group', 'independent'] } },
    { kind: 'channel', channel: { $in: await channelIds(userId) } },
  ] }
}

export async function conversationAccess(conversationId, userId) {
  const conversation = await Conversation.findOne({ _id: conversationId, ...await conversationFilter(userId) })
  if (!conversation) throw new HttpError(404, 'Conversation not found')
  return conversation
}

export async function conversationAudience(conversation) {
  if (conversation.kind !== 'channel') return conversation.members
  const channel = await Channel.findOne({ _id: conversation.channel, deletedAt: null })
  if (!channel) return []
  const team = await Team.findOne({ _id: channel.team, deletedAt: null })
  return (team?.members ?? []).map((member) => member.user).filter((user) => !channel.private || includes(channel.members, user))
}

export function searchTerm(value) {
  return String(value || '').trim().slice(0, 100).replace(/[.*+?^$${}()|[\]\\]/g, '\\$&')
}

export function clearedAt(conversation, user) {
  return conversation.clearedAt?.get?.(String(user)) ?? conversation.clearedAt?.[String(user)]
}

export function visibleHistory(conversation, user, age = {}) {
  const cleared = clearedAt(conversation, user)
  if (!cleared) return age
  const cutoff = age.createdAt?.$gt
  return { createdAt: { $gt: cutoff && cutoff > cleared ? cutoff : cleared } }
}

export async function historyClauses(ids, user) {
  const rows = await Conversation.find({ _id: { $in: ids }, groupDeletedAt: null, ['clearedAt.' + user]: { $exists: true } })
    .select('clearedAt').lean()
  return [
    { conversation: { $in: ids, $nin: rows.map(({ _id }) => _id) } },
    ...rows.map((row) => ({ conversation: row._id, ...visibleHistory(row, user) })),
  ]
}
