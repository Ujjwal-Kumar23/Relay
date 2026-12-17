import { equal, ok } from 'node:assert/strict'
import { test } from 'node:test'
import { fixture } from '../test-support/fixture.js'

test('KLIPY references survive delivery and forwarding until deletion', { timeout: 30_000 }, async (context) => {
  const { call } = await fixture(context)
  const register = async (name) => {
    const response = await call('/auth/register', { method: 'POST', body: {
      name, email: name.toLowerCase() + '@example.test', password: 'relay-test-password',
    } })
    equal(response.status, 201)
    return response.json()
  }
  const [sender, recipient] = await Promise.all([register('GifSender'), register('GifRecipient')])
  equal((await call('/gifs/config', { token: sender.token })).status, 404)
  const makeChat = (body) => call('/conversations', { method: 'POST', token: sender.token, body })
  const direct = await (await makeChat({ members: [recipient.user.id] })).json()
  const group = await (await makeChat({ members: [recipient.user.id], title: 'GIF group' })).json()
  const path = '/conversations/' + direct._id + '/messages'
  const send = (body) => call(path, { method: 'POST', token: sender.token, body })
  equal((await send({ klipyId: 'https://invalid.test/image.gif' })).status, 400)
  const sent = await send({ klipyId: 'gif-42' })
  equal(sent.status, 201)
  const message = await sent.json()
  equal(message.body, '')
  equal(message.selection, undefined)
  ok(!JSON.stringify(message).includes('static.klipy.com'))
  equal(message.klipyId, 'gif-42')
  const history = await call(path, { token: recipient.token })
  equal((await history.json()).messages[0].klipyId, 'gif-42')
  const forward = await call('/conversations/' + group._id + '/forward', { method: 'POST',
    token: sender.token, body: { source: direct._id, message: message._id } })
  equal(forward.status, 201)
  equal((await forward.json()).klipyId, 'gif-42')
  const reply = await send({ klipyId: 'reply-1', replyTo: message._id })
  equal(reply.status, 201)
  equal((await reply.json()).replyTo, message._id)
  const form = new FormData()
  form.set('channel', JSON.stringify({ title: 'GIF channel', members: [recipient.user.id] }))
  const channel = await (await call('/channels', { method: 'POST', token: sender.token, body: form })).json()
  const channelPath = '/conversations/' + channel._id + '/messages'
  equal((await call(channelPath, { method: 'POST', token: sender.token, body: { klipyId: 'channel-1' } })).status, 201)
  const received = await call(channelPath, { token: recipient.token })
  equal((await received.json()).messages[0].klipyId, 'channel-1')
  const deleted = await call(path + '/' + message._id, { method: 'PATCH', token: sender.token, body: { remove: true } })
  equal(deleted.status, 200)
  equal((await deleted.json()).klipyId, undefined)
})
