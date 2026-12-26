import { useLab } from '../../app/context'
import { useQuery } from '../../app/hooks'
import { dateTime } from '../../utilities/time'
import { displayKey } from './rules'

type Audit = {id:string; action:string; beforeJson?:string; afterJson?:string; operator?:string; reason?:string; createdAt:string; activityId?:string}

function flatten(raw?: string) {
  try {
    const object = JSON.parse(raw || '{}')
    if (object.detailsJson) {
      const details = JSON.parse(object.detailsJson)
      delete object.detailsJson
      for (const [key, value] of Object.entries(details)) object['detail.' + key] = value
    }
    return object
  } catch {
    return {record: raw}
  }
}

export function AuditHistory({ path }: {path: string}) {
  const { timezone } = useLab()
  const { data, error } = useQuery<Audit[]>(path)
  if (error) return <p role="alert" className="error">{error}</p>
  if (!data) return <p role="status">Loading changes…</p>
  if (!data.length) return <p className="muted">No changes recorded since the upgrade.</p>
  return <div className="stack">{data.map(row => {
    const before = flatten(row.beforeJson)
    const after = flatten(row.afterJson)
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter(key => !['qrToken', 'clientRequestId', 'googleSyncStatus', 'googleSyncError'].includes(key) && before[key] !== after[key])
    return <details key={row.id}>
      <summary>{dateTime(row.createdAt, timezone)} · {row.action} · {row.operator || 'Operator unavailable'}</summary>
      {row.reason && <p>{row.reason}</p>}
      {row.activityId && <p>Activity {row.activityId}</p>}
      <div className="table-wrap"><table>
        <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
        <tbody>{keys.map(key => <tr key={key}>
          <th>{displayKey(key.replace(/^detail\./, ''))}</th>
          <td>{String(before[key] ?? '—')}</td><td>{String(after[key] ?? '—')}</td>
        </tr>)}</tbody>
      </table></div>
    </details>
  })}</div>
}
