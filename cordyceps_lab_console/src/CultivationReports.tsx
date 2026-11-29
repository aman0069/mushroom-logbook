import { AlertTriangle, ArrowLeft, ArrowRight, CalendarDays, ChevronDown, ClipboardList, Download, FlaskConical, Layers3, Radio, RefreshCw, Search, SlidersHorizontal, Weight } from 'lucide-react'
import { Fragment, useEffect, useState, type FormEvent } from 'react'
import { apiUrl, readJson } from './api'
import './cultivation-reports.css'

type Snapshot = {
  id: string
  roomLocation: string | null
  capturedAt: string
  source: string
  temperatureC: number | null
  temperatureStatus: string
  humidityRh: number | null
  humidityStatus: string
  co2Ppm: number | null
  co2Status: string
  lux: number | null
  luxStatus: string
}

type BatchReference = { id: string; batchCode: string }

type RecordRow = {
  id: string
  activityDateTime: string
  timestamp: string
  processType: string | null
  type: string
  operator: string | null
  batch: (BatchReference & { strain: string }) | null
  jar: { jarCode: string } | null
  cultureFlaskLog: { flask: { flaskCode: string } } | null
  jarCount: number | null
  notes: string | null
  detailsJson: string | null
  freshYieldG: number | null
  dryYieldG: number | null
  affectedJarCount: number | null
  sensorSnapshots: Snapshot[]
}

type Report = {
  rows: RecordRow[]
  total: number
  page: number
  pageSize: number
  processes: string[]
  batches: BatchReference[]
  summary: {
    activityCount: number
    batchCount: number
    harvestCount: number
    harvestsWithFreshWeight: number
    harvestsWithDryWeight: number
    freshYieldG: number | null
    dryYieldG: number | null
    contaminationCount: number
    activitiesWithReadings: number
    processCounts: { process: string; count: number }[]
  }
}

const emptyFilters = { search: '', from: '', through: '', batchId: '', process: '' }
type Filters = typeof emptyFilters

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const timestampFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 })
const percentFormat = new Intl.NumberFormat(undefined, { style: 'percent' })
const timezone = dateFormat.resolvedOptions().timeZone
const number = (value: number) => numberFormat.format(value)
const mass = (value: number | null | undefined) => value == null ? '—' : `${number(value)} g`

function reportUrl(filters: Filters, page: number, csv = false) {
  const query = new URLSearchParams()
  if (filters.from) query.set('from', new Date(`${filters.from}T00:00:00`).toISOString())
  if (filters.through) {
    const end = new Date(`${filters.through}T00:00:00`)
    end.setDate(end.getDate() + 1)
    query.set('to', end.toISOString())
  }
  if (filters.search.trim()) query.set('q', filters.search.trim())
  if (filters.batchId) query.set('batchId', filters.batchId)
  if (filters.process) query.set('process', filters.process)
  if (csv) query.set('format', 'csv')
  else query.set('page', String(page))
  return `${apiUrl('reports/cultivation')}?${query}`
}

const sensorFields = [
  ['Temperature', 'temperatureC', 'temperatureStatus', '°C'],
  ['Humidity', 'humidityRh', 'humidityStatus', '% RH'],
  ['CO₂', 'co2Ppm', 'co2Status', 'ppm'],
  ['Light', 'lux', 'luxStatus', 'lx'],
] as const

const detailLabels: Record<string, string> = {
  affectedJarCount: 'Affected jars',
  autoclaveCycleNumber: 'Autoclave cycle',
  dryYield: 'Dry weight (g)',
  freshYield: 'Fresh weight (g)',
  nutritionVolumePerJarMl: 'Broth per jar (mL)',
  quality: 'Quality observation',
  riceAmountPerJarG: 'Rice per jar (g)',
  volumePerJar: 'Volume per jar (mL)',
}

const snapshotSources: Record<string, string> = {
  home_assistant: 'Home Assistant',
  missing: 'No sensors mapped',
  unavailable: 'Sensors unavailable',
}

function readingLabel(value: number | null, status: string, unit: string) {
  if (value !== null) return `${number(value)} ${unit}`
  return status === 'missing' ? 'Not mapped' : 'Unavailable'
}

function detailEntries(raw: string | null): [string, unknown][] {
  if (!raw) return []
  try {
    const details: unknown = JSON.parse(raw)
    if (details && typeof details === 'object' && !Array.isArray(details)) {
      return Object.entries(details).filter(([, value]) => value !== null && value !== '')
    }
  } catch {
    // Some older records stored unstructured details.
  }
  return [['Details', raw]]
}

function RecordDetails({ row }: { row: RecordRow }) {
  const measurementsShownInTable = new Set<string>()
  if (row.freshYieldG !== null) measurementsShownInTable.add('freshYield')
  if (row.dryYieldG !== null) measurementsShownInTable.add('dryYield')
  if (row.affectedJarCount !== null) measurementsShownInTable.add('affectedJarCount')
  const entries = detailEntries(row.detailsJson).filter(([key]) => !measurementsShownInTable.has(key))
  const snapshots = row.sensorSnapshots.filter((snapshot) =>
    snapshot.source !== 'missing' || sensorFields.some(([, valueKey, statusKey]) => snapshot[valueKey] !== null || snapshot[statusKey] !== 'missing'),
  )
  return (
    <div className="report-details" id={`details-${row.id}`}>
      <div>
        <h3>Activity details</h3>
        <dl className="report-detail-grid">
          <div><dt>Record ID</dt><dd>{row.id}</dd></div>
          {row.timestamp && row.timestamp !== row.activityDateTime && <div><dt>Record saved</dt><dd><time dateTime={row.timestamp}>{timestampFormat.format(new Date(row.timestamp))}</time></dd></div>}
          {row.batch?.strain && <div><dt>Batch strain</dt><dd>{row.batch.strain}</dd></div>}
          {row.jarCount !== null && <div><dt>Jar count</dt><dd>{number(row.jarCount)}</dd></div>}
          {entries.map(([key, value]) => (
            <div key={key}><dt>{detailLabels[key] ?? key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ')}</dt><dd>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd></div>
          ))}
        </dl>
        {row.notes && <><h3>Notes</h3><p className="report-record-notes">{row.notes}</p></>}
      </div>
      <div>
        <h3>Sensor snapshots</h3>
        {snapshots.length === 0 && <p className="report-cell-secondary">{row.sensorSnapshots.length > 0 ? 'No sensors were mapped for this activity.' : 'No snapshots recorded.'}</p>}
        {snapshots.map((snapshot) => {
          const captured = new Date(snapshot.capturedAt)
          return (
            <div className="report-snapshot" key={snapshot.id}>
              <strong>{snapshot.roomLocation || 'Unspecified room'}</strong>
              <span className="report-cell-secondary">Snapshot saved <time dateTime={snapshot.capturedAt}>{timestampFormat.format(captured)}</time> · {snapshotSources[snapshot.source] ?? snapshot.source}</span>
              <dl className="report-detail-grid">
                {sensorFields.map(([label, valueKey, statusKey, unit]) => (
                  <div key={valueKey}><dt>{label}</dt><dd>{readingLabel(snapshot[valueKey], snapshot[statusKey], unit)}</dd></div>
                ))}
              </dl>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default function CultivationReports() {
  const [draft, setDraft] = useState(emptyFilters)
  const [filters, setFilters] = useState(emptyFilters)
  const [page, setPage] = useState(1)
  const [refreshKey, setRefreshKey] = useState(0)
  const [report, setReport] = useState<Report | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filterError, setFilterError] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')

  useEffect(() => {
    const request = new AbortController()
    fetch(reportUrl(filters, page), { signal: request.signal, cache: 'no-store' })
      .then((response) => readJson<Report>(response, 'Cultivation report'))
      .then((data) => {
        if (!request.signal.aborted) setReport(data)
      })
      .catch((failure: unknown) => {
        if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : 'The report could not be loaded.')
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false)
      })
    return () => request.abort()
  }, [filters, page, refreshKey])

  function load(nextPage: number, nextFilters = filters) {
    setLoading(true)
    setError('')
    setExportError('')
    setExpanded(null)
    setFilters(nextFilters)
    setPage(nextPage)
    setRefreshKey((key) => key + 1)
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (draft.from && draft.through && draft.from > draft.through) {
      setFilterError('The end date must be on or after the start date.')
      return
    }
    setFilterError('')
    load(1, { ...draft })
  }

  async function download() {
    setExporting(true)
    setExportError('')
    try {
      const response = await fetch(reportUrl(filters, 1, true), { cache: 'no-store' })
      if (!response.ok || !response.headers.get('content-type')?.startsWith('text/csv')) {
        throw new Error('The CSV could not be downloaded. Try again.')
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = 'cultivation-report.csv'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch (failure) {
      setExportError(failure instanceof Error ? failure.message : 'The CSV could not be downloaded.')
    } finally {
      setExporting(false)
    }
  }

  const available = !loading && !error && report !== null
  const hasUnappliedFilters = Object.keys(draft).some((key) => draft[key as keyof Filters] !== filters[key as keyof Filters])
  const summary = available ? report.summary : null
  const totalPages = report ? Math.max(1, Math.ceil(report.total / report.pageSize)) : 1
  const weightRecords = (count: number | undefined) =>
    summary?.harvestCount ? `${number(count ?? 0)} of ${number(summary.harvestCount)} harvest records` : 'No matching harvest records'
  const metrics = [
    { label: 'Activities', value: summary ? number(summary.activityCount) : '—', note: '', Icon: ClipboardList },
    { label: 'Linked batches', value: summary ? number(summary.batchCount) : '—', note: 'Batches with matching activity', Icon: Layers3 },
    { label: 'Fresh harvest', value: mass(summary?.freshYieldG), note: summary ? weightRecords(summary.harvestsWithFreshWeight) : '', Icon: Weight },
    { label: 'Dry harvest', value: mass(summary?.dryYieldG), note: summary ? weightRecords(summary.harvestsWithDryWeight) : '', Icon: Weight },
    { label: 'Contamination reports', value: summary ? number(summary.contaminationCount) : '—', note: 'Batch and flask observations', Icon: AlertTriangle },
    { label: 'Sensor coverage', value: summary?.activityCount ? percentFormat.format(summary.activitiesWithReadings / summary.activityCount) : '—', note: summary?.activityCount ? `${number(summary.activitiesWithReadings)} of ${number(summary.activityCount)} activities with readings` : '', Icon: Radio },
  ]

  return (
    <main className="cultivation-reports">
      <div className="report-container">
        <nav className="report-nav" aria-label="Workspace">
          <a href="#logbook"><ArrowLeft size={17} aria-hidden="true" /> Logbook</a>
          <span><FlaskConical size={18} aria-hidden="true" /> Cordyceps Lab</span>
        </nav>

        <header className="report-hero">
          <div>
            <h1>Cultivation reports</h1>
            <p>Review activity, harvest, and sensor records saved to the logbook.</p>
          </div>
          <div className="report-actions">
            <button className="report-button" type="button" disabled={loading || exporting} onClick={() => load(report?.page ?? page)}><RefreshCw size={17} aria-hidden="true" /> Refresh</button>
            <button className="report-button is-primary" type="button" disabled={!available || !report.total || exporting || hasUnappliedFilters} onClick={() => void download()}><Download size={17} aria-hidden="true" /> {exporting ? 'Exporting…' : 'Export CSV'}</button>
          </div>
        </header>
        {exportError && <p className="report-error" role="alert">{exportError}</p>}

        <section className="report-panel report-filters-panel" aria-labelledby="report-filters-heading">
          <div className="report-panel-heading">
            <h2 id="report-filters-heading"><SlidersHorizontal size={17} aria-hidden="true" /> Filters</h2>
            <p><CalendarDays size={15} aria-hidden="true" /> Activity dates in {timezone}</p>
          </div>
          <form className="report-filters" onSubmit={apply}>
            <label className="report-field report-filter-search">Search
              <span><Search size={17} aria-hidden="true" /><input type="search" value={draft.search} maxLength={120} placeholder="Operator, batch, vessel, or notes" onChange={(event) => setDraft({ ...draft, search: event.target.value })} /></span>
            </label>
            <div className="report-field">
              <label htmlFor="report-batch">Batch</label>
              <select id="report-batch" value={draft.batchId} onChange={(event) => setDraft({ ...draft, batchId: event.target.value })}>
                <option value="">All batches</option>
                {report?.batches.map((batch) => <option value={batch.id} key={batch.id}>{batch.batchCode}</option>)}
              </select>
            </div>
            <div className="report-field">
              <label htmlFor="report-process">Process</label>
              <select id="report-process" value={draft.process} onChange={(event) => setDraft({ ...draft, process: event.target.value })}>
                <option value="">All processes</option>
                {report?.processes.map((process) => <option value={process} key={process}>{process}</option>)}
              </select>
            </div>
            <label className="report-field">Start date<input type="date" value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
            <label className="report-field">End date<input type="date" value={draft.through} onChange={(event) => setDraft({ ...draft, through: event.target.value })} /></label>
            <div className="report-filter-actions">
              <button className="report-button" type="button" onClick={() => { setDraft(emptyFilters); setFilterError(''); load(1, emptyFilters) }}>Reset</button>
              <button className="report-button is-primary" type="submit">Apply</button>
            </div>
          </form>
          {filterError ? <p className="report-inline-error" role="alert">{filterError}</p> : hasUnappliedFilters && <p className="report-filter-note" role="status">Apply your changes to update the report and CSV.</p>}
        </section>

        <section className="report-metrics" aria-label="Filtered totals">
          {metrics.map(({ label, value, note, Icon }) => (
            <article className="report-metric" key={label}>
              <span className="report-metric-label"><Icon size={17} aria-hidden="true" /> {label}</span>
              <strong className="report-metric-value">{value}</strong>
              {note && <span className="report-metric-note">{note}</span>}
            </article>
          ))}
        </section>

        {summary && summary.processCounts.length > 1 ? (
          <section className="report-panel report-breakdown" aria-labelledby="report-breakdown-heading">
            <div className="report-panel-heading"><h2 id="report-breakdown-heading">Most logged processes</h2></div>
            {summary.processCounts.map(({ process, count }) => (
              <button type="button" className="report-breakdown-row" key={process} disabled={hasUnappliedFilters} aria-label={`Filter by ${process}, ${number(count)} activities`} onClick={() => {
                const nextFilters = { ...filters, process }
                setDraft(nextFilters)
                setFilterError('')
                load(1, nextFilters)
              }}>
                <span>{process}</span>
                <span className="report-bar-track" aria-hidden="true"><span className="report-bar-fill" style={{ width: `${count / summary.processCounts[0].count * 100}%` }} /></span>
                <strong>{number(count)}</strong>
              </button>
            ))}
          </section>
        ) : null}

        <section className="report-panel" aria-labelledby="report-records-heading" aria-busy={loading}>
          <div className="report-panel-heading">
            <h2 id="report-records-heading">Activity records</h2>
            {available && <p>{number(report.total)} matching {report.total === 1 ? 'activity' : 'activities'}</p>}
          </div>
          {loading && <p className="report-empty" role="status">Loading cultivation records…</p>}
          {error && <p className="report-error" role="alert">{error}</p>}
          {available && report.rows.length === 0 && <p className="report-empty">No saved activities match these filters.</p>}
          {available && report.rows.length > 0 && (
            <>
              <div className="report-table-scroll" tabIndex={0} role="region" aria-label="Cultivation activity table">
                <table className="report-table">
                  <thead><tr><th scope="col">Activity time</th><th scope="col">Process</th><th scope="col">Batch / vessel</th><th scope="col">Operator</th><th scope="col">Yield / affected jars</th><th scope="col">Details</th></tr></thead>
                  <tbody>{report.rows.map((row) => {
                    const date = new Date(row.activityDateTime)
                    const process = row.processType || row.type
                    const vessel = [row.jar?.jarCode, row.cultureFlaskLog?.flask.flaskCode].filter(Boolean).join(' · ')
                    const isExpanded = expanded === row.id
                    return (
                      <Fragment key={row.id}>
                        <tr>
                          <td><time dateTime={row.activityDateTime}><span className="report-cell-primary">{dateFormat.format(date)}</span><span className="report-cell-secondary">{timeFormat.format(date)}</span></time></td>
                          <td><span className="report-badge">{process}</span></td>
                          <td><span className="report-cell-primary">{row.batch?.batchCode || vessel || '—'}</span>{row.batch && vessel && <span className="report-cell-secondary">{vessel}</span>}</td>
                          <td>{row.operator || '—'}</td>
                          <td>
                            {row.dryYieldG !== null && <span className="report-cell-primary">{mass(row.dryYieldG)} dry</span>}
                            {row.freshYieldG !== null && <span className="report-cell-secondary">{mass(row.freshYieldG)} fresh</span>}
                            {row.affectedJarCount !== null && <span className="report-cell-primary">{number(row.affectedJarCount)} affected</span>}
                            {row.dryYieldG === null && row.freshYieldG === null && row.affectedJarCount === null && '—'}
                          </td>
                          <td><button type="button" className="report-detail-toggle" aria-label={`${isExpanded ? 'Hide' : 'View'} details for ${process} on ${dateFormat.format(date)} at ${timeFormat.format(date)}`} aria-expanded={isExpanded} aria-controls={isExpanded ? `details-${row.id}` : undefined} onClick={() => setExpanded(isExpanded ? null : row.id)}>{isExpanded ? 'Hide' : 'View'} <ChevronDown size={16} aria-hidden="true" /></button></td>
                        </tr>
                        {isExpanded && <tr><td colSpan={6}><RecordDetails row={row} /></td></tr>}
                      </Fragment>
                    )
                  })}</tbody>
                </table>
              </div>
              <div className="report-pagination">
                <p>Page {number(report.page)} of {number(totalPages)}</p>
                <div>
                  <button className="report-button" type="button" disabled={report.page <= 1} onClick={() => load(report.page - 1)}><ArrowLeft size={16} aria-hidden="true" /> Previous</button>
                  <button className="report-button" type="button" disabled={report.page >= totalPages} onClick={() => load(report.page + 1)}>Next <ArrowRight size={16} aria-hidden="true" /></button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  )
}
