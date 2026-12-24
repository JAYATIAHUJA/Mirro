import { migrate, openDatabase } from './db.ts'

const db = openDatabase()
try {
  await migrate(db)
  console.log('Mirro migrations applied.')
} catch {
  console.error('Mirro migration failed. Check database connectivity, grants, and schema.')
  process.exitCode = 1
} finally {
  await db.end()
}
