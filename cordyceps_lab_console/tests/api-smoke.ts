import assert from 'node:assert/strict'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const databasePath = path.resolve('.tmp-api-smoke.db')
const port = '3123'
const prismaCli = path.resolve('node_modules/prisma/build/index.js')
const tsxCli = path.resolve('node_modules/tsx/dist/cli.mjs')

const homeAssistantToken = 'smoke-test-home-assistant-token'
const homeAssistantStates = [
  { entity_id: 'sensor.thermometer', state: '77', attributes: { friendly_name: 'A. Thermometer', device_class: 'temperature', unit_of_measurement: '°F' } },
  { entity_id: 'sensor.lighting', state: 'unavailable', attributes: { friendly_name: 'B. Lighting', unit_of_measurement: 'lx' } },
  { entity_id: 'sensor.carbon_dioxide', state: '650000', attributes: { friendly_name: 'C. Carbon dioxide', device_class: 'carbon_dioxide', unit_of_measurement: 'ppb' } },
  { entity_id: 'sensor.kelvin', state: '298.15', attributes: { friendly_name: 'D. Kelvin', unit_of_measurement: 'K' } },
  { entity_id: 'sensor.filter_battery', state: '88', attributes: { friendly_name: 'E. CO₂ monitor battery', device_class: 'battery', unit_of_measurement: '%' } },
  { entity_id: 'sensor.manual', state: '15' },
  { entity_id: 'switch.lights', state: 'on', attributes: { friendly_name: 'Lights' } },
]

function startHomeAssistantStub() {
  let rejectCatalog = false
  const server = createServer((req, res) => {
    const path = req.url ?? ''
    const catalog = path === '/core/api/states'
    if (req.method !== 'GET' || req.headers.authorization !== `Bearer ${homeAssistantToken}` || (catalog && rejectCatalog)) {
      res.writeHead(403).end(`Private upstream error: ${homeAssistantToken}`)
      return
    }
    const data = catalog ? homeAssistantStates : homeAssistantStates.find(({ entity_id }) => path === `/core/api/states/${entity_id}`)
    if (!data) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
  })
  return { server, rejectCatalog: () => { rejectCatalog = true } }
}

function run(commandName: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(commandName, args, { env: { ...process.env, ...env }, stdio: 'ignore' })
    child.once('error', reject)
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`${commandName} exited with ${code}`)))
  })
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`)
      if (response.ok) return
    } catch {
      // The server may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('API did not become healthy')
}

async function checkHomeAssistant(rejectCatalog: () => void) {
  const api = `http://127.0.0.1:${port}/api`
  const endpoint = `${api}/home-assistant/entities`
  const response = await fetch(endpoint)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), {
    status: 'ready',
    entities: [
      { entityId: 'sensor.thermometer', name: 'A. Thermometer', unit: '°F', metric: 'temperature' },
      { entityId: 'sensor.lighting', name: 'B. Lighting', unit: 'lx', metric: 'lux' },
      { entityId: 'sensor.carbon_dioxide', name: 'C. Carbon dioxide', unit: 'ppb', metric: 'co2' },
      { entityId: 'sensor.kelvin', name: 'D. Kelvin', unit: 'K', metric: 'temperature' },
      { entityId: 'sensor.filter_battery', name: 'E. CO₂ monitor battery', unit: '%', metric: null },
      { entityId: 'sensor.manual', name: 'sensor.manual', unit: null, metric: null },
    ],
  })

  rejectCatalog()
  const failure = await fetch(endpoint)
  assert.equal(failure.status, 502)
  assert.deepEqual(await failure.json(), { error: 'Home Assistant sensor entities could not be loaded.' })

  const processType = 'Other / custom activity'
  const clientRequestId = 'smoke-home-assistant-sensors'
  const capture = await fetch(`${api}/activities`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      processType,
      clientRequestId,
      sensorInputs: [
        { roomLocation: 'Grow room', metric: 'temperature', entityId: 'sensor.thermometer' },
        { roomLocation: 'Grow room', metric: 'co2', entityId: 'sensor.carbon_dioxide' },
        { roomLocation: 'Mismatched mapping', metric: 'humidity', entityId: 'sensor.thermometer' },
        { roomLocation: 'Kelvin mapping', metric: 'temperature', entityId: 'sensor.kelvin' },
        { roomLocation: 'Manual mapping', metric: 'temperature', entityId: 'sensor.manual' },
      ],
    }),
  })
  assert.equal(capture.status, 201)
  const activities = await fetch(`${api}/activities?${new URLSearchParams({ process: processType })}`).then((result) => result.json())
  const record = activities.find((entry: { clientRequestId: string }) => entry.clientRequestId === clientRequestId)
  const snapshots = new Map<string, { temperatureC: number | null; co2Ppm: number | null; humidityRh: number | null; humidityStatus: string; metadataJson: string }>(
    record.sensorSnapshots.map((snapshot: { roomLocation: string }) => [snapshot.roomLocation, snapshot]),
  )
  const growRoom = snapshots.get('Grow room')!
  assert.equal(growRoom.temperatureC, 25)
  assert.equal(growRoom.co2Ppm, 650)
  assert.equal(JSON.parse(growRoom.metadataJson).temperature.rawUnit, '°F')
  assert.equal(snapshots.get('Kelvin mapping')?.temperatureC, 25)
  assert.equal(snapshots.get('Manual mapping')?.temperatureC, 15)
  assert.equal(snapshots.get('Mismatched mapping')?.humidityRh, null)
  assert.equal(snapshots.get('Mismatched mapping')?.humidityStatus, 'unavailable')
}

async function checkCultivationReport(batchId: string) {
  const prisma = new PrismaClient({ datasourceUrl: `file:${databasePath}` })
  const activityDateTime = new Date('2025-05-11T08:00:00Z')
  const reportUrl = `http://127.0.0.1:${port}/api/reports/cultivation`
  try {
    await prisma.activityLog.createMany({
      data: Array.from({ length: 102 }, (_, index) => ({
        id: `report-${String(index).padStart(3, '0')}`,
        type: 'Harvest',
        processType: index % 2 ? 'Harvest' : null,
        activityDateTime,
        timestamp: index ? new Date('2025-05-11T10:00:00Z') : activityDateTime,
        description: 'Report test harvest',
        operator: '=1+1',
        notes: 'Lot sample, "A"',
        detailsJson: index === 0 ? 'legacy invalid JSON' : '{"freshYield":"2.5","dryYield":"0","dryingMethod":"Recorded method","quality":"Released"}',
        batchId,
      })),
    })
    await prisma.activityLog.createMany({
      data: [
        { id: 'report-contamination', type: 'Contamination observation', batchId, activityDateTime, timestamp: activityDateTime, description: 'Report test observation', detailsJson: '{"affectedJarCount":2,"contaminationType":"Observed growth","disposition":"Isolated"}' },
        { id: 'report-flask', type: 'Liquid culture contamination', batchId, activityDateTime, timestamp: activityDateTime, description: 'Report test flask', detailsJson: '{"contaminationType":"Unconfirmed"}' },
      ],
    })
    await prisma.sensorSnapshot.create({ data: { activityId: 'report-000', batchId, lux: 0, luxStatus: 'home_assistant' } })

    const filters = new URLSearchParams({
      from: activityDateTime.toISOString(),
      to: '2025-05-11T08:00:01Z',
      batchId,
      process: 'Harvest',
      q: 'lot sample',
    })
    const report = await fetch(`${reportUrl}?${filters}&page=2`)
    assert.equal(report.status, 200)
    const result = await report.json()
    assert.equal(result.total, 102)
    assert.equal(result.page, 2)
    assert.equal(result.rows.length, 25)
    assert.equal(result.rows[0].id, 'report-076')
    assert.equal(result.summary.activityCount, 102)
    assert.equal(result.summary.batchCount, 1)
    assert.equal(result.summary.harvestCount, 102)
    assert.equal(result.summary.harvestsWithFreshWeight, 101)
    assert.equal(result.summary.harvestsWithDryWeight, 101)
    assert.equal(result.summary.freshYieldG, 252.5)
    assert.equal(result.summary.dryYieldG, 0)
    assert.equal(result.summary.contaminationCount, 0)
    assert.equal(result.summary.activitiesWithReadings, 1)

    const csv = await fetch(`${reportUrl}?${filters}&format=csv&page=2`)
    assert.equal(csv.status, 200)
    assert.match(csv.headers.get('content-disposition') ?? '', /cultivation-report\.csv/)
    const csvBody = await csv.text()
    assert.equal(csvBody.split('\r\n').filter(Boolean).length, 103)
    assert.match(csvBody, /"'=1\+1"/)
    assert.match(csvBody, /"Lot sample, ""A"""/)
    assert.match(csvBody, /"report-000"/)
    assert.match(csvBody, /"Recorded method","Released","","","","2025-05-11T10:00:00.000Z"/)

    const allProcesses = new URLSearchParams({ from: activityDateTime.toISOString(), to: '2025-05-11T08:00:01Z', batchId })
    const contaminationReport = await fetch(`${reportUrl}?${allProcesses}`)
    assert.equal(contaminationReport.status, 200)
    const contaminationResult = await contaminationReport.json()
    assert.equal(contaminationResult.summary.contaminationCount, 2)
    assert.equal(contaminationResult.rows.find((row: { id: string }) => row.id === 'report-contamination')?.affectedJarCount, 2)
    const contaminationCsv = await fetch(`${reportUrl}?${allProcesses}&format=csv&process=Contamination+observation`)
    assert.equal(contaminationCsv.status, 200)
    assert.match(await contaminationCsv.text(), /"2","Observed growth","Isolated",""/)

    const exclusiveEnd = await fetch(`${reportUrl}?process=Harvest&to=${encodeURIComponent(activityDateTime.toISOString())}`)
    assert.equal(exclusiveEnd.status, 200)
    assert.equal((await exclusiveEnd.json()).total, 0)
    assert.equal((await fetch(`${reportUrl}?from=invalid`)).status, 400)
  } finally {
    await prisma.$disconnect()
  }
}

async function checkDataExports(databasePath: string) {
  const prisma = new PrismaClient({ datasourceUrl: `file:${databasePath}` })
  try {
    await prisma.activityLog.create({
      data: {
        id: 'export-formula-test',
        type: 'Other / custom activity',
        processType: 'Other / custom activity',
        description: 'Formula safety test',
        operator: '=SUM(1,2)',
        notes: '@unsafe',
        detailsJson: '{"sample":"Export test"}',
      },
    })
  } finally {
    await prisma.$disconnect()
  }

  const api = `http://127.0.0.1:${port}/api/export`
  const jsonResponse = await fetch(`${api}/data`)
  assert.equal(jsonResponse.status, 200)
  assert.equal(jsonResponse.headers.get('cache-control'), 'no-store')
  assert.match(jsonResponse.headers.get('content-disposition') ?? '', /AryaShrooms-LabOS-data-\d{4}-\d{2}-\d{2}\.json/)
  const json = await jsonResponse.json()
  assert.equal(json.schema, 'arya-shrooms-labos-data')
  assert.equal(json.exportVersion, '1.0')
  assert.ok(!Object.hasOwn(json, 'settings'))
  assert.ok(Number.isFinite(Date.parse(json.exportedAt)))
  for (const key of ['batches', 'jars', 'activityLogs', 'activityPhotos', 'sensorSnapshots', 'contaminationEvents', 'cultureFlasks', 'cultureFlaskLogs']) {
    assert.ok(Array.isArray(json[key]), `${key} should be an array`)
  }
  assert.ok(json.activityLogs.some((activity: { id: string }) => activity.id === 'export-formula-test'))

  const csvResponse = await fetch(`${api}/activities.csv`)
  assert.equal(csvResponse.status, 200)
  assert.equal(csvResponse.headers.get('cache-control'), 'no-store')
  assert.match(csvResponse.headers.get('content-disposition') ?? '', /AryaShrooms-LabOS-activities-\d{4}-\d{2}-\d{2}\.csv/)
  const csv = await csvResponse.text()
  assert.match(csv, /"Activity ID","Activity timestamp \(UTC\)","Process"/)
  assert.match(csv, /"'=SUM\(1,2\)"/)
  assert.match(csv, /"'@unsafe"/)
  assert.match(csv, /"export-formula-test"/)
}

async function checkTraceability(otherBatchId: string, flaskId: string, backdatedFlaskId: string) {
  const api = `http://127.0.0.1:${port}/api`
  const post = (body: Record<string, unknown>) => fetch(`${api}/activities`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const activityTimeZone = 'Asia/Kolkata'
  const localMidnight = '2024-07-18T18:30:00.000Z'
  const badTimeZone = await post({
    processType: 'Fill jars with rice', activityDateTime: localMidnight, activityTimeZone: 'Invalid/Zone',
    clientRequestId: 'traceability-bad-tz',
  })
  assert.equal(badTimeZone.status, 400)

  const prep = await post({
    processType: 'Fill jars with rice', activityDateTime: localMidnight, activityTimeZone,
    clientRequestId: 'traceability-midnight-prep',
  })
  assert.equal(prep.status, 201)
  const { batchId, batchCode } = await prep.json()
  assert.match(batchCode, /^AC-20240719-/)

  const run = await post({
    processType: 'Autoclave run', activityDateTime: '2024-07-18T20:00:00Z', activityTimeZone,
    jarCount: 2, createJarLabels: true, clientRequestId: 'traceability-midnight-autoclave',
  })
  assert.equal(run.status, 201)
  assert.equal((await run.json()).batchId, batchId)
  const batchUrl = `${api}/batches/${batchId}`
  const initialBatch = await fetch(batchUrl).then((response) => response.json())
  assert.equal(initialBatch.jars.length, 2)
  const jarId = initialBatch.jars[0].id

  const transferProcess = 'Dark-room to light-room transfer'
  const jarEvent = {
    processType: transferProcess, activityDateTime: '2024-07-19T10:00:00Z', activityTimeZone,
    jarIds: [jarId], detailsJson: { destination: 'Room B' }, clientRequestId: 'traceability-scan-transfer',
  }
  const mismatched = await post({ ...jarEvent, batchId: otherBatchId })
  assert.equal(mismatched.status, 400)
  const transfer = await post(jarEvent)
  assert.equal(transfer.status, 201)
  const linked = await transfer.json()
  assert.equal(linked.batchId, batchId)
  assert.equal(linked.batchCode, batchCode)
  const retry = await post(jarEvent)
  assert.equal(retry.status, 200)
  assert.equal((await retry.json()).activityId, linked.activityId)

  const contamination = await post({
    processType: 'Contamination observation', activityDateTime: '2024-07-19T14:00:00Z',
    batchId, jarIds: [jarId], detailsJson: { affectedJarCount: '1' }, clientRequestId: 'traceability-contamination',
  })
  assert.equal(contamination.status, 201)
  const afterJar = await fetch(batchUrl).then((response) => response.json())
  assert.equal(afterJar.currentStage, 'Autoclaved')
  assert.equal(afterJar.jars[0].currentLocation, 'Room B')
  assert.equal(afterJar.jars[0].currentStage, transferProcess)
  assert.equal(afterJar.jars[1].currentLocation, null)

  const history = await fetch(`${api}/activities?${new URLSearchParams({ process: transferProcess })}`).then((response) => response.json())
  assert.equal(history.length, 1)
  assert.equal(history[0].jar.id, jarId)
  assert.equal(history[0].activityDateTime, '2024-07-19T10:00:00.000Z')
  assert.notEqual(history[0].timestamp, history[0].activityDateTime)

  const batchTransfer = await post({
    processType: transferProcess, activityDateTime: '2024-07-19T11:00:00Z',
    batchId, detailsJson: { destination: 'Room C' }, clientRequestId: 'traceability-batch-transfer',
  })
  assert.equal(batchTransfer.status, 201)
  const inoculation = await post({
    processType: 'Inoculation', activityDateTime: '2024-07-19T09:00:00Z',
    batchId, cultureFlaskId: flaskId, clientRequestId: 'traceability-flask-source',
  })
  assert.equal(inoculation.status, 201)
  const inoculationHistory = await fetch(`${api}/activities?process=Inoculation`).then((response) => response.json())
  assert.equal(inoculationHistory[0].cultureFlaskLog.flask.id, flaskId)
  assert.equal(inoculationHistory[0].cultureFlaskLog.flask.status, 'Prepared')
  const afterBatch = await fetch(batchUrl).then((response) => response.json())
  assert.equal(afterBatch.currentLocation, 'Room C')
  assert.equal(afterBatch.currentStage, transferProcess)

  const flaskRecords = [
    { processType: 'Liquid culture use', activityDateTime: '2024-07-19T13:00:00Z', notes: 'Most recent record', detailsJson: { sourceCulture: 'Current reference' } },
    { processType: 'Liquid culture preparation', activityDateTime: '2024-07-19T12:00:00Z', notes: 'Late entry', detailsJson: { sourceCulture: 'Earlier reference' } },
    { processType: 'Liquid culture preparation', activityDateTime: '2024-07-19T11:00:00Z', notes: 'Earlier preparation' },
  ]
  for (const [index, record] of flaskRecords.entries()) {
    const response = await post({ ...record, cultureFlaskId: backdatedFlaskId, clientRequestId: `traceability-backdated-flask-${index}` })
    assert.equal(response.status, 201)
  }
  const flaskInventory = await fetch(`${api}/culture-flasks`).then((response) => response.json())
  const backdatedFlask = flaskInventory.find(({ id }: { id: string }) => id === backdatedFlaskId)
  assert.equal(backdatedFlask.status, 'Used')
  assert.equal(backdatedFlask.preparedAt, '2024-07-19T12:00:00.000Z')
  assert.equal(backdatedFlask.sourceCulture, 'Current reference')
  assert.equal(backdatedFlask.notes, 'Most recent record')
  assert.equal(backdatedFlask.logs.length, 3)
}

async function main() {
  if (existsSync(databasePath)) rmSync(databasePath)
  writeFileSync(databasePath, '')
  await run(process.execPath, [prismaCli, 'db', 'push', '--skip-generate', '--accept-data-loss'], { DATABASE_URL: `file:${databasePath}` })
  const homeAssistant = startHomeAssistantStub()
  await new Promise<void>((resolve, reject) => {
    homeAssistant.server.once('error', reject).listen(0, '127.0.0.1', resolve)
  })
  const homeAssistantPort = (homeAssistant.server.address() as AddressInfo).port
  const server: ChildProcess = spawn(process.execPath, [tsxCli, 'server/index.ts'], {
    env: {
      ...process.env,
      DATABASE_URL: `file:${databasePath}`,
      PORT: port,
      HA_URL: `http://127.0.0.1:${homeAssistantPort}/core/`,
      HA_TOKEN: homeAssistantToken,
    },
    stdio: 'inherit',
  })
  try {
    await waitForHealth()
    await checkHomeAssistant(homeAssistant.rejectCatalog)
    const missingRequestId = await fetch(`http://127.0.0.1:${port}/api/activities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ processType: 'Cleaning / sanitation' }) })
    assert.equal(missingRequestId.status, 400)

    const oversizedAutoclave = await fetch(`http://127.0.0.1:${port}/api/activities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ processType: 'Autoclave run', jarCount: 76, clientRequestId: 'smoke-autoclave-076' }) })
    assert.equal(oversizedAutoclave.status, 400)

    const ricePreparation = await fetch(`http://127.0.0.1:${port}/api/activities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ processType: 'Fill jars with rice', clientRequestId: 'smoke-rice-prep-001' }) })
    assert.equal(ricePreparation.status, 201)
    const prepBatchId = (await ricePreparation.json() as { batchId: string }).batchId
    const nutritionPreparation = await fetch(`http://127.0.0.1:${port}/api/activities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ processType: 'Fill jars with nutritional broth', clientRequestId: 'smoke-nutrition-prep-001' }) })
    assert.equal(nutritionPreparation.status, 201)
    assert.equal((await nutritionPreparation.json() as { batchId: string }).batchId, prepBatchId)

    const fullAutoclave = await fetch(`http://127.0.0.1:${port}/api/activities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ processType: 'Autoclave run', jarCount: 75, clientRequestId: 'smoke-autoclave-075' }) })
    assert.equal(fullAutoclave.status, 201)
    assert.equal((await fullAutoclave.json() as { autoclaveCycleNumber: number }).autoclaveCycleNumber, 1)
    for (const cycle of [2, 3]) {
      const response = await fetch(`http://127.0.0.1:${port}/api/activities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ processType: 'Autoclave run', jarCount: 75, clientRequestId: `smoke-autoclave-cycle-${cycle}` }) })
      assert.equal(response.status, 201)
      assert.equal((await response.json() as { autoclaveCycleNumber: number }).autoclaveCycleNumber, cycle)
    }
    const fourthCycle = await fetch(`http://127.0.0.1:${port}/api/activities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ processType: 'Autoclave run', jarCount: 75, createJarLabels: true, clientRequestId: 'smoke-autoclave-cycle-4' }) })
    assert.equal(fourthCycle.status, 201)
    const { activityId, autoclaveCycleNumber } = await fourthCycle.json()
    assert.equal(autoclaveCycleNumber, 4)
    const api = `http://127.0.0.1:${port}/api`
    const url = `${api}/activities/${activityId}`
    const db = new PrismaClient({ datasourceUrl: `file:${databasePath}` })
    try {
      // Simulate labels created before the run link was introduced.
      await db.jar.updateMany({ data: { autoclaveRunId: null } })
      const edit = await fetch(url, {
        method: 'PATCH', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ operator: 'Editor', notes: 'Corrected', details: { cycle: '2' }, jarCount: 2 }),
      })
      assert.equal(edit.status, 200)
      const row = await db.activityLog.findUniqueOrThrow({ where: { id: activityId } })
      assert.equal(row.notes, 'Corrected')
      assert.equal(row.operator, 'Editor')
      assert.deepEqual(JSON.parse(row.detailsJson!), { autoclaveCycleNumber: 4, cycle: '2' })
      const jars = await db.jar.findMany({ where: { autoclaveRunId: activityId } })
      assert.equal(jars.length, 2)
      const linked = await db.activityLog.create({ data: {
        type: 'Cooling observation', description: 'Linked', jarId: jars[0].id, batchId: prepBatchId,
      } })
      assert.equal((await fetch(url, { method: 'DELETE' })).status, 400)
      assert.equal(await db.jar.count({ where: { autoclaveRunId: activityId } }), 2)
      assert.equal((await fetch(`${api}/activities/${linked.id}`, { method: 'DELETE' })).status, 200)
      assert.equal((await fetch(url, { method: 'DELETE' })).status, 200)
      assert.equal(await db.jar.count({ where: { autoclaveRunId: activityId } }), 0)
    } finally {
      await db.$disconnect()
    }
    const dailyBatches = await fetch(`http://127.0.0.1:${port}/api/batches`).then((response) => response.json()) as Array<{ jarCount: number; activityLogs: Array<{ processType: string }> }>
    assert.equal(dailyBatches.length, 1)
    assert.equal(dailyBatches[0].jarCount, 225)
    assert.equal(dailyBatches[0].activityLogs.filter((activity) => activity.processType === 'Autoclave run').length, 3)

    const flasks = await fetch(`http://127.0.0.1:${port}/api/culture-flasks`).then((response) => response.json()) as Array<{ id: string; capacityMl: number }>
    assert.equal(flasks.length, 46)
    assert.equal(flasks[0].capacityMl, 500)
    const culturePreparation = await fetch(`http://127.0.0.1:${port}/api/activities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ processType: 'Liquid culture preparation', cultureFlaskId: flasks[0].id, operator: 'Smoke test', detailsJson: { strain: 'Cordyceps militaris', sourceCulture: 'LC starter' }, sensorInputs: [{ roomLocation: 'Culture bench', metric: 'temperature', entityId: 'sensor.test_temperature' }], clientRequestId: 'smoke-culture-preparation' }) })
    assert.equal(culturePreparation.status, 201)
    const updatedFlasks = await fetch(`http://127.0.0.1:${port}/api/culture-flasks`).then((response) => response.json()) as Array<{ id: string; status: string; logs: Array<{ activity: { sensorSnapshots: Array<{ roomLocation: string; temperatureStatus: string }> } }> }>
    const preparedFlask = updatedFlasks.find((flask) => flask.id === flasks[0].id)!
    assert.equal(preparedFlask.status, 'Prepared')
    assert.equal(preparedFlask.logs.length, 1)
    assert.equal(preparedFlask.logs[0].activity.sensorSnapshots.find((snapshot) => snapshot.roomLocation === 'Culture bench')?.temperatureStatus, 'unavailable')

    const invalidBatch = await fetch(`http://127.0.0.1:${port}/api/activities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ processType: 'Cleaning / sanitation', batchId: 'missing-batch', clientRequestId: 'smoke-invalid-batch' }) })
    assert.equal(invalidBatch.status, 400)
    assert.deepEqual(await invalidBatch.json(), { error: 'The selected batch was not found.' })

    const body = { processType: 'Cleaning / sanitation', activityDateTime: new Date().toISOString(), notes: 'API smoke test', clientRequestId: 'smoke-request-001' }
    const first = await fetch(`http://127.0.0.1:${port}/api/activities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal(first.status, 201)
    const second = await fetch(`http://127.0.0.1:${port}/api/activities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal(second.status, 200)
    const activities = await fetch(`http://127.0.0.1:${port}/api/activities`).then((response) => response.json()) as Array<{ clientRequestId: string }>
    assert.equal(activities.filter((activity) => activity.clientRequestId === body.clientRequestId).length, 1)
    await checkTraceability(prepBatchId, preparedFlask.id, flasks[1].id)
    await checkCultivationReport(prepBatchId)
    await checkDataExports(databasePath)
    const harvestHistory = await fetch(`http://127.0.0.1:${port}/api/activities?process=Harvest`).then((response) => response.json()) as Array<{ processType: string | null; type: string }>
    assert.equal(harvestHistory.length, 100)
    assert.ok(harvestHistory.some(({ processType, type }) => processType === null && type === 'Harvest'))
    console.log('API smoke test passed: Home Assistant discovery and capture, validation, idempotency, traceability, and cultivation reporting')
  } finally {
    await new Promise<void>((resolve) => {
      if (server.exitCode !== null) return resolve()
      server.once('exit', () => resolve())
      server.kill()
    })
    await new Promise<void>((resolve) => homeAssistant.server.close(() => resolve()))
    if (existsSync(databasePath)) rmSync(databasePath)
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
