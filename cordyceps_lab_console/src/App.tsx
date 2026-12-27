import { CycleTimes, SavedCycleTimes, cycleTimes } from './CycleTimes'
import JsBarcode from 'jsbarcode'
import QRCode from 'qrcode'
import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Activity, AlertTriangle, ArrowRightLeft, Beaker, ChartNoAxesCombined, Check, ClipboardList, Download, Droplets, FlaskConical, Gauge, Layers3, Microscope, Printer, QrCode, RefreshCw, ScanLine, Settings, Snowflake, Sun, Syringe, Thermometer, Wind, Wrench, X, type LucideIcon } from 'lucide-react'
import F43Console from './F43Console'
import SensorSettings, { type SensorInput } from './SensorSettings'
import { apiUrl, readJson } from './api'
import { f43JarRecipe, f43RecipeDefaults, f43RecipeReference } from './f43Recipes'

type Batch = {
  id: string
  batchCode: string
  jarCount: number
  currentStage: string
  currentLocation?: string
  status: string
  qrToken: string
  barcodeValue: string
  jars?: Array<{ id: string; jarCode: string; qrToken: string; status: string; currentStage: string }>
}

type Activity = {
  id: string
  processType?: string
  type: string
  activityDateTime: string
  jarCount?: number | null
  batch?: Batch
  jar?: { jarCode: string } | null
  operator?: string | null
  notes?: string | null
  detailsJson?: string | null
  sensorSnapshots?: SensorSnapshot[]
  cultureFlaskLog?: { flask: { flaskCode: string } }
}
type SensorSnapshot = {
  capturedAt?: string
  roomLocation: string
  temperatureC: number | null
  temperatureStatus: string
  humidityRh: number | null
  humidityStatus: string
  co2Ppm: number | null
  co2Status: string
  lux: number | null
  luxStatus: string
}
type CultureFlask = {
  id: string
  flaskCode: string
  capacityMl: number
  strain: string
  sourceCulture?: string | null
  status: string
  preparedAt?: string | null
  notes?: string | null
  logs: Array<{ id: string; action: string; createdAt: string; activity: { activityDateTime: string; operator?: string | null; notes?: string | null; sensorSnapshots: SensorSnapshot[] } }>
}
type PendingActivity = {
  clientRequestId: string
  payload: Record<string, unknown>
}
type ScanPayload = { kind: 'batch'; record: Batch } | { kind: 'jar'; record: { id: string; jarCode: string; batch: Batch; currentStage: string; currentLocation?: string } }
type ActivityResult = { batchCode?: string | null }

class ActivityRequestError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message)
  }
}

async function postActivity(payload: Record<string, unknown>) {
  const response = await fetch(apiUrl('activities'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  try {
    return await readJson<ActivityResult>(response, 'Activity API')
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The activity could not be saved.'
    throw new ActivityRequestError(message, response.ok || response.status >= 500 || response.status === 429)
  }
}

const localNow = () => {
  const date = new Date()
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

const activityTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
const scanPath = (token: string) => `lab-scan?${new URLSearchParams({ t: token })}`
const formatDateTime = (value: string) => new Date(value).toLocaleString('en-IN')

const sensorValue = (value: number | null, status: string, unit: string) => value === null
  ? status === 'missing' ? 'not mapped' : 'unavailable'
  : `${value}${unit}`

const snapshotSummary = (snapshot: SensorSnapshot) => [
  `T ${sensorValue(snapshot.temperatureC, snapshot.temperatureStatus, '°C')}`,
  `RH ${sensorValue(snapshot.humidityRh, snapshot.humidityStatus, '%')}`,
  `CO2 ${sensorValue(snapshot.co2Ppm, snapshot.co2Status, ' ppm')}`,
  `Light ${sensorValue(snapshot.lux, snapshot.luxStatus, ' lx')}`,
].join(' · ')

const activityLabel = (activity: Activity) => {
  if (activity.processType !== 'Autoclave run') return activity.processType || activity.type
  try {
    const details = JSON.parse(activity.detailsJson || '{}') as { autoclaveCycleNumber?: number }
    return `Autoclave run · Cycle ${details.autoclaveCycleNumber ?? '?'}`
  } catch {
    return 'Autoclave run'
  }
}

const activityDetailEntries = (activity: Activity) => {
  try {
    const details: unknown = JSON.parse(activity.detailsJson || '{}')
    return details && typeof details === 'object' && !Array.isArray(details)
      ? Object.entries(details).filter(([, value]) => value != null && (typeof value !== 'string' || value.trim() !== ''))
      : []
  } catch {
    return []
  }
}

const displayDetailValue = (value: unknown) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
  ? String(value)
  : JSON.stringify(value)

const sensorMetrics: Array<{
  key: 'temperature' | 'humidity' | 'co2' | 'lux'
  label: string
  unit: string
  valueField: 'temperatureC' | 'humidityRh' | 'co2Ppm' | 'lux'
  statusField: 'temperatureStatus' | 'humidityStatus' | 'co2Status' | 'luxStatus'
  Icon: LucideIcon
}> = [
  { key: 'temperature', label: 'Temperature', unit: '°C', valueField: 'temperatureC', statusField: 'temperatureStatus', Icon: Thermometer },
  { key: 'humidity', label: 'Humidity', unit: '% RH', valueField: 'humidityRh', statusField: 'humidityStatus', Icon: Droplets },
  { key: 'co2', label: 'CO₂', unit: 'ppm', valueField: 'co2Ppm', statusField: 'co2Status', Icon: Wind },
  { key: 'lux', label: 'Light', unit: 'lx', valueField: 'lux', statusField: 'luxStatus', Icon: Sun },
]

const requestId = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

const pendingActivitiesKey = 'cordyceps.pendingActivities'
const settingsKey = 'cordyceps.labSettings'

type ActivityTab = {
  id: string
  label: string
  process?: string
  description: string
  Icon: LucideIcon
  animation: { y?: number[]; x?: number[]; rotate?: number[]; scale?: number[]; opacity?: number[] }
}

const activityTabs: ActivityTab[] = [
  { id: 'autoclave', label: 'Autoclave', process: 'Autoclave run', description: 'Each run is numbered automatically within its daily batch.', Icon: FlaskConical, animation: { rotate: [0, 12, -12, 0], scale: [1, 1.05, 1] } },
  { id: 'cooling', label: 'Cooling', process: 'Cooling observation', description: 'Record the batch after the autoclave load cools.', Icon: Snowflake, animation: { rotate: [0, 45, 90, 135, 180, 225, 270, 315, 360] } },
  { id: 'liquid-culture', label: 'Liquid culture', description: 'Record flask activity and review the inventory.', Icon: FlaskConical, animation: { y: [0, -5, 0], rotate: [0, 8, -8, 0] } },
  { id: 'inoculation', label: 'Inoculation', process: 'Inoculation', description: 'Record culture source and inoculation details.', Icon: Syringe, animation: { x: [0, 8, 0], y: [0, -3, 0] } },
  { id: 'incubation', label: 'Incubation', process: 'Incubation observation', description: 'Log growth checks and observations.', Icon: Microscope, animation: { scale: [1, 1.12, 1], opacity: [0.7, 1, 0.7] } },
  { id: 'transfer', label: 'Transfer', process: 'Dark-room to light-room transfer', description: 'Move jars to the light room when ready.', Icon: ArrowRightLeft, animation: { x: [0, 12, 0], rotate: [0, 4, 0] } },
  { id: 'harvest', label: 'Harvest', process: 'Harvest', description: 'Record fresh and dry yield.', Icon: Check, animation: { rotate: [0, -12, 12, 0], scale: [1, 1.08, 1] } },
  { id: 'contamination', label: 'Contamination', process: 'Contamination observation', description: 'Record the observation, affected jar count, and disposition.', Icon: AlertTriangle, animation: { x: [0, -5, 5, -5, 0], opacity: [1, 0.6, 1] } },
  { id: 'cleaning', label: 'Cleaning', process: 'Cleaning / sanitation', description: 'Record cleaning and sanitation work.', Icon: Check, animation: { rotate: [0, 90, 180, 270, 360] } },
  { id: 'maintenance', label: 'Maintenance', process: 'Equipment maintenance', description: 'Track equipment checks and service.', Icon: Wrench, animation: { rotate: [0, -18, 18, 0] } },
  { id: 'other', label: 'Other', process: 'Other / custom activity', description: 'Record a custom lab activity.', Icon: ClipboardList, animation: { y: [0, -4, 0], rotate: [0, -3, 3, 0] } },
]

type EntryField = [key: string, label: string, input?: 'decimal' | 'integer' | 'time']

const entryFields: Record<string, EntryField[]> = {
  'Autoclave run': [
    ['jarSize', 'Jar size / type'], ['cycle', 'Cycle / program'], ['equipmentId', 'Equipment ID'], ['startTime', 'Start time', 'time'],
    ['endTime', 'End time', 'time'], ['pressure', 'Pressure with unit'], ['temperature', 'Temperature with unit'], ['cycleOutcome', 'Cycle outcome'],
  ],
  'Fill jars with rice': [['materialLot', 'Rice lot / reference']],
  'Fill jars with nutritional broth': [['materialLot', 'Broth lot / reference']],
  'Cooling observation': [['observedTemperatureC', 'Observed temperature (°C)', 'decimal'], ['location', 'Cooling location'], ['condition', 'Jar condition']],
  Inoculation: [['cultureBatch', 'External culture or lot reference'], ['volumePerJar', 'Volume per jar (ml)', 'decimal'], ['method', 'Inoculation method']],
  'Incubation observation': [['location', 'Location'], ['growthObservation', 'Growth observation']],
  'Dark-room to light-room transfer': [['sourceLocation', 'From location'], ['destination', 'To location'], ['condition', 'Condition at transfer']],
  Harvest: [['freshYield', 'Fresh yield (g)', 'decimal'], ['dryYield', 'Dry yield (g)', 'decimal'], ['dryingMethod', 'Drying method'], ['quality', 'Quality observation']],
  'Contamination observation': [['affectedJarCount', 'Affected jars', 'integer'], ['contaminationType', 'Observed signs / suspected type'], ['disposition', 'Disposition or action taken']],
  'Cleaning / sanitation': [['location', 'Area / equipment'], ['workPerformed', 'Work performed'], ['material', 'Product used']],
  'Equipment maintenance': [['equipmentId', 'Equipment ID'], ['workPerformed', 'Service performed'], ['serviceOutcome', 'Outcome / follow-up']],
  'Other / custom activity': [['workPerformed', 'Activity'], ['location', 'Area / equipment']],
}

const batchProcesses = new Set(['Cooling observation', 'Inoculation', 'Incubation observation', 'Dark-room to light-room transfer', 'Harvest', 'Contamination observation'])

type AppSettings = {
  operatorName: string
  defaultJarCount: number
  riceRecipe: string
  riceAmountPerJarG: string
  nutritionRecipe: string
  nutritionVolumePerJarMl: string
  createJarLabels: boolean
  sensors: SensorInput[]
}

const defaultSettings: AppSettings = {
  operatorName: 'Ankit',
  defaultJarCount: 75,
  ...f43RecipeDefaults,
  createJarLabels: true,
  sensors: [],
}

const autoclaveDefaults = {
  jarSize: '400ml',
  cycle: '1',
  pressure: '15 psi',
  temperature: '121',
  cycleOutcome: 'good',
}

function initialDetails(process: string | null, dateTime: string): Record<string, string> {
  return process === 'Autoclave run' ? { ...autoclaveDefaults, ...cycleTimes(dateTime.slice(11, 16)) } : {}
}

function loadSettings(): AppSettings {
  try {
    const saved = JSON.parse(window.localStorage.getItem(settingsKey) || '{}') as Partial<AppSettings>
    return {
      ...defaultSettings,
      ...saved,
      operatorName: typeof saved.operatorName === 'string' && saved.operatorName.trim() ? saved.operatorName : defaultSettings.operatorName,
      defaultJarCount: Number.isInteger(saved.defaultJarCount) ? Math.min(75, Math.max(1, saved.defaultJarCount!)) : defaultSettings.defaultJarCount,
      riceRecipe: typeof saved.riceRecipe === 'string' ? saved.riceRecipe : typeof (saved as Record<string, unknown>).ricePreparation === 'string' ? String((saved as Record<string, unknown>).ricePreparation) : defaultSettings.riceRecipe,
      nutritionRecipe: typeof saved.nutritionRecipe === 'string' ? saved.nutritionRecipe : typeof (saved as Record<string, unknown>).nutritionPreparation === 'string' ? String((saved as Record<string, unknown>).nutritionPreparation) : defaultSettings.nutritionRecipe,
      sensors: Array.isArray(saved.sensors) ? saved.sensors.filter((sensor): sensor is SensorInput => Boolean(sensor && typeof sensor.roomLocation === 'string' && typeof sensor.entityId === 'string' && ['temperature', 'humidity', 'co2', 'lux'].includes(sensor.metric))) : [],
    }
  } catch {
    return defaultSettings
  }
}

function LogActions({ activity, onSaved }: { activity: Activity; onSaved: () => Promise<void> }) {
  const [mode, setMode] = useState<'edit' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const process = activity.processType || activity.type
  const run = process === 'Autoclave run'
  const values = Object.fromEntries(activityDetailEntries(activity))
  const fields: EntryField[] = process.startsWith('Liquid culture ')
    ? [['strain', 'Strain'], ['sourceCulture', 'Source culture']]
    : [...(entryFields[process] ?? [])]
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'string' && !fields.some(([name]) => key === name) && key !== 'autoclaveCycleNumber') {
      fields.push([key, key.replace(/([A-Z])/g, ' $1')])
    }
  }

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const details = Object.fromEntries(fields.flatMap(([key]) => {
      const value = form.get('detail-' + key)
      return value !== null && value !== String(values[key] ?? '') ? [[key, value]] : []
    }))
    setBusy(true)
    setError('')
    try {
      const response = await fetch(apiUrl('activities/' + encodeURIComponent(activity.id)), {
        method: mode === 'edit' ? 'PATCH' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: mode === 'edit' ? JSON.stringify({
          operator: form.get('operator'), notes: form.get('notes'), details,
          jarCount: run && form.get('jarCount') ? Number(form.get('jarCount')) : undefined,
        }) : undefined,
      })
      await readJson(response, 'Activity API')
      await onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update history.')
    } finally {
      setBusy(false)
    }
  }
  if (!mode) return <div className="flex gap-3">
    <button type="button" className="rounded-lg border px-4 py-2 font-semibold" onClick={() => setMode('edit')}>Edit</button>
    <button type="button" className="rounded-lg px-4 py-2 font-semibold text-red-500" onClick={() => setMode('delete')}>Delete</button>
  </div>

  return <form onSubmit={submit} className="space-y-3 border-t pt-3">
    <h3 className="font-semibold">{mode === 'edit' ? 'Edit' : 'Delete'} {activityLabel(activity)} · {formatDateTime(activity.activityDateTime)}</h3>
    {mode === 'edit' ? <div className="grid gap-3 sm:grid-cols-2">
      <label className="field">Operator<input name="operator" maxLength={120} defaultValue={activity.operator ?? ''} /></label>
      {run && <label className="field">Jars in this load<input name="jarCount" type="number" min="1" max="75" required defaultValue={activity.jarCount ?? ''} /></label>}
      {fields.map(([key, label, kind]) => key === 'endTime' ? null : key === 'startTime' ?
        <SavedCycleTimes key={key} startTime={String(values.startTime ?? '')} endTime={String(values.endTime ?? '')} /> :
        <label key={key} className="field">{label}
        <input name={'detail-' + key} defaultValue={String(values[key] ?? '')}
          type={kind === 'time' ? 'time' : kind ? 'number' : 'text'} step={kind === 'decimal' ? 'any' : undefined} />
      </label>)}
      <label className="field sm:col-span-2">Notes<textarea name="notes" rows={3} maxLength={5000} defaultValue={activity.notes ?? ''} /></label>
      {run && <p className="sm:col-span-2">Reducing the count removes the highest-numbered labels for this run.</p>}
    </div> : <p>This permanently removes this entry and its attached readings and photos. {run && `It also removes this load of ${activity.jarCount} jars and invalidates its QR labels. `}This cannot be undone.</p>}
    {error && <p role="alert" className="text-red-500">{error}</p>}
    <div className="flex flex-wrap justify-end gap-3">
      <button type="button" disabled={busy} onClick={() => { setMode(null); setError('') }}>Cancel</button>
      <button type="submit" disabled={busy} className={`rounded-lg px-4 py-2 font-semibold text-white ${mode === 'edit' ? 'bg-emerald-700' : 'bg-red-700'}`}>
        {busy ? 'Updating…' : mode === 'edit' ? 'Save changes' : 'Delete permanently'}
      </button>
    </div>
  </form>
}

function App() {
  const query = new URLSearchParams(window.location.search)
  const [batches, setBatches] = useState<Batch[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [processHistory, setProcessHistory] = useState<{ process: string; rows: Activity[]; error?: string } | null>(null)
  const [cultureFlasks, setCultureFlasks] = useState<CultureFlask[]>([])
  const [activeTab, setActiveTab] = useState(() => activityTabs.find((tab) => tab.process === query.get('process'))?.id ?? 'overview')
  const [appMode, setAppMode] = useState<'logbook' | 'f43'>('logbook')
  const [selectedProcess, setSelectedProcess] = useState(() => {
    const process = query.get('process')
    return process && Object.prototype.hasOwnProperty.call(entryFields, process) ? process : null
  })
  const [activityDateTime, setActivityDateTime] = useState(localNow)
  const [activityOperator, setActivityOperator] = useState<string | null>(null)
  const [settings, setSettings] = useState<AppSettings>(loadSettings)
  const defaultOperator = settings.operatorName.trim() || defaultSettings.operatorName
  const [plannerTarget, setPlannerTarget] = useState(() => String(settings.defaultJarCount))
  const [plannerOverage, setPlannerOverage] = useState('0')
  const [dataStatus, setDataStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [dataError, setDataError] = useState('')
  const [showConfig, setShowConfig] = useState(false)
  const [notes, setNotes] = useState('')
  const [jarCount, setJarCount] = useState(() => selectedProcess === 'Autoclave run' ? String(settings.defaultJarCount) : '')
  const [details, setDetails] = useState(() => initialDetails(selectedProcess, activityDateTime))
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [labelBatch, setLabelBatch] = useState<Batch | null>(null)
  const [scanPayload, setScanPayload] = useState<ScanPayload | null>(null)
  const [scanError, setScanError] = useState('')
  const [entryBatchId, setEntryBatchId] = useState(query.get('batchId') ?? '')
  const [scannedJar, setScannedJar] = useState(() => {
    const id = query.get('jarId')
    const code = query.get('jarCode')
    return id && code && query.has('batchId') ? { id, code } : null
  })
  const [inoculationFlaskId, setInoculationFlaskId] = useState('')
  const [clientRequestId, setClientRequestId] = useState(requestId)
  const [cultureFlaskId, setCultureFlaskId] = useState('')
  const [cultureFlaskAction, setCultureFlaskAction] = useState('Liquid culture preparation')
  const [cultureFlaskStrain, setCultureFlaskStrain] = useState('Cordyceps militaris')
  const [cultureFlaskSource, setCultureFlaskSource] = useState('')
  const [cultureFlaskNotes, setCultureFlaskNotes] = useState('')
  const [flaskDateTime, setFlaskDateTime] = useState(localNow)
  const [flaskOperator, setFlaskOperator] = useState<string | null>(null)
  const [expandedActivityId, setExpandedActivityId] = useState<string | null>(null)
  const replaying = useRef(false)
  const qrRef = useRef<HTMLImageElement>(null)
  const barcodeRef = useRef<SVGSVGElement>(null)
  const currentTab = activityTabs.find((tab) => tab.id === activeTab)

  useEffect(() => {
    try {
      window.localStorage.setItem(settingsKey, JSON.stringify(settings))
    } catch {
      setFeedback({ kind: 'error', text: 'Settings could not be saved in this browser.' })
    }
  }, [settings])

  const refresh = async () => {
    setDataStatus('loading')
    setDataError('')
    try {
      const [batchResponse, activityResponse, flaskResponse] = await Promise.all([fetch(apiUrl('batches')), fetch(apiUrl('activities')), fetch(apiUrl('culture-flasks'))])
      const [batchData, activityData, flaskData] = await Promise.all([
        readJson<Batch[]>(batchResponse, 'Batches API'),
        readJson<Activity[]>(activityResponse, 'Activities API'),
        readJson<CultureFlask[]>(flaskResponse, 'Culture flasks API'),
      ])
      setBatches(batchData)
      setActivities(activityData)
      setCultureFlasks(flaskData)
      setDataStatus('ready')
    } catch (error) {
      setDataStatus('error')
      setDataError(error instanceof Error ? error.message : 'The API records could not be loaded.')
      throw error
    }
  }

  const replayPendingActivities = async () => {
    if (replaying.current) return
    replaying.current = true
    try {
      const pending = JSON.parse(localStorage.getItem(pendingActivitiesKey) || '[]') as PendingActivity[]
      const saved = new Set<string>()
      for (const item of pending) {
        try {
          await postActivity(item.payload)
          saved.add(item.clientRequestId)
        } catch {
          // Keep existing queued entries available for retry.
        }
      }
      if (!saved.size) return
      const latest = JSON.parse(localStorage.getItem(pendingActivitiesKey) || '[]') as PendingActivity[]
      localStorage.setItem(pendingActivitiesKey, JSON.stringify(latest.filter((item) => !saved.has(item.clientRequestId))))
      await refresh()
    } finally {
      replaying.current = false
    }
  }

  useEffect(() => {
    refresh().then(replayPendingActivities).catch((error: Error) => setFeedback({ kind: 'error', text: error.message }))
  }, [])

  const historyProcess = currentTab?.id === 'liquid-culture' ? 'liquid-culture' : currentTab?.process
  const [visible, setVisible] = useState(8)
  const [older, setOlder] = useState<Activity[]>([])
  const [moreError, setMoreError] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)
  const historyRequest = useRef<AbortController | null>(null)
  useEffect(() => {
    historyRequest.current?.abort()
    setLoadingMore(false)
    setMoreError('')
    setOlder([])
    setVisible(8)
    setExpandedActivityId(null)
    const process = historyProcess
    if (!process) return
    const request = new AbortController()
    setProcessHistory(null)
    fetch(`${apiUrl('activities')}?${new URLSearchParams({ process })}`, { signal: request.signal })
      .then((response) => readJson<Activity[]>(response, 'Activity history'))
      .then((rows) => { if (!request.signal.aborted) setProcessHistory({ process, rows }) })
      .catch((error: Error) => { if (!request.signal.aborted) setProcessHistory({ process, rows: [], error: error.message }) })
    return () => request.abort()
  }, [historyProcess, activities])

  useEffect(() => {
    const selectedFlask = cultureFlasks.find((flask) => flask.id === cultureFlaskId)
    if (!selectedFlask) return
    setCultureFlaskStrain(selectedFlask.strain)
    setCultureFlaskSource(selectedFlask.sourceCulture || '')
  }, [cultureFlaskId, cultureFlasks])

  useEffect(() => {
    if (!labelBatch || !qrRef.current || !barcodeRef.current) return
    QRCode.toDataURL(new URL(scanPath(labelBatch.qrToken), window.location.href).href, { margin: 1, width: 220 })
      .then((url) => { if (qrRef.current) qrRef.current.src = url })
    JsBarcode(barcodeRef.current, labelBatch.barcodeValue, { format: 'CODE128', displayValue: true, height: 52, margin: 4 })
  }, [labelBatch])

  useEffect(() => {
    if (!window.location.pathname.endsWith('/lab-scan')) return
    const token = new URLSearchParams(window.location.search).get('t')
    if (!token) { setScanError('Label not found.'); return }
    fetch(`${apiUrl('lab-scan')}?t=${encodeURIComponent(token)}`)
      .then(async (response) => {
        setScanPayload(await readJson<ScanPayload>(response, 'Lab scan API'))
      })
      .catch((error: Error) => setScanError(error.message))
  }, [])

  const openActivity = (process: string, plannedJarCount?: number, preferredBatchId?: string) => {
    const matchingTab = activityTabs.find((tab) => tab.process === process)
    if (matchingTab) setActiveTab(matchingTab.id)
    setSelectedProcess(process)
    const now = localNow()
    setActivityDateTime(now)
    setActivityOperator(null)
    setNotes('')
    setEntryBatchId(preferredBatchId ?? '')
    setScannedJar(null)
    setInoculationFlaskId('')
    setJarCount(process === 'Autoclave run' ? String(plannedJarCount ?? settings.defaultJarCount) : '')
    setDetails(initialDetails(process, now))
    setClientRequestId(requestId())
    setFeedback(null)
  }

  const recordSaveFailure = (error: unknown, id: string, payload: Record<string, unknown>) => {
    const message = error instanceof Error ? error.message : 'The activity could not be saved.'
    if (error instanceof ActivityRequestError && !error.retryable) {
      setFeedback({ kind: 'error', text: message })
      return false
    }
    try {
      const pending = JSON.parse(localStorage.getItem(pendingActivitiesKey) || '[]') as PendingActivity[]
      localStorage.setItem(pendingActivitiesKey, JSON.stringify([...pending.filter((item) => item.clientRequestId !== id), { clientRequestId: id, payload }]))
      setFeedback({ kind: 'error', text: 'The API is unavailable. This entry is queued in this browser. Use Refresh to retry.' })
      return true
    } catch {
      setFeedback({ kind: 'error', text: 'The entry could not be saved or queued. Keep this form open and retry.' })
      return false
    }
  }

  const configuredSensors = () => settings.sensors
    .filter((sensor) => sensor.entityId.trim())
    .map((sensor) => ({ ...sensor, entityId: sensor.entityId.trim() }))

  const saveActivity = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedProcess) return
    const operator = (activityOperator ?? defaultOperator).trim()
    const occurredAt = new Date(activityDateTime)
    if (!operator || Number.isNaN(occurredAt.getTime())) {
      setFeedback({ kind: 'error', text: 'Enter the operator and a valid activity date and time.' })
      return
    }
    if (batchProcesses.has(selectedProcess) && !entryBatchId) {
      setFeedback({ kind: 'error', text: 'Select the batch for this activity.' })
      return
    }
    setSaving(true)
    setFeedback(null)
    const requestDetails = Object.fromEntries(Object.entries({
      ...details,
      ...(selectedProcess === 'Autoclave run' || selectedProcess === 'Fill jars with rice' ? {
        riceRecipe: settings.riceRecipe,
        riceAmountPerJarG: settings.riceAmountPerJarG,
      } : {}),
      ...(selectedProcess === 'Autoclave run' || selectedProcess === 'Fill jars with nutritional broth' ? {
        nutritionRecipe: settings.nutritionRecipe,
        nutritionVolumePerJarMl: settings.nutritionVolumePerJarMl,
      } : {}),
    }).filter(([, value]) => value.trim()))
    const requestPayload = {
      processType: selectedProcess,
      activityDateTime: occurredAt.toISOString(),
      activityTimeZone,
      operator,
      notes,
      jarCount: selectedProcess === 'Autoclave run' ? Number(jarCount) : undefined,
      detailsJson: requestDetails,
      createJarLabels: selectedProcess === 'Autoclave run' ? settings.createJarLabels : undefined,
      batchId: entryBatchId || undefined,
      jarIds: scannedJar ? [scannedJar.id] : undefined,
      cultureFlaskId: selectedProcess === 'Inoculation' && inoculationFlaskId ? inoculationFlaskId : undefined,
      sensorInputs: configuredSensors(),
      clientRequestId,
    }
    try {
      const result = await postActivity(requestPayload)
      setSelectedProcess(null)
      setFeedback({ kind: 'success', text: result.batchCode ? `Activity saved for ${result.batchCode}.` : 'Activity saved.' })
      await refresh().catch(() => undefined)
    } catch (error) {
      if (recordSaveFailure(error, clientRequestId, requestPayload)) setSelectedProcess(null)
    } finally {
      setSaving(false)
    }
  }

  const printLabel = () => {
    const image = qrRef.current
    if (image && !image.complete) {
      image.addEventListener('load', () => window.print(), { once: true })
      return
    }
    window.print()
  }

  const saveCultureFlaskActivity = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const operator = (flaskOperator ?? defaultOperator).trim()
    const occurredAt = new Date(flaskDateTime)
    if (!operator || Number.isNaN(occurredAt.getTime())) {
      setFeedback({ kind: 'error', text: 'Enter the operator and a valid activity date and time.' })
      return
    }
    if (!cultureFlaskId) {
      setFeedback({ kind: 'error', text: 'Select a liquid culture flask first.' })
      return
    }
    const id = requestId()
    const payload = {
      processType: cultureFlaskAction,
      activityDateTime: occurredAt.toISOString(),
      activityTimeZone,
      operator,
      cultureFlaskId,
      detailsJson: { strain: cultureFlaskStrain, sourceCulture: cultureFlaskSource },
      notes: cultureFlaskNotes,
      sensorInputs: configuredSensors(),
      clientRequestId: id,
    }
    setSaving(true)
    setFeedback(null)
    try {
      await postActivity(payload)
      setCultureFlaskNotes('')
      setFlaskDateTime(localNow())
      setFeedback({ kind: 'success', text: `${cultureFlaskAction} logged for ${cultureFlasks.find((flask) => flask.id === cultureFlaskId)?.flaskCode}.` })
      await refresh().catch(() => undefined)
    } catch (error) {
      if (recordSaveFailure(error, id, payload)) {
        setCultureFlaskNotes('')
        setFlaskDateTime(localNow())
      }
    } finally {
      setSaving(false)
    }
  }

  const setDetail = (key: string, value: string) => setDetails((current) => ({ ...current, [key]: value }))
  const recentActivities = [...activities].sort((a, b) => new Date(b.activityDateTime).getTime() - new Date(a.activityDateTime).getTime())
  const activeBatches = batches.filter((batch) => batch.status.toLowerCase() === 'active')
  const jarsAvailable = batches.every((batch) => Array.isArray(batch.jars))
  const activeJarCount = batches.reduce((total, batch) => total + (batch.jars?.filter((jar) => jar.status?.toLowerCase() === 'active').length ?? 0), 0)
  const queryBatch = query.get('batchId') ? batches.find((batch) => batch.id === query.get('batchId')) : undefined
  const focusBatch = queryBatch ?? activeBatches[0] ?? batches[0]
  const focusedActivities = focusBatch ? recentActivities.filter((activity) => activity.batch?.id === focusBatch.id) : recentActivities
  const checkpointEvents = (processes: string[]) => focusedActivities.filter((activity) => processes.includes(activity.processType || activity.type))
  const flaskLogCount = cultureFlasks.reduce((total, flask) => total + flask.logs.length, 0)
  const latestSnapshot = recentActivities
    .flatMap((activity) => (activity.sensorSnapshots ?? []).filter((snapshot) => sensorMetrics.some(({ statusField, valueField }) =>
      snapshot[valueField] != null || (snapshot[statusField] && snapshot[statusField] !== 'missing'),
    )).map((snapshot) => ({
      activity,
      snapshot,
      capturedAt: snapshot.capturedAt || activity.activityDateTime,
    })))
    .sort((a, b) => new Date(b.capturedAt).getTime() - new Date(a.capturedAt).getTime())[0]
  const plannerTargetValue = Number(plannerTarget)
  const plannerOverageValue = Number(plannerOverage)
  const plannerInputsValid = plannerTarget.trim() !== '' && Number.isInteger(plannerTargetValue) && plannerTargetValue >= 1 && plannerTargetValue <= 75
    && plannerOverage.trim() !== '' && Number.isInteger(plannerOverageValue) && plannerOverageValue >= 0 && plannerOverageValue <= 100
  const plannedJars = plannerInputsValid ? Math.ceil(plannerTargetValue * (1 + plannerOverageValue / 100)) : 0
  const plannerWithinLoadLimit = plannerInputsValid && plannedJars <= 75
  type CheckpointCard = {
    id: string
    title: string
    description: string
    evidence: string
    Icon: LucideIcon
    onClick: () => void
    secondary?: () => void
  }
  const checkpointCards: CheckpointCard[] = [
    {
      id: 'culture',
      title: 'Culture records',
      description: 'Flask inventory and history',
      evidence: dataStatus === 'ready' ? `${flaskLogCount} saved flask entries` : 'Records unavailable',
      Icon: FlaskConical,
      onClick: () => { setSelectedProcess(null); setActiveTab('liquid-culture') },
    },
    ...[
      { id: 'autoclave', title: 'Autoclave', processes: ['Autoclave run'], Icon: FlaskConical, process: 'Autoclave run' },
      { id: 'inoculation', title: 'Inoculation', processes: ['Inoculation'], Icon: Syringe, process: 'Inoculation' },
      { id: 'incubation', title: 'Incubation + transfer', processes: ['Incubation observation', 'Dark-room to light-room transfer'], Icon: ArrowRightLeft, process: 'Incubation observation' },
      { id: 'harvest', title: 'Harvest', processes: ['Harvest'], Icon: Check, process: 'Harvest' },
    ].map((step): CheckpointCard => {
      const events = checkpointEvents(step.processes)
      const lastEvent = events[0]
      const evidence = dataStatus !== 'ready'
        ? 'API records not loaded'
        : lastEvent
          ? `${activityLabel(lastEvent)} · ${new Date(lastEvent.activityDateTime).toLocaleDateString('en-IN')}`
          : 'No matching recent entry'
      return {
        id: step.id,
        title: step.title,
        description: 'Latest matching activity',
        evidence,
        Icon: step.Icon,
        onClick: () => openActivity(step.process, undefined, step.id === 'autoclave' ? undefined : focusBatch?.id),
        secondary: step.id === 'incubation' ? () => openActivity('Dark-room to light-room transfer', undefined, focusBatch?.id) : undefined,
      }
    }),
  ]
  const showOverview = !currentTab
  const selectedCultureFlask = cultureFlasks.find((flask) => flask.id === cultureFlaskId)
  const tabHistory = processHistory?.process === historyProcess ? processHistory : null
  const history = [...(showOverview ? recentActivities : tabHistory?.rows ?? []), ...older]
  const showMore = async () => {
    if (visible >= history.length) {
      const request = new AbortController()
      historyRequest.current = request
      setLoadingMore(true)
      setMoreError('')
      try {
        const query = new URLSearchParams({ after: history[history.length - 1].id, process: historyProcess ?? '' })
        const page = await readJson<Activity[]>(await fetch(apiUrl('activities?' + query), { signal: request.signal }), 'History')
        if (request.signal.aborted) return
        setOlder(rows => [...rows, ...page])
        if (!page.length) { setVisible(history.length + 1); return }
      } catch (error) {
        if (!request.signal.aborted) setMoreError(error instanceof Error ? error.message : 'Could not load older logs.')
        return
      } finally {
        if (!request.signal.aborted) setLoadingMore(false)
      }
    }
    setVisible(visible >= history.length ? visible + 8 : Math.min(visible + 8, history.length))
  }
  const historyLoading = showOverview ? dataStatus === 'loading' : !tabHistory
  const historyError = showOverview ? dataError : tabHistory?.error
  const selectedEntryBatch = batches.find((batch) => batch.id === entryBatchId)

  if (window.location.pathname.endsWith('/lab-scan')) {
    const batch = scanPayload?.kind === 'jar' ? scanPayload.record.batch : scanPayload?.record
    const scanActivities = activityTabs.filter((tab) => tab.process && batchProcesses.has(tab.process))
    return (
      <div className="light-lab min-h-screen bg-[#f6f8f4] p-5 text-slate-900">
        <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs uppercase tracking-[0.25em] text-emerald-700">Cordyceps Lab</p>
          {scanError ? (
            <div role="alert"><h1 className="mt-5 text-3xl font-semibold text-slate-900">Label lookup failed</h1><p className="mt-3 text-slate-600">{scanError}</p></div>
          ) : scanPayload && batch ? (
            <>
              <h1 className="mt-5 text-3xl font-semibold text-slate-900">{scanPayload.kind === 'jar' ? scanPayload.record.jarCode : batch.batchCode}</h1>
              <p className="mt-2 text-slate-600">{scanPayload.record.currentStage} · {scanPayload.record.currentLocation || 'Location not recorded'}</p>
              {scanPayload.kind === 'jar' && <p className="mt-1 text-sm text-slate-600">Batch {batch.batchCode}</p>}
              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                {scanActivities.map((tab) => {
                  const params = new URLSearchParams({ batchId: batch.id, process: tab.process! })
                  if (scanPayload.kind === 'jar') {
                    params.set('jarId', scanPayload.record.id)
                    params.set('jarCode', scanPayload.record.jarCode)
                  }
                  return <a key={tab.id} href={`./?${params}`} className="grid min-h-14 place-items-center rounded-lg border border-slate-300 font-medium text-slate-800 hover:bg-slate-50">{tab.label}</a>
                })}
              </div>
              {scanPayload.kind === 'batch' && Boolean(batch.jars?.length) && (
                <details className="mt-6 rounded-lg border border-slate-200 p-4">
                  <summary className="cursor-pointer font-semibold text-slate-900">Registered jars ({batch.jars?.length})</summary>
                  <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto">
                    {batch.jars?.map((jar) => (
                      <li key={jar.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <a href={scanPath(jar.qrToken)} className="font-medium text-emerald-700 underline">{jar.jarCode}</a>
                        <span className="text-slate-600">{jar.currentStage} · {jar.status}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          ) : <p className="mt-6 text-slate-600">Looking up label…</p>}
        </div>
      </div>
    )
  }

  if (appMode === 'f43') {
    return <F43Console
      operatorName={defaultOperator}
      defaultJarCount={settings.defaultJarCount}
      defaultTempPsi={`${autoclaveDefaults.temperature} °C / ${autoclaveDefaults.pressure}`}
      onReturnToLogbook={() => setAppMode('logbook')} />
  }

  if (showConfig) {
    return (
      <div className="light-lab min-h-screen bg-[#f6f8f4] p-4 text-slate-900 sm:p-6">
        <section className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <div className="mb-6 flex items-center justify-between gap-4">
            <div><p className="text-xs uppercase tracking-[0.3em] text-cyan-400">Cordyceps Lab</p><h1 className="mt-2 text-2xl font-semibold text-slate-900">Config</h1></div>
            <div className="flex items-center gap-2">
              <button onClick={() => { setShowConfig(false); setAppMode('f43') }} className="min-h-11 rounded-lg bg-emerald-700 px-4 font-semibold text-white">F43 Lab Console</button>
              <button onClick={() => setShowConfig(false)} aria-label="Back to logbook" title="Back to logbook" className="rounded-lg border border-slate-700 p-3 text-slate-200"><X /></button>
            </div>
          </div>
          {feedback && <p className={`mb-5 rounded-lg border px-4 py-3 ${feedback.kind === 'success' ? 'border-emerald-400/40 text-emerald-200' : 'border-rose-400/40 text-rose-200'}`}>{feedback.text}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="field sm:col-span-2">Operator name<input autoComplete="name" value={settings.operatorName} onChange={(event) => setSettings((current) => ({ ...current, operatorName: event.target.value }))} placeholder="Set your name once" /></label>
            <label className="field">Default autoclave load<input type="number" min="1" max="75" value={settings.defaultJarCount} onChange={(event) => setSettings((current) => ({ ...current, defaultJarCount: Math.min(75, Math.max(1, Number(event.target.value) || 1)) }))} /></label>
            <label className="field">Create jar labels<input type="checkbox" checked={settings.createJarLabels} onChange={(event) => setSettings((current) => ({ ...current, createJarLabels: event.target.checked }))} className="h-5 w-5 accent-cyan-400" /></label>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 sm:col-span-2">
              <h2 className="font-semibold text-slate-900">Recipe defaults</h2>
              <button
                type="button"
                onClick={() => setSettings((current) => ({ ...current, ...f43RecipeDefaults }))}
                className="min-h-10 rounded-lg border border-emerald-700 px-3 text-sm font-medium text-emerald-800"
              >
                Use {f43RecipeReference} recipe
              </button>
            </div>
            <label className="field sm:col-span-2">Rice recipe<input value={settings.riceRecipe} onChange={(event) => setSettings((current) => ({ ...current, riceRecipe: event.target.value }))} placeholder="Set recipe in Config" /></label>
            <label className="field sm:col-span-2">Dry rice per jar (g)<input type="number" min="0" step="any" value={settings.riceAmountPerJarG} onChange={(event) => setSettings((current) => ({ ...current, riceAmountPerJarG: event.target.value }))} placeholder="Set amount in Config" /></label>
            <label className="field sm:col-span-2">Nutrition recipe<textarea rows={3} value={settings.nutritionRecipe} onChange={(event) => setSettings((current) => ({ ...current, nutritionRecipe: event.target.value }))} placeholder="Set recipe in Config" /></label>
            <label className="field sm:col-span-2">Nutrition per jar (ml)<input type="number" min="0" step="any" value={settings.nutritionVolumePerJarMl} onChange={(event) => setSettings((current) => ({ ...current, nutritionVolumePerJarMl: event.target.value }))} placeholder="Set amount in Config" /></label>
          </div>
          <SensorSettings sensors={settings.sensors} setSensors={(update) => setSettings((current) => ({
            ...current,
            sensors: update(current.sensors),
          }))} />
          <section className="mt-6 border-t border-slate-200 pt-5" aria-labelledby="data-export-heading">
            <h2 id="data-export-heading" className="font-semibold text-slate-900">Data export</h2>
            <p className="mt-1 text-sm text-slate-600">Download every server-side lab record or all activity rows for spreadsheet use.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a href={apiUrl('/export/data')} download className="flex min-h-11 items-center gap-2 rounded-lg border border-emerald-700 bg-emerald-50 px-3 text-sm font-semibold text-emerald-800 hover:bg-emerald-100">
                <Download className="h-4 w-4" aria-hidden="true" /> Download complete JSON
              </a>
              <a href={apiUrl('/export/activities.csv')} download className="flex min-h-11 items-center gap-2 rounded-lg border border-cyan-700 bg-cyan-50 px-3 text-sm font-semibold text-cyan-800 hover:bg-cyan-100">
                <Download className="h-4 w-4" aria-hidden="true" /> Download all activities CSV
              </a>
            </div>
          </section>
          <p className="mt-5 text-sm text-slate-600">Defaults are stored in this browser. New entries default to the browser’s local time and can be edited before saving. HA add-on sensor reads use its Supervisor token.</p>
        </section>
      </div>
    )
  }

  return (
    <div className="logbook-mode light-lab min-h-screen bg-[#f6f8f4] text-slate-900">
      <div className="mx-auto max-w-7xl p-4 sm:p-6">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
          <div><p className="text-xs uppercase tracking-[0.25em] text-emerald-700">Cordyceps Lab</p><h1 className="mt-2 text-2xl font-semibold text-slate-900">Cultivation logbook</h1></div>
          <div className="flex flex-wrap items-center gap-2">
            <a href="#reports" className="flex min-h-12 items-center gap-2 rounded-lg border border-amber-400/50 bg-amber-400/10 px-4 font-semibold text-amber-200 hover:bg-amber-400/20"><ChartNoAxesCombined className="h-5 w-5" aria-hidden="true" /> Reports</a>
            <button onClick={() => setAppMode('f43')} className="flex min-h-12 items-center gap-2 rounded-lg border border-amber-500/50 bg-amber-50 px-4 font-semibold text-amber-900 hover:bg-amber-100"><FlaskConical className="h-5 w-5" /> F43 Lab Console</button><button onClick={() => { void refresh().then(replayPendingActivities).catch(() => undefined) }} disabled={dataStatus === 'loading'} aria-label="Refresh API records" title="Refresh API records" className="flex min-h-12 items-center gap-2 rounded-lg border border-slate-300 px-4 text-slate-700 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${dataStatus === 'loading' ? 'animate-spin' : ''}`} /> Refresh</button><button onClick={() => setShowConfig(true)} aria-label="Config" title="Config" className="flex min-h-12 items-center gap-2 rounded-lg border border-slate-300 px-4 text-slate-700"><Settings className="h-5 w-5" /> Config</button></div>
        </header>

        <nav aria-label="Cultivation process" role="tablist" className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          <button id="tab-overview" role="tab" aria-selected={showOverview} aria-controls="panel-overview" onClick={() => { setSelectedProcess(null); setActiveTab('overview') }} className={`flex min-h-28 flex-col items-start justify-between rounded-xl border p-4 text-left transition-colors ${showOverview ? 'border-emerald-700 bg-emerald-700 text-white shadow-sm' : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-500 hover:bg-emerald-50'}`}>
            <Activity className={`h-5 w-5 ${showOverview ? 'text-white' : 'text-emerald-700'}`} /><span className="font-medium">Lab console</span>
          </button>
          {activityTabs.map((tab) => <button key={tab.id} id={`tab-${tab.id}`} role="tab" aria-selected={activeTab === tab.id} aria-controls={`panel-${tab.id}`} onClick={() => setActiveTab(tab.id)} className={`flex min-h-28 flex-col items-start justify-between rounded-xl border p-4 text-left transition-colors ${activeTab === tab.id ? 'border-emerald-700 bg-emerald-700 text-white shadow-sm' : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-500 hover:bg-emerald-50'}`}>
            <motion.span animate={activeTab === tab.id ? tab.animation : {}} transition={{ duration: 1.3, repeat: activeTab === tab.id ? Infinity : 0, ease: 'easeInOut' }}><tab.Icon className={`h-5 w-5 ${activeTab === tab.id ? 'text-white' : 'text-emerald-700'}`} /></motion.span><span className="font-medium">{tab.label}</span>
          </button>)}
        </nav>

        {showOverview && <section id="panel-overview" role="tabpanel" aria-labelledby="tab-overview" className="mb-6 space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-400">F43 lab console</p><h2 className="mt-1 text-2xl font-semibold text-slate-100">Operational overview</h2><p className="mt-1 text-sm text-slate-400">Recent batch activity, flask inventory, and environmental records.</p></div>
            <p className="text-sm text-slate-400">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
          </div>

          {dataStatus === 'loading' && <p role="status" className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-slate-300">Loading saved API records…</p>}
          {dataStatus === 'error' && <div role="alert" className="rounded-lg border border-rose-400/40 bg-rose-400/10 px-4 py-3 text-sm text-rose-200"><p className="font-semibold">API records unavailable</p><p className="mt-1">{dataError} Dashboard metrics are withheld until records load successfully.</p></div>}

          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { label: 'Active batches', value: dataStatus === 'ready' ? activeBatches.length : '—', note: 'Open batch records', Icon: Layers3 },
              { label: 'Culture flasks', value: dataStatus === 'ready' ? cultureFlasks.length : '—', note: 'inventory · separate from batches', Icon: FlaskConical },
              { label: 'Active labeled jars', value: dataStatus === 'ready' ? jarsAvailable ? activeJarCount : '—' : '—', note: dataStatus !== 'ready' ? 'API records not loaded' : jarsAvailable ? 'From individual jar records' : 'Jar records unavailable', Icon: Beaker },
            ].map(({ label, value, note, Icon }) => <article key={label} className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-medium uppercase tracking-wide text-slate-400"><span>{label}</span><Icon className="h-4 w-4 shrink-0 text-amber-400" /></div>
              <p className="mt-3 break-words text-2xl font-semibold text-slate-100">{value}</p><p className="mt-1 text-xs text-slate-500">{note}</p>
            </article>)}
          </div>

          <section aria-labelledby="checkpoint-heading" className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/70">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-slate-800 px-4 py-4 sm:px-5">
              <div><h3 id="checkpoint-heading" className="font-semibold text-slate-100">Operational checkpoints</h3><p className="mt-1 text-xs text-slate-400">{focusBatch ? `Batch context: ${focusBatch.batchCode} · ${focusBatch.currentStage}` : 'No batch record to anchor batch-specific activity yet.'}</p></div>
            </div>
            <div className="grid gap-px bg-slate-800 sm:grid-cols-2 lg:grid-cols-5">
              {checkpointCards.map((step) => <article key={step.id} className="flex min-h-44 flex-col bg-slate-950/60 p-4">
                  <button type="button" onClick={step.onClick} className="group flex flex-1 flex-col items-start text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400 focus-visible:outline-offset-2">
                    <span className="flex w-full items-center justify-between gap-2"><span className="grid h-8 w-8 place-items-center rounded-md border border-slate-700 bg-slate-900 text-amber-400"><step.Icon className="h-4 w-4" /></span><span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">{step.id === 'culture' ? 'Separate records' : 'Checkpoint'}</span></span>
                    <span className="mt-4 font-semibold text-slate-100 group-hover:text-amber-300">{step.title}</span><span className="mt-1 text-xs text-slate-400">{step.description}</span><span className="mt-3 text-xs leading-relaxed text-slate-500">{step.evidence}</span>
                  </button>
                  {step.secondary && <button type="button" onClick={step.secondary} className="mt-3 min-h-9 rounded-md border border-slate-700 px-3 text-xs text-slate-300 hover:border-amber-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400">Open transfer workflow</button>}
                </article>)}
            </div>
          </section>

          <div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
            <section aria-labelledby="planner-heading" className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-400">Planning only</p><h3 id="planner-heading" className="mt-1 text-lg font-semibold text-slate-100">Batch calculator</h3><p className="mt-1 text-xs text-slate-400">{f43RecipeReference} · reference ratios</p></div><Gauge className="mt-1 h-5 w-5 text-amber-400" /></div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="field">Target jars<input type="number" min="1" max="75" step="1" inputMode="numeric" value={plannerTarget} onChange={(event) => setPlannerTarget(event.target.value)} /></label>
                <label className="field">Overage (%)<input type="number" min="0" max="100" step="1" inputMode="numeric" value={plannerOverage} onChange={(event) => setPlannerOverage(event.target.value)} /></label>
              </div>
              {!plannerInputsValid && <p role="status" className="mt-2 text-xs text-amber-300">Enter whole numbers: 1–75 target jars and 0–100% overage.</p>}
              <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm text-slate-300">Planned total</span><strong className="text-xl text-amber-300">{plannerInputsValid ? `${plannedJars} jars` : '—'}</strong></div>
                <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-800 pt-3 text-center">
                  <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Rice</p><p className="mt-1 font-semibold text-slate-100">{plannerInputsValid ? `${plannedJars * f43JarRecipe.riceG} g` : '—'}</p><p className="text-[10px] text-slate-500">{f43JarRecipe.riceG} g / jar</p></div>
                  <div><p className="text-[10px] uppercase tracking-wide text-slate-500">LSFM</p><p className="mt-1 font-semibold text-slate-100">{plannerInputsValid ? `${plannedJars * f43JarRecipe.lsfmMl} ml` : '—'}</p><p className="text-[10px] text-slate-500">{f43JarRecipe.lsfmMl} mL / jar</p></div>
                  <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Spawn</p><p className="mt-1 font-semibold text-slate-100">{plannerInputsValid ? `${plannedJars * f43JarRecipe.spawnMl} ml` : '—'}</p><p className="text-[10px] text-slate-500">{f43JarRecipe.spawnMl} mL / jar</p></div>
                </div>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-400">Open Autoclave to use the planned jar count with your recipe defaults from Config.</p>
              {plannerInputsValid && !plannerWithinLoadLimit && <p role="status" className="mt-2 text-xs text-amber-300">This plan exceeds the existing 75-jar per-load limit.</p>}
              <button type="button" disabled={!plannerWithinLoadLimit} onClick={() => openActivity('Autoclave run', plannedJars)} className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"><ClipboardList className="h-4 w-4" /> Open Autoclave with {plannerInputsValid ? plannedJars : '—'} jars</button>
            </section>

            <section aria-labelledby="environment-heading" className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-300">Persisted snapshot</p><h3 id="environment-heading" className="mt-1 text-lg font-semibold text-slate-100">Environment</h3></div>{latestSnapshot && dataStatus === 'ready' && <p className="text-right text-xs text-slate-400">{latestSnapshot.snapshot.roomLocation || 'Unspecified room'}<br />{new Date(latestSnapshot.capturedAt).toLocaleString('en-IN')}</p>}</div>
              <p className="mt-1 text-xs text-slate-400">{latestSnapshot && dataStatus === 'ready' ? `Captured with ${activityLabel(latestSnapshot.activity)}` : 'Readings appear after a mapped sensor is captured with an activity.'}</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {sensorMetrics.map(({ key, label, unit, valueField, statusField, Icon }) => {
                  const snapshot = latestSnapshot?.snapshot
                  const value = snapshot?.[valueField]
                  const status = snapshot?.[statusField]
                  let reading = 'No mapping configured'
                  if (dataStatus !== 'ready') reading = 'API records unavailable'
                  else if (!snapshot) reading = settings.sensors.some((sensor) => sensor.metric === key && sensor.entityId.trim()) ? 'Configured · awaiting saved snapshot' : 'No mapping configured'
                  else if (status === 'unavailable') reading = 'Unavailable at last capture'
                  else if (status === 'missing') reading = 'Not mapped at capture'
                  else if (value !== null && value !== undefined) reading = `${value} ${unit}`
                  else reading = 'No reading saved'
                  return <article key={key} className="flex min-h-20 items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-slate-900 text-emerald-300"><Icon className="h-4 w-4" /></span>
                    <div className="min-w-0"><p className="text-xs text-slate-400">{label}</p><p className="mt-1 break-words text-sm font-medium text-slate-100">{reading}</p></div>
                  </article>
                })}
              </div>
            </section>
          </div>
        </section>}

        <AnimatePresence mode="wait">
          {currentTab && (
          <motion.section key={currentTab.id} id={`panel-${currentTab.id}`} role="tabpanel" aria-labelledby={`tab-${currentTab.id}`} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }} className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-5 flex items-start gap-3"><currentTab.Icon className="mt-1 h-6 w-6 shrink-0 text-emerald-700" /><div><h2 className="text-lg font-semibold text-slate-900">{currentTab.label}</h2><p className="mt-1 text-sm text-slate-600">{currentTab.description}</p></div></div>
            {currentTab.id === 'liquid-culture' ? <div className="grid gap-6 xl:grid-cols-[0.85fr_1.15fr]">
              <div className="grid content-start gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <form className="grid gap-4" onSubmit={saveCultureFlaskActivity}>
                <label className="field">Flask<select required value={cultureFlaskId} onChange={(event) => {
                  setCultureFlaskId(event.target.value)
                  setFlaskDateTime(localNow())
                }}><option value="">Select flask</option>{cultureFlasks.map((flask) => <option key={flask.id} value={flask.id}>{flask.flaskCode} · {flask.status}</option>)}</select></label>
                <label className="field">Liquid culture action<select value={cultureFlaskAction} onChange={(event) => setCultureFlaskAction(event.target.value)}><option>Liquid culture preparation</option><option>Liquid culture inoculation</option><option>Liquid culture observation</option><option>Liquid culture contamination</option><option>Liquid culture use</option></select></label>
                <label className="field">Activity date and time<input type="datetime-local" required value={flaskDateTime} onChange={(event) => setFlaskDateTime(event.target.value)} /></label>
                <label className="field">Operator<input required maxLength={120} value={flaskOperator ?? defaultOperator} onChange={(event) => setFlaskOperator(event.target.value)} /></label>
                <label className="field">Strain<input value={cultureFlaskStrain} onChange={(event) => setCultureFlaskStrain(event.target.value)} /></label>
                <label className="field">Source culture<input value={cultureFlaskSource} onChange={(event) => setCultureFlaskSource(event.target.value)} placeholder="Parent culture or batch" /></label>
                <label className="field">Notes<textarea value={cultureFlaskNotes} onChange={(event) => setCultureFlaskNotes(event.target.value)} maxLength={5000} rows={2} /></label>
                <button type="submit" disabled={saving || !cultureFlasks.length} className="min-h-12 rounded-lg bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Log flask activity'}</button>
                </form>
                {selectedCultureFlask && <section className="border-t border-slate-200 pt-4"><h3 className="mb-3 font-semibold text-slate-900">History · {selectedCultureFlask.flaskCode}</h3>{selectedCultureFlask.logs.length === 0 ? <p className="text-sm text-slate-500">No entries recorded yet.</p> : <div className="space-y-3">{selectedCultureFlask.logs.map((log) => <article key={log.id} className="border-l-2 border-emerald-600 pl-3"><p className="font-medium text-slate-800">{log.action}</p><p className="text-xs text-slate-500">{formatDateTime(log.activity.activityDateTime || log.createdAt)}{log.activity.operator ? ` · ${log.activity.operator}` : ''}</p>{log.activity.notes && <p className="mt-1 text-sm text-slate-600">{log.activity.notes}</p>}{log.activity.sensorSnapshots.map((snapshot) => <p key={`${log.id}-${snapshot.roomLocation}`} className="mt-1 text-xs text-slate-500">{snapshot.roomLocation}: {snapshotSummary(snapshot)}</p>)}</article>)}</div>}</section>}
              </div>
              <div className="overflow-x-auto"><table className="w-full min-w-[58rem] text-left text-sm"><thead><tr className="border-b border-slate-200 text-slate-500"><th className="p-3">Flask</th><th className="p-3">Strain</th><th className="p-3">Source</th><th className="p-3">Prepared</th><th className="p-3">Status</th><th className="p-3">Last activity</th></tr></thead><tbody>{dataStatus !== 'ready' ? <tr><td colSpan={6} className="p-4 text-slate-500">{dataStatus === 'loading' ? 'Loading flask records…' : 'Flask records are unavailable until the API responds.'}</td></tr> : cultureFlasks.length === 0 ? <tr><td colSpan={6} className="p-4 text-slate-500">No flask inventory records returned by the API.</td></tr> : cultureFlasks.map((flask) => <tr key={flask.id} className="border-b border-slate-100 align-top"><td className="p-3 font-semibold text-slate-900">{flask.flaskCode}<span className="ml-2 text-xs font-normal text-slate-500">{flask.capacityMl} ml</span></td><td className="p-3 text-slate-700">{flask.strain}</td><td className="p-3 text-slate-700">{flask.sourceCulture || '—'}</td><td className="p-3 text-slate-700">{flask.preparedAt ? new Date(flask.preparedAt).toLocaleDateString('en-IN') : '—'}</td><td className="p-3 text-slate-700">{flask.status}</td><td className="p-3 text-slate-600"><span>{flask.logs[0]?.action || 'No action'}</span></td></tr>)}</tbody></table></div>
            </div> : <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => currentTab.process && openActivity(currentTab.process)} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-emerald-700 px-4 font-semibold text-white"><ClipboardList className="h-4 w-4" /> Log {currentTab.label}</button>
              {currentTab.id === 'autoclave' && <>
                <button type="button" onClick={() => openActivity('Fill jars with rice')} className="min-h-11 rounded-lg border border-slate-300 px-4 text-slate-700">Log rice preparation</button>
                <button type="button" onClick={() => openActivity('Fill jars with nutritional broth')} className="min-h-11 rounded-lg border border-slate-300 px-4 text-slate-700">Log broth preparation</button>
              </>}
            </div>}
          </motion.section>
          )}
        </AnimatePresence>

        {feedback && <div className={`mb-5 flex items-center gap-3 rounded-xl border px-4 py-3 ${feedback.kind === 'success' ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-200' : 'border-rose-400/40 bg-rose-400/10 text-rose-200'}`}>{feedback.kind === 'success' ? <Check /> : <X />}{feedback.text}</div>}

        {(showOverview || historyProcess) && <main className={`grid gap-6 ${showOverview ? 'xl:grid-cols-[0.9fr_1.1fr]' : ''}`}>
          {showOverview && <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold text-slate-900">Recent batches</h2><span className="text-sm text-slate-500">{dataStatus === 'ready' ? batches.length : '—'}</span></div>{dataStatus !== 'ready' ? <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-500">{dataStatus === 'loading' ? 'Loading batch records…' : 'Batch records are unavailable until the API responds.'}</p> : batches.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-500">Start today’s batch in the Autoclave card.</p> : <div className="space-y-3">{batches.slice(0, 6).map((batch) => <div key={batch.id} className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs uppercase tracking-[0.15em] text-emerald-700">{batch.batchCode}</p><p className="mt-1 text-slate-600">{batch.jarCount} jars{batch.currentLocation && ` · ${batch.currentLocation}`}</p></div><span className="rounded-full border border-slate-200 px-3 py-1 text-sm text-slate-700">{batch.currentStage}</span></div><div className="mt-4 flex gap-2"><button onClick={() => setLabelBatch(batch)} aria-label={`Print label for ${batch.batchCode}`} title="Print label" className="flex min-h-11 items-center gap-2 rounded-lg border border-emerald-700/30 px-3 text-emerald-800"><QrCode className="h-4 w-4" /> Label</button><a href={scanPath(batch.qrToken)} className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3 text-slate-700"><ScanLine className="h-4 w-4" /> Scan</a></div></div>)}</div>}</section>}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold text-slate-900">{showOverview ? 'Recent activities' : `${currentTab?.label} history`}</h2><a href="#reports" className="text-sm font-medium text-emerald-700 hover:underline">All reports</a></div>
            <div className="divide-y divide-slate-100">
              {historyLoading ? <p role="status" className="py-3 text-slate-500">Loading activity records…</p> : historyError ? <p role="alert" className="py-3 text-slate-500">{historyError}</p> : history.length === 0 ? <p className="py-3 text-slate-500">No recent entries.</p> : history.slice(0, visible).map((activity) => {
            const isExpanded = expandedActivityId === activity.id
            const details = activityDetailEntries(activity)
            return <article key={activity.id} className="py-2">
              <button type="button" aria-expanded={isExpanded} aria-controls={`activity-details-${activity.id}`} onClick={() => setExpandedActivityId(isExpanded ? null : activity.id)} className="w-full rounded-lg px-3 py-3 text-left hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
                <span className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium text-slate-900">{activityLabel(activity)}</span><span className="text-xs text-slate-500">{formatDateTime(activity.activityDateTime)}</span></span>
                <span className="mt-1 block text-sm text-slate-600">{[activity.batch?.batchCode, activity.jar?.jarCode, activity.cultureFlaskLog?.flask.flaskCode].filter(Boolean).join(' · ') || 'No batch or vessel'} · {isExpanded ? 'Hide details' : 'View details'}</span>
              </button>
              {isExpanded && <div id={`activity-details-${activity.id}`} className="mx-3 mb-3 space-y-3 rounded-lg bg-slate-50 p-4 text-sm text-slate-700">
                <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2"><div><dt className="text-xs uppercase text-slate-500">Operator</dt><dd>{activity.operator || 'Not recorded'}</dd></div></dl>
                {activity.notes && <div><h3 className="text-xs uppercase text-slate-500">Notes</h3><p className="mt-1 whitespace-pre-wrap">{activity.notes}</p></div>}
                {details.length > 0 && <div><h3 className="text-xs uppercase text-slate-500">Entry details</h3><dl className="mt-1 grid gap-x-4 gap-y-2 sm:grid-cols-2">{details.map(([key, value]) => <div key={key}><dt className="text-slate-500">{entryFields[activity.processType || activity.type]?.find(([field]) => field === key)?.[1] ?? key.replace(/([A-Z])/g, ' $1')}</dt><dd className="break-words">{displayDetailValue(value)}{key === 'endTime' && String(value) < String(details.find(([name]) => name === 'startTime')?.[1] ?? '') ? ' (next day)' : ''}</dd></div>)}</dl></div>}
                {activity.sensorSnapshots?.length ? <div><h3 className="text-xs uppercase text-slate-500">Environment at entry</h3><div className="mt-1 space-y-1">{activity.sensorSnapshots.map((snapshot) => <p key={`${activity.id}-${snapshot.roomLocation}`}>{snapshot.roomLocation}: {snapshotSummary(snapshot)}</p>)}</div></div> : <p className="text-xs text-slate-500">No sensor snapshot attached.</p>}
                <LogActions activity={activity} onSaved={async () => {
                  setExpandedActivityId(null)
                  await refresh()
                }} />
              </div>}
            </article>
          })}</div>
            {moreError && <p role="alert">{moreError}</p>}
            {!historyLoading && history.length > 0 && (visible < history.length || (visible === history.length && history.length % 100 === 0)) &&
              <button type="button" className="mt-3 rounded-lg border px-4 py-2 text-sm" disabled={loadingMore} onClick={showMore}>{loadingMore ? 'Loading…' : 'Show older logs'}</button>}
          </section>
        </main>}
      </div>

      {selectedProcess && (
        <div className="fixed inset-0 z-20 overflow-y-auto bg-slate-950/90 p-4 backdrop-blur-sm">
          <form role="dialog" aria-modal="true" aria-labelledby="entry-title" onSubmit={saveActivity} className="mx-auto max-w-3xl rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl sm:p-7">
            <div className="mb-5 flex items-start justify-between">
              <h2 id="entry-title" className="mt-2 text-2xl font-semibold text-slate-900">{selectedProcess}</h2>
              <button type="button" onClick={() => setSelectedProcess(null)} disabled={saving} aria-label="Close activity" className="rounded-lg p-3 text-slate-400"><X /></button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="field">Activity date and time<input type="datetime-local" required value={activityDateTime} onChange={(event) => {
                const value = event.target.value
                setActivityDateTime(value)
                const start = value.slice(11, 16)
                if (selectedProcess === 'Autoclave run' && start && start !== details.startTime) {
                  setDetails(current => ({ ...current, ...cycleTimes(start) }))
                }
              }} /></label>
              <label className="field">Operator<input required maxLength={120} value={activityOperator ?? defaultOperator} onChange={(event) => setActivityOperator(event.target.value)} /></label>
              {selectedProcess === 'Autoclave run' ? (
                <label className="field">Jars in this load<input type="number" required min="1" max="75" step="1" value={jarCount} onChange={(event) => setJarCount(event.target.value)} /></label>
              ) : (
                <div className="field">
                  <label htmlFor="entry-batch">Batch{batchProcesses.has(selectedProcess) ? '' : ' (optional)'}</label>
                  <select id="entry-batch" required={batchProcesses.has(selectedProcess)} value={entryBatchId} onChange={(event) => {
                    setEntryBatchId(event.target.value)
                    setScannedJar(null)
                  }}>
                    <option value="">{batchProcesses.has(selectedProcess) ? 'Select a batch' : 'No batch selected'}</option>
                    {entryBatchId && !selectedEntryBatch && <option value={entryBatchId}>Batch from scanned label</option>}
                    {batches.map((batch) => <option key={batch.id} value={batch.id}>{batch.batchCode} · {batch.currentStage}</option>)}
                  </select>
                </div>
              )}
              {scannedJar && <div className="field"><span>Scanned jar</span><p className="rounded-lg border border-slate-700 px-3 py-2">{scannedJar.code}</p></div>}
              {selectedProcess === 'Inoculation' && <div className="field">
                <label htmlFor="entry-flask">Source flask (optional)</label>
                <select id="entry-flask" value={inoculationFlaskId} onChange={(event) => setInoculationFlaskId(event.target.value)}>
                  <option value="">No inventory flask selected</option>
                  {cultureFlasks.map((flask) => <option key={flask.id} value={flask.id}>{flask.flaskCode} · {flask.status}</option>)}
                </select>
              </div>}
              {entryFields[selectedProcess]?.map(([key, label, input]) => key === 'endTime' ? null : key === 'startTime' ?
                <CycleTimes key={key} startTime={details.startTime || ''} endTime={details.endTime || ''} onChange={times => {
                  setDetails(current => ({ ...current, ...times }))
                  if (times.startTime && activityDateTime) setActivityDateTime(activityDateTime.slice(0, 11) + times.startTime)
                }} /> : (
                <label className="field" key={key}>{label}
                  <input
                    type={input === 'time' ? 'time' : input ? 'number' : 'text'}
                    min={(input === 'integer' || input === 'decimal') && key !== 'observedTemperatureC' ? 0 : undefined}
                    step={input === 'decimal' ? 'any' : undefined}
                    value={details[key] || ''}
                    placeholder={key === 'volumePerJar' ? `${f43JarRecipe.spawnMl} mL in ${f43RecipeReference}` : undefined}
                    onChange={(event) => setDetail(key, event.target.value)}
                  />
                </label>
              ))}
              <label className="field sm:col-span-2">Notes<textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={5000} rows={3} /></label>
            </div>
            {selectedProcess === 'Autoclave run' && <p className="mt-4 text-sm text-slate-400">The activity date determines the daily batch. Individual QR labels are {settings.createJarLabels ? 'enabled' : 'disabled'} in Config.</p>}
            {feedback?.kind === 'error' && <p role="alert" className="mt-4 rounded-lg border border-rose-400/40 p-3 text-sm text-rose-200">{feedback.text}</p>}
            <div className="mt-6 flex justify-end gap-3"><button type="button" onClick={() => setSelectedProcess(null)} disabled={saving} className="min-h-12 rounded-xl border border-slate-700 px-5 text-slate-300">Cancel</button><button type="submit" disabled={saving} className="min-h-12 rounded-xl bg-cyan-400 px-6 font-semibold text-slate-950 disabled:opacity-50">{saving ? 'Saving…' : 'Save activity'}</button></div>
          </form>
        </div>
      )}

      {labelBatch && <div className="fixed inset-0 z-30 overflow-y-auto bg-slate-950/90 p-4"><div className="mx-auto max-w-xl rounded-xl bg-white p-8 text-slate-950"><div className="flex justify-end print:hidden"><button onClick={() => setLabelBatch(null)}><X /></button></div><div className="text-center"><p className="text-sm font-semibold uppercase tracking-[0.3em]">Cordyceps Lab</p><h2 className="mt-4 text-4xl font-bold">{labelBatch.batchCode}</h2><img ref={qrRef} alt={`QR code for ${labelBatch.batchCode}`} className="mx-auto my-4 h-48 w-48" /><svg ref={barcodeRef} className="mx-auto max-w-full" /><p className="mt-4 text-sm">{labelBatch.jarCount} jars</p></div><button onClick={printLabel} className="print:hidden mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-slate-950 px-4 text-white"><Printer className="h-5 w-5" /> Print label</button></div></div>}
    </div>
  )
}

export default App
