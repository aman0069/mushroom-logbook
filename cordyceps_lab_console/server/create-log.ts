import type { Prisma } from '@prisma/client'
import type { RequestHandler } from 'express'
import { prisma } from './db'
import { captureSensorSnapshots } from './sensors'
import { addLabels, scanToken } from './labels'
import { checkTotals, preparationProcesses, refreshFlask, refreshStage } from './state'
import {
  activityInputSchema, activityProcesses, decodePhoto, localDateCode, parseActivityDateTime,
  positiveInteger, readDetails, RequestValidationError, validateDetails,
} from './validation'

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

export const createLog: RequestHandler = async (req, res, next) => {
  try {
    const input = activityInputSchema.parse(req.body)
    const { processType, operator, notes, detailsJson, batchId, jarIds = [], createJarLabels, clientRequestId, cultureFlaskId } = input
    const activityDateTime = parseActivityDateTime(input.activityDateTime)
    const prefix = `AC-${localDateCode(activityDateTime, input.activityTimeZone)}-`
    const jarCount = positiveInteger(input.jarCount, 'Jar count')
    const autoclave = processType === 'Autoclave run'
    const preparation = preparationProcesses.includes(processType)
    if (autoclave && jarCount > 75) throw new RequestValidationError('Autoclave runs are limited to 75 jars.')
    const rawDetails = typeof detailsJson === 'string' ? detailsJson : JSON.stringify(detailsJson ?? {})
    const details = readDetails(rawDetails)
    validateDetails(processType, details)
    const photos = input.photos?.map(decodePhoto) ?? []
    const sensorSnapshots = await captureSensorSnapshots(input.sensorInputs)
    // A disconnected request must not enqueue a new transaction after a restore.
    if (req.aborted || res.destroyed) return

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.activityLog.findUnique({ where: { clientRequestId }, include: { batch: true } })
      if (existing) {
        const { autoclaveCycleNumber } = readDetails(existing.detailsJson)
        return { activityId: existing.id, batchId: existing.batchId, batchCode: existing.batch?.batchCode ?? null, autoclaveCycleNumber, idempotent: true }
      }

      const jars = jarIds.length ? await tx.jar.findMany({ where: { id: { in: jarIds }, deletedAt: null }, select: { id: true, batchId: true } }) : []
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
      if (autoclave && ((requestedBatchId && requestedBatchId !== batch?.id) || jar)) {
        throw new RequestValidationError('A run must belong to its daily batch, without a jar reference.')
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

      if (photos.length) {
        await tx.activityPhoto.createMany({
          data: photos.map(photo => ({ ...photo, activityId: activity.id, batchId: batchIdForRecord })),
        })
      }
      if (flask) {
        await tx.cultureFlaskLog.create({ data: { flaskId: flask.id, activityId: activity.id, action: processType } })
        if (flaskEntry) await refreshFlask(tx, flask.id)
      }
      if (autoclave && batch) {
        await tx.batch.update({ where: { id: batch.id }, data: { jarCount: { increment: jarCount } } })
        if (createJarLabels) await addLabels(tx, batch, activity.id, jarCount)
      }
      await refreshStage(tx, activity)
      await checkTotals(tx, activity)
      await tx.auditEvent.create({ data: {
        activityId: activity.id, batchId: batchIdForRecord, operator, action: 'create',
        afterJson: JSON.stringify({ ...activity, cultureFlaskId }),
      } })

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
    next(error)
  }
}
