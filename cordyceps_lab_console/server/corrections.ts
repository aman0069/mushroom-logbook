import type { ActivityLog } from '@prisma/client'
import type { RequestHandler } from 'express'
import { z } from 'zod'
import { prisma } from './db'
import { resizeRun } from './labels'
import { checkTotals, refreshFlask, refreshStage } from './state'
import { conflict, readDetails, RequestValidationError, validateDetails } from './validation'

const action = z.object({
  version: z.number().int().positive().optional(), // Legacy clients send no version.
  operator: z.string().trim().max(120).optional(),
  actor: z.string().trim().max(120).optional(),
  reason: z.string().trim().max(500).optional(),
}).strict()

const correction = action.extend({
  operator: z.string().trim().max(120),
  notes: z.string().trim().max(5000),
  details: z.record(z.string().max(100), z.string().max(5000)),
  jarCount: z.number().int().min(1).max(75).optional(),
})

function correctedDetails(log: ActivityLog, edit: z.infer<typeof correction>) {
  if (!Object.keys(edit.details).length) return log.detailsJson
  const details = readDetails(log.detailsJson)
  if (log.detailsJson && !Object.keys(details).length && !/^\s*\{\s*\}\s*$/.test(log.detailsJson)) {
    throw new RequestValidationError('Legacy free-form details cannot be replaced. Edit only the operator, notes or count.')
  }
  for (const [key, value] of Object.entries(edit.details)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) || key === 'autoclaveCycleNumber' || key in Object.prototype) {
      throw new RequestValidationError('Invalid detail field.')
    }
    details[key] = value.trim()
  }
  validateDetails(log.processType || log.type, details)
  return JSON.stringify(details)
}

export const changeLog: RequestHandler = async (req, res, next) => {
  try {
    const id = String(req.params.id)
    const edit = req.method === 'PATCH' ? correction.parse(req.body) : null
    const restore = req.method === 'POST'
    const input = edit ?? action.parse(req.body ?? {})
    const result = await prisma.$transaction(async tx => {
      const log = await tx.activityLog.findUnique({ where: { id }, include: { cultureFlaskLog: true } })
      if (!log) throw new RequestValidationError('Activity not found.', 404)
      if (!edit && Boolean(log.deletedAt) !== restore) return { id, version: log.version, idempotent: true }
      if (edit && log.deletedAt) throw new RequestValidationError('Restore this activity before editing it.', 409)
      if (input.version !== undefined && input.version !== log.version) throw conflict()
      const { batchId, jarId } = log
      if (restore && jarId && !await tx.jar.findUnique({ where: { id: jarId, deletedAt: null } })) {
        throw new RequestValidationError('Restore or correct the parent run before restoring a linked jar record.')
      }
      const process = log.processType || log.type
      const run = process === 'Autoclave run'
      if (edit?.jarCount && !run) throw new RequestValidationError('Only autoclave loads can be resized.')
      const previous = log.deletedAt ? 0 : log.jarCount ?? 0
      const count = edit || restore ? edit?.jarCount ?? log.jarCount ?? 0 : 0
      if (run && batchId && count !== previous) await resizeRun(tx, batchId, id, previous, count)
      const updated = await tx.activityLog.update({
        where: { id, version: log.version },
        data: {
          version: { increment: 1 },
          googleSyncStatus: 'pending', googleSyncError: null,
          ...(edit ? {
            operator: edit.operator || null, notes: edit.notes || null,
            detailsJson: correctedDetails(log, edit), jarCount: edit.jarCount ?? log.jarCount,
          } : {
            deletedAt: restore ? null : new Date(),
            deletionReason: restore ? null : input.reason || null,
          }),
        },
        include: { cultureFlaskLog: true },
      })
      if (!updated.deletedAt || run) await checkTotals(tx, updated)
      if (!edit || process === 'Dark-room to light-room transfer') await refreshStage(tx, log)
      if (edit && run && batchId) {
        await tx.batch.updateMany({
          where: { id: batchId, autoclaveActivityId: id, notes: log.notes },
          data: { notes: edit.notes || null, version: { increment: 1 } },
        })
      }
      if (log.cultureFlaskLog && process.startsWith('Liquid culture ')) await refreshFlask(tx, log.cultureFlaskLog.flaskId)
      await tx.auditEvent.create({ data: {
        activityId: id, batchId, operator: input.actor || input.operator || null, reason: input.reason || null,
        action: edit ? 'update' : restore ? 'restore' : 'delete',
        beforeJson: JSON.stringify(log), afterJson: JSON.stringify(updated),
      } })
      return { id, version: updated.version }
    })
    res.json(result)
  } catch (error) { next(error) }
}
