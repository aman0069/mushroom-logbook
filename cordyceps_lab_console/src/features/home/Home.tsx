import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Archive,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  Layers3,
  Scale,
  Thermometer,
  TriangleAlert,
} from 'lucide-react'
import { useLab } from '../../app/context'
import { useQuery } from '../../app/hooks'
import { dateTime, localISO, utcISO } from '../../utilities/time'
import { measures, metadata, stale, valueText, type Reading } from '../environment/measure'
import Today from './Today'
import './home.css'

type Dashboard = {
  activeBatches: number
  activeJars: number
  dryYieldG: number | null
  incomplete: number
  recent: {
    id: string
    processType: string
    type: string
    operator: string | null
    activityDateTime: string
    batch: { id: string; batchCode: string } | null
  }[]
}

export default function Home({ alertsOnly }: { alertsOnly: boolean }) {
  const { timezone, reminders, pending, failed } = useLab()
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) setTick((t) => t + 1)
    }, 120000)
    return () => clearInterval(timer)
  }, [])
  const today = localISO(new Date(), timezone).slice(0, 10)
  const next = new Date(today.slice(0, 7) + '-01T00:00Z')
  next.setUTCMonth(next.getUTCMonth() + 1)
  const range = new URLSearchParams({
    from: utcISO(today.slice(0, 7) + '-01', timezone),
    to: utcISO(next.toISOString().slice(0, 10), timezone),
  })
  const { data, error } = useQuery<Dashboard>('dashboard?' + range, tick)
  const live = useQuery<Reading[]>('environment', tick)
  const overdue = reminders.filter((r) => !r.done && r.date < today).length
  const unavailable = live.data?.filter((r) =>
    measures.some(
      ([key, , , field]) => metadata(r)[key] && (r[field] === null || stale(metadata(r)[key].capturedAt)),
    ),
  ).length
  const warnings = [
    [failed, 'failed submissions', '#queue'],
    [pending, 'pending submissions', '#queue'],
    [unavailable, 'rooms with unavailable or stale sensors', '#environment'],
    [overdue, 'overdue reminders', '#home'],
    [data?.incomplete, 'records missing an operator', '#activities?incomplete=1'],
  ] as const
  const attention = warnings.filter(([count]) => count)
  if (error)
    return (
      <div className="panel stack">
        <p role="alert">{error}</p>
        <button onClick={() => setTick((t) => t + 1)}>Retry</button>
      </div>
    )
  if (!data)
    return (
      <div role="status" className="skeleton">
        Loading lab overview…
      </div>
    )
  const dry = data.dryYieldG
  const stats = [
    [Layers3, 'Active batches', data.activeBatches, '#batches'],
    [Archive, 'Active jars', data.activeJars.toLocaleString('en-IN'), '#batches'],
    [Clock3, 'Pending activities', pending, '#queue'],
    [
      Scale,
      'Dry weight this month',
      dry === null ? '—' : valueText(dry >= 1000 ? dry / 1000 : dry, dry >= 1000 ? 'kg' : 'g'),
      '#analytics/production',
    ],
  ] as const
  return (
    <div className="stack home">
      {attention.length > 0 ? (
        <div className="row attention">
          <strong>
            <TriangleAlert size={16} />
            Attention required
          </strong>
          {attention.map(([n, label, to]) => (
            <a key={label} href={to}>
              {n} {label}
            </a>
          ))}
        </div>
      ) : (
        alertsOnly && (
          <div className="panel empty">
            <ClipboardCheck />
            <strong>{live.data ? 'No items need attention' : 'Checking sensors…'}</strong>
          </div>
        )
      )}
      {alertsOnly ? (
        <>
          <Today today={today} />
          {live.error && <p role="alert">{live.error}</p>}
        </>
      ) : (
        <>
          <section aria-label="Lab overview" className="panel overview">
            {stats.map(([Icon, label, value, to]) => (
              <a href={to} key={label}>
                <span>
                  <Icon size={17} />
                  {label}
                </span>
                <strong>{value}</strong>
              </a>
            ))}
          </section>
          <div className="home-grid">
            <section className="panel recent">
              <div className="between">
                <h2>Recent activity</h2>
                <a className="link" href="#activities">
                  View all
                  <ArrowRight />
                </a>
              </div>
              {data.recent.length ? (
                data.recent.map((row) => (
                  <a className="record" key={row.id} href={'#activity/' + row.id}>
                    <span className="record-symbol">
                      <ClipboardList size={17} />
                    </span>
                    <span>
                      <strong>{row.processType || row.type}</strong>
                      <small>
                        {[row.batch?.batchCode, row.operator].filter(Boolean).join(' · ') || 'No operator recorded'}
                      </small>
                    </span>
                    <time>
                      {localISO(new Date(row.activityDateTime), timezone).startsWith(today)
                        ? dateTime(row.activityDateTime, timezone).slice(-5)
                        : dateTime(row.activityDateTime, timezone).split(',')[0]}
                    </time>
                  </a>
                ))
              ) : (
                <div className="empty">
                  <ClipboardList />
                  <strong>No activities recorded</strong>Your five latest entries will appear here.
                  <a href="#log">Log the first activity</a>
                </div>
              )}
            </section>
            <Today today={today} />
          </div>
          <section className="panel">
            <div className="between">
              <h2>Environment</h2>
              <a className="link" href="#environment">
                View details
                <ArrowRight />
              </a>
            </div>
            {live.error ? (
              <p role="alert">{live.error}</p>
            ) : !live.data ? (
              <p className="muted">Checking sensors…</p>
            ) : !live.data.length ? (
              <div className="row setup">
                <Thermometer size={20} />
                No room sensors linked.<a href="#settings/sensors">Connect Home Assistant sensors</a>
              </div>
            ) : (
              <div className="table-wrap conditions">
                <table>
                  <thead>
                    <tr>
                      <th>Room</th>
                      {measures.map(([key, label]) => (
                        <th key={key}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {live.data.map((r) => (
                      <tr key={r.roomLocation}>
                        <td>
                          <strong>{r.roomLocation}</strong>
                        </td>
                        {measures.map(([key, label, unit, field]) => (
                          <td key={key} data-name={label}>
                            {r[field] === null && metadata(r)[key] ? 'Unavailable' : valueText(r[field], unit)}{' '}
                            {r[field] !== null && stale(metadata(r)[key]?.capturedAt) && (
                              <small className="warning">Stale</small>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
