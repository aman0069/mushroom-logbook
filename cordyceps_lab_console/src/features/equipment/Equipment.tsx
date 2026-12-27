import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useLab, type Equipment as Item } from '../../app/context'
import { useQuery } from '../../app/hooks'
import { newId } from '../../services/queue'
import Dialog from '../../components/Dialog'
import type { Flask } from '../batches/types'

function Flasks() {
  const { data, error } = useQuery<Flask[]>('culture-flasks?compact=1')
  const [q, setQ] = useState('')
  const rows = data?.filter((f) => (f.flaskCode + ' ' + f.status).toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="panel stack">
      <label>
        Find a flask
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Code or status" />
      </label>
      {error ? (
        <p role="alert">{error}</p>
      ) : !rows ? (
        <p>Loading inventory…</p>
      ) : !rows.length ? (
        <p>No matching flasks.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Flask</th>
                <th>Capacity</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id}>
                  <td>{f.flaskCode}</td>
                  <td>{f.capacityMl} mL</td>
                  <td>{f.status}</td>
                  <td>
                    <div className="row">
                      <a href={'#log?flaskId=' + f.id}>Log</a>
                      <a href={'#activities?flaskId=' + f.id}>History</a>
                      <a href={'#labels?flaskId=' + f.id}>Label</a>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default function Equipment({ selected }: { selected?: string }) {
  const { equipment, rooms, save, notify } = useLab()
  const [draft, setDraft] = useState<Item>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const flask = selected === 'flasks'
  const list = selected ? equipment.filter((e) => e.id === selected) : equipment
  return (
    <div className="stack">
      <div className="between">
        <nav className="tabs">
          <a aria-current={!flask ? 'page' : undefined} href="#equipment">
            Equipment
          </a>
          <a aria-current={flask ? 'page' : undefined} href="#equipment/flasks">
            Flask inventory
          </a>
        </nav>
        {!flask && (
          <button
            className="primary"
            onClick={() => setDraft({ id: newId(), name: '', location: rooms[0], notes: '' })}
          >
            <Plus />
            Add equipment
          </button>
        )}
      </div>
      {flask ? (
        <Flasks />
      ) : !list.length ? (
        <div className="panel empty">
          No equipment found. Register an item to link service records and print labels.
        </div>
      ) : (
        list.map((e) => (
          <section className="panel stack" key={e.id}>
            <div className="between">
              <h2>{e.name}</h2>
              <button onClick={() => setDraft(e)}>Edit</button>
            </div>
            <p>
              {e.location} · <small>{e.id}</small>
            </p>
            {e.notes && <p>{e.notes}</p>}
            <div className="row">
              <a href={'#log?equipmentId=' + e.id}>Log maintenance</a>
              <a href={'#activities?equipmentId=' + e.id}>History</a>
              <a href={'#labels?equipmentId=' + e.id}>Label</a>
            </div>
          </section>
        ))
      )}
      {draft && (
        <Dialog title="Equipment record" close={() => setDraft(undefined)}>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault()
              setBusy(true)
              try {
                await save(
                  'equipment',
                  equipment.some((r) => r.id === draft.id)
                    ? equipment.map((r) => (r.id === draft.id ? draft : r))
                    : [...equipment, draft],
                )
                setDraft(undefined)
                notify('Equipment saved')
              } catch (e) {
                setError((e as Error).message)
              } finally {
                setBusy(false)
              }
            }}
          >
            <label>
              Equipment name
              <input
                autoFocus
                required
                maxLength={80}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              Room
              <select value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })}>
                {Array.from(new Set([...rooms, draft.location])).map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <label>
              Notes
              <textarea
                value={draft.notes}
                maxLength={2000}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <button disabled={busy} className="primary">
              Save equipment
            </button>
          </form>
        </Dialog>
      )}
    </div>
  )
}
