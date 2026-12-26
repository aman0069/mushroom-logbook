import type { ActivityLog, Prisma } from '@prisma/client'
import { activityProcesses, detailText, readDetails, RequestValidationError } from './validation'

export const preparationProcesses = ['Fill jars with rice', 'Fill jars with nutritional broth']
const transfer = 'Dark-room to light-room transfer'
const run = 'Autoclave run'
const stageProcesses = [run, ...preparationProcesses, 'Cooling observation', 'Inoculation', 'Incubation observation', transfer, 'Harvest']
const flaskStatuses: Record<string, string> = {
  'Liquid culture preparation': 'Prepared',
  'Liquid culture inoculation': 'Active',
  'Liquid culture contamination': 'Contaminated',
  'Liquid culture use': 'Used',
}
const historyOrder = [{ activityDateTime: 'desc' }, { timestamp: 'desc' }, { id: 'desc' }] as const

// Recalculate only the projection touched by this change, in the same transaction.
// A backdated correction must never supersede a newer observation.
export async function refreshStage(tx: Prisma.TransactionClient, log: ActivityLog) {
  const { batchId, jarId, id } = log
  const process = log.processType || log.type
  if (!batchId || !stageProcesses.includes(process)) return
  const where = { batchId, jarId, deletedAt: null }
  const latest = await tx.activityLog.findFirst({
    where: { ...where, ...activityProcesses(stageProcesses) }, orderBy: [...historyOrder],
    select: { processType: true, type: true },
  })
  const name = latest?.processType || latest?.type
  const currentStage = name === run ? 'Autoclaved' : name || (jarId ? 'Autoclaved' : 'Preparation')
  const location = process === run || process === transfer ? await tx.activityLog.findFirst({
    where: { ...where, ...activityProcesses([run, transfer]) }, orderBy: [...historyOrder],
  }) : undefined
  const moved = location && (location.processType || location.type) === transfer
  const currentLocation = location === undefined ? undefined
    : moved ? detailText(readDetails(location.detailsJson).destination) ?? null
      : location ? 'Autoclave' : jarId ? null : 'Preparation'
  if (jarId) {
    await tx.jar.update({ where: { id: jarId }, data: {
      currentStage, currentLocation, movedAt: location === undefined ? undefined : moved ? location.activityDateTime : null,
    } })
    return
  }
  const changes: Prisma.BatchUpdateInput = { currentStage, currentLocation, version: { increment: 1 } }
  if (process === run) {
    const batch = await tx.batch.findUniqueOrThrow({ where: { id: batchId } })
    const first = await tx.activityLog.findFirst({
      where: { ...where, ...activityProcesses([run]) }, orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
      select: { id: true, notes: true },
    })
    changes.autoclaveActivityId = first?.id ?? null
    if ((batch.autoclaveActivityId === id && batch.notes === log.notes) || (!batch.autoclaveActivityId && !batch.notes)) {
      changes.notes = first?.notes ?? null
    }
  }
  await tx.batch.update({ where: { id: batchId }, data: changes })
}

export async function refreshFlask(tx: Prisma.TransactionClient, flaskId: string) {
  // Scan in bounded chunks until each independent field has a source.
  let status: string | undefined
  let preparedAt: Date | undefined
  let strain: string | undefined
  let sourceCulture: string | undefined
  let notes: string | undefined
  let cursor: string | undefined
  for (;;) {
    const rows: ActivityLog[] = await tx.activityLog.findMany({
      where: { deletedAt: null, cultureFlaskLog: { flaskId, action: { startsWith: 'Liquid culture ' } } },
      orderBy: [...historyOrder], take: 100,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    })
    for (const row of rows) {
      const action = row.processType || row.type
      const details = readDetails(row.detailsJson)
      status ??= flaskStatuses[action]
      if (action === 'Liquid culture preparation') preparedAt ??= row.activityDateTime
      strain ??= detailText(details.strain)
      sourceCulture ??= detailText(details.sourceCulture)
      notes ??= row.notes || undefined
    }
    if (rows.length < 100 || (status && preparedAt && strain && sourceCulture && notes)) break
    cursor = rows[rows.length - 1].id
  }
  await tx.cultureFlask.update({ where: { id: flaskId }, data: {
    status: status ?? 'Not recorded', preparedAt: preparedAt ?? null,
    strain: strain ?? 'Cordyceps militaris', sourceCulture: sourceCulture ?? null, notes: notes ?? null,
  } })
}

// Enforce cross-record invariants on creates, corrections and restores alike.
export async function checkTotals(tx: Prisma.TransactionClient, log: ActivityLog) {
  const { batchId, jarId } = log
  const process = log.processType || log.type
  const details = readDetails(log.detailsJson)
  if (['Petri dish record', 'Agar record', 'Culture register'].includes(process)) {
    const reference = detailText(details.recordId)
    if (!reference) throw new RequestValidationError('Enter a record ID.')
    const duplicate = await tx.$queryRaw`SELECT 1 FROM ActivityLog WHERE deletedAt IS NULL
      AND processType = ${process} AND id <> ${log.id}
      AND CASE WHEN json_valid(detailsJson) THEN trim(json_extract(detailsJson,'$.recordId')) END = ${reference}
      LIMIT 1`
    if ((duplicate as unknown[]).length) throw new RequestValidationError('This record ID is already in use.')
  }
  const loss = process === 'Contamination observation'
  if (loss && Number(details.jarsCulled) > 0 && !jarId) throw new RequestValidationError('Select the reference jar for this loss.')
  if (!batchId || (!loss && process !== run)) return
  const batch = await tx.batch.findUniqueOrThrow({ where: { id: batchId } })
  const [result] = await tx.$queryRaw<Array<{ total: number; duplicates: bigint }>>`
    WITH losses AS (
      SELECT jarId, CASE WHEN json_valid(detailsJson) THEN CAST(json_extract(detailsJson,'$.jarsCulled') AS REAL) END AS discarded
      FROM ActivityLog WHERE batchId = ${batchId} AND deletedAt IS NULL
      AND coalesce(nullif(processType, ''),type) = 'Contamination observation'
    )
    SELECT total(discarded) AS total, count(CASE WHEN jarId = ${jarId} THEN 1 END) AS duplicates
    FROM losses WHERE discarded > 0`
  if (result.total > batch.jarCount) throw new RequestValidationError('Discarded jars cannot exceed this batch’s recorded load.')
  if (loss && Number(details.jarsCulled) > 0 && result.duplicates > 1) throw new RequestValidationError('A loss is already recorded for this jar.')
}
