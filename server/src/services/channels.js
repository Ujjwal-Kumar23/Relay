import { Channel, Conversation, Meeting, Team } from '../models/index.js'

export const generalName = /^general$/i

export function channelConversation(channel, creator) {
  return Conversation.findOneAndUpdate({ channel: channel.id }, {
    $setOnInsert: { kind: 'channel', creator, title: channel.name },
  }, { upsert: true, returnDocument: 'after', timestamps: false })
}

export async function ensureGeneralChannel(team) {
  const active = { team: team.id, name: generalName, deletedAt: null }
  let channel = await Channel.findOne(active)
  if (!channel) {
    try {
      channel = await Channel.findOneAndUpdate({ team: team.id, name: 'General' }, {
        $setOnInsert: { private: false, members: [] },
      }, { upsert: true, returnDocument: 'after' })
    } catch (error) {
      if (error.code !== 11000) throw error
      channel = await Channel.findOne(active)
      if (!channel) throw error
    }
  }
  return channel
}

export async function backfillGeneralChannels() {
  const teams = Team.find({ deletedAt: null }).select('owner').cursor()
  for await (const team of teams) {
    const channel = await ensureGeneralChannel(team)
    if (!await Conversation.exists({ channel: channel.id })) await channelConversation(channel, team.owner)
  }
}

export async function restrictChannelMeetings(events, conversation, allowed) {
  const meetings = await Meeting.find({ channelConversation: conversation, endsAt: { $gt: new Date() }, cancelled: { $ne: true } }).select('_id')
  for (const meeting of meetings) {
    events.restrictMeeting(meeting.id, allowed.map(String))
    if (!allowed.length) await Meeting.updateOne({ _id: meeting.id }, { $set: { cancelled: true } })
  }
}
