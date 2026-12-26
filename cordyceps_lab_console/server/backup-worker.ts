// SQLite's synchronous checks and copying run outside the Express event loop.
import { lstatSync } from 'node:fs'
import path from 'node:path'
import { backupDirectory, backupPattern, databaseFile, detectSchema, openDatabase, schemaVersion, snapshot, verify } from './storage'

const order = ['Batch', 'Jar', 'CultureFlask', 'ActivityLog', 'ActivityPhoto', 'SensorSnapshot', 'ContaminationEvent', 'CultureFlaskLog', 'AuditEvent', 'KeyValue']

function inspect(id: string, restore: boolean) {
  if (!backupPattern.test(id)) throw new Error('Unknown backup.')
  const source = path.join(backupDirectory(), id + '.db')
  if (!lstatSync(source).isFile()) throw new Error('Invalid backup file.')
  const candidate = openDatabase(source, true)
  try {
    verify(candidate)
    if (detectSchema(candidate) !== schemaVersion) throw new Error('Incompatible backup.')
  } finally {
    candidate.close()
  }

  const db = openDatabase(databaseFile(), !restore)
  try {
    db.prepare('ATTACH DATABASE ? AS saved').run(source)
    if (!restore) {
      return db.prepare(`SELECT
        (SELECT count(*) FROM saved.ActivityLog) AS activities,
        (SELECT count(*) FROM saved.Batch) AS batches,
        (SELECT count(*) FROM saved.ActivityPhoto) AS photos,
        (SELECT count(*) FROM main.ActivityLog) AS currentActivities,
        (SELECT count(*) FROM saved.ActivityLog s WHERE EXISTS (
          SELECT 1 FROM main.ActivityLog a WHERE a.id=s.id OR a.clientRequestId=s.clientRequestId
        )) AS duplicates`).get()
    }

    // Acquire the writer lock before the rollback snapshot, preventing a write
    // between the recovery point and replacement. Keep all FKs enabled.
    db.exec('BEGIN IMMEDIATE')
    if (detectSchema(db) !== schemaVersion) throw new Error('Incompatible current database.')
    const rollbackId = snapshot('rollback')
    for (const table of [...order].reverse()) db.exec(`DELETE FROM main."${table}"`)
    for (const table of order) {
      // db push and ALTER TABLE can produce different physical column orders.
      const names = db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(row => `"${row.name}"`).join(',')
      db.exec(`INSERT INTO main."${table}" (${names}) SELECT ${names} FROM saved."${table}"`)
    }
    verify(db)
    db.exec('COMMIT')
    return { rollbackId }
  } finally {
    db.close()
  }
}

const [, , operation, id] = process.argv
const result = operation === 'create' ? { id: snapshot('backup') } : inspect(id, operation === 'restore')
process.stdout.write(JSON.stringify(result))
