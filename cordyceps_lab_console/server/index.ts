import type { Prisma } from '@prisma/client'
import express from 'express'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { prisma } from './db'
import { cultivationReport } from './cultivation-report'
import { discoverHomeAssistantEntities, homeAssistantConnection, homeAssistantMetrics, normalizeSensorValue, readSensorMeasurement } from './home-assistant'
import { exportActivitiesCsv, exportData } from './data-export'

const app = express()
const port = Number(process.env.PORT ?? 3001)
const staticDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')

const processTypes = new Set([
  'Autoclave run',
  'Fill jars with rice',
  'Fill jars with nutritional broth',
  'Cooling observation',
  'Liquid culture preparation',
  'Liquid culture inoculation',
  'Liquid culture observation',
  'Liquid culture contamination',
  'Liquid culture use',
  'Inoculation',
  'Incubation observation',
  'Dark-room to light-room transfer',
  'Harvest',
  'Contamination observation',
  'Cleaning / sanitation',
  'Equipment maintenance',
  'Other / custom activity',
])

const preparationProcesses = ['Fill jars with rice', 'Fill jars with nutritional broth']
const stageProcesses = [
  'Autoclave run',
  ...preparationProcesses,
  'Cooling observation',
  'Inoculation',
  'Incubation observation',
  'Dark-room to light-room transfer',
  'Harvest',
]

const flaskStatuses: Record<string, string> = {
  'Liquid culture preparation': 'Prepared',
  'Liquid culture inoculation': 'Active',
  'Liquid culture contamination': 'Contaminated',
  'Liquid culture use': 'Used',
}

class RequestValidationError extends Error {}

app.use(express.json({ limit: '2mb' }))

function scanToken() {
  return randomBytes(16).toString('base64url').slice(0, 22)
}

function localDateCode(date: Date, timeZone?: string) {
  if (timeZone) {
    try {
      const dateParts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date)
      const parts = Object.fromEntries(dateParts.map(({ type, value }) => [type, value]))
      return `${parts.year}${parts.month}${parts.day}`
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      throw new RequestValidationError('Activity time zone must be valid.')
    }
  }
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}${month}${day}`
}

function parseActivityDateTime(value: unknown) {
  const parsed = value ? new Date(String(value)) : new Date()
  if (Number.isNaN(parsed.getTime())) throw new RequestValidationError('Activity date and time must be valid.')
  return parsed
}

function positiveInteger(value: unknown, field: string) {
  if (value === undefined || value === null || value === '') return 0
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 0) throw new RequestValidationError(`${field} must be a whole number.`)
  return parsed
}

function activityProcesses(processes: string[]): Prisma.ActivityLogWhereInput {
  const filter = { in: processes }
  return { OR: [
    { processType: filter },
    { processType: null, type: filter },
    { processType: '', type: filter },
  ] }
}

function readDetails(details: string | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(details ?? '{}')
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    // Older activities can contain free-form details.
  }
  return {}
}

function detailText(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

type SensorSnapshotInput = {
  roomLocation: string
  temperatureC: number | null
  temperatureStatus: string
  humidityRh: number | null
  humidityStatus: string
  co2Ppm: number | null
  co2Status: string
  lux: number | null
  luxStatus: string
  source: string
  metadataJson: string
}

const activityInputSchema = z.object({
  processType: z.string().trim().min(1),
  activityDateTime: z.union([z.string().trim().min(1), z.date()]).optional(),
  activityTimeZone: z.string().trim().min(1).max(100).optional(),
  operator: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(5000).optional(),
  detailsJson: z.union([z.string().max(20000), z.record(z.string(), z.string())]).optional(),
  batchId: z.string().trim().min(1).optional(),
  jarIds: z.array(z.string().trim().min(1)).max(500).optional(),
  createJarLabels: z.boolean().optional(),
  clientRequestId: z.string().trim().min(8).max(120),
  jarCount: z.union([z.number(), z.string()]).optional(),
  cultureFlaskId: z.string().trim().min(1).optional(),
  sensorInputs: z.array(z.object({
    roomLocation: z.string().trim().min(1).max(80),
    metric: z.enum(homeAssistantMetrics),
    entityId: z.string().trim().min(1).max(200),
  })).max(24).optional(),
})

type SensorInput = NonNullable<z.infer<typeof activityInputSchema>['sensorInputs']>[number]

async function captureSensorSnapshots(sensorInputs: SensorInput[] = []) {
  const { baseUrl, token } = homeAssistantConnection()
  const metricFields = {
    temperature: ['temperatureC', 'temperatureStatus'],
    humidity: ['humidityRh', 'humidityStatus'],
    co2: ['co2Ppm', 'co2Status'],
    lux: ['lux', 'luxStatus'],
  } as const
  const defaultSensors: SensorInput[] = [
    { roomLocation: 'Dark room', metric: 'temperature', entityId: process.env.HA_DARK_ROOM_TEMPERATURE_ENTITY || '' },
    { roomLocation: 'Dark room', metric: 'humidity', entityId: process.env.HA_DARK_ROOM_HUMIDITY_ENTITY || '' },
    { roomLocation: 'Dark room', metric: 'co2', entityId: process.env.HA_DARK_ROOM_CO2_ENTITY || '' },
    { roomLocation: 'Dark room', metric: 'lux', entityId: process.env.HA_DARK_ROOM_LUX_ENTITY || '' },
    { roomLocation: 'Light room', metric: 'temperature', entityId: process.env.HA_LIGHT_ROOM_TEMPERATURE_ENTITY || '' },
    { roomLocation: 'Light room', metric: 'humidity', entityId: process.env.HA_LIGHT_ROOM_HUMIDITY_ENTITY || '' },
    { roomLocation: 'Light room', metric: 'co2', entityId: process.env.HA_LIGHT_ROOM_CO2_ENTITY || '' },
    { roomLocation: 'Light room', metric: 'lux', entityId: process.env.HA_LIGHT_ROOM_LUX_ENTITY || '' },
  ]
  const sensors = sensorInputs.length ? sensorInputs : defaultSensors.filter((sensor) => sensor.entityId)
  const read = async ({ entityId, metric }: SensorInput) => {
    const unavailable = { value: null, rawState: null, rawUnit: undefined, capturedAt: new Date().toISOString(), status: 'unavailable' }
    if (!token) return unavailable
    try {
      const response = await fetch(`${baseUrl}/api/states/${encodeURIComponent(entityId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      })
      if (!response.ok) return unavailable
      const state = await response.json() as { state?: string; last_updated?: string; attributes?: unknown }
      const rawState = typeof state.state === 'string' ? state.state : null
      const numericValue = rawState?.trim() ? Number(rawState) : NaN
      const measurement = readSensorMeasurement(state.attributes)
      const valid = Number.isFinite(numericValue) && (!measurement.metric || measurement.metric === metric)
      return {
        value: valid ? normalizeSensorValue(metric, numericValue, measurement.unit) : null,
        rawState,
        rawUnit: measurement.unit,
        capturedAt: state.last_updated ?? new Date().toISOString(),
        status: valid ? 'home_assistant' : 'unavailable',
      }
    } catch {
      return unavailable
    }
  }

  const roomNames = new Set(sensors.map((sensor) => sensor.roomLocation))
  return Promise.all([...roomNames].map(async (roomLocation): Promise<SensorSnapshotInput> => {
    const snapshot: SensorSnapshotInput = { roomLocation, temperatureC: null, temperatureStatus: 'missing', humidityRh: null, humidityStatus: 'missing', co2Ppm: null, co2Status: 'missing', lux: null, luxStatus: 'missing', source: 'missing', metadataJson: '{}' }
    const roomSensors = sensors.filter((sensor) => sensor.roomLocation === roomLocation)
    const readings = await Promise.all(roomSensors.map(async (sensor) => ({ sensor, reading: await read(sensor) })))
    const metadata: Record<string, unknown> = {}
    for (const { sensor, reading } of readings) {
      const [valueField, statusField] = metricFields[sensor.metric]
      snapshot[valueField] = reading.value
      snapshot[statusField] = reading.status
      metadata[sensor.metric] = {
        entityId: sensor.entityId,
        rawState: reading.rawState,
        rawUnit: reading.rawUnit,
        capturedAt: reading.capturedAt,
      }
    }
    const statuses = readings.map(({ reading }) => reading.status)
    snapshot.source = statuses.some((status) => status === 'home_assistant') ? 'home_assistant' : statuses.some((status) => status === 'unavailable') ? 'unavailable' : 'missing'
    snapshot.metadataJson = JSON.stringify(metadata)
    return snapshot
  }))
}

async function nextBatchCode(tx: Prisma.TransactionClient, prefix: string) {
  const existing = await tx.batch.findMany({
    where: { batchCode: { startsWith: prefix } },
    select: { batchCode: true },
  })
  const next = existing.reduce((highest, batch) => {
    const sequence = Number(batch.batchCode.slice(prefix.length))
    return Number.isFinite(sequence) ? Math.max(highest, sequence) : highest
  }, 0) + 1
  return `${prefix}${String(next).padStart(2, '0')}`
}

app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`
    res.json({ ok: true, status: 'healthy', database: 'connected' })
  } catch (error) {
    console.error('[health] database check failed', error)
    res.status(503).json({ ok: false, status: 'unhealthy', database: 'unavailable' })
  }
})

app.get('/api/batches', async (_req, res, next) => {
  try {
    const batches = await prisma.batch.findMany({
      include: { jars: { orderBy: { sequenceNumber: 'asc' } }, activityLogs: { orderBy: { activityDateTime: 'desc' }, take: 10 } },
      orderBy: { createdAt: 'desc' },
    })
    res.json(batches)
  } catch (error) {
    next(error)
  }
})

app.get('/api/culture-flasks', async (_req, res, next) => {
  try {
    if (await prisma.cultureFlask.count() === 0) {
      await prisma.cultureFlask.createMany({
        data: Array.from({ length: 46 }, (_, index) => ({
          id: `culture-flask-${String(index + 1).padStart(3, '0')}`,
          flaskCode: `LC-${String(index + 1).padStart(3, '0')}`,
          capacityMl: 500,
          strain: 'Cordyceps militaris',
          status: 'Not recorded',
          updatedAt: new Date(),
        })),
      })
    }
    const flasks = await prisma.cultureFlask.findMany({
      include: { logs: { orderBy: { createdAt: 'desc' }, include: { activity: { include: { sensorSnapshots: true } } } } },
      orderBy: { flaskCode: 'asc' },
    })
    res.json(flasks)
  } catch (error) {
    next(error)
  }
})

app.get('/api/batches/:id', async (req, res, next) => {
  try {
    const batch = await prisma.batch.findUnique({
      where: { id: req.params.id },
      include: {
        jars: { orderBy: { sequenceNumber: 'asc' } },
        activityLogs: { include: { photos: true, sensorSnapshots: true }, orderBy: { activityDateTime: 'desc' } },
      },
    })
    if (!batch) return res.status(404).json({ error: 'Batch not found.' })
    res.json(batch)
  } catch (error) {
    next(error)
  }
})

app.get('/api/activities', async (req, res, next) => {
  try {
    const process = typeof req.query.process === 'string' ? req.query.process.trim() : ''
    const activities = await prisma.activityLog.findMany({
      where: process === 'liquid-culture' ? { cultureFlaskLog: { action: { startsWith: 'Liquid culture ' } } }
        : process ? activityProcesses([process]) : undefined,
      include: { batch: true, jar: true, sensorSnapshots: true, cultureFlaskLog: { include: { flask: true } } },
      orderBy: [{ activityDateTime: 'desc' }, { id: 'desc' }],
      take: 100,
      ...(typeof req.query.after === 'string' ? { cursor: { id: req.query.after }, skip: 1 } : {}),
    })
    res.json(activities)
  } catch (error) {
    next(error)
  }
})

app.get('/api/reports/cultivation', cultivationReport)
app.get('/api/export/data', exportData)
app.get('/api/export/activities.csv', exportActivitiesCsv)
app.get('/api/home-assistant/entities', discoverHomeAssistantEntities)

app.get('/api/lab-scan', async (req, res, next) => {
  try {
    const token = String(req.query.t ?? '')
    if (!token || token.length < 16) return res.status(404).json({ error: 'Label not found.' })
    const batch = await prisma.batch.findUnique({ where: { qrToken: token }, include: { jars: true } })
  if (batch) return res.json({ kind: 'batch', record: batch })
  const jar = await prisma.jar.findUnique({ where: { qrToken: token }, include: { batch: true } })
  if (!jar) return res.status(404).json({ error: 'Label not found.' })
    res.json({ kind: 'jar', record: jar })
  } catch (error) {
    next(error)
  }
})

const correction = z.object({
  operator: z.string().trim().max(120),
  notes: z.string().trim().max(5000),
  details: z.record(z.string().max(100), z.string().max(5000)),
  jarCount: z.number().int().min(1).max(75).optional(),
}).strict()

async function addLabels(tx: Prisma.TransactionClient, batch: { id: string; batchCode: string; jarCount: number }, runId: string, count: number) {
  const last = await tx.jar.aggregate({ where: { batchId: batch.id }, _max: { sequenceNumber: true } })
  const offset = Math.max(batch.jarCount, last._max.sequenceNumber ?? 0)
  await tx.jar.createMany({
    data: Array.from({ length: count }, (_, index) => {
      const sequenceNumber = offset + index + 1
      return {
        batchId: batch.id, autoclaveRunId: runId, sequenceNumber,
        jarCode: `${batch.batchCode}-J${String(sequenceNumber).padStart(3, '0')}`,
        qrToken: scanToken(),
      }
    }),
  })
}

async function resizeRun(tx: Prisma.TransactionClient, batchId: string, id: string, previous: number, count: number) {
  const batch = await tx.batch.findUniqueOrThrow({ where: { id: batchId } })
  // Legacy labels were allocated in submission order, including gaps for unlabelled loads.
  if (await tx.jar.count({ where: { batchId, autoclaveRunId: null } })) {
    const runs = await tx.activityLog.findMany({
      where: { batchId, ...activityProcesses(['Autoclave run']) },
      orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
    })
    // The original cycle counter records insertion order even for backdated logs.
    const cycle = (row: typeof runs[number]) => Number(readDetails(row.detailsJson).autoclaveCycleNumber)
    if (runs.every(row => Number.isInteger(cycle(row)))) runs.sort((a, b) => cycle(a) - cycle(b))
    let offset = 0
    for (const run of runs) {
      const end = offset + (run.jarCount ?? 0)
      await tx.jar.updateMany({
        where: { batchId, autoclaveRunId: null, sequenceNumber: { gt: offset, lte: end } },
        data: { autoclaveRunId: run.id },
      })
      offset = end
    }
    if (offset !== batch.jarCount || await tx.jar.count({ where: { batchId, autoclaveRunId: null } })) {
      throw new RequestValidationError('Cannot match older jar labels to runs. Check the batch totals first.')
    }
  }
  const labels = await tx.jar.findMany({
    where: { batchId, autoclaveRunId: id }, orderBy: { sequenceNumber: 'asc' },
    include: { _count: { select: { activityLogs: true, contaminationEvents: true } } },
  })
  if (labels.length && labels.length !== previous) throw new RequestValidationError('Jar labels do not match this load.')
  const removed = labels.slice(count)
  if (removed.some(jar => jar._count.activityLogs || jar._count.contaminationEvents)) {
    throw new RequestValidationError('A jar in this load has linked records. Remove those records first or keep the jar count.')
  }
  if (removed.length) await tx.jar.deleteMany({ where: { id: { in: removed.map(jar => jar.id) } } })
  if (labels.length && count > previous) await addLabels(tx, batch, id, count - previous)
  await tx.batch.update({ where: { id: batchId }, data: { jarCount: { increment: count - previous } } })
}

const historyOrder = [{ activityDateTime: 'desc' }, { timestamp: 'desc' }, { id: 'desc' }] as const

async function changeLog(req: express.Request, res: express.Response, next: express.NextFunction) {
  try {
    const id = String(req.params.id)
    const edit = req.method === 'PATCH' ? correction.parse(req.body) : null
    await prisma.$transaction(async tx => {
      const log = await tx.activityLog.findUnique({ where: { id }, include: { cultureFlaskLog: true } })
      if (!log) throw new RequestValidationError('This log no longer exists. Refresh the history.')
      const { batchId, jarId } = log
      const process = log.processType || log.type
      const run = process === 'Autoclave run'
      if (edit?.jarCount && !run) throw new RequestValidationError('Only autoclave loads can be resized.')
      const count = edit ? edit.jarCount ?? log.jarCount : 0
      if (run && batchId && count !== log.jarCount) await resizeRun(tx, batchId, id, log.jarCount ?? 0, count ?? 0)
      if (edit) {
        const details = readDetails(log.detailsJson)
        if (Object.keys(edit.details).length && log.detailsJson && !Object.keys(details).length && !/^\s*\{\s*\}\s*$/.test(log.detailsJson)) {
          throw new RequestValidationError('Legacy free-form details cannot be replaced. Edit only the operator, notes or count.')
        }
        for (const [key, value] of Object.entries(edit.details)) {
          if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) || key === 'autoclaveCycleNumber' || key in Object.prototype) {
            throw new RequestValidationError('Invalid detail field.')
          }
          details[key] = value.trim()
        }
        const detailsJson = Object.keys(edit.details).length ? JSON.stringify(details) : log.detailsJson
        if ((detailsJson?.length ?? 0) > 20000) throw new RequestValidationError('Entry details are too long.')
        await tx.activityLog.update({ where: { id }, data: {
          operator: edit.operator || null, notes: edit.notes || null, detailsJson, jarCount: count,
          googleSyncStatus: 'pending', googleSyncError: null,
        } })
      } else {
        await tx.activityLog.delete({ where: { id } })
      }

      if (edit && run && batchId) {
        await tx.batch.updateMany({
          where: { id: batchId, autoclaveActivityId: id, notes: log.notes }, data: { notes: edit.notes || null },
        })
      }
      if (batchId && stageProcesses.includes(process) && (!edit || process === 'Dark-room to light-room transfer')) {
        const stages = await tx.activityLog.findMany({
          where: { batchId, jarId, ...activityProcesses(stageProcesses) }, orderBy: [...historyOrder],
        })
        const latest = stages[0]
        const location = stages.find(row => ['Autoclave run', 'Dark-room to light-room transfer'].includes(row.processType || row.type))
        const transfer = location && (location.processType || location.type) !== 'Autoclave run'
        const data = {
          currentStage: latest ? ((latest.processType || latest.type) === 'Autoclave run' ? 'Autoclaved' : latest.processType || latest.type) : jarId ? 'Autoclaved' : 'Preparation',
          currentLocation: transfer ? detailText(readDetails(location.detailsJson).destination) ?? null : location ? 'Autoclave' : jarId ? null : 'Preparation',
        }
        if (jarId) {
          await tx.jar.update({ where: { id: jarId }, data: { ...data, movedAt: transfer ? location.activityDateTime : null } })
        } else {
          const batch = await tx.batch.findUniqueOrThrow({ where: { id: batchId } })
          const first = stages.filter(row => (row.processType || row.type) === 'Autoclave run')
            .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime())[0]
          await tx.batch.update({ where: { id: batchId }, data: {
            ...data,
            autoclaveActivityId: first?.id ?? null,
            notes: batch.autoclaveActivityId === id && batch.notes === log.notes ? first?.notes ?? null : undefined,
          } })
        }
      }
      if (log.cultureFlaskLog && process.startsWith('Liquid culture ')) {
        const flaskId = log.cultureFlaskLog.flaskId
        const rows = await tx.activityLog.findMany({
          where: { cultureFlaskLog: { flaskId, action: { startsWith: 'Liquid culture ' } } }, orderBy: [...historyOrder],
        })
        const actions = rows.map(row => row.processType || row.type)
        const details = rows.map(row => readDetails(row.detailsJson))
        await tx.cultureFlask.update({ where: { id: flaskId }, data: {
          status: actions.map(action => flaskStatuses[action]).find(Boolean) ?? 'Not recorded',
          preparedAt: rows[actions.indexOf('Liquid culture preparation')]?.activityDateTime ?? null,
          strain: details.map(row => detailText(row.strain)).find(Boolean) ?? 'Cordyceps militaris',
          sourceCulture: details.map(row => detailText(row.sourceCulture)).find(Boolean) ?? null,
          notes: rows.find(row => row.notes)?.notes ?? null,
        } })
      }
    })
    res.json({ id })
  } catch (error) {
    next(error)
  }
}

app.patch('/api/activities/:id', changeLog)
app.delete('/api/activities/:id', changeLog)

app.post('/api/activities', async (req, res, next) => {
  try {
    const input = activityInputSchema.parse(req.body)
    const { processType, operator, notes, detailsJson, batchId, jarIds = [], createJarLabels, clientRequestId, cultureFlaskId } = input
    if (!processTypes.has(processType)) throw new RequestValidationError('Choose a valid activity process.')
    const activityDateTime = parseActivityDateTime(input.activityDateTime)
    const prefix = `AC-${localDateCode(activityDateTime, input.activityTimeZone)}-`
    const jarCount = positiveInteger(input.jarCount, 'Jar count')
    const autoclave = processType === 'Autoclave run'
    const preparation = preparationProcesses.includes(processType)
    if (autoclave && jarCount > 75) throw new RequestValidationError('Autoclave runs are limited to 75 jars.')
    const rawDetails = typeof detailsJson === 'string' ? detailsJson : JSON.stringify(detailsJson ?? {})
    const details = readDetails(rawDetails)
    const sensorSnapshots = await captureSensorSnapshots(input.sensorInputs)

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.activityLog.findUnique({ where: { clientRequestId }, include: { batch: true } })
      if (existing) {
        const { autoclaveCycleNumber } = readDetails(existing.detailsJson)
        return { activityId: existing.id, batchId: existing.batchId, batchCode: existing.batch?.batchCode ?? null, autoclaveCycleNumber, idempotent: true }
      }

      const jars = jarIds.length ? await tx.jar.findMany({ where: { id: { in: jarIds } }, select: { id: true, batchId: true } }) : []
      if (jars.length !== jarIds.length) throw new RequestValidationError('One or more selected jars were not found.')
      // ActivityLog has one jar reference. Retain the first selection from older callers with multiple IDs.
      const jar = jars.find(({ id }) => id === jarIds[0])
      const requestedBatchId = batchId ?? jar?.batchId
      if (jars.some((entry) => entry.batchId !== requestedBatchId)) {
        throw new RequestValidationError('Selected jars must belong to the same batch as the activity.')
      }

      let batch = null
      if (autoclave || (preparation && !requestedBatchId)) {
        batch = await tx.batch.findFirst({
          where: { batchCode: { startsWith: prefix }, status: 'active' },
          orderBy: { createdAt: 'asc' },
        })
      } else if (requestedBatchId) {
        batch = await tx.batch.findUnique({ where: { id: requestedBatchId } })
        if (!batch) throw new RequestValidationError('The selected batch was not found.')
      }
      if (jar && jar.batchId !== batch?.id) {
        throw new RequestValidationError('Selected jars must belong to the same batch as the activity.')
      }

      let autoclaveCycleNumber: number | undefined
      if (autoclave) {
        if (!jarCount) throw new RequestValidationError('Autoclave runs require a jar count.')
        const runs = batch ? await tx.activityLog.findMany({
          select: { detailsJson: true },
          where: { batchId: batch.id, ...activityProcesses(['Autoclave run']) },
        }) : []
        autoclaveCycleNumber = 1 + runs.reduce((max, row) =>
          Math.max(max, Number(readDetails(row.detailsJson).autoclaveCycleNumber) || 0), runs.length)
      }

      const flaskEntry = processType.startsWith('Liquid culture ')
      const flask = cultureFlaskId ? await tx.cultureFlask.findUnique({
        where: { id: cultureFlaskId },
        select: { id: true, preparedAt: true },
      }) : null
      if (cultureFlaskId && (!flask || (!flaskEntry && processType !== 'Inoculation'))) {
        throw new RequestValidationError('Select a valid liquid culture flask and activity.')
      }

      const stage = autoclave ? 'Autoclaved' : processType
      if (!batch && (autoclave || preparation)) {
        const batchCode = await nextBatchCode(tx, prefix)
        batch = await tx.batch.create({
          data: {
            batchCode,
            dateCreated: activityDateTime,
            qrToken: scanToken(),
            barcodeValue: batchCode,
            currentStage: stage,
            currentLocation: autoclave ? 'Autoclave' : 'Preparation',
            notes: autoclave ? notes || null : undefined,
          },
        })
      }

      const batchIdForRecord = batch?.id ?? null
      const stageJar = autoclave ? undefined : jar
      const changesStage = batch && stageProcesses.includes(processType)
      const newerStage = changesStage ? await tx.activityLog.findFirst({
        where: {
          batchId: batchIdForRecord,
          jarId: stageJar?.id ?? null,
          activityDateTime: { gt: activityDateTime },
          ...activityProcesses(stageProcesses),
        },
        select: { id: true },
      }) : null
      const updatesStage = changesStage && !newerStage

      const activity = await tx.activityLog.create({
        data: {
          type: processType,
          processType,
          activityDateTime,
          description: processType,
          operator: operator || null,
          notes: notes || null,
          detailsJson: autoclave ? JSON.stringify({ ...details, autoclaveCycleNumber }) : rawDetails,
          clientRequestId,
          jarCount: jarCount || null,
          batchId: batchIdForRecord,
          jarId: jar?.id,
        },
      })

      if (flask) {
        if (flaskEntry) {
          const newerEntries = await tx.cultureFlaskLog.groupBy({
            by: ['action'],
            where: {
              flaskId: flask.id,
              action: { startsWith: 'Liquid culture ' },
              activity: { activityDateTime: { gt: activityDateTime } },
            },
          })
          const hasNewerStatus = newerEntries.some(({ action }) => Boolean(flaskStatuses[action]))
          const hasNewerPreparation = newerEntries.some(({ action }) => action === 'Liquid culture preparation')
            || Boolean(flask.preparedAt && flask.preparedAt > activityDateTime)
          const updateMetadata = newerEntries.length === 0
          await tx.cultureFlask.update({
            where: { id: flask.id },
            data: {
              status: hasNewerStatus ? undefined : flaskStatuses[processType],
              preparedAt: processType === 'Liquid culture preparation' && !hasNewerPreparation ? activityDateTime : undefined,
              strain: updateMetadata ? detailText(details.strain) : undefined,
              sourceCulture: updateMetadata ? detailText(details.sourceCulture) : undefined,
              notes: updateMetadata ? notes || undefined : undefined,
            },
          })
        }
        await tx.cultureFlaskLog.create({ data: { flaskId: flask.id, activityId: activity.id, action: processType } })
      }

      if (autoclave && batch) {
        await tx.batch.update({
          where: { id: batch.id },
          data: {
            jarCount: { increment: jarCount },
            autoclaveActivityId: batch.autoclaveActivityId ?? activity.id,
            ...(updatesStage ? { currentStage: stage, currentLocation: 'Autoclave' } : {}),
          },
        })
        if (createJarLabels) await addLabels(tx, batch, activity.id, jarCount)
      } else if (batch && updatesStage) {
        const transfer = processType === 'Dark-room to light-room transfer'
        const data = {
          currentStage: stage,
          currentLocation: transfer ? detailText(details.destination) : undefined,
        }
        if (stageJar) {
          await tx.jar.update({ where: { id: stageJar.id }, data: { ...data, movedAt: transfer ? activityDateTime : undefined } })
        } else {
          await tx.batch.update({ where: { id: batch.id }, data })
        }
      }

      if (sensorSnapshots.length) {
        const capturedAt = new Date()
        await tx.sensorSnapshot.createMany({
          data: sensorSnapshots.map((snapshot) => ({ ...snapshot, activityId: activity.id, batchId: batchIdForRecord, capturedAt })),
        })
      }

      return { activityId: activity.id, batchId: batchIdForRecord, batchCode: batch?.batchCode ?? null, autoclaveCycleNumber, idempotent: false }
    })

    res.status(result.idempotent ? 200 : 201).json({ ...result, googleSyncStatus: 'pending' })
  } catch (error) {
    if (!(error instanceof RequestValidationError) && !(error instanceof z.ZodError)) console.error('[activity-save] failed', error)
    next(error)
  }
})

app.use(express.static(staticDirectory))
app.get('*', (_req, res) => res.sendFile(path.join(staticDirectory, 'index.html')))

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const isRequestError = error instanceof RequestValidationError || error instanceof z.ZodError
  if (!isRequestError) console.error('[api] unexpected request failure', error)
  const message = error instanceof RequestValidationError ? error.message : isRequestError ? 'Invalid request.' : 'Unexpected server error.'
  res.status(isRequestError ? 400 : 500).json({ error: message })
})

app.listen(port, () => console.log(`Lab API listening on http://localhost:${port}`))

process.on('SIGINT', async () => {
  await prisma.$disconnect()
  process.exit(0)
})
