import { Prisma } from '@prisma/client'
import { Router } from 'express'
import { z } from 'zod'
import { prisma } from './db'
import { instant, measurementSummary, processFilter, reportOrder } from './report-data'

export const reporting = Router()
const month = z.object({ from: instant, to: instant }).refine(({ from, to }) => from < to)

// Keep the dashboard query bounded even for a long-running installation.
// The older forms accepted non-JSON decimal syntax (e.g. ".5", "+01").
// In that case use the full report parser instead of SQLite's permissive
// CAST, which would incorrectly turn empty strings or bad data into zeros.
async function metricTotal(tx: Prisma.TransactionClient, metric: 'dryYield' | 'jarsCulled', from: Date, to: Date) {
  const loss = metric === 'jarsCulled'
  const key = '$.' + metric
  const process = loss ? 'Contamination observation' : 'Harvest'
  const scope = loss
    ? Prisma.sql`batchId IN (SELECT id FROM Batch WHERE status = 'active')`
    : Prisma.sql`activityDateTime >= ${from} AND activityDateTime < ${to}`
  // Separate lookups let SQLite use the (deletedAt, processType, time)
  // index even when an older row only has the original type field.
  const [result] = await tx.$queryRaw<{ total: number | null; fallback: bigint | null }[]>`
    WITH matching AS (
      SELECT detailsJson FROM ActivityLog WHERE deletedAt IS NULL AND processType = ${process} AND ${scope}
      UNION ALL
      SELECT detailsJson FROM ActivityLog WHERE deletedAt IS NULL AND processType IS NULL AND type = ${process} AND ${scope}
      UNION ALL
      SELECT detailsJson FROM ActivityLog WHERE deletedAt IS NULL AND processType = '' AND type = ${process} AND ${scope}
    ), entries AS MATERIALIZED (
      SELECT CASE WHEN json_valid(detailsJson)
        THEN CASE WHEN json_type(detailsJson, ${key}) IN ('integer','real','text')
          THEN json_extract(detailsJson, ${key}) END END AS value
      FROM matching
    ), measured AS (
      SELECT value, CAST(value AS REAL) AS amount FROM entries WHERE value IS NOT NULL
    )
    SELECT sum(CASE WHEN amount >= 0 AND amount <= 1.7976931348623157e308
      AND ${loss ? Prisma.sql`amount = CAST(amount AS INTEGER) AND amount <= 9007199254740991` : Prisma.sql`1`}
      THEN amount END) AS total,
      max(CASE WHEN typeof(value) = 'text' THEN
        CASE WHEN NOT json_valid(value) THEN 1 WHEN json_type(value) NOT IN ('integer','real') THEN 1 ELSE 0 END
        ELSE 0 END) AS fallback
    FROM measured`
  if (!result.fallback) return result.total
  const where = {
    deletedAt: null, ...processFilter([process]),
    ...(loss ? { batch: { status: 'active' } } : { activityDateTime: { gte: from, lt: to } }),
  }
  const parsed = await measurementSummary(tx, where, 'overview')
  return loss ? parsed.jarsCulled : parsed.dryYieldG
}

reporting.get('/dashboard', async (req, res, next) => {
  const range = month.safeParse(req.query)
  if (!range.success) return res.status(400).json({ error: 'Provide a valid month start and exclusive end.' })
  const { from, to } = range.data
  res.setHeader('Cache-Control', 'no-store')
  try {
    const dashboard = await prisma.$transaction(async tx => {
      // A recorded load need not have individual labels. Count all units in
      // active batches, including unlabelled ones, less explicit culls.
      const active = await tx.batch.aggregate({ where: { status: 'active' }, _count: true, _sum: { jarCount: true } })
      const jarsCulled = await metricTotal(tx, 'jarsCulled', from, to)
      const incomplete = await tx.activityLog.count({
        where: { deletedAt: null, OR: [{ operator: null }, { operator: '' }] },
      })
      const recent = await tx.activityLog.findMany({
        where: { deletedAt: null }, orderBy: reportOrder, take: 5,
        select: {
          id: true, processType: true, type: true, activityDateTime: true, operator: true, notes: true,
          jarCount: true, batchId: true, batch: { select: { id: true, batchCode: true } },
        },
      })
      const dryYieldG = await metricTotal(tx, 'dryYield', from, to)
      return { activeBatches: active._count, activeJars: (active._sum.jarCount ?? 0) - (jarsCulled ?? 0), incomplete, dryYieldG, recent }
    })
    res.json(dashboard)
  } catch (error) {
    next(error)
  }
})
