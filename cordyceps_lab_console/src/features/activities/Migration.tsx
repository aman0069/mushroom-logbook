import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { request, send } from '../../api'
import { useLab } from '../../app/context'
import { useQuery } from '../../app/hooks'
import BatchPicker from '../../components/BatchPicker'
import { getEntry, newId, saveDraft, submit, type Draft, type Payload } from '../../services/queue'
import { dateTime } from '../../utilities/time'
import { inspectLegacy, legacyToken, type Label, type Legacy } from './legacy'
import { exportFile } from './Queue'
import { processLabel } from './rules'

type Summary = { ready: boolean; message: string }
type LabelStatus = { code: string; status: string }
type Plan = { payloads: (Summary & { body: Payload })[]; labels: LabelStatus[]; drafts: (Summary & { draft: Draft })[] }

async function labelBatch(labels: Label[], confirm: boolean) {
  const results: LabelStatus[] = []
  for (let index = 0; index < labels.length; index += 100) {
    const rows = await send<LabelStatus[]>('legacy/labels', { labels: labels.slice(index, index + 100), confirm })
    results.push(...rows)
  }
  return results
}

function imported(draft: Draft) {
  const { id, zone, operator, ...source } = draft
  return 'labos.recovered.' + JSON.stringify(source)
}

async function preview(legacy: Legacy, mapped: Record<string, {batchId:string; jarId:string}>) {
  const plan: Plan = { payloads: [], labels: [], drafts: [] }
  for (const item of legacy.payloads) {
    const body = { ...item }
    const token = legacyToken(item)
    if (token) {
      const match = mapped[token]
      if (match) {
        body.batchId = match.batchId
        body.jarIds = [match.jarId]
      } else {
        try {
          const found = await request<{kind:string; record:{id:string; batchId:string}}>('lab-scan?t=' + encodeURIComponent(token))
          if (found.kind === 'jar') {
            body.batchId = found.record.batchId
            body.jarIds = [found.record.id]
          }
        } catch { /* A browser worksheet code may have no corresponding server jar. */ }
      }
    }
    const status = await getEntry(item.clientRequestId)
      ? { ready: false, message: 'Already on this device. Check the queue.' }
      : await send<Summary>('legacy/preview', body)
    if (status.ready && token && !body.jarIds?.length) {
      status.ready = false
      status.message = 'Choose its registered jar and preview again.'
    }
    plan.payloads.push({ body, ...status })
  }
  for (const draft of legacy.drafts) {
    const marker = localStorage.getItem(imported(draft))
    const ready = !marker
    plan.drafts.push({ draft, ready, message: ready ? 'Draft only' : 'Previously recovered on this device' })
  }
  plan.labels = await labelBatch(legacy.labels, false)
  return plan
}

function AssignJar({ code, select }: {code: string; select: (choice: {batchId:string; jarId:string}) => void}) {
  const [batchId, setBatchId] = useState('')
  const batch = useQuery<{jars:{id:string; jarCode:string}[]}>(batchId ? 'batches/' + encodeURIComponent(batchId) + '?compact=1' : null)
  return <div className="toolbar">
    <BatchPicker value={batchId} onChange={setBatchId} />
    {batch.data && <label>Registered jar for {code}
      <select defaultValue="" onChange={e => select({batchId, jarId:e.target.value})}>
        <option disabled value="">Choose a matching jar</option>
        {batch.data.jars.map(jar => <option key={jar.id} value={jar.id}>{jar.jarCode}</option>)}
      </select>
    </label>}
    {batch.error && <p role="alert">{batch.error}</p>}
  </div>
}

export default function Migration() {
  const lab = useLab()
  const [revision, setRevision] = useState(0)
  const data = useMemo(() => {
    try { return inspectLegacy(localStorage, lab.timezone) } catch { return null }
  }, [lab.timezone, revision])
  const [plan, setPlan] = useState<Plan>()
  const [mapped, setMapped] = useState<Record<string, {batchId:string; jarId:string}>>({})
  const [choices, setChoices] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<string[]>([])
  const [error, setError] = useState('')
  const ready = !!plan && Object.values(choices).some(Boolean)

  function choose(id: string, label: string, disabled = false) {
    return <label><input type="checkbox" disabled={disabled || busy} checked={!!choices[id]} onChange={e => setChoices({ ...choices, [id]: e.target.checked })}/>{label}</label>
  }

  async function apply(confirm: boolean) {
    if (!data) return
    setBusy(true)
    setError('')
    const results: string[] = []
    try {
      if (!confirm || !plan) {
        setPlan(await preview(data, mapped))
        setChoices({})
        return
      }
      if (choices.settings) {
        const rooms = new Set(lab.rooms)
        data.settings.sensors?.forEach(sensor => rooms.add(sensor.roomLocation))
        await lab.saveSettings({ ...data.settings, rooms: Array.from(rooms) })
        results.push('Lab preferences updated.')
      }
      if (choices.operator && data.operator) {
        lab.setOperator(data.operator)
        results.push('Operator set for this device.')
      }
      if (choices.labels) {
        const rows = await labelBatch(data.labels, true)
        const count = rows.filter(row => row.status === 'Imported').length
        results.push(count + ' label mappings imported, ' + (rows.length - count) + ' skipped.')
      }
      for (const item of plan.drafts) {
        if (!item.ready || !choices[item.draft.id]) continue
        const key = imported(item.draft)
        if (localStorage.getItem(key)) continue
        const id = newId()
        await saveDraft({ ...item.draft, id })
        localStorage.setItem(key, id)
        results.push(processLabel(item.draft.process) + ' recovered as a draft.')
      }
      for (const { body, ready } of plan.payloads) {
        if (!ready || !choices['row-' + body.clientRequestId]) continue
        const status = await send<Summary>('legacy/preview', body)
        const message = status.ready ? (await submit(body)).message : status.message
        results.push(processLabel(body.processType) + ' · ' + message)
      }
      setPlan(undefined)
      setChoices({})
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to complete migration.')
    } finally {
      setReport(results)
      setBusy(false)
    }
  }

  if (!data) return <p role="alert">Allow browser storage on the original Home Assistant origin to check legacy data.</p>
  const count = Object.keys(data.raw).length
  return <div className="stack">
    <section className="panel stack">
      <h2>Recover browser records</h2>
      <p>Open this page in the same browser, profile and Home Assistant address used before the upgrade. Preview checks references and duplicates against SQLite. Your original browser data stays intact.</p>
      <div className="row">
        <button disabled={busy} onClick={() => { setPlan(undefined); setRevision(revision + 1); setMapped({}); setError('') }}>Rescan</button>
        {count > 0 && <>
          <button disabled={busy} onClick={() => exportFile(data.raw, 'LabOS-browser-recovery')}><Download /> Download originals</button>
          <button className="primary" disabled={busy} onClick={() => apply(false)}>Preview import</button>
        </>}
      </div>
      {!count ? <p className="empty">No older lab data found on this browser and origin.</p> : <>
        <p className="muted">{count} stored values · {data.payloads.length} submissions · {data.drafts.length} worksheets · {data.labels.length} labels</p>
        <details><summary>Original data and planning preferences</summary><pre>{JSON.stringify(data.raw, null, 2)}</pre></details>
        <p className="muted">Planning inputs and incomplete values remain available in the download. Store this file securely.</p>
      </>}
      {data.problems.map((issue, i) => <p key={i} className="muted">{issue}</p>)}
      {busy && <p role="status">Checking browser and server records…</p>}
      {error && <p role="alert">{error} Review the report and preview again before retrying.</p>}
      {!!report.length && <div className="stack" role="status">
        <h3>Import report</h3>
        {report.map((line, i) => <p key={i}>{line}</p>)}
        <div className="row"><a className="link" href="#queue">Open drafts and queue</a><a className="link" href="#activities">Review saved activities</a></div>
      </div>}
    </section>
    {plan && <section className="panel stack">
      <h2>Select items to import</h2>
      {data.operator && choose('operator', 'Use operator ' + data.operator + ' on this device')}
      {!!Object.keys(data.settings).length && <div>{choose('settings', 'Replace the listed shared preferences')}
        <pre>{JSON.stringify(data.settings, null, 2)}</pre></div>}
      {!!plan.labels.length && <div>
        {choose('labels', 'Add verified label mappings', !plan.labels.some(row => row.status === 'Ready'))}
        <details><summary>Label checks</summary>{plan.labels.map((row, index) => <p key={index}>{row.code} · {row.status}</p>)}</details>
      </div>}
      {!!plan.drafts.length && <h3>Worksheets saved as local drafts only</h3>}
      {plan.drafts.map(({ draft, ready, message }) => <div key={draft.id}>
        {choose(draft.id, draft.process + ' · ' + message, !ready)}
        <details><summary>Preview fields</summary><pre>{JSON.stringify(draft, null, 2)}</pre></details>
      </div>)}
      {!!plan.payloads.length && <h3>Activities for submission</h3>}
      {plan.payloads.map(({ body, ready, message }) => {
        const code = legacyToken(body)
        return <div className="record-divider" key={body.clientRequestId}>
          {choose('row-' + body.clientRequestId, [code, body.processType, body.operator, dateTime(body.activityDateTime, lab.timezone)].filter(Boolean).join(' · '), !ready)}
          <p className="muted">{message}</p>
          {code && !ready && !body.jarIds?.length && <AssignJar code={code} select={mapping => {
            setMapped({ ...mapped, [code]: mapping })
            setPlan(undefined)
          }} />}
          <details><summary>Preview record</summary><pre>{JSON.stringify(body, null, 2)}</pre></details>
        </div>
      })}
      <p>Only checked activities will be submitted. Retryable failures remain in the device queue. Review saved records after import.</p>
      <div className="row">
        <button disabled={busy} onClick={() => setPlan(undefined)}>Cancel</button>
        <button className="primary" disabled={!ready || busy} onClick={() => apply(true)}>Confirm selected imports</button>
      </div>
    </section>}
  </div>
}
