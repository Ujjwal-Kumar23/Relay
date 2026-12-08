import { Attachment, Channel, Conversation, Invitation, Message, Notification, Team } from '../models/index.js'

async function purgeChannelData(storage, channels) {
  const conversations = await Conversation.distinct('_id', { kind: 'channel', channel: { $in: channels } })
  await purgeConversationData(storage, conversations)
  await Conversation.deleteMany({ _id: { $in: conversations }, kind: 'channel' })
}

async function purgeConversationData(storage, conversations) {
  const scope = { conversation: { $in: conversations } }
  const files = Attachment.find(scope).select('key storage').lean().cursor()
  for await (const file of files) {
    if (file.storage === 'cloudinary' && !await Attachment.exists({ _id: { $ne: file._id }, storage: file.storage, key: file.key })) {
      await storage.remove(file)
    }
    await Attachment.deleteOne({ _id: file._id, ...scope })
  }
  await Message.deleteMany(scope)
  await Notification.deleteMany({ target: { $in: conversations.map((id) => '/chat/' + id) } })
}

export async function purgeDeletedTeams(storage, now = Date.now()) {
  // Let requests authorized before deletion finish before removing their data.
  const deletedAt = { $lte: new Date(now - 60_000) }
  const teams = await Team.find({ deletedAt }).sort('deletedAt').select('_id').limit(10)
  for (const team of teams) {
    try {
      const channels = await Channel.distinct('_id', { team: team.id })
      await purgeChannelData(storage, channels)
      await Notification.deleteMany({ target: '/teams?invitation=' + team.id })
      await Invitation.deleteMany({ team: team.id })
      await Channel.deleteMany({ team: team.id })
      await Team.deleteOne({ _id: team.id, deletedAt })
    } catch (error) {
      console.error('Team deletion cleanup failed:', error.code ?? error.name)
    }
  }
  const channels = await Channel.find({ deletedAt }).sort('deletedAt').select('_id').limit(10)
  for (const channel of channels) {
    try {
      await purgeChannelData(storage, [channel._id])
      await Channel.deleteOne({ _id: channel.id, deletedAt })
    } catch (error) {
      console.error('Channel deletion cleanup failed:', error.code ?? error.name)
    }
  }
  const independent = { kind: 'independent', groupDeletedAt: deletedAt }
  const conversations = await Conversation.find(independent).sort('groupDeletedAt').select('_id').limit(10)
  for (const channel of conversations) {
    try {
      await purgeConversationData(storage, [channel._id])
      await Conversation.deleteOne({ ...independent, _id: channel.id })
    } catch (error) {
      console.error('Independent channel cleanup failed:', error.code ?? error.name)
    }
  }
}

export function startTeamDeletion(storage) {
  let running = false
  async function run() {
    if (running) return
    running = true
    try { await purgeDeletedTeams(storage) }
    catch (error) { console.error('Team deletion sweep failed:', error.code ?? error.name) }
    finally { running = false }
  }
  void run()
  setInterval(run, 30_000).unref()
}
