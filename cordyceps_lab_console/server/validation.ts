import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { fieldError, processes } from '../src/features/activities/rules'
import { homeAssistantMetrics } from './home-assistant'

export class RequestValidationError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}
export const conflict = () => new RequestValidationError('This record changed. Reload before editing again.', 409)

export const activityInputSchema = z.object({
  processType: z.string().trim().refine(name => processes.includes(name), 'Choose a valid activity process.'),
  activityDateTime: z.union([z.string().trim().datetime({ offset: true }), z.date()]).optional(),
  activityTimeZone: z.string().trim().min(1).max(100).optional(),
  operator: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(5000).optional(),
  detailsJson: z.union([z.string().max(20000), z.record(z.string().max(100), z.string().max(5000))]).optional(),
  batchId: z.string().trim().min(1).optional(),
  jarIds: z.array(z.string().trim().min(1)).max(500).optional(),
  createJarLabels: z.boolean().optional(),
  clientRequestId: z.string().trim().min(8).max(120),
  jarCount: z.union([z.number(), z.string()]).optional(),
  cultureFlaskId: z.string().trim().min(1).optional(),
  photos: z.array(z.object({
    name: z.string().trim().min(1).max(255),
    dataUrl: z.string().max(1_400_000),
  })).max(3).optional(),
  sensorInputs: z.array(z.object({
    roomLocation: z.string().trim().min(1).max(80),
    metric: z.enum(homeAssistantMetrics),
    entityId: z.string().trim().max(200).regex(/^sensor\.[a-z0-9_]+$/),
  })).max(24).optional(),
})

export type SensorInput = NonNullable<z.infer<typeof activityInputSchema>['sensorInputs']>[number]

export function localDateCode(date: Date, timeZone = 'Asia/Kolkata') {
  try {
    const dateParts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date)
    const parts = Object.fromEntries(dateParts.map(({ type, value }) => [type, value]))
    return `${parts.year}${parts.month}${parts.day}`
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    throw new RequestValidationError('Activity time zone must be valid.')
  }
}

export function parseActivityDateTime(value: unknown) {
  const parsed = value ? new Date(String(value)) : new Date()
  if (Number.isNaN(parsed.getTime())) throw new RequestValidationError('Activity date and time must be valid.')
  return parsed
}

export function positiveInteger(value: unknown, field: string) {
  if (value === undefined || value === null || value === '') return 0
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 2147483647) throw new RequestValidationError(`${field} must be a whole number.`)
  return parsed
}

export function activityProcesses(processes: string[]): Prisma.ActivityLogWhereInput {
  const filter = { in: processes }
  return { OR: [
    { processType: filter },
    { processType: null, type: filter },
    { processType: '', type: filter },
  ] }
}

export function validateDetails(process: string, details: Record<string, unknown>) {
  const values: Record<string, string> = {}
  for (const [key, value] of Object.entries(details)) {
    if (key in Object.prototype || (value != null && typeof value === 'object')) {
      throw new RequestValidationError('Invalid activity detail.')
    }
    values[key] = String(value ?? '')
  }
  const error = fieldError(process, values)
  if (error) throw new RequestValidationError(error)
  if (JSON.stringify(details).length > 20000) throw new RequestValidationError('Entry details are too long.')
}

export function readDetails(details: string | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(details ?? '{}')
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    // Older activities can contain free-form details.
  }
  return {}
}

export function detailText(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

export function decodePhoto({ name, dataUrl }: { name: string; dataUrl: string }) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([a-zA-Z0-9+/]+=*)$/.exec(dataUrl)
  if (!match) throw new RequestValidationError('Choose a JPEG, PNG or WebP photograph.')
  const [, mimeType, body] = match
  const data = Buffer.from(body, 'base64')
  const header = data.subarray(0, 8).toString('hex')
  const valid = mimeType === 'image/jpeg' ? header.startsWith('ffd8ff')
    : mimeType === 'image/png' ? header === '89504e470d0a1a0a'
      : header.startsWith('52494646') && data.toString('ascii', 8, 12) === 'WEBP'
  if (!valid || data.length > 1024 * 1024 || body !== data.toString('base64')) {
    throw new RequestValidationError('Check the photograph format and 1 MiB size limit.')
  }
  return { data, mimeType, originalFilename: name, localPath: 'sqlite' }
}
