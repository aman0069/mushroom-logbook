import assert from 'node:assert/strict'
import express from 'express'
import { mkdtempSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { migration, openDatabase, schemaVersion } from '../server/storage'
import type { Report, RecordRow } from '../src/features/analytics/report'
import { reportDates } from '../src/features/analytics/dates'

const directory = mkdtempSync(path.join(tmpdir(), 'labos-reports-'))
const filename = path.join(directory, 'reports.db')
process.env.DATABASE_URL = 'file:' + filename
const db = openDatabase(filename)
try {
  for (let n = 0; n < schemaVersion; n++) db.exec(migration(n))
} finally {
  db.close()
}

const { prisma } = await import('../server/db')
const { reporting } = await import('../server/reporting')
const { cultivationReport } = await import('../server/cultivation-report')
const api = express()
api.use('/api', reporting)
api.get('/api/reports/cultivation', cultivationReport)
const server = api.listen(0, '127.0.0.1')
try {
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address === 'object')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  const url = base + 'reports/cultivation?compact=1'
  const date = new Date('2026-03-31T20:00:00.000Z')
  const range = reportDates('month', 'Asia/Kolkata', '', '', date)
  assert.deepEqual(range, { from: '2026-03-31T18:30:00.000Z', to: '2026-04-30T18:30:00.000Z' })
  assert.deepEqual(reportDates('previous', 'Asia/Kolkata', '', '', date), {
    from: '2026-02-28T18:30:00.000Z', to: range.from,
  })
  assert.deepEqual(reportDates('custom', 'America/New_York', '2026-03-08', '2026-03-08'), {
    from: '2026-03-08T05:00:00.000Z', to: '2026-03-09T04:00:00.000Z',
  })
  assert.throws(() => reportDates('custom', 'UTC', '2026-01-02', '2026-01-01'))
  await prisma.batch.createMany({
    data: ['A', 'B'].map(id => ({
      id, batchCode: 'Batch ' + id, status: id === 'A' ? 'active' : 'archived', qrToken: id,
      barcodeValue: id, jarCount: 20,
    })),
  })
  await prisma.jar.create({ data: { id: 'jar', jarCode: 'Jar 1', qrToken: 'jar', batchId: 'A', sequenceNumber: 1 } })
  const common = { activityDateTime: date, batchId: 'A', description: 'Fixture', operator: 'Operator' }
  const harvest = { ...common, type: 'Harvest', detailsJson: '{"dryYield":"1.5","freshYield":"0"}' }
  await prisma.activityLog.createMany({
    data: [
      ...Array.from({ length: 505 }, (_, i) => ({
        ...harvest, id: 'row-' + i, processType: i % 2 ? 'Harvest' : null,
      })),
      { ...harvest, id: 'deleted', deletedAt: new Date(), notes: 'Deleted', operator: null },
      { ...harvest, id: 'missing', batchId: 'B', detailsJson: '{"freshYield":-4,"dryYield":"3oops"}' },
      { ...common, id: 'cull', jarId: 'jar', type: 'Contamination observation', detailsJson: '{"affectedJarCount":2,"jarsCulled":"1"}' },
      { ...common, id: 'deleted-cull', type: 'Contamination observation', deletedAt: new Date(), detailsJson: '{"jarsCulled":"5"}' },
      { ...common, id: 'service', type: 'Equipment maintenance', detailsJson: '{"equipmentId":"unit-42"}' },
      { ...common, id: 'clean', type: 'Cleaning / sanitation', notes: '<script>alert(42)</script>', operator: null },
    ],
  })
  await prisma.sensorSnapshot.createMany({
    data: ['deleted', 'clean'].map(activityId => ({
      activityId, lux: activityId === 'clean' ? 0 : 10, roomLocation: 'Room 1',
    })),
  })
  const get = async <T = Report>(path: string): Promise<T> => {
    const response = await fetch(path)
    assert.equal(response.status, 200)
    return response.json() as Promise<T>
  }
  const dash = await get<{ activeBatches: number; activeJars: number; incomplete: number; recent: unknown[]; dryYieldG: number }>(base + 'dashboard?' + new URLSearchParams(range))
  assert.equal(dash.activeBatches, 1)
  assert.equal(dash.activeJars, 19)
  assert.equal(dash.incomplete, 1)
  assert.equal(dash.recent.length, 5)
  assert.equal(dash.dryYieldG, 757.5)
  assert.equal((await fetch(base + 'dashboard?from=invalid')).status, 400)

  const report = await get(url)
  assert.equal(report.total, 509)
  assert.equal(report.summary.harvestCount, 506)
  assert.equal(report.summary.harvestsWithDryWeight, 505)
  assert.equal(report.summary.dryYieldG, 757.5)
  assert.equal(report.summary.freshYieldG, 0)
  assert.equal(report.summary.recordedJars, 40)
  assert.equal(report.summary.linkedJars, 1)
  assert.equal(report.summary.activitiesWithReadings, 1)
  assert.deepEqual(report.batches, [])
  const losses = (await get(url + '&view=losses')).summary
  assert.equal(losses.observedBatches, 2)
  assert.equal(losses.affectedBatches, 1)
  assert.equal(losses.affectedJarCount, 2)
  assert.equal(losses.jarsCulled, 1)
  const production = await get(url + '&view=production')
  assert.equal(production.summary.breakdown.rows[0].dryYieldG, 757.5)
  assert.equal(production.summary.breakdown.rows[1].freshYieldG, null)
  assert.equal((await get(url + '&view=equipment')).total, 2)
  assert.equal((await get(url + '&view=equipment&q=unit-42')).total, 1)
  const environment = await get(url + '&view=environment')
  assert.equal(environment.total, 1)
  assert.equal(environment.summary.rooms[0]._avg.lux, 0)
  assert.equal((await get(url + '&view=batches&batchId=B')).total, 1)
  assert.equal((await get(url + '&view=production&page=20')).rows.length, 25)
  const json = await get<RecordRow[]>(url + '&format=export&page=2')
  assert.equal(json.length, 509)
  assert.equal(new Set(json.map((r: { id: string }) => r.id)).size, 509)
  assert.equal(json.some((r: { id: string }) => r.id === 'deleted'), false)
  const csv = await fetch(url + '&format=csv').then(r => r.text())
  assert.equal(csv.trim().split('\r\n').length, 510)
  const html = await fetch(url + '&format=print').then(r => r.text())
  assert.match(html, /509 records/)
  assert.match(html, /Fresh 0 g · Dry 757.5 g/)
  assert.doesNotMatch(html, /<script>/)
  assert.match(html, /&lt;script&gt;/)
  await prisma.activityLog.update({ where: { id: 'missing' }, data: { detailsJson: '{"dryYield":"0.5"}' } })
  const canonical = await get<typeof dash>(base + 'dashboard?' + new URLSearchParams(range))
  assert.equal(canonical.dryYieldG, 758)
  await prisma.activityLog.update({ where: { id: 'missing' }, data: { detailsJson: '{"dryYield":"+.5"}' } })
  const legacy = await get<typeof dash>(base + 'dashboard?' + new URLSearchParams(range))
  assert.equal(legacy.dryYieldG, 758)
  console.log('Reporting checks passed, including multi-page exports, soft deletion, date ranges and missing measurements.')
} finally {
  server.close()
  await prisma.$disconnect()
  rmSync(directory, { force: true, recursive: true })
}
