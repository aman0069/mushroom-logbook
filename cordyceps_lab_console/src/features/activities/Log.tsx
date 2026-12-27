import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ClipboardList, FlaskConical, Gauge, Scissors, Sparkles, Wrench } from 'lucide-react'
import { useLab } from '../../app/context'
import { useQuery } from '../../app/hooks'
import BatchPicker from '../../components/BatchPicker'
import { cycleTimes } from '../../CycleTimes'
import { localISO } from '../../utilities/time'
import { DraftConflict, getEntry, listEntries, newId, saveDraft, submit, type Draft } from '../../services/queue'
import { batchRequired, custom, detailFields, flaskProcess, initialFields, prepare, processLabel, processes, run, transfer } from './fields'
import DetailFields, { ProcessOptions } from './DetailFields'
import Photos from './Photos'
import './activities.css'

type Props = { batchId?: string; jarId?: string; flaskId?: string; equipmentId?: string; process?: string; jarCount?: number }
type Batch = { id: string; currentLocation?: string; jars: { id: string; jarCode: string }[] }
type Flask = { id: string; flaskCode: string; status: string; strain: string; sourceCulture?: string }
const quickTypes = [
  [run, Gauge], ['Harvest', Scissors], ['Liquid culture observation', FlaskConical],
  ['Cleaning / sanitation', Sparkles], ['Equipment maintenance', Wrench], [custom, ClipboardList],
] as const

export default function Log(props: Props) {
  const lab = useLab()
  const { settings } = lab
  const source = new URLSearchParams(location.hash.split('?')[1]).get('draft')
  const [loading, setLoading] = useState(!!source)
  const [draftCount, setDraftCount] = useState(0)
  const [error, setError] = useState('')
  const [stored, setStored] = useState('')
  const [busy, setBusy] = useState(false)
  const [photosBusy, setPhotosBusy] = useState(false)
  const submitting = useRef(false)
  const latest = useRef(0)
  const writing = useRef(Promise.resolve())
  const committed = useRef<string>()
  const blank = (process: string): Draft => {
    const when = localISO(new Date(), lab.timezone)
    return {
      process, when, id: newId(), zone: lab.timezone, operator: lab.operator, batchId: props.batchId ?? '',
      jarId: props.jarId ?? '', flaskId: props.flaskId ?? '', jars: String(props.jarCount ?? settings.defaultJarCount),
      fields: initialFields(process, when, props.equipmentId), photos: [], notes: '',
    }
  }
  const [draft, setDraft] = useState(() => blank(props.process && processes.includes(props.process) ? props.process
    : props.equipmentId ? 'Equipment maintenance' : props.flaskId ? 'Liquid culture observation' : ''))
  const { process, fields, batchId, jarId, flaskId, when, zone } = draft
  const flask = flaskProcess(process)
  const withFlask = flask || process === 'Inoculation'
  const batch = useQuery<Batch>(batchId && process !== run ? 'batches/' + encodeURIComponent(batchId) + '?compact=1' : null)
  const flasks = useQuery<Flask[]>(withFlask ? 'culture-flasks?compact=1' : null)
  const presets = useRef<Record<string, Draft['fields']>>({})

  useEffect(() => {
    let live = true
    if (source) getEntry(source).then(row => {
      if (live && row?.state === 'draft' && row.draft) {
        committed.current = row.draft.revision
        setDraft(row.draft)
        setStored('Draft saved on this device')
      }
      else if (live) setError('This draft is no longer available. Review the queue before creating another entry.')
    }).catch(() => setError('Cannot open the draft on this device.')).finally(() => { if (live) setLoading(false) })
    listEntries().then(rows => { if (live) setDraftCount(rows.filter(row => row.state === 'draft').length) }).catch(() => setStored('Draft storage unavailable'))
    return () => { live = false }
  }, [source])

  function change(patch: Partial<Draft>) {
    const next = { ...draft, ...patch, revision: newId() }
    setDraft(next)
    setError('')
    const revision = ++latest.current
    setStored('Saving draft…')
    // Collapse superseded keystrokes while photo data is being written. Only
    // advance the version after IndexedDB has committed the complete draft.
    writing.current = writing.current.then(async () => {
      if (revision !== latest.current) return
      await saveDraft(next, committed.current)
      committed.current = next.revision
      if (revision === latest.current) setStored('Draft saved on this device')
    }).catch(error => {
      if (revision === latest.current) setStored(error instanceof DraftConflict ? error.message : 'Draft storage unavailable. Keep this page open.')
    })
  }

  function selectProcess(next: string) {
    presets.current[process] = fields
    const selected = presets.current[next] || initialFields(next, when, props.equipmentId)
    const start = selected.startTime
    change({ process: next, fields: selected, when: start ? when.slice(0, 11) + start : when })
  }

  const locationField = process === transfer ? 'sourceLocation' : 'location'
  const showLocation = detailFields(process).some(([key]) => key === locationField)
  const values = showLocation && batch.data?.currentLocation ? { [locationField]: batch.data.currentLocation, ...fields } : fields

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current || photosBusy) return
    submitting.current = true
    setBusy(true)
    setError('')
    const another = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'again'
    try {
      await writing.current
      const current = { ...draft, revision: committed.current, fields: values }
      const payload = prepare(current, settings)
      const result = await submit(payload, current)
      lab.notify(result.message)
      if (result.state !== 'failed') lab.setOperator(draft.operator.trim())
      if (result.state === 'failed') location.hash = '#queue'
      else if (another) {
        latest.current++
        committed.current = undefined
        presets.current = {}
        setDraft({ ...blank(process), batchId, jarId, flaskId, operator: draft.operator.trim() })
        setStored('')
        window.scrollTo(0, 0)
      } else location.hash = result.activityId ? '#activity/' + encodeURIComponent(result.activityId) : '#queue'
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to save the entry. Keep this form open.')
    } finally {
      setBusy(false)
      submitting.current = false
    }
  }

  if (loading) return <p role="status">Opening draft…</p>
  return <form className="panel stack record-form" onSubmit={save}>
    <div className="toolbar">
      <h2>New activity</h2>
      <div className="row">
        {stored && <small className="muted" role="status">{stored}</small>}
        <a className="link" href="#queue">{draftCount ? 'Drafts (' + draftCount + ')' : 'Submission queue'}</a>
      </div>
    </div>
    <fieldset className="stack" disabled={busy || photosBusy}>
      {!process && <div className="quick-types">
        {quickTypes.filter(([name]) => name !== run || !props.batchId).map(([name, Icon]) =>
          <button key={name} type="button" onClick={() => selectProcess(name)}><Icon size={18}/>{processLabel(name)}</button>)}
      </div>}
      <div className="record-fields">
        <label>Activity type
          <select value={process} required onChange={e => selectProcess(e.target.value)}>
            <option value="" disabled>Choose a category</option>
            <ProcessOptions />
          </select>
        </label>
        <label>Operator<input required maxLength={120} value={draft.operator} autoComplete="name" onChange={e => change({ operator: e.target.value })} /></label>
        <label>Date and time · {zone}<input required type="datetime-local" value={when} onChange={e => {
          const value = e.target.value
          const start = value.slice(11)
          change({ when: value, ...(process === run && start && start !== fields.startTime ? { fields: { ...fields, ...cycleTimes(start) } } : {}) })
        }} /></label>
        {process === run ? <label>Jars in this load<input type="number" required inputMode="numeric" min="1" max="75" value={draft.jars} onChange={e => change({ jars: e.target.value })} /></label>
          : <BatchPicker value={batchId} required={batchRequired.has(process)} onChange={id => {
            const next = { ...fields }
            delete next[locationField]
            change({ batchId: id, jarId: '', fields: next })
          }} />}
        {process !== run && (!!batch.data?.jars.length || !!jarId) && <label>Jar
          <select value={jarId} onChange={e => change({ jarId: e.target.value })}>
            <option value="">Entire batch</option>
            {jarId && !batch.data?.jars.some(j => j.id === jarId) && <option value={jarId}>Selected jar</option>}
            {batch.data?.jars.map(jar => <option key={jar.id} value={jar.id}>{jar.jarCode}</option>)}
          </select>
        </label>}
        {withFlask && <label>{flask ? 'Flask' : 'Source flask (optional)'}
          <select value={flaskId} required={flask} onChange={e => {
            const selected = flasks.data?.find(item => item.id === e.target.value)
            change({ flaskId: e.target.value, ...(flask ? { fields: { strain: selected?.strain ?? '', sourceCulture: selected?.sourceCulture ?? '' } } : {}) })
          }}>
            <option value="">{flask ? 'Select flask' : 'No inventory flask'}</option>
            {flaskId && !flasks.data?.some(item => item.id === flaskId) && <option value={flaskId}>Selected flask</option>}
            {flasks.data?.map(item => <option key={item.id} value={item.id}>{item.flaskCode} · {item.status}</option>)}
          </select>
        </label>}
      </div>
      {(batch.error || flasks.error) && <p role="alert" className="error">{batch.error || flasks.error}</p>}
      {process === run && <small className="muted">This load joins the daily batch for the date above. Individual jar labels are {settings.createJarLabels ? 'enabled' : 'disabled'}.</small>}
      {process && <div className="record-fields record-divider">
        <DetailFields process={process} values={values} change={patch => {
          change({ fields: { ...fields, ...patch }, ...(patch.startTime && when ? { when: when.slice(0, 11) + patch.startTime } : {}) })
        }} />
      </div>}
      <label>Notes<textarea rows={3} maxLength={5000} value={draft.notes} onChange={e => change({ notes: e.target.value })} /></label>
      <Photos photos={draft.photos} setPhotos={photos => change({ photos })} busy={setPhotosBusy} />
    </fieldset>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="toolbar record-divider">
      <small className="muted">Available readings are captured when the server receives this entry.</small>
      <div className="row">
        <button type="submit" value="again" disabled={busy || photosBusy}>Save and add another</button>
        <button type="submit" value="save" className="primary" disabled={busy || photosBusy}>{busy ? 'Saving…' : 'Save activity'}</button>
      </div>
    </div>
  </form>
}
