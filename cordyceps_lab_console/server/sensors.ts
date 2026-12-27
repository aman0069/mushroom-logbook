import { homeAssistantConnection, normalizeSensorValue, readSensorMeasurement } from './home-assistant'
import type { SensorInput } from './validation'

type SensorSnapshotInput = {
  roomLocation: string
  temperatureC: number | null
  temperatureStatus: string
  humidityRh: number | null
  humidityStatus: string
  co2Ppm: number | null
  co2Status: string
  lux: number | null
  luxStatus: string
  source: string
  metadataJson: string
}

export async function captureSensorSnapshots(sensorInputs: SensorInput[] = []) {
  const { baseUrl, token } = homeAssistantConnection()
  const metricFields = {
    temperature: ['temperatureC', 'temperatureStatus'],
    humidity: ['humidityRh', 'humidityStatus'],
    co2: ['co2Ppm', 'co2Status'],
    lux: ['lux', 'luxStatus'],
  } as const
  const defaultSensors: SensorInput[] = [
    { roomLocation: 'Dark room', metric: 'temperature', entityId: process.env.HA_DARK_ROOM_TEMPERATURE_ENTITY || '' },
    { roomLocation: 'Dark room', metric: 'humidity', entityId: process.env.HA_DARK_ROOM_HUMIDITY_ENTITY || '' },
    { roomLocation: 'Dark room', metric: 'co2', entityId: process.env.HA_DARK_ROOM_CO2_ENTITY || '' },
    { roomLocation: 'Dark room', metric: 'lux', entityId: process.env.HA_DARK_ROOM_LUX_ENTITY || '' },
    { roomLocation: 'Light room', metric: 'temperature', entityId: process.env.HA_LIGHT_ROOM_TEMPERATURE_ENTITY || '' },
    { roomLocation: 'Light room', metric: 'humidity', entityId: process.env.HA_LIGHT_ROOM_HUMIDITY_ENTITY || '' },
    { roomLocation: 'Light room', metric: 'co2', entityId: process.env.HA_LIGHT_ROOM_CO2_ENTITY || '' },
    { roomLocation: 'Light room', metric: 'lux', entityId: process.env.HA_LIGHT_ROOM_LUX_ENTITY || '' },
  ]
  const sensors = sensorInputs.length ? sensorInputs : defaultSensors.filter((sensor) => sensor.entityId)
  const read = async ({ entityId, metric }: SensorInput) => {
    const unavailable = { value: null, rawState: null, rawUnit: undefined, capturedAt: new Date().toISOString(), status: 'unavailable' }
    if (!token || !/^sensor[.][a-z0-9_]+$/.test(entityId)) return unavailable
    try {
      const response = await fetch(`${baseUrl}/api/states/${encodeURIComponent(entityId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      })
      if (!response.ok) return unavailable
      const state = await response.json() as { state?: string; last_updated?: string; attributes?: unknown }
      const rawState = typeof state.state === 'string' ? state.state : null
      const numericValue = rawState?.trim() ? Number(rawState) : NaN
      const measurement = readSensorMeasurement(state.attributes)
      const valid = Number.isFinite(numericValue) && (!measurement.metric || measurement.metric === metric)
      return {
        value: valid ? normalizeSensorValue(metric, numericValue, measurement.unit) : null,
        rawState,
        rawUnit: measurement.unit,
        capturedAt: state.last_updated ?? new Date().toISOString(),
        status: !valid ? 'unavailable' : state.last_updated && Date.now() - Date.parse(state.last_updated) > 1800000 ? 'stale' : 'home_assistant',
      }
    } catch {
      return unavailable
    }
  }

  const roomNames = new Set(sensors.map((sensor) => sensor.roomLocation))
  return Promise.all([...roomNames].map(async (roomLocation): Promise<SensorSnapshotInput> => {
    const snapshot: SensorSnapshotInput = { roomLocation, temperatureC: null, temperatureStatus: 'missing', humidityRh: null, humidityStatus: 'missing', co2Ppm: null, co2Status: 'missing', lux: null, luxStatus: 'missing', source: 'missing', metadataJson: '{}' }
    const roomSensors = sensors.filter((sensor) => sensor.roomLocation === roomLocation)
    const readings = await Promise.all(roomSensors.map(async (sensor) => ({ sensor, reading: await read(sensor) })))
    const metadata: Record<string, unknown> = {}
    for (const { sensor, reading } of readings) {
      const [valueField, statusField] = metricFields[sensor.metric]
      snapshot[valueField] = reading.value
      snapshot[statusField] = reading.status
      metadata[sensor.metric] = {
        entityId: sensor.entityId,
        rawState: reading.rawState,
        rawUnit: reading.rawUnit,
        capturedAt: reading.capturedAt,
      }
    }
    const statuses = readings.map(({ reading }) => reading.status)
    snapshot.source = statuses.some((status) => status === 'home_assistant' || status === 'stale') ? 'home_assistant' : statuses.some((status) => status === 'unavailable') ? 'unavailable' : 'missing'
    snapshot.metadataJson = JSON.stringify(metadata)
    return snapshot
  }))
}
