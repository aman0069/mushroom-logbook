import { databaseFile, detectSchema, migration, openDatabase, schemaVersion, snapshot, verify } from './storage'

// Sole add-on schema writer. Startup stops before Express if any check fails.
const db = openDatabase(databaseFile())
try {
  db.exec('BEGIN IMMEDIATE')
  const current = detectSchema(db)
  if (current > 0 && current < schemaVersion) {
    const id = snapshot('pre-upgrade')
    console.info(`Verified pre-upgrade copy: ${databaseFile()}.backups/${id}.db`)
  }
  for (let index = current; index < schemaVersion; index++) db.exec(migration(index))
  db.exec(`PRAGMA user_version=${schemaVersion}`)
  if (detectSchema(db) !== schemaVersion) throw new Error('Post-upgrade schema verification failed.')
  if (current !== schemaVersion) verify(db)
  db.exec('COMMIT')
  console.info(`LabOS schema ${schemaVersion} ready.`)
} finally {
  // Closing also rolls back any uncommitted migration.
  db.close()
}
