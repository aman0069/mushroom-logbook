import type { Prisma } from '@prisma/client'
import type { RequestHandler } from 'express'
import { prisma } from './db'
import {
  contaminationProcesses, filtersSchema, measuredRow, measurementSummary, processFilter, reportFields,
  reportFilter, reportOrder, type Filters,
} from './report-data'
import { exportReport } from './report-export'

const pageSize = 25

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

async function queryReport(tx: Prisma.TransactionClient, filters: Filters, where: Prisma.ActivityLogWhereInput) {
  const groups = await tx.activityLog.groupBy({ where, by: ['processType', 'type'], _count: { _all: true } })
  const counts = processCounts(groups)
  const total = counts.reduce((sum, { count }) => sum + count, 0)
  const page = Math.min(filters.page, Math.max(1, Math.ceil(total / pageSize)))
  const rows = await tx.activityLog.findMany({
    where, include: reportFields, orderBy: reportOrder, skip: (page - 1) * pageSize, take: pageSize,
  })
  const batchesInReport = await tx.batch.aggregate({
    where: { activityLogs: { some: where } }, _count: true, _sum: { jarCount: true },
  })
  const jarCount = await tx.jar.count({ where: { deletedAt: null, activityLogs: { some: where } } })
  const activitiesWithReadings = await tx.activityLog.count({
    where: { AND: [where, { sensorSnapshots: { some: recordedReading } }] },
  })
  const rooms = filters.view === 'environment' ? await tx.sensorSnapshot.groupBy({
    by: ['roomLocation'], where: { activity: where },
    _avg: { temperatureC: true, humidityRh: true, co2Ppm: true, lux: true },
    _count: { temperatureC: true, humidityRh: true, co2Ppm: true, lux: true },
    orderBy: { roomLocation: 'asc' },
  }) : []
  const contaminationCount = counts.reduce((sum, { process, count }) => sum + (contaminationProcesses.includes(process) ? count : 0), 0)
  const affectedBatches = contaminationCount ? await tx.batch.count({
    where: { activityLogs: { some: { AND: [where, processFilter(contaminationProcesses)] } } },
  }) : 0
  // Use the same date, text and batch filters for the comparison population,
  // without restricting that population to contamination records.
  const observedBatches = filters.view === 'losses' || filters.process ? await tx.batch.count({
    where: { activityLogs: { some: reportFilter({ ...filters, process: undefined, view: 'overview' }) } },
  }) : batchesInReport._count
  const measurements = await measurementSummary(tx, where, filters.view, filters.groupPage)
  const processGroups = filters.compact === '1' && !filters.process
    ? groups
    : await tx.activityLog.groupBy({
      where: filters.compact === '1' ? reportFilter({ ...filters, process: undefined }) : { deletedAt: null },
      by: ['processType', 'type'],
    })
  const processes = [...new Set(processGroups.map(({ processType, type }) => processType || type))]
    .sort((a, b) => a.localeCompare(b))
  // v1 callers use the full picker. LabOS requests a compact response and
  // looks up batches separately so opening a report doesn't fetch 10k IDs.
  const batches = filters.compact === '1' ? [] : await tx.batch.findMany({
    select: { id: true, batchCode: true }, orderBy: { batchCode: 'desc' },
  })
  return {
    rows: rows.map(measuredRow), total, page, pageSize, processes, batches,
    summary: {
      activityCount: total, batchCount: batchesInReport._count,
      recordedJars: batchesInReport._sum.jarCount, linkedJars: jarCount,
      harvestCount: counts.find(row => row.process === 'Harvest')?.count ?? 0,
      cleaningCount: counts.find(row => row.process === 'Cleaning / sanitation')?.count ?? 0,
      maintenanceCount: counts.find(row => row.process === 'Equipment maintenance')?.count ?? 0,
      contaminationCount, affectedBatches, observedBatches, activitiesWithReadings,
      ...measurements, rooms, processCounts: counts.slice(0, 5),
    },
  }
}

export const cultivationReport: RequestHandler = async (req, res, next) => {
  const filters = filtersSchema.safeParse(req.query)
  if (!filters.success) {
    const issue = filters.error.issues[0]
    return res.status(400).json({ error: issue.path.length ? `Invalid report filter: ${String(issue.path[0])}.` : issue.message })
  }
  const data = filters.data
  const where = reportFilter(data)
  res.setHeader('Cache-Control', 'no-store')
  try {
    if (data.format !== 'json') return await exportReport(data, where, res)
    res.json(await prisma.$transaction(tx => queryReport(tx, data, where), { timeout: 30000 }))
  } catch (error) {
    if (res.destroyed) return
    next(error)
  }
}
