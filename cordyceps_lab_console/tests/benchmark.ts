import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import path from 'node:path'
import express from 'express'
import { migration, openDatabase, schemaVersion } from '../server/storage'

// Always generate a private test DB before importing the Prisma singleton.
const directory = mkdtempSync(path.join(tmpdir(), 'labos-benchmark-'))
const filename = path.join(directory, 'benchmark.db')
process.env.DATABASE_URL = 'file:' + filename

function seed() {
  const db = openDatabase(filename)
  try {
    for (let n = 0; n < schemaVersion; n++) db.exec(migration(n))
    db.exec(`
      BEGIN;
      CREATE TEMP TABLE seq (n INTEGER PRIMARY KEY);
      WITH RECURSIVE ns(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM ns WHERE n<99999) INSERT INTO seq SELECT n FROM ns;
      INSERT INTO Batch(id,batchCode,qrToken,barcodeValue,dateCreated,updatedAt,jarCount)
        SELECT 'b'||n, 'SYN-'||n, 'label-'||n, 'bar-'||n, 1767225600000+n*60000, 1767225600000+n*60000, 5 FROM seq WHERE n<10000;
      INSERT INTO Jar(id,jarCode,batchId,sequenceNumber,qrToken,updatedAt)
        SELECT 'j'||n, 'SYNJ-'||n, 'b'||(n%10000), (n/10000)+1, 'jar-label-'||n, 1767225600000 FROM seq WHERE n<50000;
      INSERT INTO ActivityLog(id,type,processType,activityDateTime,timestamp,updatedAt,operator,description,detailsJson,batchId,jarId)
        SELECT 'a'||n, kind, kind, t, t, t, 'Sample', 'Benchmark fixture',
          CASE kind WHEN 'Harvest' THEN '{"dryYield":"1.25","freshYield":"2.50"}'
                    WHEN 'Equipment maintenance' THEN '{"equipmentId":"Example"}'
                    WHEN 'Contamination observation' THEN '{"affectedJarCount":"1","jarsCulled":"1"}' ELSE '{}' END,
          'b'||(n%10000), 'j'||(n%50000)
        FROM (
          SELECT n, 1767225600000+n*60000 AS t,
            CASE (n/10000) WHEN 0 THEN 'Harvest' WHEN 1 THEN 'Equipment maintenance'
              WHEN 2 THEN 'Contamination observation' ELSE 'Other / custom activity' END AS kind
          FROM seq
        );
      INSERT INTO SensorSnapshot(id,activityId,batchId,temperatureC,temperatureStatus,roomLocation,source,capturedAt)
        SELECT 's'||n, 'a'||n, 'b'||(n%10000), n%10, 'home_assistant', 'Example', 'home_assistant', 1767225600000+n*60000 FROM seq WHERE n%4=0;
      INSERT INTO ActivityPhoto(id,activityId,batchId,localPath,originalFilename,mimeType,data,createdAt)
        SELECT 'p'||n, 'a'||n, 'b'||(n%10000), '', 'sample.jpg', 'image/jpeg', zeroblob(8192), 1767225600000+n*60000 FROM seq WHERE n%10=0;
      COMMIT;
    `)
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined)
    console.log(process.version, cpus()[0].model, 'DB bytes', statSync(filename).size)
  } finally {
    db.close()
  }
}

async function measure() {
  const { prisma } = await import('../server/db')
  const { reporting } = await import('../server/reporting')
  const { workspace } = await import('../server/workspace')
  const { records } = await import('../server/records')
  const { cultivationReport } = await import('../server/cultivation-report')
  const app = express()
  app.use('/api', reporting, records, workspace)
  app.get('/api/reports/cultivation', cultivationReport)
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address === 'object')
    const base = 'http://127.0.0.1:' + address.port + '/api/'
    const paths = [
      'dashboard?from=2026-01-01T00:00:00Z&to=2026-02-01T00:00:00Z',
      'batches?compact=1&limit=25',
      'batches?compact=1&limit=25&q=SYN-9999',
      'activities?after=a50000',
      'batches/b90?compact=1',
      'photos?batchId=b90',
      'photos/p990',
      'reports/cultivation?compact=1&batchId=b90',
      'reports/cultivation?compact=1&view=production',
      'reports/cultivation?compact=1',
    ]
    for (const endpoint of paths) {
      const times: number[] = []
      let bytes = 0
      for (let run = 0; run < 6; run++) {
        const start = performance.now()
        const response = await fetch(base + endpoint)
        const data = await response.arrayBuffer()
        if (run) times.push(performance.now() - start)
        bytes = data.byteLength
        assert.equal(response.status, 200, Buffer.from(data).toString().slice(0, 500))
        if (endpoint.startsWith('photos/')) assert.equal(bytes, 8192)
        else {
          const result = JSON.parse(Buffer.from(data).toString())
          if (endpoint.startsWith('dashboard')) {
            assert.equal(result.activeJars, 40000)
            assert.equal(result.dryYieldG, 12500)
          }
          if (endpoint.startsWith('photos?')) {
            assert.equal(result.length, 10)
            assert(result.every((r: object) => !('data' in r)))
          }
          if (endpoint.startsWith('activities')) {
            assert.equal(result.length, 100)
            assert.equal(result[0].id, 'a49999')
          }
          if (endpoint.startsWith('batches?')) assert.equal(result.length, endpoint.includes('&q=') ? 1 : 25)
          if (endpoint.startsWith('batches/')) assert.equal(result.jars.length, 5)
          if (endpoint.includes('view=production')) {
            assert.equal(result.total, 10000)
            assert.equal(result.summary.breakdown.pages, 1000)
          }
          if (endpoint === 'reports/cultivation?compact=1') assert.equal(result.total, 100000)
        }
      }
      times.sort((a, b) => a - b)
      console.log(endpoint, bytes, 'bytes', 'median', times[2].toFixed(1), 'ms', 'range', times[0].toFixed(1), times[4].toFixed(1))
    }
  } finally {
    server.close()
    await prisma.$disconnect()
  }
}

try {
  seed()
  await measure()
} finally {
  rmSync(directory, { recursive: true, force: true })
}
