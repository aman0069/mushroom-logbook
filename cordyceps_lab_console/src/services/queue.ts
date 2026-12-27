import { useEffect, useRef, useState } from 'react'
import { apiUrl, readJson } from '../api'

export type PhotoInput = { name: string; dataUrl: string }
export type Payload = {
  clientRequestId: string
  processType: string
  activityDateTime: string
  activityTimeZone?: string
  operator?: string
  notes?: string
  batchId?: string
  cultureFlaskId?: string
  jarIds?: string[]
  jarCount?: number | string
  detailsJson?: Record<string, string>
  photos?: PhotoInput[]
  createJarLabels?: boolean
  sensorInputs?: Array<{ roomLocation: string; metric: string; entityId: string }>
}

export type Draft = {
  id: string
  revision?: string
  process: string
  when: string
  zone: string
  operator: string
  batchId: string
  jarId: string
  flaskId: string
  jars: string
  fields: Record<string, string>
  notes: string
  photos: PhotoInput[]
}

type OutboxRow = {
  id: string
  updated: number
  state: 'draft' | 'pending' | 'failed'
  attempts: number
  error?: string
  payload?: Payload
  draft?: Draft
  due?: number
  lease?: string
  editable?: boolean
}
export type QueueInfo = Omit<OutboxRow, 'payload' | 'draft'> & { title: string; when: string }
export type Submission = { state: 'saved' | 'pending' | 'failed'; message: string; activityId?: string; duplicate?: boolean }

const dbName = 'aryashrooms.labos'
const changes = new EventTarget()
const channel = typeof window !== 'undefined' && 'BroadcastChannel' in window ? new BroadcastChannel(dbName) : null
const publish = (saved = false) => {
  changes.dispatchEvent(new Event(saved ? 'saved' : 'changed'))
  channel?.postMessage(saved)
}
if (channel) channel.onmessage = event => changes.dispatchEvent(new Event(event.data ? 'saved' : 'changed'))

export function onQueueChange(listener: (event: Event) => void) {
  changes.addEventListener('saved', listener)
  changes.addEventListener('changed', listener)
  return () => {
    changes.removeEventListener('saved', listener)
    changes.removeEventListener('changed', listener)
  }
}

export function newId() {
  return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), v => v.toString(16).padStart(2, '0')).join('')
}

let database: Promise<IDBDatabase> | undefined
function open() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1)
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('outbox', { keyPath: 'id' })
        store.createIndex('due', 'due')
        store.createIndex('state', 'state')
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => { db.close(); database = undefined }
        db.onclose = () => { database = undefined }
        resolve(db)
      }
      request.onerror = () => reject(request.error)
    }).catch(error => { database = undefined; throw error })
  }
  return database
}

// The read, state check and write all happen in a single serializable transaction.
// Only report success after commit, including when a browser rejects a large photo.
async function transaction<T>(action: (store: IDBObjectStore, result: (value: T) => void) => void, mode: IDBTransactionMode = 'readonly') {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('outbox', mode)
    let value: T
    tx.oncomplete = () => resolve(value)
    tx.onabort = () => reject(tx.error || new Error('The local queue changed. Please review it before retrying.'))
    action(tx.objectStore('outbox'), result => { value = result })
  })
}

function change(id: string, update: (record?: OutboxRow) => OutboxRow | null | undefined) {
  return transaction<OutboxRow | undefined>((store, result) => {
    const request = store.get(id)
    request.onsuccess = () => {
      const row = update(request.result)
      if (row === null) store.delete(id)
      else if (row) store.put(row)
      result(row ?? undefined)
    }
  }, 'readwrite')
}

export function getEntry(id: string) {
  return transaction<OutboxRow | undefined>((store, resolve) => {
    const request = store.get(id)
    request.onsuccess = () => resolve(request.result)
  })
}

export function listEntries() {
  return transaction<QueueInfo[]>((store, resolve) => {
    const rows: QueueInfo[] = []
    const request = store.openCursor()
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return resolve(rows.sort((a, b) => b.updated - a.updated))
      const { draft, payload, ...row } = cursor.value as OutboxRow
      rows.push({ ...row, title: payload?.processType || draft?.process || 'New activity', when: payload?.activityDateTime || draft?.when || '' })
      cursor.continue()
    }
  })
}

// Check and replace the exact draft version loaded by this tab. A late edit
// must not replace another user's work or recreate a submitted draft.
export class DraftConflict extends Error {
  constructor() { super('This draft changed elsewhere. Copy your edits and reopen the current entry in Drafts and submissions.') }
}

export async function saveDraft(draft: Draft, previousRevision?: string) {
  const saved = await change(draft.id, row => {
    if ((row && row.state !== 'draft') || row?.draft?.revision !== previousRevision) return
    return { id: draft.id, state: 'draft', updated: Date.now(), attempts: 0, draft: { ...draft, revision: draft.revision ?? newId() } }
  })
  if (!saved) throw new DraftConflict()
}

export async function removeEntry(id: string, updated: number) {
  let removed = false
  await change(id, row => {
    if (!row || row.updated !== updated || (row.lease && Number(row.due) > Date.now())) return
    removed = true
    return null
  })
  if (!removed) throw new Error('The entry has changed or is syncing. Review the queue again.')
  publish()
}

export async function recoverDraft(id: string) {
  const saved = await change(id, row => row?.state === 'failed' && row.editable && row.draft
    ? { id, state: 'draft', updated: Date.now(), attempts: 0, draft: row.draft }
    : undefined)
  if (!saved) throw new Error('This entry is no longer available for editing.')
  publish()
}

export const backoff = (attempt: number) => Math.min(5 * 60_000, 5000 * 2 ** Math.min(10, Math.max(0, attempt - 1)))

// Expiring leases work in insecure LAN contexts without relying on Web Locks.
// A clientRequestId is reused even after a crash between POST and queue cleanup.
export async function deliver(id: string, manual = false): Promise<Submission> {
  const lease = newId()
  const row = await change(id, value => {
    if (!value?.payload || value.state === 'draft') return
    if (!manual && value.state === 'failed') return
    if ((!manual || value.lease) && Number(value.due) > Date.now()) return
    return { ...value, state: 'pending', lease, due: Date.now() + 60_000, updated: Date.now() }
  })
  if (!row) return { state: 'pending', message: 'Another tab may already be submitting this entry.' }
  publish()

  let response: Response | undefined
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30_000)
  let result: { activityId: string; idempotent?: boolean }
  try {
    response = await fetch(apiUrl('activities'), {
      method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(row.payload),
    })
    result = await readJson(response, 'Activity')
    if (!result?.activityId) throw new Error('No activity receipt. The app will check again.')
  } catch (error) {
    const editable = !!response && [400, 413, 422].includes(response.status)
    const retry = !response || response.ok || [408, 425, 429].includes(response.status) || response.status >= 500
    const attempts = row.attempts + 1
    const failed = !retry || attempts >= 10
    const message = error instanceof Error ? error.message : 'No response from the server.'
    await change(id, current => current?.lease === lease ? {
      ...row, state: failed ? 'failed' : 'pending', attempts, error: message, editable,
      lease: undefined, due: failed ? undefined : Date.now() + backoff(attempts), updated: Date.now(),
    } : undefined)
    publish()
    return failed ? { state: 'failed', message } : { state: 'pending', message: 'Pending on this device. The app will retry automatically.' }
  } finally {
    clearTimeout(timer)
  }
  await change(id, current => current?.lease === lease ? null : undefined)
  publish(true)
  return {
    state: 'saved', activityId: result.activityId, duplicate: result.idempotent,
    message: result.idempotent ? 'Already recorded. No duplicate was created.' : 'Activity saved.',
  }
}

export async function submit(payload: Payload, draft?: Draft): Promise<Submission> {
  const id = payload.clientRequestId
  const saved = await change(id, row => {
    if ((row && row.state !== 'draft') || row?.draft?.revision !== draft?.revision) return
    return { id, payload, draft, updated: Date.now(), due: Date.now(), attempts: 0, state: 'pending' }
  })
  if (!saved) throw new DraftConflict()
  return deliver(id)
}

async function dueEntries() {
  return transaction<string[]>((store, resolve) => {
    const request = store.index('due').getAllKeys(IDBKeyRange.upperBound(Date.now()), 10)
    request.onsuccess = () => resolve(request.result.map(String))
  })
}

function counts() {
  return transaction<{pending: number; failed: number}>((store, resolve) => {
    const index = store.index('state')
    const pending = index.count('pending')
    const failed = index.count('failed')
    failed.onsuccess = () => resolve({ pending: pending.result, failed: failed.result })
  })
}

export function useQueue(refresh: () => void) {
  const [summary, setSummary] = useState({ pending: 0, failed: 0, unavailable: false })
  const callback = useRef(refresh)
  callback.current = refresh
  useEffect(() => {
    let live = true
    let running = false
    const update = async (event?: Event) => {
      try {
        const value = await counts()
        if (live) setSummary({ ...value, unavailable: false })
        if (live && event?.type === 'saved') callback.current()
      } catch {
        if (live) setSummary(previous => ({ ...previous, unavailable: true }))
      }
    }
    const retry = async () => {
      if (running || !navigator.onLine) return
      running = true
      try {
        for (const id of await dueEntries()) {
          if (!live) break
          await deliver(id)
        }
      } catch {
        if (live) setSummary(previous => ({ ...previous, unavailable: true }))
      } finally {
        running = false
      }
    }
    const unsubscribe = onQueueChange(update)
    void update()
    void retry()
    const interval = window.setInterval(retry, 5000)
    window.addEventListener('online', retry)
    window.addEventListener('focus', update)
    return () => {
      live = false
      unsubscribe()
      window.removeEventListener('online', retry)
      window.removeEventListener('focus', update)
      window.clearInterval(interval)
    }
  }, [])
  return summary
}
