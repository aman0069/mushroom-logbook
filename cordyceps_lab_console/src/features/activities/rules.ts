export type Fields = Record<string, string>
export type Detail = [key: string, label: string, kind?: 'decimal' | 'integer' | 'time' | 'status', min?: number, max?: number]
export const run = 'Autoclave run'
export const custom = 'Other / custom activity'
export const loss = 'Contamination observation'
export const transfer = 'Dark-room to light-room transfer'
export const flaskProcess = (name: string) => name.startsWith('Liquid culture ')
export const batchRequired = new Set(['Cooling observation', 'Inoculation', 'Incubation observation', transfer, 'Harvest', loss])
export const groups: Record<string, string[]> = {
  'Batch records': [run, 'Cooling observation', 'Inoculation', 'Incubation observation', transfer, 'Harvest', loss, 'Fill jars with rice', 'Fill jars with nutritional broth'],
  'Lab records': ['Petri dish record', 'Agar record', 'Culture register'],
  'Flask records': ['Liquid culture preparation', 'Liquid culture inoculation', 'Liquid culture observation', 'Liquid culture contamination', 'Liquid culture use'],
  'General': ['Cleaning / sanitation', 'Equipment maintenance', custom],
}
export const processes = Object.values(groups).flat()
export const processLabel = (name: string) => name === 'Culture register' ? 'Liquid culture register' : name === transfer ? 'Room transfer' : name
const equipment: Detail = ['equipmentId', 'Equipment ID']
const location: Detail = ['location', 'Location']
const reference: Detail = ['recordId', 'Record ID']
const source: Detail = ['sourceCulture', 'Source reference']
const plate: Detail[] = [reference, source, ['generationRef', 'Generation reference'], ['plateSize', 'Plate size'], ['observation', 'Observation']]
const common: Record<string, Detail[]> = {
  [run]: [
    equipment, ['cycle', 'Program'], ['startTime', 'Start time', 'time'], ['endTime', 'End time', 'time'],
    ['jarSize', 'Jar size / type'], ['pressure', 'Pressure with unit'], ['temperature', 'Temperature with unit'],
    ['holdMin', 'Recorded hold (min)', 'integer'], ['cycleOutcome', 'Cycle outcome'], ['indicator', 'Indicator result', 'status'], ['reference', 'Load reference'],
  ],
  'Fill jars with rice': [['materialLot', 'Rice lot / reference']],
  'Fill jars with nutritional broth': [['materialLot', 'Broth lot / reference']],
  'Cooling observation': [['observedTemperatureC', 'Observed temperature (°C)', 'decimal', -273.15], location, ['condition', 'Jar condition']],
  Inoculation: [['cultureBatch', 'External culture or lot reference'], ['volumePerJar', 'Volume per jar (mL)', 'decimal'], ['method', 'Method'], ['inocBatchId', 'Worksheet reference']],
  'Incubation observation': [location, ['growthObservation', 'Observation']],
  [transfer]: [['sourceLocation', 'From location'], ['destination', 'To location'], ['condition', 'Condition at transfer']],
  Harvest: [['freshYield', 'Fresh weight (g)', 'decimal'], ['dryYield', 'Dry weight (g)', 'decimal'], ['dryingMethod', 'Drying method'], ['quality', 'Quality observation']],
  [loss]: [['affectedJarCount', 'Affected jars', 'integer'], ['jarsCulled', 'Jars discarded', 'integer'], ['stage', 'Stage'], ['contaminationType', 'Observed signs / suspected type'], ['disposition', 'Disposition or action taken'], ['rootCause', 'Root cause']],
  'Cleaning / sanitation': [location, equipment, ['workPerformed', 'Work performed'], ['material', 'Product used']],
  'Equipment maintenance': [equipment, ['workPerformed', 'Service performed'], ['serviceOutcome', 'Outcome / follow-up']],
  [custom]: [['workPerformed', 'Activity'], location],
  'Petri dish record': plate,
  'Agar record': [...plate, ['volumeL', 'Recorded volume (L)', 'decimal'], ['additive', 'Additive recorded'], ['yieldPlates', 'Plate count', 'integer']],
  'Culture register': [reference, source, ['flaskCount', 'Flask count', 'integer', 1, 16], ['actualPh', 'Recorded pH', 'decimal', 0, 14],
    ['rpm', 'Recorded speed (rpm)', 'decimal'], ['verification', 'Verification result', 'status'], ['sieveMicron', 'Recorded mesh (µm)', 'integer', 200, 1000]],
}
export function detailFields(process: string): Detail[] {
  return flaskProcess(process) ? [['strain', 'Strain'], source] : Object.hasOwnProperty.call(common, process) ? common[process] : []
}

export const displayKey = (key: string) => key.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase())

export function fieldError(process: string, values: Fields) {
  if (['Culture register','Petri dish record','Agar record','Inoculation'].includes(process)) {
    const keys = ['recordId','sourceCulture','cultureBatch','inocBatchId']
    if (keys.some(key => /^(?:#AGAR-2026-1101|#LC-2026-1101|#MB-2026-1101|#INOC-2026-1102)$/i.test(values[key]?.trim()))) return 'Replace example identifiers before saving.'
  }
  for (const [key, label, kind, min, max] of detailFields(process)) {
    const value = values[key]?.trim()
    if (key === 'recordId' && !value) return 'Enter a record ID.'
    if (!value || (kind !== 'integer' && kind !== 'decimal')) continue
    const number = Number(value)
    if (!Number.isFinite(number) || number < (min ?? 0) || (max !== undefined && number > max) || (kind === 'integer' && !Number.isInteger(number))) return 'Check ' + label.toLowerCase() + '.'
  }
  if (process === loss && Number(values.jarsCulled) > 0) {
    if (!values.stage?.trim() || !values.contaminationType?.trim()) return 'Enter the stage and observed signs to record discarded jars.'
    if (values.affectedJarCount && Number(values.jarsCulled) > Number(values.affectedJarCount)) return 'Discarded jars cannot exceed affected jars.'
  }
  if (process === 'Culture register' && values.verification === 'Pass' && !values.sieveMicron) return 'Include the recorded measurement to confirm verification.'
}
