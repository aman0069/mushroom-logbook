import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const schemaDirectory = fileURLToPath(new URL('../prisma/', import.meta.url))
const revisions = ['0001_batch_tracking', '0002_sensor_metadata', '0003_liquid_culture_flasks', '0004_jar_run', '0005_labos']
export const schemaVersion = revisions.length
export const migration = (index: number) => readFileSync(path.join(schemaDirectory, 'migrations', revisions[index], 'migration.sql'), 'utf8')

export function databaseFile() {
  const url = process.env.DATABASE_URL
  if (!url?.startsWith('file:') || !url.slice(5) || /[?#]/.test(url)) {
    throw new Error('Set DATABASE_URL to a file: SQLite path without query parameters.')
  }
  // Prisma resolves relative SQLite URLs against schema.prisma.
  return path.resolve(schemaDirectory, url.slice(5))
}

export function openDatabase(filename: string, readOnly = false) {
  const db = new DatabaseSync(filename, { readOnly })
  db.exec('PRAGMA busy_timeout=10000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF')
  return db
}

export function verify(db: DatabaseSync) {
  if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) {
    throw new Error('SQLite integrity or foreign-key check failed.')
  }
}

// Compare both db-push and migration-built installations against the actual
// release DDL. Column order and default text differ across SQLite builders.
function signature(db: DatabaseSync) {
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table'
    AND name NOT LIKE 'sqlite_%' AND name <> '_prisma_migrations' ORDER BY name`).all()
  return JSON.stringify(tables.map(({ name }) => ({
    name,
    columns: db.prepare('SELECT name, type, "notnull", pk FROM pragma_table_info(?) ORDER BY name').all(name),
    keys: db.prepare('SELECT "from","table","to",on_delete,on_update FROM pragma_foreign_key_list(?) ORDER BY "from"').all(name),
    indexes: db.prepare(`SELECT i.name,i."unique",c.name AS col FROM pragma_index_list(?) i
      JOIN pragma_index_info(i.name) c WHERE i.origin='c' ORDER BY i.name,c.seqno`).all(name),
  })))
}

export function detectSchema(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='_prisma_migrations'").get()) {
    const rows = db.prepare('SELECT migration_name, finished_at FROM _prisma_migrations WHERE rolled_back_at IS NULL').all()
    if (rows.some(row => !row.finished_at || !revisions.includes(String(row.migration_name)))) {
      throw new Error('Unknown or interrupted Prisma migration. Review a copy of the database before upgrading.')
    }
  }
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
  const actual = signature(db)
  const reference = openDatabase(':memory:')
  try {
    for (let i = 0; i <= schemaVersion; i++) {
      if (i > 0) reference.exec(migration(i - 1))
      if (actual === signature(reference) && (version === 0 || version === i)) return i
    }
  } finally {
    reference.close()
  }
  throw new Error('Unrecognized database layout or schema version. No automatic repair was attempted.')
}

export const backupDirectory = () => databaseFile() + '.backups'
export const backupPattern = /^(?:backup|rollback)-[a-f0-9-]{36}$/

export function snapshot(prefix: 'backup' | 'pre-upgrade' | 'rollback') {
  const directory = backupDirectory()
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const id = prefix + '-' + randomUUID()
  const temporary = path.join(directory, id + '.pending')
  const source = openDatabase(databaseFile(), true)
  try {
    // A single snapshot includes committed WAL data and all in-database photos.
    source.prepare('VACUUM INTO ?').run(temporary)
  } finally {
    source.close()
  }
  chmodSync(temporary, 0o600)
  const copy = openDatabase(temporary, true)
  try {
    verify(copy)
    const version = detectSchema(copy)
    if (prefix !== 'pre-upgrade' && version !== schemaVersion) throw new Error('Unexpected backup schema.')
  } finally {
    copy.close()
  }
  renameSync(temporary, path.join(directory, id + '.db'))
  return id
}
