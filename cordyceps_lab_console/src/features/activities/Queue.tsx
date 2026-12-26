import { useEffect, useState } from 'react'
import { useLab } from '../../app/context'
import { dateTime } from '../../utilities/time'
import { deliver, getEntry, listEntries, onQueueChange, recoverDraft, removeEntry, type QueueInfo } from '../../services/queue'
import { processLabel } from './rules'
import './activities.css'

export function exportFile(value: unknown, name: string) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  link.href = url
  link.download = name + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function Queue() {
  const [rows, setRows] = useState<QueueInfo[]>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [remove, setRemove] = useState('')
  const { timezone, notify } = useLab()
  useEffect(() => {
    let live = true
    const load = () => listEntries().then(values => { if (live) setRows(values) })
      .catch(() => setError('The browser could not open IndexedDB. Check site storage permissions.'))
    void load()
    const unsubscribe = onQueueChange(load)
    const timer = setInterval(load, 30_000)
    return () => { live = false; clearInterval(timer); unsubscribe() }
  }, [])

  async function act(row: QueueInfo, choice: 'retry'|'download'|'discard'|'edit') {
    setBusy(true)
    setError('')
    try {
      const { id } = row
      if (choice === 'discard') await removeEntry(id, row.updated)
      if (choice === 'retry') notify((await deliver(id, true)).message)
      if (choice === 'download') {
        const entry = await getEntry(id)
        if (!entry) throw new Error('Submission is no longer in this queue.')
        exportFile(entry, 'LabOS-' + id)
      }
      if (choice === 'edit') {
        await recoverDraft(id)
        location.hash = '#log?draft=' + encodeURIComponent(id)
      }
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not update the queue.') }
    finally { setRemove(''); setBusy(false) }
  }
  return <section className="panel stack">
    <div className="toolbar"><h2>On this device</h2><a className="link" href="#activities">Saved activities</a></div>
    <p className="muted">Pending entries retry automatically while LabOS is open. Drafts stay here until you submit them. Keep site data intact until syncing finishes.</p>
    {error && <p role="alert" className="error">{error}</p>}
    {!rows && !error && <p role="status">Checking queue…</p>}
    {rows?.length === 0 && <p className="empty">No drafts or unsynced activities on this device.</p>}
    {rows?.map(row => {
      const syncing = row.lease && Number(row.due) > Date.now()
      const disabled = busy || !!syncing
      return <article key={row.id} className="record-divider stack">
        <div className="toolbar"><h3>{processLabel(row.title)}</h3><span className="badge">{syncing ? 'Syncing' : row.state === 'failed' ? 'Failed' : row.state === 'draft' ? 'Draft' : 'Pending'}</span></div>
        <small className="muted">Last changed {dateTime(new Date(row.updated).toISOString(), timezone)} · {row.attempts} {row.attempts === 1 ? 'attempt' : 'attempts'}</small>
        {row.error && <p className="error">{row.error}</p>}
        {remove !== row.id ? <div className="row">
          {row.state === 'draft' ? <a className="link" href={'#log?draft=' + encodeURIComponent(row.id)}>Resume draft</a> : <>
            {row.editable && <button disabled={disabled} onClick={() => act(row, 'edit')}>Correct entry</button>}
            <button disabled={disabled} onClick={() => act(row, 'retry')}>Retry</button>
          </>}
          <button disabled={busy} onClick={() => act(row, 'download')}>Download copy</button>
          <button disabled={disabled} className="danger" onClick={() => setRemove(row.id)}>Discard</button>
        </div> : <>
          <p>Discard this local copy permanently? Any activity already received by the server will remain in history.</p>
          <div className="row"><button onClick={() => setRemove('')}>Keep</button>
            <button className="danger" disabled={disabled} onClick={() => act(row, 'discard')}>Discard local copy</button></div>
        </>}
      </article>
    })}
  </section>
}
