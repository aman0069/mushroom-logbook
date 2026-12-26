import { useEffect, useState } from 'react'
import { RefreshCw, Settings2 } from 'lucide-react'
import { useLab } from '../../app/context'
import { useQuery } from '../../app/hooks'
import { dateTime } from '../../utilities/time'
import { derive, measures, metadata, stale, valueText, type Reading } from './measure'

export default function Environment() {
  const { timezone, sensors } = useLab()
  const [tick, setTick] = useState(0)
  const { data, error } = useQuery<Reading[]>('environment', tick)
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) setTick((t) => t + 1)
    }, 120000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="stack">
      <div className="between">
        <span className="muted">
          Home Assistant · Updates every two minutes. Readings older than 30 minutes are marked stale.
        </span>
        <div className="row">
          <a href="#analytics/environment">Historical snapshots</a>
          <button onClick={() => setTick((t) => t + 1)}>
            <RefreshCw />
            Refresh
          </button>
          <a className="button" href="#settings/sensors">
            <Settings2 />
            Sensors
          </a>
        </div>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <div className="skeleton">Reading sensors…</div>
      ) : !data.length ? (
        <div className="panel empty">
          <strong>No sensors configured</strong>Link Home Assistant entities to see current and recorded conditions.
          <a href="#settings/sensors">Configure sensors</a>
        </div>
      ) : (
        data.map((room) => {
          const meta = metadata(room)
          const calculated = derive(room)
          return (
            <section className="panel stack" key={room.roomLocation}>
              <h2>{room.roomLocation}</h2>
              <div className="grid">
                {measures.map(([key, label, unit, field]) => {
                  const source = meta[key]
                  const value = room[field]
                  const limit = sensors.find((s) => s.roomLocation === room.roomLocation && s.metric === key)
                  const outside =
                    limit && value !== null && (value < (limit.min ?? -Infinity) || value > (limit.max ?? Infinity))
                  return (
                    <div key={key}>
                      <div className="muted">{label}</div>
                      <div className="measurement">{valueText(value, unit)}</div>
                      <small className="muted">
                        {!source
                          ? 'Unmapped'
                          : value === null
                            ? 'Unavailable'
                            : stale(source.capturedAt)
                              ? 'Stale'
                              : 'Measured'}
                      </small>
                      {outside && <div className="badge warning">Outside display limits</div>}
                      {source && (
                        <p>
                          <small>
                            {source.entityId}
                            <br />
                            {value !== null && source.capturedAt && dateTime(source.capturedAt, timezone)}
                          </small>
                        </p>
                      )}
                    </div>
                  )
                })}
              </div>
              {!!calculated.length && (
                <div className="row">
                  <span className="badge">
                    Derived{' '}
                    {['temperature', 'humidity'].some((k) => stale(meta[k]?.capturedAt)) ? '· stale inputs' : ''}
                  </span>
                  {calculated.map(([label, value]) => (
                    <span key={label}>
                      {label} <strong>{value}</strong>
                    </span>
                  ))}
                </div>
              )}
            </section>
          )
        })
      )}
    </div>
  )
}
