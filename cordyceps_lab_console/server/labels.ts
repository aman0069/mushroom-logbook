import { randomBytes } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { activityProcesses, readDetails, RequestValidationError } from './validation'

export function scanToken() {
  return randomBytes(16).toString('base64url').slice(0, 22)
}

export async function addLabels(tx: Prisma.TransactionClient, batch: { id: string; batchCode: string; jarCount: number }, runId: string, count: number) {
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

export async function resizeRun(tx: Prisma.TransactionClient, batchId: string, id: string, previous: number, count: number) {
  const batch = await tx.batch.findUniqueOrThrow({ where: { id: batchId } })
  // Legacy labels were allocated in submission order, including gaps for unlabelled loads.
  if (await tx.jar.count({ where: { batchId, autoclaveRunId: null } })) {
    const runs = await tx.activityLog.findMany({
      where: { batchId, deletedAt: null, ...activityProcesses(['Autoclave run']) },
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
  const all = await tx.jar.findMany({
    where: { batchId, autoclaveRunId: id }, orderBy: { sequenceNumber: 'asc' },
    include: { _count: { select: { activityLogs: { where: { deletedAt: null } }, contaminationEvents: true } } },
  })
  const labels = all.filter(jar => !jar.deletedAt)
  if (all.length && labels.length !== previous) throw new RequestValidationError('Jar labels do not match this load.')
  const removed = labels.slice(count)
  if (removed.some(jar => jar._count.activityLogs || jar._count.contaminationEvents)) {
    throw new RequestValidationError('A jar in this load has linked records. Remove those records first or keep the jar count.')
  }
  if (removed.length) await tx.jar.updateMany({
    where: { id: { in: removed.map(jar => jar.id) } },
    data: { deletedAt: new Date(), retiredBy: count ? 'resize' : 'delete' },
  })
  if (all.length && count > previous) {
    // Re-activate the same physical labels on restore or upward correction.
    const recovered = all.filter(jar => jar.deletedAt && jar.retiredBy === (previous ? 'resize' : 'delete')).slice(0, count - previous)
    if (recovered.length) await tx.jar.updateMany({
      where: { id: { in: recovered.map(jar => jar.id) } }, data: { deletedAt: null, retiredBy: null },
    })
    const added = count - previous - recovered.length
    if (!previous && added) throw new RequestValidationError('Original labels are missing. Inspect this batch before restoring.')
    if (added) await addLabels(tx, batch, id, added)
  }
  const total = batch.jarCount + count - previous
  if (total < 0) throw new RequestValidationError('Batch totals do not match this load.')
  await tx.batch.update({ where: { id: batchId }, data: { jarCount: total, version: { increment: 1 } } })
}
