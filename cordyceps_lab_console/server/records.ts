import { writing } from './backups'
import type { Prisma } from '@prisma/client'
import { Router } from 'express'
import { z } from 'zod'
import { prisma } from './db'
import { activityProcesses, conflict } from './validation'

export const records = Router()
const identifier = z.string().trim().min(1).max(200)
const instant = z.string().datetime({ offset: true }).transform(value => new Date(value)).pipe(z.date())
const listFilters = z.object({
  q: z.string().trim().max(200).optional(),
  after: identifier.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  compact: z.enum(['0', '1']).optional(),
  from: instant.optional(),
  to: instant.optional(),
})
const batchFilters = listFilters.extend({
  status: z.enum(['active', 'archived', 'all']).optional(),
  sort: z.enum(['newest', 'oldest', 'code']).default('newest'),
  location: z.string().trim().max(100).optional(),
})
const historyFilters = listFilters.extend({
  process: z.string().trim().max(120).optional(),
  batchId: identifier.optional(),
  jarId: identifier.optional(),
  flaskId: identifier.optional(),
  equipmentId: identifier.optional(),
  clientRequestId: identifier.optional(),
  id: identifier.optional(),
  deleted: z.enum(['0', '1']).optional(),
  incomplete: z.enum(['0', '1']).optional(),
})
const photoMetadata = { select: { id: true, originalFilename: true, mimeType: true, createdAt: true, activityId: true, batchId: true } }
const withActivity = {
  batch: true, jar: true, photos: photoMetadata, sensorSnapshots: true, cultureFlaskLog: { include: { flask: true } },
}
const jars = { where: { deletedAt: null }, orderBy: { sequenceNumber: 'asc' as const } }

records.get('/batches', async (req, res, next) => {
  try {
    const { compact, q, after, limit, status, location, sort, from, to } = batchFilters.parse(req.query)
    const orderBy: Prisma.BatchOrderByWithRelationInput[] = sort === 'code' ? [{ batchCode: 'asc' }]
      : [{ dateCreated: sort === 'oldest' ? 'asc' : 'desc' }, { id: 'desc' }]
    const batches = await prisma.batch.findMany({
      where: {
        status: status === 'all' ? undefined : status,
        dateCreated: { gte: from, lt: to },
        currentLocation: location || undefined,
        OR: q ? [
          { batchCode: { contains: q } }, { strain: { contains: q } }, { notes: { contains: q } },
          { currentLocation: { contains: q } }, { rack: { contains: q } }, { shelf: { contains: q } },
          { jars: { some: { deletedAt: null, jarCode: { contains: q } } } },
        ] : undefined,
      },
      include: compact === '1' ? undefined : {
        jars, activityLogs: { where: { deletedAt: null }, orderBy: { activityDateTime: 'desc' }, take: 10 },
      },
      orderBy,
      take: limit ?? (compact === '1' ? 50 : undefined),
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    })
    res.json(batches)
  } catch (error) { next(error) }
})

records.get('/batches/:id', async (req, res, next) => {
  try {
    const batch = await prisma.batch.findUnique({
      where: { id: req.params.id },
      include: {
        jars,
        activityLogs: req.query.compact !== '1' && {
          where: { deletedAt: null },
          include: { photos: photoMetadata, sensorSnapshots: true }, orderBy: { activityDateTime: 'desc' },
        },
      },
    })
    if (!batch) return res.status(404).json({ error: 'Batch not found.' })
    res.json(batch)
  } catch (error) { next(error) }
})

const batchChanges = z.object({
  version: z.number().int().positive(),
  operator: z.string().trim().max(120).optional(),
  status: z.enum(['active', 'archived']).optional(),
  currentLocation: z.string().trim().max(100).nullable().optional(),
  rack: z.string().trim().max(100).nullable().optional(),
  shelf: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(5000).nullable().optional(),
}).strict()

records.patch('/batches/:id', writing(async (req, res, next) => {
  try {
    const { version, operator, ...changes } = batchChanges.parse(req.body)
    const id = req.params.id
    if (!Object.keys(changes).length) return res.status(400).json({ error: 'Choose a batch field to update.' })
    const batch = await prisma.$transaction(async tx => {
      const current = await tx.batch.findUnique({ where: { id } })
      if (!current) return null
      if (current.version !== version) throw conflict()
      const updated = await tx.batch.update({ where: { id, version }, data: { ...changes, version: { increment: 1 } } })
      await tx.auditEvent.create({ data: {
        batchId: id, action: 'update', operator, beforeJson: JSON.stringify(current), afterJson: JSON.stringify(updated),
      } })
      return updated
    })
    if (!batch) return res.status(404).json({ error: 'Batch not found.' })
    res.json(batch)
  } catch (error) { next(error) }
}))

records.get('/culture-flasks', writing(async (req, res, next) => {
  try {
    // Some installations were initialized by db push, without migration 0003's inventory.
    if (await prisma.cultureFlask.count() === 0) {
      await prisma.$transaction(async tx => {
        if (await tx.cultureFlask.count()) return
        await tx.cultureFlask.createMany({
          data: Array.from({ length: 46 }, (_, index) => ({
            id: `culture-flask-${String(index + 1).padStart(3, '0')}`, flaskCode: `LC-${String(index + 1).padStart(3, '0')}`,
          })),
        })
      })
    }
    res.json(await prisma.cultureFlask.findMany({
      include: req.query.compact === '1' ? undefined : {
        logs: {
          where: { activity: { deletedAt: null } }, orderBy: { createdAt: 'desc' },
          include: { activity: { include: { sensorSnapshots: true } } },
        },
      },
      orderBy: { flaskCode: 'asc' },
    }))
  } catch (error) { next(error) }
}))

records.get('/activities', async (req, res, next) => {
  try {
    const { process, batchId, jarId, flaskId, equipmentId, id, clientRequestId, q, after, limit, deleted, from, to, incomplete } = historyFilters.parse(req.query)
    const and: Prisma.ActivityLogWhereInput[] = []
    if (process === 'liquid-culture') and.push({ cultureFlaskLog: { action: { startsWith: 'Liquid culture ' } } })
    else if (process) and.push(activityProcesses([process]))
    if (flaskId) and.push({ cultureFlaskLog: { flaskId } })
    if (equipmentId) and.push({ detailsJson: { contains: '"equipmentId":' + JSON.stringify(equipmentId) } })
    if (incomplete === '1') and.push({ OR: [{ operator: null }, { operator: '' }] })
    if (q) and.push({ OR: [
      { notes: { contains: q } }, { description: { contains: q } }, { type: { contains: q } },
      { operator: { contains: q } }, { detailsJson: { contains: q } },
      { batch: { batchCode: { contains: q } } }, { jar: { jarCode: { contains: q } } },
      { cultureFlaskLog: { flask: { flaskCode: { contains: q } } } },
    ] })
    const activities = await prisma.activityLog.findMany({
      where: {
        deletedAt: deleted === '1' ? { not: null } : null,
        id, clientRequestId, batchId, jarId, activityDateTime: { gte: from, lt: to }, AND: and,
      },
      include: withActivity, orderBy: [{ activityDateTime: 'desc' }, { id: 'desc' }],
      take: limit ?? 100,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    })
    res.json(activities.map(row => ({ ...row, createdAt: row.timestamp })))
  } catch (error) { next(error) }
})

records.get('/activities/:id', async (req, res, next) => {
  try {
    const record = await prisma.activityLog.findUnique({ where: { id: req.params.id, deletedAt: null }, include: withActivity })
    if (!record) return res.status(404).json({ error: 'Activity not found.' })
    res.json({ ...record, createdAt: record.timestamp })
  } catch (error) { next(error) }
})

records.get('/photos/:id', async (req, res, next) => {
  try {
    const record = await prisma.activityPhoto.findUnique({ where: { id: req.params.id, activity: { deletedAt: null } } })
    if (!record?.data || !['image/jpeg', 'image/png', 'image/webp'].includes(record.mimeType)) {
      return res.status(404).json({ error: 'Photograph not available.' })
    }
    res.set('X-Content-Type-Options', 'nosniff').type(record.mimeType).send(record.data)
  } catch (error) { next(error) }
})

records.get(['/:kind(activities|batches)/:id/audit'], async (req, res, next) => {
  try {
    const { kind, id } = req.params
    res.json(await prisma.auditEvent.findMany({
      where: kind === 'activities' ? { activityId: id } : { batchId: id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }))
  } catch (error) { next(error) }
})

async function scan(token: string) {
  if (token.startsWith('equipment:')) {
    const row = await prisma.keyValue.findUnique({ where: { key: 'equipment' } })
    const items = z.array(z.object({ id: z.string(), name: z.string() })).safeParse(JSON.parse(row?.value ?? '[]'))
    const equipment = items.success && items.data.find(item => item.id === token.slice(10))
    if (equipment) return { kind: 'equipment', equipment }
  }
  if (token.startsWith('dish:')) {
    const activity = await prisma.activityLog.findUnique({ where: { id: token.slice(5), deletedAt: null } })
    if (activity) return { kind: 'dish', activity }
  }
  const batch = await prisma.batch.findFirst({ where: { OR: [{ qrToken: token }, { batchCode: token }, { barcodeValue: token }] }, include: { jars } })
  if (batch) return { kind: 'batch', record: batch }
  const jar = await prisma.jar.findFirst({
    where: { deletedAt: null, OR: [{ qrToken: token }, { jarCode: token }] }, include: { batch: true },
  })
  if (jar) return { kind: 'jar', record: jar }
  const flask = await prisma.cultureFlask.findUnique({ where: { flaskCode: token } })
  if (flask) return { kind: 'flask', record: flask }
}

records.get('/lab-scan', async (req, res, next) => {
  try {
    const token = String(req.query.t ?? '').trim()
    if (token && token.length <= 256) {
      const result = await scan(token)
      if (result) return res.json(result)
      const mapping = await prisma.keyValue.findUnique({ where: { key: 'legacy-label:' + token } })
      if (mapping) {
        const code = String(JSON.parse(mapping.value))
        return res.json(await scan(code) ?? { kind: 'legacy', record: { code, token } })
      }
    }
    res.status(404).json({ error: 'Label not found.' })
  } catch (error) { next(error) }
})
