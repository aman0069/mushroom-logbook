import { execFile } from 'node:child_process'
import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Router, type RequestHandler } from 'express'
import { backupDirectory, backupPattern } from './storage'
import { RequestValidationError } from './validation'

export const backups = Router()
const worker = fileURLToPath(new URL('./backup-worker.ts', import.meta.url))
const previews = new Map<string, number>()
let inProgress = false
let restoring = false
let writers = 0

async function work(operation: 'create' | 'preview' | 'restore', id = '') {
  if (inProgress) throw new RequestValidationError('A backup operation is already in progress.', 409)
  if (operation === 'restore' && writers) throw new RequestValidationError('Wait for current changes to finish.', 409)
  inProgress = true
  restoring = operation === 'restore'
  try {
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', worker, operation, id])
    return JSON.parse(stdout)
  } catch {
    throw new RequestValidationError('Backup operation failed. Check disk space and database integrity.', 500)
  } finally {
    inProgress = restoring = false
  }
}

async function findBackup(id: string) {
  if (!backupPattern.test(id)) throw new RequestValidationError('Backup not found.', 404)
  const file = path.join(backupDirectory(), id + '.db')
  const stat = await lstat(file).catch(() => null)
  if (!stat?.isFile()) throw new RequestValidationError('Backup not found.', 404)
  return { id, bytes: stat.size, createdAt: stat.mtime }
}

backups.get('/backups', async (_req, res, next) => {
  try {
    const entries = await readdir(backupDirectory(), { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    const ids = entries.filter(entry => entry.isFile() && entry.name.endsWith('.db'))
      .map(entry => entry.name.slice(0, -3)).filter(id => backupPattern.test(id))
    const list = await Promise.all(ids.map(findBackup))
    res.json(list.sort((a, b) => +b.createdAt - +a.createdAt))
  } catch (error) { next(error) }
})

backups.post('/backups', async (_req, res, next) => {
  try {
    const { id } = await work('create')
    res.status(201).json(await findBackup(id))
  } catch (error) { next(error) }
})

backups.get('/backups/:id', async (req, res, next) => {
  try {
    const { id } = await findBackup(req.params.id)
    res.download(path.join(backupDirectory(), id + '.db'), 'AryaShrooms-' + id + '.db')
  } catch (error) { next(error) }
})

backups.get('/backups/:id/preview', async (req, res, next) => {
  try {
    const { id } = await findBackup(req.params.id)
    const report = await work('preview', id)
    previews.set(id, Date.now() + 10 * 60_000)
    res.json({ ...report, verified: true })
  } catch (error) { next(error) }
})

backups.post('/backups/:id/restore', async (req, res, next) => {
  try {
    const { id } = await findBackup(req.params.id)
    if (req.body?.confirm !== id || (previews.get(id) ?? 0) < Date.now()) {
      return res.status(400).json({ error: 'Preview this backup and confirm replacement within ten minutes.' })
    }
    previews.delete(id)
    res.json(await work('restore', id))
  } catch (error) { next(error) }
})

// Count the handler, not the HTTP connection. A client may disconnect
// during capture, or while a Prisma transaction is still waiting for a lock.
export function writing(handler: RequestHandler): RequestHandler {
  return async (req, res, next) => {
    if (restoring) return res.status(503).json({error:'Restore in progress. Retry this change later.'})
    writers++
    try { await handler(req, res, next) }
    catch (err) { next(err) }
    finally { writers-- }
  }
}
