import { useEffect, useState } from 'react'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { apiUrl, readJson } from './api'

const metricLabels = {
  temperature: 'Temperature',
  humidity: 'Humidity',
  co2: 'CO₂',
  lux: 'Light',
}

export type SensorInput = {
  roomLocation: string
  metric: keyof typeof metricLabels
  entityId: string
  min?: number
  max?: number
}

type Entity = {
  entityId: string
  name: string
  unit: string | null
  metric: SensorInput['metric'] | null
}

type Discovery = {
  status: 'ready' | 'unconfigured'
  entities: Entity[]
}

function entityLabel(entity: Entity) {
  const name = entity.name === entity.entityId ? entity.entityId : `${entity.name} (${entity.entityId})`
  return entity.unit ? `${name} · ${entity.unit}` : name
}

export default function SensorSettings({
  sensors,
  setSensors,
}: {
  sensors: SensorInput[]
  setSensors: (update: (current: SensorInput[]) => SensorInput[]) => void
}) {
  const [entities, setEntities] = useState<Entity[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'unconfigured' | 'error'>('loading')
  const [refreshKey, setRefreshKey] = useState(0)
  const [manual, setManual] = useState(false)

  useEffect(() => {
    const request = new AbortController()
    fetch(apiUrl('home-assistant/entities'), { signal: request.signal, cache: 'no-store' })
      .then((response) => readJson<Discovery>(response, 'Home Assistant'))
      .then((discovery) => {
        if (request.signal.aborted) return
        setEntities(discovery.entities)
        setStatus(discovery.status)
      })
      .catch(() => {
        if (!request.signal.aborted) setStatus('error')
      })
    return () => request.abort()
  }, [refreshKey])

  function update(index: number, patch: Partial<SensorInput>) {
    setSensors((current) =>
      current.map((sensor, position) => (position === index ? { ...sensor, ...patch } : sensor)),
    )
  }

  const statusMessage = {
    loading: 'Discovering Home Assistant sensors…',
    ready: entities.length
      ? `${entities.length} ${entities.length === 1 ? 'sensor' : 'sensors'} found.`
      : 'No sensor entities found in Home Assistant.',
    unconfigured: 'Home Assistant is disconnected. You can enter entity IDs manually.',
    error: entities.length
      ? 'Refresh failed. Showing the last sensor list.'
      : 'Could not load Home Assistant sensors. Try refreshing or enter entity IDs manually.',
  }[status]

  const unclassified = entities.filter((entity) => entity.metric === null)

  return (
    <section className="stack" aria-labelledby="sensor-settings-heading">
      <div className="between">
        <div>
          <h2 id="sensor-settings-heading">Automatic sensor capture</h2>
          <p className="muted">Choose the Home Assistant entities to read when you save an activity.</p>
        </div>
        <button
          type="button"
          onClick={() =>
            setSensors((current) =>
              current.length < 24
                ? [...current, { roomLocation: 'Culture room', metric: 'temperature', entityId: '' }]
                : current,
            )
          }
          disabled={sensors.length >= 24}
        >
          <Plus aria-hidden="true" /> Add sensor
        </button>
      </div>

      <div className="row">
        <p role="status">{statusMessage}</p>
        <button
          type="button"
          disabled={status === 'loading'}
          onClick={() => {
            setStatus('loading')
            setRefreshKey((key) => key + 1)
          }}
        >
          <RefreshCw size={16} aria-hidden="true" /> Refresh entities
        </button>
      </div>

      {sensors.length === 0 && <p className="muted">No sensor entities configured.</p>}
      {sensors.length > 0 && (
        <>
          <label className="row">
            <input type="checkbox" checked={manual} onChange={(event) => setManual(event.target.checked)} /> Enter
            entity IDs manually
          </label>
          <div className="stack">
            {sensors.map((sensor, index) => {
              const matching = entities.filter((entity) => entity.metric === sensor.metric)
              const current = entities.find((entity) => entity.entityId === sensor.entityId)
              const showCurrent =
                sensor.entityId && (!current || (current.metric !== null && current.metric !== sensor.metric))
              return (
                <div key={index} className="grid">
                  <label className="field">
                    Room
                    <input
                      required
                      list="lab-rooms"
                      maxLength={80}
                      value={sensor.roomLocation}
                      onChange={(event) => update(index, { roomLocation: event.target.value })}
                    />
                  </label>
                  <div className="field">
                    <label htmlFor={`sensor-reading-${index}`}>Reading</label>
                    <select
                      id={`sensor-reading-${index}`}
                      value={sensor.metric}
                      onChange={(event) =>
                        update(index, {
                          metric: event.target.value as SensorInput['metric'],
                          min: undefined,
                          max: undefined,
                        })
                      }
                    >
                      {Object.entries(metricLabels).map(([metric, label]) => (
                        <option key={metric} value={metric}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor={`sensor-entity-${index}`}>Home Assistant entity</label>
                    {manual ? (
                      <input
                        required
                        id={`sensor-entity-${index}`}
                        value={sensor.entityId}
                        maxLength={200}
                        spellCheck={false}
                        autoCapitalize="none"
                        onChange={(event) => update(index, { entityId: event.target.value })}
                        placeholder="sensor.room_temperature"
                      />
                    ) : (
                      <select
                        required
                        id={`sensor-entity-${index}`}
                        value={sensor.entityId}
                        onChange={(event) => update(index, { entityId: event.target.value })}
                      >
                        <option value="">Select an entity</option>
                        {showCurrent && (
                          <option value={sensor.entityId}>
                            {current ? entityLabel(current) : sensor.entityId} · current mapping
                          </option>
                        )}
                        {matching.length > 0 && (
                          <optgroup label={metricLabels[sensor.metric]}>
                            {matching.map((entity) => (
                              <option key={entity.entityId} value={entity.entityId}>
                                {entityLabel(entity)}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {unclassified.length > 0 && (
                          <optgroup label="Unclassified sensors">
                            {unclassified.map((entity) => (
                              <option key={entity.entityId} value={entity.entityId}>
                                {entityLabel(entity)}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    )}
                  </div>
                  <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                    {(['min', 'max'] as const).map((key) => (
                      <label key={key}>
                        {key === 'min' ? 'Low' : 'High'} (
                        {{ temperature: '°C', humidity: '%', co2: 'ppm', lux: 'lx' }[sensor.metric]})
                        <input
                          type="number"
                          step="any"
                          inputMode="decimal"
                          value={sensor[key] ?? ''}
                          onChange={(e) =>
                            update(index, { [key]: e.target.value === '' ? undefined : Number(e.target.value) })
                          }
                        />
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setSensors((currentSensors) => currentSensors.filter((_, position) => position !== index))
                    }
                    aria-label={`Remove sensor mapping ${index + 1}`}
                  >
                    <Trash2 size={18} aria-hidden="true" />
                  </button>
                  {!manual && current?.metric && current.metric !== sensor.metric && (
                    <p className="warning">
                      This entity is detected as {metricLabels[current.metric].toLowerCase()}. Check the selected
                      reading.
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}
