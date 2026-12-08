import { Attachment, Channel, Conversation, Invitation, Message, Notification, Team } from '../models/index.js'

export async function purgeDeletedTeams(storage, now = Date.now()) {
  // Let requests authorized before deletion finish before removing their data.
  const teams = await Team.find({ deletedAt: { $lte: new Date(now - 60_000) } }).sort('deletedAt').select('_id').limit(10)
  for (const team of teams) {
    try {
      const channels = await Channel.distinct('_id', { team: team.id })
      const conversations = await Conversation.distinct('_id', { kind: 'channel', channel: { $in: channels } })
      const scope = { conversation: { $in: conversations } }
      const files = Attachment.find(scope).select('key storage').lean().cursor()
      for await (const file of files) {
        if (file.storage === 'cloudinary' && !await Attachment.exists({ _id: { $ne: file._id }, storage: file.storage, key: file.key })) {
          await storage.remove(file)
        }
        await Attachment.deleteOne({ _id: file._id, ...scope })
      }
      await Message.deleteMany(scope)
      await Notification.deleteMany({ target: { $in: ['/teams?invitation=' + team.id, ...conversations.map((id) => '/chat/' + id)] } })
      await Invitation.deleteMany({ team: team.id })
      await Conversation.deleteMany({ _id: { $in: conversations }, kind: 'channel' })
      await Channel.deleteMany({ team: team.id })
      await Team.deleteOne({ _id: team.id, deletedAt: { $ne: null } })
    } catch (error) {
      console.error('Team deletion cleanup failed:', error.code ?? error.name)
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
