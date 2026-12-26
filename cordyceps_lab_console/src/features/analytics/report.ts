export const reportViews = {
  overview: 'Overview', production: 'Production', batches: 'Batch history',
  losses: 'Recorded losses', environment: 'Environmental history', equipment: 'Equipment history',
}

export type ReportView = keyof typeof reportViews
export type Reading = {
  temperatureC: number | null
  humidityRh: number | null
  co2Ppm: number | null
  lux: number | null
}
type Weight = { dryYieldG: number | null; freshYieldG: number | null }
type Loss = { affectedJarCount: number | null; jarsCulled: number | null }
export type RecordRow = Weight & Loss & {
  id: string
  type: string
  processType: string | null
  activityDateTime: string
  operator: string | null
  jarCount: number | null
  batch: { id: string; batchCode: string } | null
  jar: { jarCode: string } | null
  cultureFlaskLog: { flask: { flaskCode: string } } | null
  notes: string | null
  equipmentId: string | null
  sensorSnapshots: (Reading & {
    id: string; roomLocation: string | null; capturedAt: string; source: string; metadataJson: string | null
    temperatureStatus: string; humidityStatus: string; co2Status: string; luxStatus: string
  })[]
}
export type Summary = Weight & Loss & {
  activityCount: number
  harvestCount: number
  harvestsWithFreshWeight: number
  harvestsWithDryWeight: number
  activitiesWithReadings: number
  batchCount: number
  contaminationCount: number
  maintenanceCount: number
  cleaningCount: number
  affectedBatches: number
  observedBatches: number
  recordedJars: number | null
  linkedJars: number
  processCounts: { process: string; count: number }[]
  rooms: { roomLocation: string | null; _avg: Reading; _count: Reading }[]
  breakdown: {
    page: number
    pages: number
    rows: (Weight & { id: string | null; label: string | null; count: number })[]
  }
}

export type Report = {
  summary: Summary
  total: number
  page: number
  pageSize: number
  batches: { id: string; batchCode: string }[]
  processes: string[]
  rows: RecordRow[]
}

const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 })
export const format = (value: number | null, unit = '') => value === null ? '—' : number.format(value) + unit
export const sensors = [
  ['temperatureC', 'Temperature', ' °C'], ['humidityRh', 'Humidity', '% RH'],
  ['co2Ppm', 'CO₂', ' ppm'], ['lux', 'Light', ' lx'],
] as const
