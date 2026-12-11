import mongoose from 'mongoose'
import { Channel, Conversation, Message, Team, User } from './models/index.js'
import { hashPassword } from './services/auth.js'
import { ensureUserNameIndex } from './services/user-names.js'
import { userNameKey } from '../../shared/user-name.mjs'

const adminEmail = process.env.RELAY_ADMIN_EMAIL?.trim().toLowerCase()
const password = process.env.RELAY_SEED_PASSWORD
if (!adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) || !password || password.length < 10 || Buffer.byteLength(password) > 72) {
  throw new Error('Set RELAY_ADMIN_EMAIL and RELAY_SEED_PASSWORD (10 characters or more, at most 72 bytes)')
}
const sample = process.argv.includes('--sample')
const names = [['Relay Admin', adminEmail, 'admin']]
if (sample) {
  if (process.env.NODE_ENV === 'production') throw new Error('Sample data is for local development')
  names.push(['Alex Rivera', 'alex@relay.example', 'user'], ['Jordan Chen', 'jordan@relay.example', 'user'])
}

await mongoose.connect(process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/relay')
try {
  await Promise.all([User, Team, Channel, Conversation].map((model) => model.init()))
  await ensureUserNameIndex(User.collection)
  const people = await Promise.all(names.map(async ([name, email, role]) => User.findOneAndUpdate({ email }, {
    $setOnInsert: { name, nameKey: userNameKey(name), email, password: await hashPassword(password), role },
  }, { upsert: true, returnDocument: 'after' })))
  if (people[0].role !== 'admin') throw new Error('The configured email already belongs to a standard user. Choose a new address.')
  if (sample) {
    const [owner, alex, jordan] = people
    const team = await Team.findOneAndUpdate({ owner: owner.id, name: 'Studio' }, {
      $setOnInsert: { description: 'A space for the Studio team', members: [
        { user: owner.id, role: 'owner' }, { user: alex.id, role: 'member' }, { user: jordan.id, role: 'member' },
      ] },
    }, { upsert: true, returnDocument: 'after' })
    const channel = await Channel.findOneAndUpdate({ team: team.id, name: 'General' }, {
      $setOnInsert: { private: false },
    }, { upsert: true, returnDocument: 'after' })
    const conversation = await Conversation.findOneAndUpdate({ channel: channel.id }, {
      $setOnInsert: { title: channel.name, kind: 'channel', creator: owner.id },
    }, { upsert: true, returnDocument: 'after' })
    await Message.updateOne({ conversation: conversation.id, author: alex.id, body: 'Welcome to Studio. Use General for team-wide updates.' },
      { $setOnInsert: { announcement: false } }, { upsert: true })
    console.log('Local sample team and people are available.')
  }
  console.log('Relay administrator is available at %s.', adminEmail)
} finally {
  await mongoose.disconnect()
}
