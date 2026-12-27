import { demoEmail, demoRoles, seedDemo } from './demo-seed.ts'
import { openDatabase, requireSchema } from './db.ts'

const password = process.env.MIRRO_DEMO_PASSWORD
if (!password) {
  console.error('Set MIRRO_DEMO_PASSWORD (12 to 128 characters) to create the demo accounts.')
  process.exit(1)
}
const db = openDatabase()
try {
  await requireSchema(db)
  const { created, boards } = await seedDemo(db, password)
  console.log(created ? 'Demo workspace created.' : 'Demo workspace already exists; passwords were reset.')
  for (const role of demoRoles) console.log(`${role.padEnd(9)} ${demoEmail(role)}`)
  for (const board of boards) console.log(`board     ${board.title}: /shared/${board.id}`)
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
} finally {
  await db.end()
}
