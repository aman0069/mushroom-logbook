import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { detectSchema, migration, openDatabase, schemaVersion, verify } from '../server/storage'

const directory = mkdtempSync(path.join(tmpdir(), 'labos-upgrade-'))
const originalDate = Date.parse('2024-09-02T11:37:19.115Z')

function migrate(filename: string, expected = 0) {
  const child = spawnSync(process.execPath, ['--import', 'tsx', 'server/migrate.ts'], {
    encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'file:' + filename },
  })
  assert.equal(child.status, expected, child.stderr)
}

function legacy(filename: string, revision: number) {
  const db = openDatabase(filename)
  try {
    for (let index = 0; index < revision; index++) db.exec(migration(index))
    // The original add-on used db push, producing no _prisma_migrations.
    db.exec(`
      INSERT INTO Batch(id,batchCode,qrToken,barcodeValue,jarCount,updatedAt)
        VALUES ('original','AC-20240902-01','stable-batch-token','AC-20240902-01',1,${originalDate});
      INSERT INTO Jar(id,jarCode,batchId,sequenceNumber,qrToken,updatedAt)
        VALUES ('original-jar','AC-20240902-01-J001','original',1,'stable-jar-token',${originalDate});
      INSERT INTO ActivityLog(id,type,description,activityDateTime,timestamp,batchId,jarId,clientRequestId,detailsJson)
        VALUES ('original-log','Cleaning / sanitation','Legacy',${originalDate-60_000},${originalDate},
          'original','original-jar','old-client-request-id','unstructured legacy text');
      INSERT INTO SensorSnapshot(id,activityId,batchId,temperatureC)
        VALUES ('original-snapshot','original-log','original',23);
      INSERT INTO ActivityPhoto(id,activityId,batchId,localPath,originalFilename,mimeType)
        VALUES ('original-photo','original-log','original','archive/old.jpg','old.jpg','image/jpeg');
      INSERT INTO ContaminationEvent(id,batchId,jarId,lostJarCount)
        VALUES ('original-event','original','original-jar',1);
    `)
  } finally { db.close() }
}

async function upgrade(revision: number) {
  const filename = path.join(directory, `v${revision}.db`)
  legacy(filename, revision)
  migrate(filename)
  migrate(filename)
  const files = readdirSync(filename + '.backups')
  assert.equal(files.length, 1, 'A clean reboot must not repeat an upgrade.')
  assert.match(files[0], /^pre-upgrade-.*\.db$/)
  const original = openDatabase(path.join(filename + '.backups', files[0]), true)
  try {
    verify(original)
    assert.equal(detectSchema(original), revision)
    assert.equal(original.prepare('SELECT id FROM ActivityLog').get()?.id, 'original-log')
  } finally { original.close() }
  const db = openDatabase(filename, true)
  try {
    verify(db)
    assert.equal(detectSchema(db), schemaVersion)
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, schemaVersion)
  } finally { db.close() }

  const prisma = new PrismaClient({ datasourceUrl: 'file:' + filename })
  try {
    const row = await prisma.activityLog.findUniqueOrThrow({
      where: { clientRequestId: 'old-client-request-id' },
      include: { batch: true, jar: true, sensorSnapshots: true, photos: true },
    })
    assert.equal(row.activityDateTime.getTime(), originalDate - 60_000)
    assert.equal(row.timestamp.getTime(), originalDate)
    assert.equal(row.updatedAt.getTime(), originalDate)
    assert.equal(row.deletedAt, null)
    assert.equal(row.version, 1)
    assert.equal(row.detailsJson, 'unstructured legacy text')
    assert.equal(row.batch?.qrToken, 'stable-batch-token')
    assert.equal(row.jar?.qrToken, 'stable-jar-token')
    assert.equal(row.sensorSnapshots[0].temperatureC, 23)
    assert.equal(row.photos[0].localPath, 'archive/old.jpg')
    assert.equal(await prisma.contaminationEvent.count(), 1)
    assert.equal(await prisma.cultureFlask.count(), 46)
  } finally { await prisma.$disconnect() }
}

try {
  const fresh = path.join(directory, 'new.db')
  migrate(fresh)
  const db = openDatabase(fresh)
  assert.equal(detectSchema(db), schemaVersion)
  db.close()
  for (const revision of [1, 2, 3, 4]) await upgrade(revision)

  const newer = path.join(directory, 'newer.db')
  legacy(newer, 4)
  const altered = openDatabase(newer)
  altered.exec('ALTER TABLE Batch ADD COLUMN future TEXT')
  altered.close()
  migrate(newer, 1)
  const after = openDatabase(newer, true)
  assert.equal(after.prepare('SELECT count(*) n FROM ActivityLog').get()?.n, 1)
  assert.equal(after.prepare("SELECT count(*) n FROM pragma_table_info('ActivityLog') WHERE name='version'").get()?.n, 0)
  after.close()

  const broken = path.join(directory, 'broken.db')
  legacy(broken, 4)
  const unlinked = openDatabase(broken)
  unlinked.exec("PRAGMA foreign_keys=OFF; UPDATE ActivityLog SET jarId='missing';")
  unlinked.close()
  migrate(broken, 1)
  const stopped = openDatabase(broken, true)
  assert.equal(detectSchema(stopped), 4)
  stopped.close()
  console.log('Upgrade tests passed: fresh, 4 legacy versions, pre-upgrade copies, repeat boot, drift and broken FK rejection.')
} finally {
  rmSync(directory, { recursive: true, force: true })
}
