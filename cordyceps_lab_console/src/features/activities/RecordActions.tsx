import { useState, type FormEvent } from 'react'
import { ArchiveRestore, Pencil, Trash2 } from 'lucide-react'
import { useLab } from '../../app/context'
import { send } from '../../api'
import { fieldError, run, type Fields } from './rules'
import DetailFields from './DetailFields'

type Record = {
  id: string; version: number; operator?: string; notes?: string
  jarCount?: number; deletedAt?: string
}

export default function RecordActions({ activity, process, values, direct }: {
  activity: Record; process: string; values: Fields; direct: boolean
}) {
  const lab = useLab()
  const [action, setAction] = useState<'edit'|'delete'|'restore'|null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fields, setFields] = useState(values)
  const url = 'activities/' + encodeURIComponent(activity.id)
  const edit = action === 'edit'
  const restore = action === 'restore'
  if (!action) return <div className="row">
    {activity.deletedAt ?
      <button onClick={() => setAction('restore')}><ArchiveRestore size={16}/> Restore</button> :
      <><button onClick={() => setAction('edit')}><Pencil size={16}/> Edit</button>
        <button className="danger" onClick={() => setAction('delete')}><Trash2 size={16}/> Move to Trash</button></>}
  </div>

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const version = activity.version
      if (edit) {
        const details = Object.fromEntries(Object.entries(fields).filter(([key, value]) => (values[key] ?? '') !== value))
        const warning = fieldError(process, fields)
        if (warning && Object.keys(details).length > 0) throw new Error(warning)
        await send(url, {
          version, actor: lab.operator || undefined, operator: form.get('operator'), notes: form.get('notes'), details,
          jarCount: process === run ? Number(form.get('jars')) : undefined,
        }, 'PATCH')
      } else {
        await send(url + (restore ? '/restore' : ''), {
          version, operator: lab.operator || undefined, reason: String(form.get('reason') || '').trim() || undefined,
        }, restore ? 'POST' : 'DELETE')
      }
      setAction(null)
      lab.notify(edit ? 'Record updated.' : restore ? 'Activity restored.' : 'Moved to Trash.')
      lab.refresh()
      if (direct && !edit) location.hash = restore ? '#activity/' + encodeURIComponent(activity.id) : '#activities'
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to update the activity.') }
    finally { setBusy(false) }
  }

  return <form className="stack record-divider" onSubmit={save}>
    <h3>{edit ? 'Edit activity' : restore ? 'Restore this activity?' : 'Move this activity to Trash?'}</h3>
    {edit ? <>
      <div className="record-fields">
        <label>Operator<input name="operator" defaultValue={activity.operator ?? ''} maxLength={120}/></label>
        {process === run && <label>Jars in this load<input required name="jars" type="number" inputMode="numeric" min={1} max={75} defaultValue={activity.jarCount ?? ''}/></label>}
        <DetailFields process={process} values={fields} change={patch => setFields({ ...fields, ...patch })} legacy />
      </div>
      <label>Notes<textarea rows={3} name="notes" maxLength={5000} defaultValue={activity.notes ?? ''}/></label>
      {process === run && <small className="muted">Reducing this count retires the highest-numbered labels on this load.</small>}
    </> : restore ? <p>This record will reappear in the timeline and reports.</p> : <>
      <p>Reports and totals will exclude this record. Restore it from Trash to recover its history, readings and photos.</p>
      {process === run && <p>This will also retire the labels for {activity.jarCount} jars until restored.</p>}
      <label>Reason (optional)<input name="reason" maxLength={500}/></label>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="row">
      <button type="button" disabled={busy} onClick={() => { setFields(values); setAction(null); setError('') }}>Cancel</button>
      <button type="submit" disabled={busy} className={edit || restore ? 'primary' : 'danger'}>{busy ? 'Updating…' : edit ? 'Save changes' : restore ? 'Restore activity' : 'Confirm move to Trash'}</button>
    </div>
  </form>
}
