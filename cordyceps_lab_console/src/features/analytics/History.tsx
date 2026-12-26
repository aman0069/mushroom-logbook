import { useLab } from '../../app/context'
import { dateTime } from '../../utilities/time'
import { Pager } from './Breakdown'
import { measures } from '../environment/measure'
import { format, type RecordRow, type Report, type ReportView } from './report'

function recordedReadings(snapshot: RecordRow['sensorSnapshots'][number]) {
  let metadata: Record<string, { capturedAt: string }> = {}
  try {
    metadata = JSON.parse(snapshot.metadataJson || '{}') || {}
  } catch { /* Legacy snapshots may have no measurement timestamps. */ }
  return measures.flatMap(([metric, label, unit, key]) => {
    const status = snapshot[`${metric}Status`]
    if (snapshot[key] == null) return status === 'unavailable' ? [label + ' unavailable'] : []
    const age = Date.parse(snapshot.capturedAt) - Date.parse(metadata[metric]?.capturedAt)
    return [format(snapshot[key], ' ' + unit) + (age > 30 * 60_000 || status === 'stale' ? ' (stale at capture)' : '')]
  }).join(' · ') || 'No readings'
}

function Measurement({ row, view, timezone }: { row: RecordRow; view: ReportView; timezone: string }) {
  const { equipment } = useLab()
  const item = row.equipmentId && equipment.find(e => e.id === row.equipmentId)
  if (view === 'environment') return <>
    {row.sensorSnapshots.map(snapshot => <div key={snapshot.id}>
      <strong>{snapshot.roomLocation || 'Unspecified room'}</strong>
      <small className="muted"> · {dateTime(snapshot.capturedAt, timezone)}</small>
      <div>{recordedReadings(snapshot)}</div>
    </div>)}
  </>
  if ((row.processType || row.type) === 'Harvest') return <>Fresh {format(row.freshYieldG, ' g')} · Dry {format(row.dryYieldG, ' g')}</>
  if (view === 'losses' || row.affectedJarCount != null || row.jarsCulled != null) {
    return <>Affected {format(row.affectedJarCount)} · Culled {format(row.jarsCulled)}</>
  }
  const details = [!item && row.equipmentId, row.jarCount != null && format(row.jarCount, ' jars'), row.notes].filter(Boolean).join(' · ')
  return <>
    {item && <a href={'#equipment/' + encodeURIComponent(item.id)}>{item.name}</a>}
    {item && details && ' · '}{details || (!item && '—')}
  </>
}

export function History({ report, view, onPage }: { report: Report; view: ReportView; onPage: (page: number) => void }) {
  const { timezone } = useLab()
  return <section className="panel stack report-history" id="report-history">
    <div className="between"><h2>Activity history <span className="badge">{format(report.total)}</span></h2>
      <small className="muted">Local time · {timezone}</small>
    </div>
    <div className="table-wrap">
      <table>
        <thead><tr><th>Date and time</th><th>Activity</th><th>Reference</th><th>Operator</th><th>{view === 'environment' ? 'Snapshot' : 'Details'}</th></tr></thead>
        <tbody>{report.rows.map(row => <tr key={row.id}>
          <td><time dateTime={row.activityDateTime}>{dateTime(row.activityDateTime, timezone)}</time></td>
          <td><a href={'#activity/' + encodeURIComponent(row.id)}>{row.processType || row.type}</a></td>
          <td>{row.batch && <a href={'#batch/' + encodeURIComponent(row.batch.id)}>{row.batch.batchCode}</a>}
            <div>{[row.jar?.jarCode, row.cultureFlaskLog?.flask.flaskCode].filter(Boolean).join(' · ') || (!row.batch && '—')}</div>
          </td>
          <td>{row.operator || '—'}</td>
          <td><div className="report-detail"><Measurement row={row} view={view} timezone={timezone} /></div></td>
        </tr>)}</tbody>
      </table>
    </div>
    <Pager page={report.page} pages={Math.ceil(report.total / report.pageSize)} onPage={onPage} label="Activity history" />
  </section>
}
