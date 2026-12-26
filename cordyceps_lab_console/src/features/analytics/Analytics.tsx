import { ChartNoAxesColumn, Download, Printer, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { apiUrl } from '../../api'
import { useLab } from '../../app/context'
import { useDebounce, useQuery } from '../../app/hooks'
import BatchPicker from '../../components/BatchPicker'
import { Breakdown, Metrics } from './Breakdown'
import { periods, reportDates, type Period } from './dates'
import { History } from './History'
import { reportViews, type Report, type ReportView } from './report'
import './analytics.css'

const initial = {
  period: 'recent' as Period, from: '', through: '', batchId: '', process: '', q: '', page: 1, groupPage: 1,
}

function currentView(): ReportView {
  const key = location.hash.split('?')[0].split('/')[1]
  return Object.prototype.hasOwnProperty.call(reportViews, key) ? key as ReportView : 'overview'
}

export default function Analytics() {
  const { timezone } = useLab()
  const view = currentView()
  const [filters, setFilters] = useState<typeof initial>(() => {
    if (history.state?.report) return history.state.report
    const params = new URLSearchParams(location.hash.split('?')[1])
    const batchId = params.get('batchId') || ''
    const period = params.get('period') || ''
    return {
      ...initial, batchId, q: params.get('q') || '', from: params.get('from') || '', through: params.get('through') || '',
      period: Object.prototype.hasOwnProperty.call(periods, period) ? period as Period
        : batchId ? 'all' : view === 'production' ? 'month' : initial.period,
    }
  })
  const [weight, setWeight] = useState<'freshYieldG' | 'dryYieldG'>('dryYieldG')
  const [tick, setTick] = useState(0)
  const previousProcesses = useRef<string[]>([])
  const jump = useRef(false)
  const q = useDebounce(filters.q.trim())
  const change = (values: Partial<typeof initial>) => setFilters(current => ({
    ...current, page: 1, groupPage: 1, ...values,
  }))

  useEffect(() => {
    if (location.hash.startsWith('#analytics')) history.replaceState({ ...history.state, report: filters }, '')
  }, [filters])

  const query = new URLSearchParams({ view, timezone, compact: '1' })
  let invalid = ''
  try {
    const range = reportDates(filters.period, timezone, filters.from, filters.through)
    if (range.from && range.to) {
      query.set('from', range.from)
      query.set('to', range.to)
    }
  } catch (error) {
    invalid = error instanceof Error ? error.message : 'Choose a valid date range.'
  }
  if (filters.process) query.set('process', filters.process)
  if (filters.batchId) query.set('batchId', filters.batchId)
  if (q) query.set('q', q)
  const base = 'reports/cultivation?' + query
  const { data, error } = useQuery<Report>(invalid ? null : base + '&page=' + filters.page + '&groupPage=' + filters.groupPage, tick)
  const report = filters.q.trim() === q ? data : undefined
  useEffect(() => {
    if (report) {
      previousProcesses.current = report.processes
      if (jump.current) document.getElementById('report-history')?.scrollIntoView({ block: 'start' })
      jump.current = false
    }
  }, [report])

  const tabs = Object.entries(reportViews)
  const scope = new URLSearchParams({ period: filters.period })
  if (filters.q.trim()) scope.set('q', filters.q.trim())
  if (filters.batchId) scope.set('batchId', filters.batchId)
  if (filters.period === 'custom') {
    scope.set('from', filters.from)
    scope.set('through', filters.through)
  }
  return <div className="stack analytics">
    <nav className="tabs no-print" aria-label="Report type">
      {tabs.map(([key, label]) => <a aria-current={key === view ? 'page' : undefined}
        key={key} href={'#analytics/' + key + '?' + scope}>{label}</a>)}
    </nav>
    <div className="toolbar report-filters no-print">
      <label>Period<select value={filters.period} onChange={e => change({ period: e.target.value as Period })}>
        {Object.entries(periods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {filters.period === 'custom' && <>
        <label>From<input type="date" value={filters.from} onChange={e => change({ from: e.target.value })} /></label>
        <label>Through<input type="date" value={filters.through} onChange={e => change({ through: e.target.value })} /></label>
      </>}
      <BatchPicker value={filters.batchId} onChange={batchId => change({ batchId })} />
      <label>Activity<select value={filters.process} onChange={e => change({ process: e.target.value })}>
        <option value="">All activities</option>
        {[...new Set([filters.process, ...(data?.processes ?? previousProcesses.current)])].filter(Boolean)
          .map(process => <option key={process}>{process}</option>)}
      </select></label>
      <label>Search<input type="search" maxLength={120} placeholder="Operator, ID or notes" value={filters.q}
        onChange={e => change({ q: e.target.value })} /></label>
      <button className="icon" title="Refresh report" aria-label="Refresh report" onClick={() => setTick(t => t + 1)}><RefreshCw /></button>
    </div>
    {invalid || error ? <p role="alert">{invalid || error}</p>
      : !report ? <div className="skeleton" role="status">Calculating totals…</div>
      : !report.total ? <div className="empty panel">
        <ChartNoAxesColumn size={24}/><strong>No matching records</strong>
        <p>Try a different period or widen the filters for this report.</p>
        <button onClick={() => setFilters({ ...initial, period: 'all' })}>Show all dates and clear filters</button>
      </div> : <>
        <div className="between">
          <h2>{reportViews[view]}</h2>
          <div className="row report-downloads">
            <a className="button" download href={apiUrl(base + '&format=csv')}><Download />CSV</a>
            <a className="button" download href={apiUrl(base + '&format=export')}><Download />JSON</a>
            <a className="button" href={apiUrl(base + '&format=print')} rel="noopener" target="_blank"><Printer />Print / PDF</a>
          </div>
        </div>
        <Metrics summary={report.summary} view={view} />
        <Breakdown summary={report.summary} view={view} weight={weight} onWeight={setWeight}
          onBatch={batchId => change({ batchId })}
          onProcess={process => change({ process: process === filters.process ? '' : process })}
          onGroup={groupPage => setFilters({ ...filters, groupPage })} />
        <History report={report} view={view} onPage={page => {
          jump.current = true
          setFilters({ ...filters, page })
        }} />
      </>}
  </div>
}
