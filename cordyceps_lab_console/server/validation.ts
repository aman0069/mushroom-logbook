import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { homeAssistantMetrics } from './home-assistant'

export class RequestValidationError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}
export const conflict = () => new RequestValidationError('This record changed. Reload before editing again.', 409)

export const activityInputSchema = z.object({
  processType: z.string().trim().min(1),
  activityDateTime: z.union([z.string().trim().min(1), z.date()]).optional(),
  activityTimeZone: z.string().trim().min(1).max(100).optional(),
  operator: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(5000).optional(),
  detailsJson: z.union([z.string().max(20000), z.record(z.string(), z.string())]).optional(),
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

