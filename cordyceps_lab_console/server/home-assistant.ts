import type { RequestHandler } from 'express'
import { z } from 'zod'

export const homeAssistantMetrics = ['temperature', 'humidity', 'co2', 'lux'] as const
type HomeAssistantMetric = typeof homeAssistantMetrics[number]

const metricByDeviceClass = new Map<string, HomeAssistantMetric>([
  ['temperature', 'temperature'],
  ['humidity', 'humidity'],
  ['carbon_dioxide', 'co2'],
  ['illuminance', 'lux'],
])

const optionalText = z.string().trim().min(1).optional().catch(undefined)
const attributes = z.object({
  friendly_name: optionalText,
  unit_of_measurement: optionalText,
  device_class: optionalText,
}).catch({})

const stateEntity = z.object({
  entity_id: z.string().max(200).regex(/^sensor\.[a-z0-9_]+$/),
  attributes,
})

function temperatureUnit(unit?: string) {
  switch (unit?.toUpperCase()) {
    case '°C':
    case '℃':
      return 'celsius'
    case '°F':
    case '℉':
      return 'fahrenheit'
    case 'K':
    case '°K':
      return 'kelvin'
  }
}

function guessMetric(deviceClass?: string, unit?: string): HomeAssistantMetric | null {
  // Device class identifies the measure when units are shared across sensor types.
  if (deviceClass) return metricByDeviceClass.get(deviceClass.toLowerCase()) ?? null
  if (temperatureUnit(unit)) return 'temperature'
  if (unit && ['lx', 'lux'].includes(unit.toLowerCase())) return 'lux'
  return null
}

export function homeAssistantConnection() {
  return {
    baseUrl: (process.env.HA_URL || process.env.SUPERVISOR_URL || 'http://supervisor/core').replace(/\/+$/, ''),
    token: process.env.HA_TOKEN || process.env.SUPERVISOR_TOKEN,
  }
}

export function readSensorMeasurement(value: unknown) {
  const { device_class, unit_of_measurement } = attributes.parse(value)
  return { unit: unit_of_measurement, metric: guessMetric(device_class, unit_of_measurement) }
}

export function normalizeSensorValue(metric: HomeAssistantMetric, value: number, unit?: string) {
  if (metric === 'temperature') {
    const scale = temperatureUnit(unit)
    if (scale === 'fahrenheit') return (value - 32) * 5 / 9
    if (scale === 'kelvin') return value - 273.15
  }
  if (metric === 'co2' && unit?.toLowerCase() === 'ppb') return value / 1000
  return value
}

export const discoverHomeAssistantEntities: RequestHandler = async (_req, res) => {
  const { baseUrl, token } = homeAssistantConnection()
  res.setHeader('Cache-Control', 'no-store')
  if (!token) {
    res.json({ status: 'unconfigured', entities: [] })
    return
  }

  try {
    const upstream = await fetch(`${baseUrl}/api/states`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    })
    if (!upstream.ok) throw new Error('Home Assistant request failed.')
    const states: unknown = await upstream.json()
    if (!Array.isArray(states)) throw new Error('Invalid Home Assistant state list.')
    const entities = states.flatMap((state) => {
      const parsed = stateEntity.safeParse(state)
      if (!parsed.success) return []
      const { entity_id: entityId, attributes: { friendly_name, unit_of_measurement, device_class } } = parsed.data
      return [{
        entityId,
        name: friendly_name ?? entityId,
        unit: unit_of_measurement ?? null,
        metric: guessMetric(device_class, unit_of_measurement),
      }]
    }).sort((a, b) => a.name.localeCompare(b.name) || a.entityId.localeCompare(b.entityId))

    res.json({ status: 'ready', entities })
  } catch {
    res.status(502).json({ error: 'Home Assistant sensor entities could not be loaded.' })
  }
}
