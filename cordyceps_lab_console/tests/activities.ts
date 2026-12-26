import assert from 'node:assert/strict'
import { prepare, run, fieldError, initialFields } from '../src/features/activities/fields'
import { inspectLegacy } from '../src/features/activities/legacy'
import { backoff, type Draft } from '../src/services/queue'
import { apiUrl } from '../src/api'
import { localISO, utcISO } from '../src/utilities/time'

function stored(data: Record<string, unknown>) {
  const keys = Object.keys(data)
  return {
    length: keys.length, key: (i: number) => keys[i],
    getItem: (key: string) => key.endsWith('broken') ? '{' : JSON.stringify(data[key]),
  } as Storage
}

const zone = 'Asia/Kolkata'
const original = '2026-10-31T18:31:00.000Z'
const pending = {
  clientRequestId: 'legacy-pending-1',
  payload: { processType: 'Cleaning / sanitation', operator: 'Legacy operator', activityDateTime: original, clientRequestId: 'legacy-pending-1' },
}
const event = { id: 'test1', operator: 'Legacy operator', timestamp: original, token: 'old-J001', jarsCulled: 1, reason: 'Observed', stage: 'Logged' }
const label = '12345678-1234-1234-1234-123456789abc'
const source = {
  'cordyceps.labSettings': { operatorName: ' Operator  ', defaultJarCount: 76, ricePreparation: 'Original reference' },
  'cordyceps.pendingActivities': [pending, pending, { ...pending, clientRequestId: 'mismatched-id' }, null],
  'cml_f43_agar-batch-id': 'TEST-1', 'cml_f43_agar-prep-date': '2024-01-01',
  'cml_f43_lc-batch-id': '#LC-2026-1101',
  'cml_f43_qr-opaque-ids': { 'old-J001': label, 'old-J002': label },
  'cml_f43_contamination-events': [event, event, { ...event, token: '#INOC-2026-1102-J001' }],
  'cml_f43_broken': true, unrelated: 'Ignore other applications',
}
const legacy = inspectLegacy(stored(source), zone)
assert.equal(legacy.operator, 'Operator')
assert.equal(legacy.settings.defaultJarCount, undefined)
assert.equal(legacy.settings.riceRecipe, 'Original reference')
assert.equal(legacy.drafts.length, 1)
assert.equal(legacy.drafts[0].when, '', 'Date without time must still require review.')
assert.equal(legacy.drafts[0].fields.recordId, 'TEST-1')
assert.equal(legacy.payloads.length, 2)
assert.equal(legacy.payloads[0].activityDateTime, original)
assert.equal(legacy.payloads[1].detailsJson?.legacyLabel, 'old-J001')
assert.equal(legacy.raw.cml_f43_broken, '{')
assert.equal(legacy.raw.unrelated, undefined)
assert.deepEqual(legacy.labels, [{code:'old-J001', opaque:label}])
assert.ok(legacy.problems.length > 5)

const when = localISO(new Date(original), zone)
assert.equal(when, '2026-11-01T00:01')
assert.equal(utcISO(when, zone), original)
assert.throws(() => utcISO('2026-03-08T02:30', 'America/New_York'))
const prefs = {
  sensors: [], createJarLabels: true, riceRecipe: '', riceAmountPerJarG: '', nutritionRecipe: '', nutritionVolumePerJarMl: '',
}
const draft: Draft = {
  id:'test-draft', when, zone, process: run, operator:'Operator', batchId:'', jarId:'', flaskId:'', jars:'3',
  photos: [], notes: '', fields: initialFields(run, when),
}
assert.equal(prepare(draft, prefs).activityDateTime, original)
assert.equal(prepare(draft, prefs).detailsJson?.endTime, '01:01')
assert.equal(initialFields(run, '2026-12-31T23:35').endTime, '00:35')
assert.throws(() => prepare({ ...draft, jars:'76' }, prefs))
assert.throws(() => prepare({ ...draft, operator:' ' }, prefs))
assert.throws(() => prepare({ ...draft, process:'Harvest' }, prefs))
assert.throws(() => prepare({ ...draft, process:'Liquid culture observation' }, prefs))
assert.ok(fieldError('Harvest', {dryYield: '-1'}))
assert.ok(fieldError('Petri dish record', {}))
assert.ok(fieldError('Contamination observation', {jarsCulled:'1'}))
assert.equal(fieldError('Harvest', {dryYield:'0'}), undefined)
assert.equal(backoff(1), 5000)
assert.equal(backoff(2), 10000)
assert.equal(backoff(100), 300000)
assert.equal(new URL(apiUrl('/activities'), 'https://example.invalid/api/hassio_ingress/token/#log').pathname, '/api/hassio_ingress/token/api/activities')
console.log('Activity checks passed for legacy data, form validation, timezone conversion, backoff and relative Ingress URLs.')
