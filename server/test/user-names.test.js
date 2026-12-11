import { deepEqual, equal, ok, rejects } from 'node:assert/strict'
import { test } from 'node:test'
import { nameTaken } from '../../shared/user-name.mjs'
import { User } from '../src/models/index.js'
import { auditUserNames, ensureUserNameIndex, nameIndex } from '../src/services/user-names.js'
import { fixture } from '../test-support/fixture.js'

test('account names are unique across registration and profile changes', { timeout: 45_000 }, async (context) => {
  const { call } = await fixture(context)
  const password = 'unique-name-test-password'
  const register = (name, email) => call('/auth/register', { method: 'POST', body: { name, email, password } })
  const availability = async (name, token) => {
    const base = token ? '/auth/me/name-availability' : '/auth/name-availability'
    const response = await call(base + '?' + new URLSearchParams({ name }), { token })
    equal(response.status, 200)
    return (await response.json()).available
  }
  const rename = (token, name) => call('/auth/me', { method: 'PATCH', token, body: { name } })

  equal(await availability('  Alex\t Rivera '), true)
  const attempts = await Promise.all([
    register('  Alex\u00a0  Rivera ', 'alex.one@example.test'),
    register('Alex   Rivera', 'alex.two@example.test'),
  ])
  deepEqual(attempts.map((res) => res.status).sort(), [201, 409])
  const alex = await attempts.find((res) => res.status === 201).json()
  equal(alex.user.name, 'Alex Rivera')
  equal((await attempts.find((res) => res.status === 409).json()).error, nameTaken)
  equal(await availability('  aLEX  rIVERA '), false)
  equal(await availability('alex rivera', alex.token), true)

  const created = await register('Jordan Chen', 'jordan@example.test')
  equal(created.status, 201)
  const jordan = await created.json()
  equal(await availability(' Alex  Rivera ', jordan.token), false)
  const conflicted = await rename(jordan.token, 'ALEx RIVERA')
  equal(conflicted.status, 409)
  equal((await conflicted.json()).error, nameTaken)
  const unchanged = await call('/auth/me', { token: jordan.token })
  equal((await unchanged.json()).name, 'Jordan Chen')

  const simultaneous = await Promise.all([rename(alex.token, '  New  Name '), rename(jordan.token, 'new name')])
  deepEqual(simultaneous.map((res) => res.status).sort(), [200, 409])
  equal((await simultaneous.find((res) => res.status === 409).json()).error, nameTaken)
  equal(await availability('NEW NAME'), false)
  await rejects(User.collection.insertOne({ name: 'NEW NAME', nameKey: 'new name', email: 'third@example.test' }),
    (error) => error.code === 11000 && error.keyPattern.nameKey === 1)
  ok((await User.collection.indexes()).some((index) => index.name === nameIndex && index.unique))

  const duplicateEmail = await register('Another Name', 'jordan@example.test')
  equal(duplicateEmail.status, 409)
  equal((await duplicateEmail.json()).error, 'This record already exists')
  const login = await call('/auth/login', { method: 'POST', body: { email: 'jordan@example.test', password } })
  equal(login.status, 200)
})

test('the migration reports legacy collisions before modifying records or building the index', { timeout: 30_000 }, async (context) => {
  await fixture(context)
  const users = User.db.collection('legacy_user_names')
  const inserted = await users.insertMany([{ name: '  Riley  Jones ' }, { name: 'RILEY JONES', disabled: true }, { name: 'Casey' }])
  const original = await users.find().toArray()
  const before = await auditUserNames(users)
  equal(before.report.total, 3)
  deepEqual(before.report.duplicates, [{
    key: 'riley jones', accounts: original.slice(0, 2).map(({ _id, name }) => ({ id: String(_id), name })),
  }])
  await rejects(ensureUserNameIndex(users), /read-only name audit/)
  deepEqual(await users.find().toArray(), original)
  equal((await users.indexes()).some(({ name }) => name === nameIndex), false)

  // Simulate an administrator resolving the reported conflict.
  await users.updateOne({ _id: inserted.insertedIds[1] }, { $set: { name: 'Riley Q Jones' } })
  const resolved = await users.find().toArray()
  await ensureUserNameIndex(users)
  await ensureUserNameIndex(users)
  const after = await auditUserNames(users)
  equal(after.report.missingOrStaleKeys, 0)
  deepEqual((await users.find({}, { projection: { nameKey: 0 } }).toArray()), resolved)
  equal(await users.countDocuments(), 3)

  // An older API instance can finish a registration during the rollout.
  await users.insertOne({ name: 'Legacy in flight' })
  equal((await auditUserNames(users)).report.missingOrStaleKeys, 1)
  await ensureUserNameIndex(users)
  equal((await auditUserNames(users)).report.missingOrStaleKeys, 0)
})
