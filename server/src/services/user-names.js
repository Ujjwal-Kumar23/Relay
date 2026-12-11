import { userNameKey } from '../../../shared/user-name.mjs'

export const nameIndex = 'unique_user_name_key'

export async function auditUserNames(users) {
  const names = new Map()
  const invalid = []
  const missing = []
  let total = 0
  // Read only the fields needed for the audit, including disabled accounts.
  const cursor = users.find({}, { projection: { name: 1, nameKey: 1 } })
  for await (const { _id, name, nameKey } of cursor) {
    total++
    const account = { id: String(_id), name }
    const key = typeof name === 'string' ? userNameKey(name) : ''
    if (!key) {
      invalid.push(account)
      continue
    }
    const group = names.get(key) || []
    group.push(account)
    names.set(key, group)
    if (key !== nameKey) missing.push({ _id, name, key })
  }
  return {
    report: {
      total, invalid,
      duplicates: [...names].filter(([, accounts]) => accounts.length > 1).map(([key, accounts]) => ({ key, accounts })),
      missingOrStaleKeys: missing.length,
    },
    missing,
  }
}

export async function ensureUserNameIndex(users) {
  const { report, missing } = await auditUserNames(users)
  if (report.invalid.length || report.duplicates.length) {
    throw new Error('Cannot enforce account names. Resolve the conflicts reported by the read-only name audit first.')
  }
  for (let start = 0; start < missing.length; start += 250) {
    const batch = missing.slice(start, start + 250)
    const result = await users.bulkWrite(batch.map(({ _id, name, key }) => ({
      updateOne: { filter: { _id, name }, update: { $set: { nameKey: key } } },
    })))
    if (result.matchedCount !== batch.length) throw new Error('An account name changed during backfill. Run the audit again.')
  }
  // The previous API can briefly serve requests during a rolling deploy.
  // The new API always writes a key for every registration and name change.
  await users.createIndex({ nameKey: 1 }, { unique: true, sparse: true, name: nameIndex, collation: { locale: 'simple' } })
  const verified = await auditUserNames(users)
  if (verified.report.invalid.length || verified.report.duplicates.length || verified.report.missingOrStaleKeys) {
    throw new Error('Account names changed during index creation. Run the audit again before serving traffic.')
  }
}
