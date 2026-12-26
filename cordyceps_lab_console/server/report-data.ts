import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { activityProcesses as processFilter, readDetails } from './validation'
export { processFilter, readDetails }

export const instant = z.string().datetime({ offset: true }).transform((value) => new Date(value)).pipe(z.date())
const filterText = z.string().trim().min(1).max(120)
const page = z.string().regex(/^[1-9]\d{0,6}$/).transform(Number).default('1')
export const filtersSchema = z.object({
  from: instant.optional(),
  to: instant.optional(),
  batchId: filterText.optional(),
  process: filterText.optional(),
  q: z.string().trim().max(120).optional(),
  page,
  groupPage: page,
  compact: z.enum(['0', '1']).default('0'),
  view: z.enum(['overview', 'production', 'batches', 'losses', 'environment', 'equipment']).default('overview'),
  format: z.enum(['json', 'csv', 'export', 'print']).default('json'),
  timezone: z.string().max(100).refine((timeZone) => {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone })
      return true
    } catch {
      return false
    }
  }).default('Asia/Kolkata'),
}).refine(({ from, to }) => !from || !to || from < to, {
  message: 'The end of the date range must be after the start.',
})
export type Filters = z.output<typeof filtersSchema>

export const reportFields = {
  batch: { select: { id: true, batchCode: true, strain: true } },
  jar: { select: { jarCode: true } },
  cultureFlaskLog: { select: { flask: { select: { flaskCode: true } } } },
  sensorSnapshots: { orderBy: [{ roomLocation: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.ActivityLogInclude
export type ReportActivity = Prisma.ActivityLogGetPayload<{ include: typeof reportFields }>

export const reportOrder = [
  { activityDateTime: 'desc' },
  { id: 'desc' },
] satisfies Prisma.ActivityLogOrderByWithRelationInput[]

export const contaminationProcesses = ['Contamination observation', 'Liquid culture contamination']
export const equipmentProcesses = ['Autoclave run', 'Cleaning / sanitation', 'Equipment maintenance']

export function reportFilter({ from, to, batchId, process, q, view }: Filters): Prisma.ActivityLogWhereInput {
  const conditions: Prisma.ActivityLogWhereInput[] = [{ deletedAt: null }]
  if (from || to) conditions.push({ activityDateTime: { gte: from, lt: to } })
  if (batchId) conditions.push({ batchId })
  if (process) conditions.push(processFilter([process]))
  switch (view) {
    case 'production': conditions.push(processFilter(['Harvest'])); break
    case 'losses': conditions.push(processFilter(contaminationProcesses)); break
    case 'batches': conditions.push({ batchId: { not: null } }); break
    case 'environment': conditions.push({ sensorSnapshots: { some: {} } }); break
    case 'equipment': conditions.push({ OR: [
      processFilter(equipmentProcesses),
      { detailsJson: { contains: '"equipmentId":' } },
    ] }); break
  }
  if (q) {
    conditions.push({
      OR: [
        { operator: { contains: q } },
        { processType: { contains: q } },
        { type: { contains: q } },
        { notes: { contains: q } },
        { description: { contains: q } },
        { detailsJson: { contains: q } },
        { batch: { batchCode: { contains: q } } },
        { jar: { jarCode: { contains: q } } },
        { cultureFlaskLog: { flask: { flaskCode: { contains: q } } } },
        { sensorSnapshots: { some: { roomLocation: { contains: q } } } },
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

export function activityMeasurements(process: string, details: Record<string, unknown>) {
  const jars = (count: unknown) => {
    const value = contaminationProcesses.includes(process) ? nonNegativeNumber(count) : null
    return Number.isSafeInteger(value) ? value : null
  }
  return {
    freshYieldG: process === 'Harvest' ? nonNegativeNumber(details.freshYield) : null,
    dryYieldG: process === 'Harvest' ? nonNegativeNumber(details.dryYield) : null,
    affectedJarCount: jars(details.affectedJarCount),
    jarsCulled: jars(details.jarsCulled),
    equipmentId: typeof details.equipmentId === 'string' ? details.equipmentId.trim() || null : null,
  }
}

export function nextPage(last: { activityDateTime: Date; id: string }): Prisma.ActivityLogWhereInput {
  // The explicit upper bound lets SQLite seek by time before breaking ties by ID.
  return {
    activityDateTime: { lte: last.activityDateTime },
    OR: [{ activityDateTime: { lt: last.activityDateTime } }, { id: { lt: last.id } }],
  }
}

export function measuredRow(row: ReportActivity) {
  return { ...row, ...activityMeasurements(row.processType || row.type, readDetails(row.detailsJson)) }
}

type Weight = { freshYieldG: number | null; dryYieldG: number | null }
const emptyWeights = (): Weight => ({ freshYieldG: null, dryYieldG: null })

export function addWeights(target: Weight, row: Weight) {
  if (row.freshYieldG !== null) target.freshYieldG = (target.freshYieldG ?? 0) + row.freshYieldG
  if (row.dryYieldG !== null) target.dryYieldG = (target.dryYieldG ?? 0) + row.dryYieldG
}

// Older records can contain malformed JSON, free text or string measurements.
// SQLite CAST would silently turn invalid values into zeros. Project only the
// necessary fields and fold bounded pages with the same parser as exports.
export async function measurementSummary(
  tx: Prisma.TransactionClient, where: Prisma.ActivityLogWhereInput, view: Filters['view'], groupPage = 1,
) {
  const totals = {
    ...emptyWeights(), harvestsWithFreshWeight: 0, harvestsWithDryWeight: 0,
    affectedJarCount: null as number | null, jarsCulled: null as number | null,
  }
  const groups = new Map<string | null, Weight & { count: number }>()
  const groupByEquipment = view === 'equipment'
  const groupByBatch = view === 'production'
  const measured = groupByEquipment || groupByBatch || view === 'losses'
    ? where : { AND: [where, processFilter(['Harvest', ...contaminationProcesses])] }
  let cursor: Prisma.ActivityLogWhereInput = {}
  const take = 1000
  for (;;) {
    const records = await tx.activityLog.findMany({
      where: { AND: [measured, cursor] },
      select: { id: true, activityDateTime: true, batchId: true, type: true, processType: true, detailsJson: true },
      orderBy: reportOrder, take,
    })
    for (const row of records) {
      const values = activityMeasurements(row.processType || row.type, readDetails(row.detailsJson))
      addWeights(totals, values)
      if (values.freshYieldG !== null) totals.harvestsWithFreshWeight++
      if (values.dryYieldG !== null) totals.harvestsWithDryWeight++
      if (values.affectedJarCount !== null) totals.affectedJarCount = (totals.affectedJarCount ?? 0) + values.affectedJarCount
      if (values.jarsCulled !== null) totals.jarsCulled = (totals.jarsCulled ?? 0) + values.jarsCulled
      if (groupByBatch || groupByEquipment) {
        const key = groupByBatch ? row.batchId : values.equipmentId
        const group = groups.get(key) ?? { count: 0, ...emptyWeights() }
        group.count++
        addWeights(group, values)
        groups.set(key, group)
      }
    }
    if (records.length < take) break
    cursor = nextPage(records[take - 1])
  }

  const size = 10
  const pages = Math.max(1, Math.ceil(groups.size / size))
  const page = Math.min(pages, groupPage)
  const slice = Array.from(groups, ([id, metrics]) => ({ id, ...metrics }))
    .sort((a, b) => b.count - a.count || (a.id ?? '').localeCompare(b.id ?? ''))
    .slice((page - 1) * size, page * size)
  const labels = groupByBatch && slice.length ? await tx.batch.findMany({
    where: { id: { in: slice.flatMap(({ id }) => id ? [id] : []) } },
    select: { id: true, batchCode: true },
  }) : []
  const rows = slice.map(group => ({
    ...group, label: groupByBatch ? labels.find(({ id }) => id === group.id)?.batchCode ?? null : group.id,
  }))
  return { ...totals, breakdown: { rows, pages, page } }
}
