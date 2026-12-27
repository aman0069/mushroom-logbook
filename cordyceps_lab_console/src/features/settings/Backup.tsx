import { useState } from 'react'
import { apiUrl, request, send } from '../../api'
import { useLab } from '../../app/context'
import { useQuery } from '../../app/hooks'
import { dateTime } from '../../utilities/time'
import Dialog from '../../components/Dialog'

type Backup = { id: string; bytes: number; createdAt: string }
type Preview = {
  activities: number
  batches: number
  photos: number
  currentActivities: number
  duplicates: number
  verified: boolean
}
export default function Backup() {
  const { timezone, notify, refresh, pending, failed } = useLab()
  const { data, error } = useQuery<Backup[]>('backups')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<Preview & Backup>()
  const [problem, setProblem] = useState('')
  async function perform(action: () => Promise<void>) {
    setProblem('')
    setBusy(true)
    try {
      await action()
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel stack">
      <h2>Verified SQLite snapshots</h2>
      <p>
        Includes saved records, settings, audit history and in-database photos. Keep a separate Home Assistant backup
        for add-on options and external files. Browser drafts stay on this device.
      </p>
      <button
        className="primary"
        disabled={busy}
        onClick={() =>
          perform(async () => {
            await send('backups', {})
            refresh()
            notify('Backup verified')
          })
        }
      >
        Create backup
      </button>
      {busy && <p role="status">Verifying database…</p>}
      {error && <p role="alert">{error}</p>}
      {problem && !preview && <p role="alert">{problem}</p>}
      {data &&
        (data.length ? (
          data.map((row) => (
            <div key={row.id} className="between">
              <span>
                {row.id.startsWith('rollback') ? 'Recovery copy' : 'Backup'} · {dateTime(row.createdAt, timezone)} ·{' '}
                {(row.bytes / 1048576).toFixed(2)} MiB
              </span>
              <div className="row">
                <a download href={apiUrl('backups/' + row.id)}>
                  Download
                </a>
                <button
                  disabled={busy}
                  onClick={() =>
                    perform(async () => {
                      const info = await request<Preview>('backups/' + row.id + '/preview')
                      if (!info.verified) throw new Error('Backup verification failed.')
                      setPreview({ ...info, ...row })
                    })
                  }
                >
                  Preview restore
                </button>
              </div>
            </div>
          ))
        ) : (
          <div className="empty">No manual backups yet.</div>
        ))}
      {preview && (
        <Dialog
          title="Replace the current database?"
          close={() => {
            if (!busy) setPreview(undefined)
          }}
        >
          <p>
            Verified {dateTime(preview.createdAt, timezone)} · {preview.batches} batches, {preview.photos} photographs
            and {preview.activities} activities, including Trash.
          </p>
          <p>
            The current database has {preview.currentActivities} activities. Matching IDs or request keys total{' '}
            {preview.duplicates}.
          </p>
          <p>
            Stop entries on other devices first. Restoring replaces all records and shared settings. A recovery copy
            of the current database will be saved first.
          </p>
          {pending + failed > 0 && <a href="#queue">Resolve queued entries before restoring.</a>}
          {problem && <p role="alert">{problem}</p>}
          <button
            className="danger"
            disabled={busy || pending + failed > 0}
            onClick={() =>
              perform(async () => {
                await send('backups/' + preview.id + '/restore', { confirm: preview.id })
                setPreview(undefined)
                refresh()
                notify('Database restored. Recovery copy saved.')
              })
            }
          >
            Restore and replace database
          </button>
        </Dialog>
      )}
    </section>
  )
}
