import { pipeline } from 'node:stream/promises'
import type { Response } from 'express'
import type { Prisma } from '@prisma/client'
import { prisma } from './db'
import {
  activityMeasurements, addWeights, contaminationProcesses, measuredRow, nextPage, readDetails, reportFields, reportOrder,
  type Filters, type ReportActivity,
} from './report-data'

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

function escapeHtml(value: unknown) {
  return String(value ?? '—').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

const titles = {
  overview: 'Activity overview', batches: 'Batch history', production: 'Production',
  losses: 'Recorded losses', environment: 'Environmental history', equipment: 'Equipment history',
}

function printHeader(filters: Filters, time: Intl.DateTimeFormat) {
  const { view, from, to, batchId, process, q, timezone } = filters
  const filtersText = [
    from && 'From ' + time.format(from), to && 'Before ' + time.format(to),
    timezone, batchId && 'Batch ID ' + batchId, process, q && 'Search “' + q + '”',
  ].filter(Boolean).map(escapeHtml).join(' · ')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>AryaShrooms LabOS · ${titles[view]}</title>
  <style>
    @page { margin: 14mm }
    body { font: 14px/1.5 system-ui,sans-serif; color:#13231d; max-width:1100px; margin:24px auto; padding:0 12px }
    h1 { font-size:22px; margin:8px 0 }
    b,th { color:#126B50 }
    table { width:100%; text-align:left; border-collapse:collapse; table-layout:fixed }
    td,th { padding:8px; border-bottom:1px solid #d1ded8; vertical-align:top; overflow-wrap:anywhere }
    td { white-space:pre-line }
    tr { break-inside:avoid }
    button { float:right; padding:8px 16px; background:#126B50; color:white; border:0; font:inherit; cursor:pointer }
    @media print { body { margin:0; padding:0; font-size:9pt } button { display:none } }
    @media screen and (max-width:600px) { td,th { padding:4px } body { font-size:12px } }
  </style></head><body><b>AryaShrooms LabOS</b>
  <h1>${titles[view]}</h1><p>${filtersText}</p>
  <table><thead><tr><th style="width:23%">Activity time</th><th style="width:25%">Process &amp; reference</th><th>Measurements &amp; notes</th></tr></thead><tbody>`
}

function printRow(row: ReportActivity, time: Intl.DateTimeFormat) {
  const { batch, jar, cultureFlaskLog, processType, type, activityDateTime, operator, jarCount, detailsJson, notes } = row
  const details = readDetails(detailsJson)
  const reference = [batch?.batchCode, jar?.jarCode, cultureFlaskLog?.flask.flaskCode].filter(Boolean).join(' · ')
  const fields = Object.entries(details).filter(([, v]) => v != null && v !== '').map(([key, value]) => {
    const label = key === 'freshYield' ? 'Fresh (g)' : key === 'dryYield' ? 'Dry (g)' : key.replace(/([a-z])([A-Z])/g, '$1 $2')
    return label + ' ' + (typeof value === 'object' ? JSON.stringify(value) : String(value))
  })
  const sensors = row.sensorSnapshots.map(s => [
    s.roomLocation, time.format(s.capturedAt), s.source === 'home_assistant' ? 'Home Assistant' : s.source,
    s.temperatureC != null && s.temperatureC + ' °C', s.humidityRh != null && s.humidityRh + '% RH',
    s.co2Ppm != null && s.co2Ppm + ' ppm', s.lux != null && s.lux + ' lx',
  ].filter(Boolean).join(' · '))
  const content = [
    jarCount != null && jarCount + ' jars', fields.length ? fields.join(' · ') : detailsJson !== '{}' && detailsJson,
    notes, ...sensors,
  ].filter(Boolean).join('\n')
  return `<tr><td>${time.format(activityDateTime)}<br>${escapeHtml(operator)}</td>
    <td><b>${escapeHtml(processType || type)}</b><br>${escapeHtml(reference || row.id)}</td>
    <td>${escapeHtml(content || '—')}</td></tr>`
}

// A keyset cursor prevents a large export from buffering every matching log or
// holding a SQLite write lock while a slow client drains the response.
async function* exportPages(filters: Filters, where: Prisma.ActivityLogWhereInput) {
  const time = new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: filters.timezone })
  const { format } = filters
  yield format === 'csv' ? '\uFEFF' + csvHeadings.map(csvCell).join(',') + '\r\n' :
    format === 'print' ? printHeader(filters, time) : '['
  let total = 0
  const weights = { freshYieldG: null as number | null, dryYieldG: null as number | null }
  let cursor: Prisma.ActivityLogWhereInput = {}
  const take = 250
  for (;;) {
    const rows = await prisma.activityLog.findMany({
      where: { AND: [where, cursor] }, include: reportFields, orderBy: reportOrder, take,
    })
    if (format === 'csv') yield rows.map(row => csvRow(row) + '\r\n').join('')
    else if (format === 'print') yield rows.map(row => {
      if ((row.processType || row.type) === 'Harvest') addWeights(weights, measuredRow(row))
      return printRow(row, time)
    }).join('')
    else if (rows.length) yield (total ? ',' : '') + rows.map(row => JSON.stringify(measuredRow(row))).join(',')
    total += rows.length
    if (rows.length < take) break
    cursor = nextPage(rows[take - 1])
  }
  if (format === 'export') yield ']'
  if (format === 'print') {
    const grams = (value: number | null) => value === null ? '—' : value.toLocaleString('en-IN') + ' g'
    const totals = weights.freshYieldG !== null || weights.dryYieldG !== null
      ? '<p>Recorded weight · Fresh ' + grams(weights.freshYieldG) + ' · Dry ' + grams(weights.dryYieldG) + '</p>' : ''
    yield `</tbody></table>${totals}<p>${total} ${total === 1 ? 'record' : 'records'} · AryaShrooms LabOS</p>
      <button onclick="window.print()">Print or save PDF</button></body></html>`
  }
}

export async function exportReport(filters: Filters, where: Prisma.ActivityLogWhereInput, res: Response) {
  if (filters.format === 'csv') res.attachment('cultivation-report.csv').type('text/csv')
  if (filters.format === 'export') res.attachment('aryashrooms-report.json').type('application/json')
  if (filters.format === 'print') res.type('html')
  await pipeline(exportPages(filters, where), res)
}
