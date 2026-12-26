import { writing } from './backups'
import { Router } from 'express'
import { z } from 'zod'
import { prisma } from './db'
import { activityInputSchema } from './validation'

export const legacyRouter = Router()

// Preview never writes or captures current readings. A confirmed activity still
// goes through the regular write path (and its transaction and duplicate check).
legacyRouter.post('/preview', async (req, res, next) => {
  try {
    const parsed = activityInputSchema.safeParse(req.body)
    const invalid = (message: string) => res.json({ ready: false, message })
    if (!parsed.success) return invalid('Invalid record fields.')
    const value = parsed.data
    const { clientRequestId, batchId, jarIds = [], cultureFlaskId } = value
    if (!value.operator || !value.activityDateTime || !Number.isFinite(Date.parse(String(value.activityDateTime)))) {
      return invalid('Missing operator or valid original time.')
    }
    const existing = await prisma.activityLog.findUnique({ where: { clientRequestId }, select: { id: true, deletedAt: true } })
    if (existing) return invalid(existing.deletedAt ? 'Already in Trash.' : 'Already recorded.')
    const batch = batchId ? await prisma.batch.findUnique({ where: { id: batchId }, select: { batchCode: true } }) : null
    if (batchId && !batch) return invalid('Unknown batch.')
    const jars = jarIds.length ? await prisma.jar.findMany({
      where: { id: { in: jarIds }, batchId, deletedAt: null }, select: { jarCode: true },
    }) : []
    if (jars.length !== jarIds.length) return invalid('Check the jar and batch relationship.')
    const flask = cultureFlaskId ? await prisma.cultureFlask.findUnique({ where: { id: cultureFlaskId }, select: { flaskCode: true } }) : null
    if (cultureFlaskId && !flask) return invalid('Unknown flask.')
    const links = [batch?.batchCode, ...jars.map(jar => jar.jarCode), flask?.flaskCode].filter(Boolean)
    res.json({ ready: true, message: links.length ? links.join(' · ') : 'No linked records' })
  } catch (error) { next(error) }
})

const labels = z.object({
  confirm: z.boolean(),
  labels: z.array(z.object({
    opaque: z.string().regex(/^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i),
    code: z.string().trim().max(180).regex(/^.+-J\d{3,}$/i),
  })).min(1).max(100),
})

legacyRouter.post('/labels', writing(async (req, res, next) => {
  try {
    const input = labels.parse(req.body)
    const rows = await prisma.$transaction(async tx => {
      const result = []
      const seen = new Set<string>()
      for (const { opaque, code } of input.labels) {
        const key = 'legacy-label:' + opaque
        const value = JSON.stringify(code)
        const existing = await tx.keyValue.findUnique({ where: { key } })
        const status = existing ? existing.value === value ? 'Duplicate' : 'Conflicting mapping'
          : seen.has(opaque) ? 'Duplicate in file' : input.confirm ? 'Imported' : 'Ready'
        seen.add(opaque)
        if (status === 'Imported') await tx.keyValue.create({ data: { key, value } })
        result.push({ code, status })
      }
      return result
    })
    res.json(rows)
  } catch (error) { next(error) }
}))
