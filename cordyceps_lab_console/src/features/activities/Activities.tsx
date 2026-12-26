import { useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ClipboardList, History, Trash2 } from 'lucide-react'
import { apiUrl } from '../../api'
import { useLab } from '../../app/context'
import { useDebounce, useQuery } from '../../app/hooks'
import { dateTime } from '../../utilities/time'
import { reportDates } from '../analytics/dates'
import { ProcessOptions } from './DetailFields'
import { detailFields, displayKey, processLabel, run, type Fields } from './rules'
import { AuditHistory } from './AuditHistory'
import RecordActions from './RecordActions'
import './activities.css'

type Snapshot = {
  id: string; capturedAt: string; roomLocation?: string; source: string
  temperatureC?: number; humidityRh?: number; co2Ppm?: number; lux?: number
  temperatureStatus: string; humidityStatus: string; co2Status: string; luxStatus: string
}
type Activity = {
  id: string; version: number; type: string; processType?: string; activityDateTime: string
  deletedAt?: string; deletionReason?: string; operator?: string; notes?: string; jarCount?: number; detailsJson?: string
  batch?: {id:string; batchCode:string}; jar?: {id:string; jarCode:string}
  cultureFlaskLog?: {flask:{id:string; flaskCode:string}}
  photos: {id:string; originalFilename:string}[]; sensorSnapshots: Snapshot[]
}
type Props = {
  batchId?: string; activityId?: string; jarId?: string; equipmentId?: string; flaskId?: string
  trash?: boolean; search?: string; incomplete?: boolean
}

function getFields(raw?: string): Fields {
  try {
    const details = JSON.parse(raw || '{}')
    if (details && typeof details === 'object' && !Array.isArray(details)) {
      return Object.fromEntries(Object.entries(details).filter(([, value]) => value != null && value !== '')
        .map(([key, value]) => [key, typeof value === 'object' ? JSON.stringify(value) : String(value)]))
    }
  } catch { /* Legacy entries can contain free-form text. */ }
  return raw ? { 'Legacy details': raw } : {}
}

function reading(value: number | undefined, status: string, unit: string) {
  return value == null ? (status === 'missing' ? 'Unmapped' : 'Unavailable') : String(value) + unit + (status === 'stale' ? ' (stale)' : '')
}

function Snapshots({ rows }: {rows: Snapshot[]}) {
  const { timezone } = useLab()
  if (!rows.length) return <p className="muted">No readings attached.</p>
  return <div className="table-wrap"><table>
    <caption>Environmental snapshots</caption>
    <thead><tr><th>Location</th><th>Captured</th><th>Temperature</th><th>Humidity</th><th>CO₂</th><th>Light</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>
      <td>{row.roomLocation || 'Unknown'}<br/><small className="muted">{row.source}</small></td>
      <td>{dateTime(row.capturedAt, timezone)}</td>
      <td>{reading(row.temperatureC, row.temperatureStatus, ' °C')}</td>
      <td>{reading(row.humidityRh, row.humidityStatus, '%')}</td>
      <td>{reading(row.co2Ppm, row.co2Status, ' ppm')}</td>
      <td>{reading(row.lux, row.luxStatus, ' lx')}</td>
    </tr>)}</tbody>
  </table></div>
}

function Entry({ row, direct, timeline }: {row: Activity; direct: boolean; timeline: boolean}) {
  const { timezone } = useLab()
  const [open, setOpen] = useState(direct)
  const [audit, setAudit] = useState(false)
  const process = row.processType || row.type
  const fields = getFields(row.detailsJson)
  const flask = row.cultureFlaskLog?.flask
  const refs = [row.batch?.batchCode, row.jar?.jarCode, flask?.flaskCode, fields.recordId, fields.equipmentId].filter(Boolean)
  const log = new URLSearchParams()
  if (row.batch) log.set('batchId', row.batch.id)
  if (row.jar) log.set('jarId', row.jar.id)
  if (flask) log.set('flaskId', flask.id)
  return <article className="history-entry">
    <button className="history-heading" aria-expanded={open} aria-controls={'details-' + row.id} onClick={() => setOpen(!open)}>
      <span>{processLabel(process)}{process === run && fields.autoclaveCycleNumber && ' · Cycle ' + fields.autoclaveCycleNumber}
        {row.deletedAt && <small className="muted">Trashed {dateTime(row.deletedAt, timezone)}</small>}</span>
      <span>{refs.join(' · ') || '—'}</span>
      <span className="muted">{row.operator || 'Operator missing'}</span>
      <time dateTime={row.activityDateTime}>{dateTime(row.activityDateTime, timezone)}</time>
      <ChevronDown aria-hidden="true"/>
    </button>
    {timeline && !open && row.sensorSnapshots.length > 0 && <Snapshots rows={row.sensorSnapshots} />}
    {open && <div className="record-details stack" id={'details-' + row.id}>
      <div className="row">
        <span className="badge">{row.deletedAt ? 'In Trash' : 'Saved'} · v{row.version}</span>
        {row.batch && <a className="link" href={'#batch/' + encodeURIComponent(row.batch.id)}>{row.batch.batchCode}</a>}
        {row.jar && <a className="link" href={'#activities?jarId=' + encodeURIComponent(row.jar.id)}>{row.jar.jarCode}</a>}
        {flask && <a className="link" href={'#activities?flaskId=' + encodeURIComponent(flask.id)}>{flask.flaskCode}</a>}
        {!row.deletedAt && log.toString() && <a className="link" href={'#log?' + log}>Log related activity</a>}
      </div>
      {row.deletionReason && <p>{row.deletionReason}</p>}
      {row.notes && <p className="record-notes">{row.notes}</p>}
      <dl className="grid">
        {row.jarCount != null && <div><dt>Jars</dt><dd>{row.jarCount}</dd></div>}
        {Object.entries(fields).map(([key, value]) => <div key={key}>
          <dt>{detailFields(process).find(([name]) => name === key)?.[1] ?? displayKey(key)}</dt>
          <dd>{value}{key === 'endTime' && value < fields.startTime ? ' (next day)' : ''}</dd>
        </div>)}
      </dl>
      {!row.deletedAt && !!row.photos.length && <div className="row record-photos">{row.photos.map(photo =>
        <a key={photo.id} href={apiUrl('photos/' + encodeURIComponent(photo.id))} target="_blank" rel="noopener noreferrer">
          <img loading="lazy" src={apiUrl('photos/' + encodeURIComponent(photo.id))} alt={photo.originalFilename} />
        </a>)}</div>}
      <Snapshots rows={row.sensorSnapshots} />
      <div className="between">
        <RecordActions activity={row} process={process} values={fields} direct={direct} />
        <button className="link" aria-expanded={audit} onClick={() => setAudit(!audit)}><History/> Change history</button>
      </div>
      {audit && <AuditHistory path={'activities/' + encodeURIComponent(row.id) + '/audit'} />}
    </div>}
  </article>
}

const page = 25

export default function Activities(props: Props) {
  const { timezone, refresh } = useLab()
  const direct = !!props.activityId
  const [term, setTerm] = useState(props.search || '')
  const [process, setProcess] = useState('')
  const [from, setFrom] = useState('')
  const [through, setThrough] = useState('')
  const [cursor, setCursor] = useState<{key:string; ids:string[]}>({ key: '', ids: [] })
  const q = useDebounce(term)
  const query = new URLSearchParams({ limit: String(page + 1) })
  let warning = ''
  if (props.trash) query.set('deleted', '1')
  if (props.incomplete) query.set('incomplete', '1')
  if (direct) query.set('id', props.activityId!)
  else {
    if (q) query.set('q', q)
    if (process) query.set('process', process)
    for (const key of ['batchId', 'flaskId', 'equipmentId', 'jarId'] as const) {
      const id = props[key]
      if (id) query.set(key, id)
    }
    if (from || through) {
      try {
        const dates = reportDates('custom', timezone, from || through, through || from)
        if (from && dates.from) query.set('from', dates.from)
        if (through && dates.to) query.set('to', dates.to)
      } catch (error) { warning = error instanceof Error ? error.message : 'Invalid dates.' }
    }
  }
  const key = query.toString()
  const ids = cursor.key === key ? cursor.ids : []
  if (ids.length) query.set('after', ids[ids.length - 1])
  const { data, error } = useQuery<Activity[]>(warning ? null : 'activities?' + query)
  return <section className="panel stack history-list">
    <div className="between">
      <h2>{direct ? 'Activity details' : props.trash ? 'Deleted activities' : props.incomplete ? 'Missing operator' : props.batchId ? 'Batch timeline' : 'Activity history'}</h2>
      <div className="row no-print">
        {direct || props.trash || props.incomplete || props.jarId || props.flaskId || props.equipmentId ? <a className="link" href="#activities">All activities</a> :
          !props.batchId && <><a className="link" href="#queue">Drafts &amp; queue</a><a href="#trash" className="link"><Trash2/> Trash</a></>}
      </div>
    </div>
    {!direct && <div className="toolbar no-print">
      <label>Search<input type="search" placeholder="Batch, notes, operator…" maxLength={200} value={term} onChange={e => setTerm(e.target.value)}/></label>
      <label>Activity type<select value={process} onChange={e => setProcess(e.target.value)}><option value="">All types</option><ProcessOptions /></select></label>
      <label>From<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
      <label>Through<input type="date" value={through} onChange={e => setThrough(e.target.value)} /></label>
      {!!(term || process || from || through) && <button onClick={() => { setTerm(''); setProcess(''); setFrom(''); setThrough('') }}>Clear</button>}
    </div>}
    {error || warning ? <div className="row"><p role="alert">{error || warning}</p>{error && <button onClick={refresh}>Retry</button>}</div>
      : !data ? <p className="skeleton" role="status">Loading activities…</p>
      : !data.length ? <div className="empty"><ClipboardList/><strong>{props.trash ? 'No deleted activities found' : 'No matching activities'}</strong>
        {!props.trash && !direct && <a href={props.batchId ? '#log?batchId=' + encodeURIComponent(props.batchId) : '#log'} className="link">Log activity</a>}
      </div> : <div>
        <div className="history-heading history-labels"><span>Activity</span><span>Reference</span><span>Operator</span><span>Date and time</span></div>
        {data.slice(0, page).map(row => <Entry key={row.id + '-' + row.version} row={row} direct={direct} timeline={!!props.batchId}/>)}
      </div>}
    {data && (ids.length > 0 || data.length > page) && <div className="between">
      <button disabled={!ids.length} onClick={() => setCursor({ key, ids: ids.slice(0, -1) })}><ChevronLeft/> Newer</button>
      <span className="muted">Page {ids.length + 1}</span>
      <button disabled={data.length <= page} onClick={() => setCursor({ key, ids: [...ids, data[page - 1].id] })}>Older <ChevronRight/></button>
    </div>}
  </section>
}
