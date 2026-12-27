import { useEffect, useState } from 'react'
import { Printer, ScanLine } from 'lucide-react'
import { useLab } from '../../app/context'
import { useDebounce, usePreference, useQuery } from '../../app/hooks'
import BatchPicker from '../../components/BatchPicker'
import type { BatchDetail, Flask } from '../batches/types'
import { type Label, renderLabel } from './service'
import './labels.css'

function Preview({ items }: { items: Label[] }) {
  const [output, setOutput] = useState<Awaited<ReturnType<typeof renderLabel>>[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    Promise.all(items.map(renderLabel))
      .then((data) => {
        if (live) setOutput(data)
      })
      .catch(() => setFailed(true))
    return () => {
      live = false
    }
  }, [items])
  if (failed) return <p role="alert">Label rendering failed. Check the selected records.</p>
  if (!items.length) return <div className="panel empty">Choose a record to preview its label.</div>
  return (
    <>
      <div className="between no-print">
        <h2>
          Preview · {items.length} {items.length === 1 ? 'label' : 'labels'}
        </h2>
        <button
          className="primary"
          disabled={output.length !== items.length}
          onClick={async () => {
            try {
              await Promise.all(
                Array.from(document.querySelectorAll<HTMLImageElement>('.label-sheet img'), (img) => img.decode()),
              )
              window.print()
            } catch {
              setFailed(true)
            }
          }}
        >
          <Printer />
          Print / PDF
        </button>
      </div>
      <div className="label-sheet">
        {output.map((item) => (
          <figure key={item.token}>
            <b>AryaShrooms LabOS</b>
            <img alt={'QR for ' + item.code} src={item.qr} />
            <strong>{item.code}</strong>
            {item.barcode && <img className="code128" src={item.barcode} alt={'Barcode for ' + item.code} />}
          </figure>
        ))}
      </div>
    </>
  )
}

type Dish = { id: string; detailsJson: string }
const dishName = (d: Dish) => {
  try {
    return String(JSON.parse(d.detailsJson).recordId || d.id)
  } catch {
    return d.id
  }
}
export default function Labels({ params }: { params: URLSearchParams }) {
  const { equipment } = useLab()
  const [kind, setKind] = useState(
    params.has('flaskId')
      ? 'Flask'
      : params.has('equipmentId')
        ? 'Equipment'
        : params.has('dishId')
          ? 'Petri dish'
          : params.has('jarId')
            ? 'Jar'
            : 'Batch',
  )
  const [batchId, setBatchId] = useState(params.get('batchId') || '')
  const [record, setRecord] = useState(
    params.get('flaskId') || params.get('equipmentId') || params.get('dishId') || params.get('jarId') || '',
  )
  const [q, setQ] = useState('')
  const term = useDebounce(q)
  const [count, setCount] = useState(1)
  const [thermal, setThermal] = usePreference('paper', 'thermal')
  const batch = useQuery<BatchDetail>(
    batchId && ['Jar', 'Batch'].includes(kind) ? 'batches/' + encodeURIComponent(batchId) + '?compact=1' : null,
  )
  const flasks = useQuery<Flask[]>(kind === 'Flask' ? 'culture-flasks?compact=1' : null)
  const dishes = useQuery<Dish[]>(
    kind === 'Petri dish'
      ? 'activities?process=Petri%20dish%20record&limit=50&q=' +
          encodeURIComponent(term) +
          (record ? '&id=' + encodeURIComponent(record) : '')
      : null,
  )
  const b = batch.data
  const options =
    kind === 'Equipment'
      ? equipment
      : kind === 'Jar'
        ? b?.jars.map((j) => ({ id: j.id, name: j.jarCode }))
        : kind === 'Petri dish'
          ? dishes.data?.map((d) => ({ id: d.id, name: dishName(d) }))
          : flasks.data?.map((f) => ({ id: f.id, name: f.flaskCode }))
  const start = options?.findIndex((r) => r.id === record) ?? -1
  const limit = Math.min(48, (options?.length || 0) - Math.max(0, start))
  const error = batch.error || flasks.error || dishes.error
  const labels: Label[] =
    kind === 'Batch' && b
      ? [{ token: b.qrToken, code: b.batchCode, barcode: b.barcodeValue }]
      : start < 0 || !Number.isInteger(count) || count < 1 || count > limit
        ? []
        : (options || []).slice(start, start + count).map(({ id, name }, index) => ({
            code: name,
            token:
              kind === 'Jar'
                ? b!.jars[start + index].qrToken
                : kind === 'Equipment'
                  ? 'equipment:' + id
                  : kind === 'Petri dish'
                    ? 'dish:' + id
                    : name,
          }))
  return (
    <div className={'stack labels ' + thermal}>
      {thermal === 'thermal' && <style>{'@media print { @page {size:58mm 58mm;margin:0} }'}</style>}
      <div className="panel stack no-print">
        <div className="between">
          <h2>Label setup</h2>
          <a href="#lookup" className="link">
            <ScanLine />
            QR lookup
          </a>
        </div>
        <div className="toolbar">
          <label>
            Label type
            <select
              value={kind}
              onChange={(e) => {
                setRecord('')
                setKind(e.target.value)
                setCount(1)
              }}
            >
              {['Batch', 'Jar', 'Flask', 'Petri dish', 'Equipment'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          {['Batch', 'Jar'].includes(kind) && (
            <BatchPicker
              value={batchId}
              onChange={(id) => {
                setBatchId(id)
                setRecord('')
                setCount(1)
              }}
              required
            />
          )}
          {kind === 'Petri dish' && (
            <label>
              Search dishes
              <input
                type="search"
                value={q}
                onChange={(e) => {
                  setRecord('')
                  setQ(e.target.value)
                }}
              />
            </label>
          )}
          {kind !== 'Batch' && (
            <label>
              {kind === 'Petri dish' ? 'Record' : 'Start with'}
              <select
                value={record}
                onChange={(e) => {
                  setRecord(e.target.value)
                  setCount(1)
                }}
              >
                <option value="">Choose a record</option>
                {options?.map((o) => (
                  <option value={o.id} key={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!['Batch', 'Petri dish'].includes(kind) && start >= 0 && (
            <label>
              Quantity (up to {limit})
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={limit}
                value={count || ''}
                onChange={(e) => setCount(Number(e.target.value))}
              />
            </label>
          )}
          <label>
            Print layout
            <select value={thermal} onChange={(e) => setThermal(e.target.value)}>
              <option value="thermal">58 mm thermal</option>
              <option value="sheet">Sheet / PDF</option>
            </select>
          </label>
        </div>
        {error && <p role="alert">{error}</p>}
        {options?.length === 0 && (
          <p className="muted">No matching records. Check the selected source or add a record first.</p>
        )}
        {start >= 0 && !labels.length && <p role="alert">Enter a whole quantity between 1 and {limit}.</p>}
        <small className="muted">
          Use QR lookup to open these identifiers. For thermal printing, choose 58 mm paper, actual size and no
          margins.
        </small>
      </div>
      <Preview key={JSON.stringify(labels)} items={labels} />
    </div>
  )
}
