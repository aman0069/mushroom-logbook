import { useState } from 'react'
import { ArrowLeft, Pencil, Plus, Printer } from 'lucide-react'
import { apiUrl, send } from '../../api'
import { useLab } from '../../app/context'
import { useQuery } from '../../app/hooks'
import { dateTime } from '../../utilities/time'
import Dialog from '../../components/Dialog'
import Activities from '../activities/Activities'
import { AuditHistory } from '../activities/AuditHistory'
import type { BatchDetail } from './types'

function EditBatch({ batch, close }: { batch: BatchDetail; close: () => void }) {
  const { operator, rooms, refresh, notify } = useLab()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Dialog title={'Edit ' + batch.batchCode} close={close}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          const fields = Object.fromEntries(new FormData(e.currentTarget))
          setBusy(true)
          try {
            await send('batches/' + batch.id, { ...fields, operator, version: batch.version }, 'PATCH')
            refresh()
            notify('Batch updated')
            close()
          } catch (err) {
            setError((err as Error).message)
            setBusy(false)
          }
        }}
      >
        <label>
          Status
          <select name="status" defaultValue={batch.status}>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select>
        </label>
        <label>
          Room
          <input name="currentLocation" list="locations" defaultValue={batch.currentLocation || ''} maxLength={100} />
        </label>
        <datalist id="locations">
          {rooms.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </datalist>
        <div className="grid">
          <label>
            Rack
            <input name="rack" maxLength={100} defaultValue={batch.rack || ''} />
          </label>
          <label>
            Shelf
            <input name="shelf" maxLength={100} defaultValue={batch.shelf || ''} />
          </label>
        </div>
        <label>
          Notes
          <textarea name="notes" maxLength={5000} defaultValue={batch.notes || ''} />
        </label>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy} className="primary">
          Save changes
        </button>
      </form>
    </Dialog>
  )
}

type Summary = {
  activityCount: number
  activitiesWithReadings: number
  harvestCount: number
  jarsCulled: number | null
  affectedJarCount: number | null
  dryYieldG: number | null
  freshYieldG: number | null
}
function Overview({ b }: { b: BatchDetail }) {
  const { timezone } = useLab()
  const { data, error } = useQuery<{ summary: Summary }>('reports/cultivation?compact=1&batchId=' + b.id)
  const s = data?.summary
  const facts = [
    ['Created', dateTime(b.dateCreated, timezone)],
    ['Strain', b.strain],
    ['Stage', b.currentStage],
    ['Recorded jars', b.jarCount],
    ['Room', b.currentLocation],
    ['Rack', b.rack],
    ['Shelf', b.shelf],
    ['Activities', s?.activityCount],
    ['Affected jars', s?.affectedJarCount],
    ['Discarded jars', s?.jarsCulled],
    ['Harvest records', s?.harvestCount],
    ['Fresh weight (g)', s?.freshYieldG],
    ['Dry weight (g)', s?.dryYieldG],
    ['Logs with readings', s?.activitiesWithReadings],
  ]
  return (
    <div className="panel stack">
      {error && <p role="alert">{error}</p>}
      <dl className="grid batch-facts">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>
              <strong>{v ?? '—'}</strong>
            </dd>
          </div>
        ))}
      </dl>
      {b.notes && (
        <div>
          <h3>Notes</h3>
          <p>{b.notes}</p>
        </div>
      )}
      <div className="row">
        <a href={'#analytics/environment?batchId=' + b.id}>Environmental history</a>
        <a href={'#analytics/production?batchId=' + b.id}>Production</a>
      </div>
    </div>
  )
}

type Photo = { id: string; activityId: string; originalFilename: string }
function Photos({ id }: { id: string }) {
  const [pages, setPages] = useState<string[]>([])
  const { data, error } = useQuery<Photo[]>(
    'photos?batchId=' + id + (pages.length ? '&after=' + pages[pages.length - 1] : ''),
  )
  if (error) return <p role="alert">{error}</p>
  if (!data) return <p>Loading photographs…</p>
  return (
    <div className="panel stack">
      {!data.length && <p>No more photographs. Add a photograph when logging an activity.</p>}
      <div className="grid">
        {data.map((p) => (
          <a key={p.id} href={'#activity/' + p.activityId}>
            <img
              style={{ width: '100%', height: 168, objectFit: 'cover' }}
              src={apiUrl('photos/' + p.id)}
              alt={p.originalFilename}
              loading="lazy"
            />
            <br />
            Open linked activity
          </a>
        ))}
      </div>
      <div className="row">
        {!!pages.length && <button onClick={() => setPages(pages.slice(0, -1))}>Previous</button>}
        {data.length === 24 && <button onClick={() => setPages([...pages, data[23].id])}>Next</button>}
      </div>
    </div>
  )
}

export default function Batch({ id, tab = 'overview' }: { id: string; tab?: string }) {
  const { data: b, error } = useQuery<BatchDetail>('batches/' + encodeURIComponent(id) + '?compact=1')
  const [edit, setEdit] = useState<BatchDetail>()
  if (error) return <p role="alert">{error}</p>
  if (!b) return <p role="status">Loading batch…</p>
  return (
    <div className="stack">
      <div className="between">
        <div className="row">
          <a className="icon" aria-label="All batches" href="#batches">
            <ArrowLeft />
          </a>
          <h2>{b.batchCode}</h2>
          <span className="badge">{b.status}</span>
        </div>
        <div className="row">
          <button onClick={() => setEdit(b)}>
            <Pencil />
            Edit
          </button>
          <a className="button" href={'#labels?batchId=' + b.id}>
            <Printer />
            Labels
          </a>
          <a className="button primary" href={'#log?batchId=' + b.id}>
            <Plus />
            Log activity
          </a>
        </div>
      </div>
      <nav className="tabs" aria-label="Batch details">
        {['Overview', 'Timeline', 'Photos', 'Related records'].map((label, i) => {
          const key = ['overview', 'timeline', 'photos', 'related'][i]
          return (
            <a aria-current={tab === key ? 'page' : undefined} href={'#batch/' + id + '?tab=' + key} key={key}>
              {label}
            </a>
          )
        })}
      </nav>
      {tab === 'timeline' ? (
        <Activities batchId={id} />
      ) : tab === 'photos' ? (
        <Photos id={id} />
      ) : tab === 'related' ? (
        <>
          <div className="panel stack">
            <h2>Registered jars ({b.jars.length})</h2>
            {b.jars.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Jar</th>
                      <th>Stage</th>
                      <th>Location</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.jars.map((j) => (
                      <tr key={j.id}>
                        <td>
                          <a href={'#activities?jarId=' + j.id}>{j.jarCode}</a>
                        </td>
                        <td>{j.currentStage}</td>
                        <td>{j.currentLocation || b.currentLocation || '—'}</td>
                        <td>
                          <div className="row">
                            <a href={'#log?batchId=' + id + '&jarId=' + j.id}>Log</a>
                            <a href={'#labels?batchId=' + id + '&jarId=' + j.id}>Print</a>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">No individual labels for this batch.</p>
            )}
          </div>
          <div className="panel stack">
            <h2>Audit history</h2>
            <AuditHistory path={'batches/' + id + '/audit'} />
          </div>
        </>
      ) : (
        <Overview b={b} />
      )}
      {edit && <EditBatch batch={edit} close={() => setEdit(undefined)} />}
    </div>
  )
}
