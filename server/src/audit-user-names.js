import mongoose from 'mongoose'
import { auditUserNames, nameIndex } from './services/user-names.js'

const uri = process.env.NAME_AUDIT_MONGODB_URI
if (!uri) throw new Error('Provide an authorized read-only URI in NAME_AUDIT_MONGODB_URI')
let client
try {
  client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 10_000 })
  await client.connect()
  const database = client.db(process.env.NAME_AUDIT_DB || 'relay')
  const users = database.collection('users')
  const { report } = await auditUserNames(users)
  const indexes = await users.indexes()
  const indexed = indexes.some(({ name, unique }) => name === nameIndex && unique === true)
  console.log(JSON.stringify({ database: database.databaseName, ...report, uniqueIndex: indexed }, null, 2))
  if (report.invalid.length || report.duplicates.length) process.exitCode = 2
} catch (error) {
  console.error('Name audit failed:', error.code ?? error.name)
  process.exitCode = 1
} finally {
  await client?.close()
}
