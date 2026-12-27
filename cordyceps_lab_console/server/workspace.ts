import { writing } from './backups'
import { RequestValidationError } from './validation'
import { Router } from 'express'
import { z } from 'zod'
import { readFileSync } from 'node:fs'
import { prisma } from './db'
import { captureSensorSnapshots } from './sensors'
import { homeAssistantMetrics } from './home-assistant'
import { f43RecipeDefaults } from '../src/f43Recipes'

const room = z.string().trim().min(1).max(80)
const sensor = z
  .object({
    roomLocation: room,
    metric: z.enum(homeAssistantMetrics),
    entityId: z
      .string()
      .max(200)
      .regex(/^sensor\.[a-z0-9_]+$/),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
  })
  .strict()
  .refine((s) => s.min == null || s.max == null || s.min <= s.max, 'Minimum exceeds maximum')
const text = z.string().trim().max(2000)
const amount = z
  .string()
  .max(20)
  .refine((v) => Number.isFinite(Number(v)) && Number(v) > 0, 'Enter a positive quantity')
const settings = z
  .object({
    company: room,
    timezone: room.refine((v) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: v })
        return true
      } catch {
        return false
      }
    }, 'Unknown time zone'),
    rooms: z
      .array(room)
      .min(1)
      .max(100)
      .refine((r) => new Set(r).size === r.length, 'Room names must be unique'),
    sensors: z
      .array(sensor)
      .max(24)
      .refine(
        (s) => new Set(s.map((i) => i.roomLocation + '/' + i.metric)).size === s.length,
        'Choose one sensor per room and measurement',
      ),
    defaultJarCount: z.number().int().min(1).max(75),
    createJarLabels: z.boolean(),
    riceRecipe: text,
    nutritionRecipe: text,
    riceAmountPerJarG: amount,
    nutritionVolumePerJarMl: amount,
  })
  .strict()
const id = z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/)
const equipment = z.array(z.object({ id, name: room, location: room, notes: text }).strict()).max(1000)
const reminders = z
  .array(
    z.object({ id, title: z.string().trim().min(1).max(160), date: z.string().date(), done: z.boolean() }).strict(),
  )
  .max(5000)

function initialSettings() {
  const sensors: z.infer<typeof sensor>[] = []
  const rooms = ['Processing room', 'Dark room', 'Fruiting room', 'Autoclave room']
  let options: Record<string, unknown> = {}
  if (process.env.SUPERVISOR_TOKEN) {
    try {
      options = JSON.parse(readFileSync('/data/options.json', 'utf8'))
    } catch {
      /* standalone development */
    }
  }
  const defaults = [
    ['cleanroom', 'Processing room'],
    ['dark_room', 'Dark room'],
    ['fruiting', 'Fruiting room'],
    ['light_room', 'Light room'],
  ]
  for (const [prefix, roomLocation] of defaults) {
    for (const metric of homeAssistantMetrics) {
      const key = { temperature: 'temp', humidity: 'rh', co2: 'co2', lux: 'lux' }[metric]
      const entityId =
        process.env['HA_' + prefix.toUpperCase() + '_' + metric.toUpperCase() + '_ENTITY'] ||
        options[prefix + '_' + key + '_entity']
      const parsed = sensor.safeParse({ roomLocation, metric, entityId })
      if (parsed.success) sensors.push(parsed.data)
    }
  }
  return {
    company: 'AryaShrooms',
    timezone: 'Asia/Kolkata',
    rooms,
    sensors,
    defaultJarCount: 75,
    createJarLabels: true,
    ...f43RecipeDefaults,
  }
}

export const workspace = Router()
workspace.get('/workspace', async (_req, res, next) => {
  try {
    const rows = await prisma.keyValue.findMany({ where: { key: { in: ['settings', 'equipment', 'reminders'] } } })
    const result: Record<string, unknown> = { settings: initialSettings(), reminders: [], equipment: [] }
    const versions: Record<string, Date> = {}
    for (const row of rows) {
      result[row.key] = JSON.parse(row.value)
      versions[row.key] = row.updatedAt
    }
    res.set('Cache-Control', 'no-store').json({ ...result, versions })
  } catch (err) {
    next(err)
  }
})

workspace.put(
  '/workspace/:key',
  writing(async (req, res, next) => {
    try {
      const key = z.enum(['settings', 'equipment', 'reminders']).parse(req.params.key)
      const { value, version } = z
        .object({ value: { settings, equipment, reminders }[key], version: z.string().datetime().nullable() })
        .parse(req.body)
      const row = await prisma.$transaction(async (tx) => {
        const old = await tx.keyValue.findUnique({ where: { key } })
        if ((old?.updatedAt.toISOString() ?? null) !== version) return null
        if (Array.isArray(value)) {
          const ids = new Set(value.map((v) => v.id))
          if (
            ids.size !== value.length ||
            (old && JSON.parse(old.value).some((item: { id: string }) => !ids.has(item.id)))
          ) {
            throw new RequestValidationError('Cannot duplicate or drop existing identifiers.')
          }
        }
        const data = {
          value: JSON.stringify(value),
          updatedAt: new Date(Math.max(Date.now(), Number(old?.updatedAt ?? 0) + 1)),
        }
        return tx.keyValue.upsert({ where: { key }, create: { key, ...data }, update: data })
      })
      if (!row) return res.status(409).json({ error: 'Changed elsewhere. Reload before saving again.' })
      res.json({ value, version: row.updatedAt })
    } catch (err) {
      if (err instanceof z.ZodError)
        return res.status(400).json({ error: err.issues.map((i) => i.path.join('.') + ' ' + i.message).join(', ') })
      next(err)
    }
  }),
)

workspace.get('/environment', async (_req, res, next) => {
  try {
    const saved = await prisma.keyValue.findUnique({ where: { key: 'settings' } })
    const { sensors } = saved ? settings.parse(JSON.parse(saved.value)) : initialSettings()
    res.set('Cache-Control', 'no-store').json(sensors.length ? await captureSensorSnapshots(sensors) : [])
  } catch (error) {
    next(error)
  }
})

workspace.get('/photos', async (req, res, next) => {
  try {
    const { batchId, after } = z.object({ batchId: z.string().min(1), after: z.string().optional() }).parse(req.query)
    res.json(
      await prisma.activityPhoto.findMany({
        where: { batchId, activity: { deletedAt: null } },
        select: { id: true, activityId: true, originalFilename: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 24,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      }),
    )
  } catch (error) {
    next(error)
  }
})
