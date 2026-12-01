import { test } from 'node:test'
import { deepEqual, equal, throws } from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createIceConfig } from '../src/services/ice.js'

test('ICE configuration returns short-lived TURN credentials and rejects partial configuration', () => {
  const secret = 'test-only-turn-secret-at-least-32-bytes'
  throws(() => createIceConfig({ turnUrls: 'turn:invalid.example' }), /both/)
  throws(() => createIceConfig({ staticServers: '[{"urls":"https://invalid.example"}]' }), /valid/)
  const config = createIceConfig({ staticServers: '[]', turnUrls: 'turn:relay.example:3478,turns:relay.example:5349', turnSecret: secret, now: () => 1000 })
  const [turn] = config('user-1')
  equal(turn.username, '3601:user-1')
  equal(turn.credential, createHmac('sha1', secret).update(turn.username).digest('base64'))
  deepEqual(turn.urls, ['turn:relay.example:3478', 'turns:relay.example:5349'])
})
