import { useState } from 'react'
import { ChevronLeft, ChevronRight, Layers3, Plus } from 'lucide-react'
import { useLab } from '../../app/context'
import { useDebounce, usePreference, useQuery } from '../../app/hooks'
import { dateTime, utcISO } from '../../utilities/time'
import type { Batch } from './types'

function dayAfter(day: string) {
  const d = new Date(day + 'T00:00Z')
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}
export default function Batches() {
  const { timezone, rooms } = useLab()
  const [search, setSearch] = usePreference('batch-search')
  const q = useDebounce(search)
  const [status, setStatus] = usePreference('batch-status', 'active')
  const [sort, setSort] = usePreference('batch-sort', 'newest')
  const [location, setLocation] = usePreference('batch-room')
  const [from, setFrom] = usePreference('batch-from')
  const [to, setTo] = usePreference('batch-to')
  const [pages, setPages] = useState<string[]>([])
  const params = new URLSearchParams({ q, compact: '1', limit: '26', status, sort, location })
  if (from) params.set('from', utcISO(from, timezone))
  if (to) params.set('to', utcISO(dayAfter(to), timezone))
  if (pages.length) params.set('after', pages[pages.length - 1])
  const { data, error } = useQuery<Batch[]>('batches?' + params)
  return (
    <div className="stack">
      <div className="between">
        <nav className="tabs" aria-label="Batch status">
          {['active', 'archived', 'all'].map((s) => (
            <button
              key={s}
              aria-pressed={s === status}
              onClick={() => {
                setStatus(s)
                setPages([])
              }}
            >
              {s[0].toUpperCase() + s.slice(1)}
            </button>
          ))}
        </nav>
        <a className="button primary" href="#log?process=Autoclave%20run">
          <Plus />
          Log daily run
        </a>
      </div>
      <section className="panel stack batch-list">
        <div className="toolbar" onChange={() => setPages([])}>
          <label>
            Find batches
            <input
              type="search"
              value={search}
              maxLength={200}
              placeholder="Code, jar, strain…"
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label>
            Location
            <input
              list="rooms"
              value={location}
              placeholder="All rooms"
              maxLength={100}
              onChange={(e) => setLocation(e.target.value)}
            />
          </label>
          <datalist id="rooms">
            {[...new Set([...rooms, 'Autoclave', 'Preparation'])].map((r) => (
              <option key={r}>{r}</option>
            ))}
          </datalist>
          <label>
            Created from
            <input type="date" max={to || '9999-12-30'} value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            Through
            <input type="date" min={from} max="9999-12-30" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label>
            Sort by
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="code">Batch code</option>
            </select>
          </label>
          <button
            onClick={() => {
              setSearch('')
              setLocation('')
              setFrom('')
              setTo('')
              setPages([])
            }}
          >
            Clear
          </button>
        </div>
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          <p role="status">Loading batches…</p>
        ) : !data.length ? (
          <div className="empty">
            <Layers3 />
            <strong>No {status === 'all' ? '' : status} batches here</strong>Check your filters or log a preparation
            or run to start a daily batch.
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Batch</th>
                  <th>Created</th>
                  <th>Status</th>
                  <th>Stage</th>
                  <th>Room / rack / shelf</th>
                  <th>Jars</th>
                </tr>
              </thead>
              <tbody>
                {data.slice(0, 25).map((b) => (
                  <tr key={b.id}>
                    <td>
                      <a href={'#batch/' + b.id}>{b.batchCode}</a>
                    </td>
                    <td>{dateTime(b.dateCreated, timezone).split(',')[0]}</td>
                    <td>
                      <span className="badge">{b.status}</span>
                    </td>
                    <td>{b.currentStage}</td>
                    <td>{[b.currentLocation, b.rack, b.shelf].filter(Boolean).join(' / ') || '—'}</td>
                    <td>{b.jarCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(pages.length > 0 || data?.length === 26) && (
          <div className="between">
            <button disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>
              <ChevronLeft />
              Previous
            </button>
            Page {pages.length + 1}
            <button disabled={data?.length !== 26} onClick={() => data && setPages([...pages, data[24].id])}>
              Next
              <ChevronRight />
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
