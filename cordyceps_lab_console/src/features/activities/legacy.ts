import { z } from 'zod'
import { type Draft, type Payload } from '../../services/queue'
import { batchRequired, fieldError, flaskProcess, loss, processes, run } from './rules'
import type { Settings } from '../../app/context'

const prefix = 'cml_f43_'
const settingsKey = 'cordyceps.labSettings'
const pendingKey = 'cordyceps.pendingActivities'
const examples = /^(?:#AGAR-2026-1101|#LC-2026-1101|#MB-2026-1101|#INOC-2026-1102)(?:-J\d+)?$/i
const opaque = z.string().regex(/^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i)
const operatorName = z.string().trim().min(1).max(120)
const amount = z.string().max(20).refine(value => Number.isFinite(+value) && +value > 0)
const prefs = z.object({
  defaultJarCount: z.number().int().min(1).max(75), createJarLabels: z.boolean(),
  riceRecipe: z.string().max(2000), riceAmountPerJarG: amount, nutritionRecipe: z.string().max(2000), nutritionVolumePerJarMl: amount,
  sensors: z.array(z.object({
    roomLocation: z.string().trim().min(1).max(80), metric: z.enum(['temperature', 'humidity', 'co2', 'lux']),
    entityId: z.string().regex(/^sensor\.[a-z0-9_]+$/).max(200),
  })).max(24),
}).partial()
const pending = z.object({
  clientRequestId: z.string().min(8).max(120),
  payload: z.object({
    clientRequestId: z.string(), processType: z.string(), operator: operatorName,
    activityDateTime: z.string().datetime({ offset: true }), activityTimeZone: z.string().optional(),
    detailsJson: z.record(z.string(), z.string()).optional(), notes: z.string().max(5000).optional(),
    batchId: z.string().min(1).optional(), jarIds: z.array(z.string().min(1)).max(1).optional(),
    jarCount: z.number().int().min(1).max(75).optional(), createJarLabels: z.boolean().optional(),
    cultureFlaskId: z.string().min(1).optional(), sensorInputs: prefs.shape.sensors,
  }).strict(),
})
const qualityEvent = z.object({
  id: z.string().trim().min(1).max(80), operator: operatorName, timestamp: z.string().datetime({ offset: true }),
  reason: z.string().trim().min(1).max(5000), stage: z.string().trim().min(1).max(200),
  token: z.string().trim().max(180).regex(/^.+-J\d{3,}$/i), rootCause: z.string().max(5000).optional(),
  jarsCulled: z.number().int().positive(),
})
export type Label = { code: string; opaque: string }
export type Legacy = {
  raw: Record<string, string>
  problems: string[]
  payloads: Payload[]
  drafts: Draft[]
  labels: Label[]
  operator?: string
  settings: Partial<Settings>
}
export const legacyToken = (payload: Payload) => payload.detailsJson?.legacyLabel
const dict = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''

export function inspectLegacy(storage: Storage, zone: string): Legacy {
  const result: Legacy = { raw: Object.create(null), problems: [], drafts: [], labels: [], payloads: [], settings: {} }
  const data: Record<string, unknown> = Object.create(null)
  const problems = result.problems
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (!key || !(key.startsWith(prefix) || key === pendingKey || key === settingsKey)) continue
    const raw = storage.getItem(key)
    if (raw === null) continue
    result.raw[key] = raw
    try { data[key] = JSON.parse(raw) }
    catch { problems.push('Unreadable value in ' + key + '. Export the original for recovery.') }
  }
  const get = (key: string) => data[prefix + key]
  const setting = data[settingsKey]
  if (dict(setting)) {
    const operator = operatorName.safeParse(setting.operatorName)
    if (operator.success) result.operator = operator.data
    const source = {
      ...setting, riceRecipe: setting.riceRecipe ?? setting.ricePreparation, nutritionRecipe: setting.nutritionRecipe ?? setting.nutritionPreparation,
    }
    for (const [key, schema] of Object.entries(prefs.shape)) {
      const value = (source as Record<string, unknown>)[key]
      if (value == null || (key === 'sensors' && Array.isArray(value) && !value.length)) continue
      const valid = schema.safeParse(value)
      if (valid.success) Object.assign(result.settings, { [key]: valid.data })
      else problems.push('Check the original setting for ' + key + '.')
    }
  } else if (setting !== undefined) problems.push('The old settings could not be read.')
  const items = (raw: unknown, name: string) => {
    if (Array.isArray(raw)) return raw
    if (raw !== undefined) problems.push('Invalid list of ' + name + '.')
    return []
  }
  const seen = new Set<string>()
  for (const [index, entry] of items(data[pendingKey], 'pending activities').entries()) {
    const parsed = pending.safeParse(entry)
    const body = parsed.success && parsed.data.payload
    if (!body || body.clientRequestId !== parsed.data.clientRequestId || !processes.includes(body.processType)
      || fieldError(body.processType, body.detailsJson || {}) || (body.processType === run && !body.jarCount)
      || (batchRequired.has(body.processType) && !body.batchId) || (flaskProcess(body.processType) && !body.cultureFlaskId)) {
      problems.push('Pending row ' + (index + 1) + ' is incomplete or invalid.')
    } else if (seen.has(body.clientRequestId)) problems.push('Duplicate pending row ' + (index + 1) + '.')
    else { seen.add(body.clientRequestId); result.payloads.push(body) }
  }
  for (const [index, entry] of items(get('contamination-events'), 'observations').entries()) {
    const parsed = qualityEvent.safeParse(entry)
    if (!parsed.success || examples.test(parsed.data.token)) {
      problems.push('Skipped sample or incomplete observation ' + (index + 1) + '.')
      continue
    }
    const { id, timestamp, operator, reason, stage, token, rootCause, jarsCulled } = parsed.data
    const clientRequestId = 'legacy-f43-' + id
    if (seen.has(clientRequestId) || seen.has(token.toUpperCase())) {
      problems.push('Duplicate observation for ' + token + '.')
      continue
    }
    seen.add(clientRequestId)
    seen.add(token.toUpperCase())
    result.payloads.push({
      clientRequestId, operator, activityDateTime: timestamp, processType: loss,
      detailsJson: { stage, contaminationType: reason, legacyLabel: token, rootCause: rootCause ?? '', affectedJarCount: String(jarsCulled), jarsCulled: String(jarsCulled) },
    })
  }
  const labels = get('qr-opaque-ids')
  if (dict(labels)) {
    const ids = new Set<string>()
    for (const [code, value] of Object.entries(labels)) {
      const valid = opaque.safeParse(value)
      if (!valid.success || examples.test(code) || !/^.+-J\d{3,}$/i.test(code) || code.length > 180 || ids.has(valid.data)) {
        problems.push('Skipped example, invalid or duplicate label ' + code + '.')
      } else {
        ids.add(valid.data)
        result.labels.push({ opaque: valid.data, code })
      }
    }
  } else if (labels !== undefined) problems.push('Invalid label list.')
  const val = (name: string) => text(get(name))
  function worksheet(process: string, date: string, fields: Record<string,string>, jars = '') {
    const values = Object.values(fields)
    if (values.some(value => examples.test(value))) {
      problems.push('Skipped a sample worksheet for ' + process + '.')
      return
    }
    const when = z.string().date().safeParse(date).success && fields.startTime ? date + 'T' + fields.startTime : ''
    const notes = date && !when ? 'Original worksheet date ' + date + '. Confirm the activity date and time.' : ''
    // This key only identifies a local draft. A new ID is assigned for the server at import.
    result.drafts.push({
      id: 'worksheet-' + result.drafts.length, process, when, zone, batchId: '', jarId: '', flaskId: '',
      fields, jars, photos: [], notes, operator: result.operator || val('operator-initials'),
    })
  }
  if (val('agar-batch-id') || val('agar-prep-date') || val('agar-source-id') || val('agar-yield-plates')) {
    worksheet('Agar record', val('agar-prep-date'), {
      recordId: val('agar-batch-id'), sourceCulture: val('agar-source-id'), generationRef: val('agar-generation-ref'),
      volumeL: val('agar-volume-liters'), additive: val('agar-antibiotic'), plateSize: val('agar-plate-size'), yieldPlates: val('agar-yield-plates'),
    })
  }
  if (val('lc-batch-id') || val('lc-prep-date') || val('lc-source-agar') || val('lc-flask-count')) {
    const verified = !!val('lc-batch-id') && get('ss304-sieve-verified') === true && val('ss304-verified-lc-batch') === val('lc-batch-id')
    worksheet('Culture register', val('lc-prep-date'), {
      recordId: val('lc-batch-id'), sourceCulture: val('lc-source-agar'), flaskCount: val('lc-flask-count'),
      actualPh: val('lc-actual-ph'), rpm: val('lc-rpm'), verification: verified ? 'Pass' : '', sieveMicron: verified ? val('sieve-micron') : '',
    })
  }
  for (const cycle of items(get('autoclave-cycles'), 'load worksheets')) {
    if (!dict(cycle) || (!text(cycle.jars) && !text(cycle.ref) && !text(cycle.startEnd))) continue
    const range = text(cycle.startEnd).match(/^(\d\d:\d\d)\s*[-–]\s*(\d\d:\d\d)/)
    worksheet(run, val('autoclave-date'), {
      reference: text(cycle.ref) || val('master-batch-label'), cycle: text(cycle.cycle),
      startTime: range?.[1] ?? '', endTime: range?.[2] ?? '', holdMin: text(cycle.holdMin),
      originalRange: text(cycle.startEnd), originalReading: text(cycle.tempPsi),
      indicator: cycle.pass === true ? 'Pass' : cycle.pass === false ? 'Fail' : '',
    }, text(cycle.jars))
  }
  if (val('inoc-batch-id') || val('inoc-source-lc') || val('inoc-date')) {
    worksheet('Inoculation', val('inoc-date'), { inocBatchId: val('inoc-batch-id'), cultureBatch: val('inoc-source-lc') })
  }
  if (val('wet-harvest-g') || val('dry-yield-g')) worksheet('Harvest', '', { freshYield: val('wet-harvest-g'), dryYield: val('dry-yield-g') })
  if (val('transfer-date')) worksheet('Dark-room to light-room transfer', val('transfer-date'), {})
  return result
}

export async function findLegacyLabel(token: string): Promise<string|null> {
  try {
    const { labels, payloads, drafts } = inspectLegacy(localStorage, 'Asia/Kolkata')
    const match = (code?: string) => code?.trim().toLowerCase() === token.trim().toLowerCase()
    return labels.find(item => item.opaque === token || match(item.code))?.code
      ?? payloads.map(legacyToken).find(match)
      ?? drafts.flatMap(({fields}) => [fields.recordId, fields.inocBatchId, fields.reference]).find(match) ?? null
  } catch { return null }
}
