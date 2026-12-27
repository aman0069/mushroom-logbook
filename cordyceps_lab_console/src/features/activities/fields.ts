import { cycleTimes } from '../../CycleTimes'
import type { Draft, Payload } from '../../services/queue'
import { utcISO } from '../../utilities/time'

import { type Fields, batchRequired, custom, detailFields, fieldError, flaskProcess, loss, processes, run } from './rules'
export * from './rules'

export function initialFields(process: string, when: string, equipmentId = ''): Fields {
  const fields: Fields = process === run ? cycleTimes(when.slice(11, 16)) : {}
  if (equipmentId && detailFields(process).some(([key]) => key === 'equipmentId')) fields.equipmentId = equipmentId
  return fields
}

type Preferences = {
  sensors: NonNullable<Payload['sensorInputs']>
  createJarLabels: boolean
  riceRecipe: string
  riceAmountPerJarG: string
  nutritionRecipe: string
  nutritionVolumePerJarMl: string
}
export function prepare(draft: Draft, preferences: Preferences): Payload {
  const { id, process, batchId, jarId, flaskId, when, zone, operator, fields, notes, jars, photos } = draft
  if (!processes.includes(process)) throw new Error('Choose an activity type.')
  if (!operator.trim()) throw new Error('Enter an operator.')
  if (batchRequired.has(process) && !batchId) throw new Error('Choose a batch.')
  if (process === run && (!Number.isInteger(+jars) || +jars < 1 || +jars > 75)) throw new Error('Enter a whole number of jars between 1 and 75.')
  if (flaskProcess(process) && !flaskId) throw new Error('Choose a flask.')
  if (process === loss && Number(fields.jarsCulled) > 0 && !jarId) throw new Error('Select the reference jar before recording a loss.')
  if (process === custom && !fields.workPerformed?.trim() && !notes.trim()) throw new Error('Describe the activity or add a note.')
  const error = fieldError(process, fields)
  if (error) throw new Error(error)
  const hasRice = process === run || process === 'Fill jars with rice'
  const hasBroth = process === run || process === 'Fill jars with nutritional broth'
  const details = {
    ...(hasRice ? { riceRecipe: preferences.riceRecipe, riceAmountPerJarG: preferences.riceAmountPerJarG } : {}),
    ...(hasBroth ? { nutritionRecipe: preferences.nutritionRecipe, nutritionVolumePerJarMl: preferences.nutritionVolumePerJarMl } : {}),
    ...fields,
  }
  return {
    clientRequestId: id, processType: process, operator: operator.trim(), notes: notes.trim(),
    activityDateTime: utcISO(when, zone), activityTimeZone: zone,
    ...(process === run ? { jarCount: +jars, createJarLabels: preferences.createJarLabels } : {
      batchId: batchId || undefined, jarIds: jarId ? [jarId] : undefined,
    }),
    cultureFlaskId: (process === 'Inoculation' || flaskProcess(process)) && flaskId ? flaskId : undefined,
    detailsJson: Object.fromEntries(Object.entries(details).filter(([, value]) => value?.trim())),
    sensorInputs: preferences.sensors.filter(input => input.entityId.trim()),
    photos,
  }
}
