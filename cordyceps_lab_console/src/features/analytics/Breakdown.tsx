import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useLab } from '../../app/context'
import { format, sensors, type ReportView, type Summary } from './report'

export function Pager({ page, pages, onPage, label }: {
  page: number; pages: number; onPage: (page: number) => void; label: string
}) {
  if (pages <= 1) return null
  return <nav aria-label={label} className="row report-pages">
    <button aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft /></button>
    <span className="muted">Page {page} of {pages}</span>
    <button aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight /></button>
  </nav>
}

function Rooms({ rooms }: Pick<Summary, 'rooms'>) {
  return <section className="panel stack">
    <h2>Average readings by room</h2>
    <div className="table-wrap"><table>
      <thead><tr><th>Room</th>{sensors.map(([key, label]) => <th key={key}>{label}</th>)}</tr></thead>
      <tbody>{rooms.map(({ roomLocation, _avg, _count }) => <tr key={roomLocation}>
        <td>{roomLocation || 'Unknown room'}</td>
        {sensors.map(([key, , unit]) => <td key={key}>
          {format(_avg[key], unit)}{_avg[key] != null && <small className="muted"> · n={_count[key]}</small>}
        </td>)}
      </tr>)}</tbody>
    </table></div>
    <small className="muted">Each average includes all recorded values, including stale readings. n is the number of readings. Dates filter activity time.</small>
  </section>
}

type Props = {
  summary: Summary
  view: ReportView
  weight: 'freshYieldG' | 'dryYieldG'
  onWeight: (field: 'freshYieldG' | 'dryYieldG') => void
  onBatch: (id: string) => void
  onProcess: (process: string) => void
  onGroup: (page: number) => void
}

export function Breakdown({ summary, view, weight, onWeight, onBatch, onProcess, onGroup }: Props) {
  const { equipment } = useLab()
  const { breakdown, processCounts, rooms } = summary
  const production = view === 'production'
  const grouped = production || view === 'equipment'
  if (view === 'environment') return <Rooms rooms={rooms} />
  const bars = grouped ? breakdown.rows.map(group => {
    const label = production ? group.label || 'No linked batch' :
      equipment.find(item => item.id === group.id)?.name || group.label || 'No equipment ID'
    return {
      label, value: production ? group[weight] : group.count,
      select: production && group.id ? () => onBatch(group.id!) : undefined,
    }
  }) : processCounts.map(({ process, count }) => ({ label: process, value: count, select: () => onProcess(process) }))
  const max = Math.max(...bars.map(bar => bar.value ?? 0))
  const title = production ? 'Weight by batch' : grouped ? 'Equipment records' : 'Most recorded activities'
  return <section className="panel stack">
    <div className="between">
      <h2>{title}</h2>
      {production && <div className="row">
        <button aria-pressed={weight === 'freshYieldG'} onClick={() => onWeight('freshYieldG')}>Fresh (g)</button>
        <button aria-pressed={weight === 'dryYieldG'} onClick={() => onWeight('dryYieldG')}>Dry (g)</button>
      </div>}
    </div>
    <figure className="report-bars">
      {bars.map(({ label, value, select }, index) => {
        const content = <>
          <span>{label}</span>
          <span aria-hidden="true" className="bar-rail"><span style={{ width: max ? 100 * (value ?? 0) / max + '%' : '0%' }} /></span>
          <b>{format(value, production ? ' g' : '')}</b>
        </>
        return select
          ? <button key={index} className="report-bar" onClick={select} title={'Filter by ' + label}>{content}</button>
          : <div key={index} className="report-bar">{content}</div>
      })}
      <figcaption className="muted">{grouped ? 'Ordered by number of records.' : 'Record count by activity. Select a row to filter.'}
        {production && ' Select a linked batch to filter. A dash means no recorded weight.'}</figcaption>
    </figure>
    {grouped && <Pager {...breakdown} onPage={onGroup} label={title} />}
  </section>
}

export function Metrics({ summary: s, view }: Pick<Props, 'summary' | 'view'>) {
  const contamination = s.observedBatches ? (100 * s.affectedBatches / s.observedBatches) : null
  const fields = {
    overview: [['Activities', s.activityCount], ['Linked batches', s.batchCount], ['Fresh weight', format(s.freshYieldG, ' g')], ['Dry weight', format(s.dryYieldG, ' g')]],
    production: [['Harvests', s.harvestCount], ['Linked batches', s.batchCount], ['Fresh weight', format(s.freshYieldG, ' g')], ['Dry weight', format(s.dryYieldG, ' g')]],
    batches: [['Linked batches', s.batchCount], ['Recorded jars', s.recordedJars], ['Jars with activity', s.linkedJars], ['Activities', s.activityCount]],
    losses: [['Observations', s.contaminationCount], ['Affected jars', s.affectedJarCount], ['Recorded culls', s.jarsCulled], ['Affected batches', format(contamination, '%')]],
    environment: [['Activities', s.activityCount], ['With readings', s.activitiesWithReadings], ['Rooms', s.rooms.length]],
    equipment: [['Records', s.activityCount], ['Cleaning', s.cleaningCount],
      ['Maintenance', s.maintenanceCount]],
  }
  return <section className="panel stack">
    <dl className="report-metrics">{fields[view].map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{typeof value === 'string' ? value : format(value)}</dd></div>,
    )}</dl>
    {(view === 'overview' || view === 'production') && <small className="muted">
      Harvests with fresh weight {format(s.harvestsWithFreshWeight)} of {format(s.harvestCount)} · With dry weight {format(s.harvestsWithDryWeight)} of {format(s.harvestCount)} · Activities with readings {format(s.activitiesWithReadings)}
    </small>}
    {view === 'losses' && <small className="muted">
      Batches with contamination records {s.affectedBatches} of {s.observedBatches} observed. Affected jars are summed across observations and may repeat. Only explicit culls count as losses.
    </small>}
    {view === 'batches' && <small className="muted">
      Jar utilization counts distinct labelled jars linked directly to these activities. Recorded jars are the current totals of the associated batches.
    </small>}
  </section>
}
