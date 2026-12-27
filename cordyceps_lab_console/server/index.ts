import { Prisma } from '@prisma/client'
import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { prisma } from './db'
import { cultivationReport } from './cultivation-report'
import { discoverHomeAssistantEntities } from './home-assistant'
import { RequestValidationError } from './validation'
import { changeLog } from './corrections'
import { createLog } from './create-log'
import { reporting } from './reporting'
import { workspace } from './workspace'
import { records } from './records'
import { backups, writing } from './backups'
import { legacyRouter } from './legacy'

const app = express()
const port = Number(process.env.PORT ?? 3001)
const staticDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')
app.disable('x-powered-by')
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })
app.use(express.json({ limit: '5mb' }))

app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`
    res.json({ ok: true, status: 'healthy', database: 'connected' })
  } catch (error) {
    console.error('[health] database check failed', error)
    res.status(503).json({ ok: false, status: 'unhealthy', database: 'unavailable' })
  }
})

app.use('/api', backups, workspace, reporting, records)
app.use('/api/legacy', legacyRouter)
app.get('/api/reports/cultivation', cultivationReport)
app.get('/api/home-assistant/entities', discoverHomeAssistantEntities)
app.post('/api/activities', writing(createLog))
app.patch('/api/activities/:id', writing(changeLog))
app.delete('/api/activities/:id', writing(changeLog))
app.post('/api/activities/:id/restore', writing(changeLog))
app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API endpoint.' }))

app.use(express.static(staticDirectory))
app.get('*', (_req, res) => res.sendFile(path.join(staticDirectory, 'index.html')))

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent) return _next(error)
  if (error instanceof RequestValidationError) return res.status(error.status).json({ error: error.message })
  if (error instanceof z.ZodError) {
    const first = error.issues[0]
    return res.status(400).json({ error: [first.path.join('.'), first.message].filter(Boolean).join(' — ') })
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025', 'P2034'].includes(error.code)) {
    return res.status(409).json({ error: 'Record conflict. Reload and check for a newer submission.' })
  }
  if (error && typeof error === 'object' && 'status' in error && (error.status === 400 || error.status === 413)) {
    return res.status(error.status).json({ error: error.status === 400 ? 'Malformed JSON.' : 'Request body exceeds 5 MiB.' })
  }
  console.error('[api] unexpected request failure', error instanceof Error ? error.name : 'Unknown')
  res.status(500).json({ error: 'Unexpected server error.' })
})

app.listen(port, () => console.log(`Lab API listening on http://localhost:${port}`))

process.on('SIGINT', async () => {
  await prisma.$disconnect()
  process.exit(0)
})
