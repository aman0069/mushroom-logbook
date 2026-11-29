import type { Prisma } from '@prisma/client'
import type { RequestHandler } from 'express'
import { z } from 'zod'
import { prisma } from './db'

const pageSize = 25
const instant = z.string().datetime({ offset: true }).transform((value) => new Date(value)).pipe(z.date())
const filtersSchema = z.object({
  from: instant.optional(),
  to: instant.optional(),
  batchId: z.string().trim().min(1).max(120).optional(),
  process: z.string().trim().min(1).max(120).optional(),
  q: z.string().trim().max(120).optional(),
  page: z.string().regex(/^[1-9]\d{0,6}$/).transform(Number).default('1'),
  format: z.enum(['json', 'csv']).default('json'),
}).refine(({ from, to }) => !from || !to || from < to, {
  message: 'The end of the date range must be after the start.',
})

const reportFields = {
  batch: { select: { id: true, batchCode: true, strain: true } },
  jar: { select: { jarCode: true } },
  cultureFlaskLog: { select: { flask: { select: { flaskCode: true } } } },
  sensorSnapshots: { orderBy: [{ roomLocation: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.ActivityLogInclude

const reportOrder = [
  { activityDateTime: 'desc' },
  { id: 'desc' },
] satisfies Prisma.ActivityLogOrderByWithRelationInput[]

type ReportActivity = Prisma.ActivityLogGetPayload<{ include: typeof reportFields }>

function processFilter(process: string): Prisma.ActivityLogWhereInput {
  return {
    OR: [
      { processType: process },
      { processType: null, type: process },
      { processType: '', type: process },
    ],
  }
}

function reportFilter({ from, to, batchId, process, q }: z.output<typeof filtersSchema>): Prisma.ActivityLogWhereInput {
  const conditions: Prisma.ActivityLogWhereInput[] = []
  if (from || to) conditions.push({ activityDateTime: { gte: from, lt: to } })
  if (batchId) conditions.push({ batchId })
  if (process) conditions.push(processFilter(process))
  if (q) {
    conditions.push({
      OR: [
        { operator: { contains: q } },
        { processType: { contains: q } },
        { type: { contains: q } },
        { notes: { contains: q } },
        { batch: { batchCode: { contains: q } } },
        { jar: { jarCode: { contains: q } } },
        { cultureFlaskLog: { flask: { flaskCode: { contains: q } } } },
      ],
    })
  }
  return { AND: conditions }
}

function nonNegativeNumber(value: unknown) {
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
  const number = typeof value === 'string' && decimal.test(value.trim()) ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 ? number : null
}

function readDetails(detailsJson: string | null): Record<string, unknown> {
  try {
    const details: unknown = JSON.parse(detailsJson || '{}')
    return details && typeof details === 'object' && !Array.isArray(details) ? details as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

function harvestYield(details: Record<string, unknown>) {
  return { freshYieldG: nonNegativeNumber(details.freshYield), dryYieldG: nonNegativeNumber(details.dryYield) }
}

const contaminationProcesses = ['Contamination observation', 'Liquid culture contamination']

function activityMeasurements(process: string, details: Record<string, unknown>) {
  const affectedJars = contaminationProcesses.includes(process) ? nonNegativeNumber(details.affectedJarCount) : null
  return {
    ...harvestYield(process === 'Harvest' ? details : {}),
    affectedJarCount: Number.isInteger(affectedJars) ? affectedJars : null,
  }
}

function csvCell(value: string | number | null | undefined) {
  const text = String(value ?? '')
  // Spreadsheet apps may evaluate formulas when a user opens a CSV file.
  const safe = typeof value === 'string' && /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

const csvHeadings = [
  'Activity ID', 'Activity timestamp (UTC)', 'Process', 'Batch ID', 'Batch code', 'Batch strain',
  'Jar code', 'Flask code', 'Operator', 'Jar count', 'Fresh yield (g)', 'Dry yield (g)',
  'Description', 'Notes', 'Activity details (JSON)', 'Sensor snapshots (JSON)',
  'Drying method', 'Quality observation', 'Affected jar count', 'Contamination type', 'Disposition', 'Record saved at (UTC)',
]

function csvRow(activity: ReportActivity) {
  const process = activity.processType || activity.type
  const details = readDetails(activity.detailsJson)
  const isHarvest = process === 'Harvest'
  const isContamination = contaminationProcesses.includes(process)
  const { freshYieldG, dryYieldG, affectedJarCount } = activityMeasurements(process, details)
  const text = (key: string) => typeof details[key] === 'string' ? details[key] : null

  return [
    activity.id, activity.activityDateTime.toISOString(), process,
    activity.batchId, activity.batch?.batchCode, activity.batch?.strain, activity.jar?.jarCode,
    activity.cultureFlaskLog?.flask.flaskCode, activity.operator, activity.jarCount, freshYieldG, dryYieldG,
    activity.description, activity.notes, activity.detailsJson,
    JSON.stringify(activity.sensorSnapshots.map(({ activityId, batchId, ...snapshot }) => snapshot)),
    isHarvest ? text('dryingMethod') : null, isHarvest ? text('quality') : null,
    affectedJarCount,
    isContamination ? text('contaminationType') : null, isContamination ? text('disposition') : null,
    activity.timestamp.getTime() !== activity.activityDateTime.getTime() ? activity.timestamp.toISOString() : null,
  ].map(csvCell).join(',')
}

function processCounts(groups: Array<{ processType: string | null; type: string; _count: { _all: number } }>) {
  const totals = new Map<string, number>()
  for (const group of groups) {
    const process = group.processType || group.type
    totals.set(process, (totals.get(process) ?? 0) + group._count._all)
  }
  return Array.from(totals, ([process, count]) => ({ process, count }))
    .sort((a, b) => b.count - a.count || a.process.localeCompare(b.process))
}

const recordedReading: Prisma.SensorSnapshotWhereInput = {
  OR: [
    { temperatureC: { not: null } },
    { humidityRh: { not: null } },
    { co2Ppm: { not: null } },
    { lux: { not: null } },
  ],
}

export const cultivationReport: RequestHandler = async (req, res, next) => {
  const filters = filtersSchema.safeParse(req.query)
  if (!filters.success) {
    const issue = filters.error.issues[0]
    return res.status(400).json({ error: issue.path.length ? `Invalid report filter: ${issue.path[0]}.` : issue.message })
  }

  const where = reportFilter(filters.data)
  res.setHeader('Cache-Control', 'no-store')

  try {
    if (filters.data.format === 'csv') {
      const activities = await prisma.activityLog.findMany({ where, include: reportFields, orderBy: reportOrder })
      res.type('text/csv').attachment('cultivation-report.csv')
      return res.send(`\uFEFF${[csvHeadings.map(csvCell).join(','), ...activities.map(csvRow)].join('\r\n')}\r\n`)
    }

    const report = await prisma.$transaction(async (tx) => {
      const groups = await tx.activityLog.groupBy({ where, by: ['processType', 'type'], _count: { _all: true } })
      const counts = processCounts(groups)
      const total = counts.reduce((sum, { count }) => sum + count, 0)
      const page = Math.min(filters.data.page, Math.max(1, Math.ceil(total / pageSize)))
      const rows = await tx.activityLog.findMany({
        where,
        include: reportFields,
        orderBy: reportOrder,
        skip: (page - 1) * pageSize,
        take: pageSize,
      })
      const batchesInReport = await tx.activityLog.groupBy({
        by: ['batchId'],
        where: { AND: [where, { batchId: { not: null } }] },
      })
      const activitiesWithReadings = await tx.activityLog.count({
        where: { AND: [where, { sensorSnapshots: { some: recordedReading } }] },
      })
      const harvests = await tx.activityLog.findMany({
        where: { AND: [where, processFilter('Harvest')] },
        select: { detailsJson: true },
      })
      const yields = harvests.reduce((totals, harvest) => {
        const { freshYieldG, dryYieldG } = harvestYield(readDetails(harvest.detailsJson))
        if (freshYieldG !== null) {
          totals.freshYieldG = (totals.freshYieldG ?? 0) + freshYieldG
          totals.harvestsWithFreshWeight += 1
        }
        if (dryYieldG !== null) {
          totals.dryYieldG = (totals.dryYieldG ?? 0) + dryYieldG
          totals.harvestsWithDryWeight += 1
        }
        return totals
      }, { freshYieldG: null as number | null, dryYieldG: null as number | null, harvestsWithFreshWeight: 0, harvestsWithDryWeight: 0 })
      const processGroups = await tx.activityLog.groupBy({ by: ['processType', 'type'] })
      const processes = [...new Set(processGroups.map(({ processType, type }) => processType || type))]
        .sort((a, b) => a.localeCompare(b))
      const batches = await tx.batch.findMany({
        select: { id: true, batchCode: true },
        orderBy: { batchCode: 'desc' },
      })

      return {
        rows: rows.map((activity) => ({
          ...activity,
          ...activityMeasurements(activity.processType || activity.type, readDetails(activity.detailsJson)),
        })),
        total,
        page,
        pageSize,
        processes,
        batches,
        summary: {
          activityCount: total,
          batchCount: batchesInReport.length,
          harvestCount: harvests.length,
          contaminationCount: counts.reduce((sum, { process, count }) => sum + (contaminationProcesses.includes(process) ? count : 0), 0),
          ...yields,
          activitiesWithReadings,
          processCounts: counts.slice(0, 5),
        },
      }
    })
    res.json(report)
  } catch (error) {
    next(error)
  }
}
