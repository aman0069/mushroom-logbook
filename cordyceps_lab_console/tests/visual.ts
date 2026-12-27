import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium, type Page } from 'playwright-core'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { localISO } from '../src/utilities/time'

// Only disposable test data. No connection to a Home Assistant installation.
const dir = mkdtempSync(path.join(tmpdir(), 'labos-visual-'))
const out = process.env.LABOS_SCREENSHOTS || path.join(dir, 'review')
mkdirSync(out, { recursive: true })
const fixtures = ['temperature', 'humidity', 'carbon_dioxide', 'illuminance']
const stub = createServer((req, res) => {
  const states = ['processing', 'fruiting'].flatMap((name, i) =>
    fixtures.map((metric, j) => ({
      entity_id: 'sensor.' + name + '_' + metric,
      state: String(
        [
          [22.5, 68, 511, 306],
          [20.4, 76, 670, 425],
        ][i][j],
      ),
      last_updated: new Date().toISOString(),
      attributes: { device_class: metric, unit_of_measurement: ['°C', '%', 'ppm', 'lx'][j] },
    })),
  )
  res.setHeader('Content-Type', 'application/json')
  res.end(
    JSON.stringify(req.url === '/api/states' ? states : states.find((s) => req.url === '/api/states/' + s.entity_id)),
  )
})
async function listen(server: typeof stub) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  return 'http://127.0.0.1:' + address.port
}
const spare = createServer()
const base = await listen(spare)
spare.close()
const env = {
  ...process.env,
  PORT: new URL(base).port,
  DATABASE_URL: 'file:' + path.join(dir, 'review.db'),
  HA_TOKEN: 'test-only',
  SUPERVISOR_TOKEN: '',
  HA_URL: await listen(stub),
}
execFileSync(process.execPath, ['--import', 'tsx', 'server/migrate.ts'], { env })
const api = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env, stdio: 'inherit' })
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
const problems: string[] = []
const save = async (p: Page, name: string) => {
  await p.evaluate(() => document.fonts.ready)
  const clipped = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  if (clipped) problems.push(name + ' page overflow')
  await p.screenshot({
    path: path.join(out, name + '.png'),
    fullPage: p.viewportSize()!.width > 900,
    animations: 'disabled',
  })
}
async function call(route: string, value?: unknown, method = 'POST') {
  const response = await fetch(
    base + '/api/' + route,
    value ? { method, body: JSON.stringify(value), headers: { 'Content-Type': 'application/json' } } : {},
  )
  const body = await response.json()
  assert(response.ok, JSON.stringify(body))
  return body
}
try {
  for (let i = 0; i < 100; i++) {
    if (await fetch(base + '/api/health').catch(() => null)) break
    await sleep(100)
  }
  const empty = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  await empty.goto(base)
  await empty.getByText('No activities recorded').waitFor()
  await save(empty, 'empty')
  await empty.route('**/api/dashboard?*', (r) =>
    r.fulfill({ status: 503, json: { error: 'Test connection interrupted' } }),
  )
  await empty.reload()
  await empty.getByRole('alert').waitFor()
  await save(empty, 'error')
  await empty.unrouteAll()
  await empty.route('**/api/dashboard?*', async (r) => {
    await sleep(700)
    await r.continue().catch(() => {})
  })
  await empty.reload()
  await empty.getByText('Loading lab overview…').waitFor()
  await save(empty, 'loading')
  await empty.close()
  const settings = (await call('workspace')).settings
  settings.sensors = ['Processing room', 'Fruiting room'].flatMap((roomLocation) =>
    ['temperature', 'humidity', 'co2', 'lux'].map((metric, i) => ({
      roomLocation,
      metric,
      entityId: 'sensor.' + roomLocation.split(' ')[0].toLowerCase() + '_' + fixtures[i],
    })),
  )
  const write = (key: string, value: unknown) => call('workspace/' + key, { value, version: null }, 'PUT')
  await write('settings', settings)
  assert.equal((await call('environment'))[0].temperatureC, 22.5)
  const today = localISO(new Date(), settings.timezone).slice(0, 10)
  await write(
    'reminders',
    ['Check room sensors', 'Review equipment log', 'Verify daily backup'].map((title, i) => ({
      title,
      id: 'reminder-' + i,
      date: today,
      done: i === 0,
    })),
  )
  await write('equipment', [
    { id: 'equipment-001', name: 'Bench scale', location: 'Processing room', notes: 'Station A' },
  ])
  const rows = [
    'Autoclave run',
    'Harvest',
    'Cleaning / sanitation',
    'Petri dish record',
    'Equipment maintenance',
    'Cooling observation',
    'Harvest',
    'Cleaning / sanitation',
  ]
  let batchId = '',
    activityId = ''
  for (const [i, processType] of rows.entries()) {
    const result = await call('activities', {
      processType,
      clientRequestId: 'visual-activity-' + i,
      operator: 'Test operator',
      activityDateTime: new Date(Date.now() - (rows.length - i) * 360000).toISOString(),
      sensorInputs: settings.sensors,
      ...(i === 0 ? { jarCount: 42, createJarLabels: true } : { batchId }),
      detailsJson:
        processType === 'Harvest'
          ? { freshYield: '560', dryYield: '82' }
          : processType === 'Petri dish record'
            ? { recordId: 'TEST-062' }
            : {},
    })
    batchId = result.batchId
    activityId = result.activityId
  }
  const b = await call('batches/' + batchId + '?compact=1')
  const checks: Record<string, string> = {
    home: 'home',
    batches: 'batches',
    batch: 'batch/' + batchId,
    timeline: 'batch/' + batchId + '?tab=timeline',
    photos: 'batch/' + batchId + '?tab=photos',
    related: 'batch/' + batchId + '?tab=related',
    activities: 'activities',
    detail: 'activity/' + activityId,
    log: 'log',
    form: 'log?process=Harvest&batchId=' + batchId,
    environment: 'environment',
    analytics: 'analytics',
    production: 'analytics/production',
    equipment: 'equipment',
    flasks: 'equipment/flasks',
    labels: 'labels?batchId=' + batchId,
    lookup: 'lookup?t=' + b.jars[0].qrToken,
    tools: 'tools',
    settings: 'settings',
    sensors: 'settings/sensors',
    backup: 'backup',
    migration: 'migration',
    queue: 'queue',
    trash: 'trash',
    notifications: 'notifications',
  }
  const routes = Object.entries(checks)
  const sizes = [
    [1366, 768],
    [360, 800],
    [412, 915],
    [768, 1024],
    [1920, 1080],
  ]
  for (const [width, height] of sizes) {
    for (const mode of ['light', 'dark'] as const) {
      const p = await browser.newPage({ viewport: { width, height }, colorScheme: mode })
      p.on('pageerror', (e) => problems.push(e.message))
      await p.goto(base)
      await p.getByText('Recent activity').waitFor()
      for (const [name, route] of routes) {
        const location = base + '/#' + route
        await p.goto(location)
        await p.waitForFunction(() => document.querySelector('main h1') && !document.querySelector('.skeleton'))
        await p.waitForTimeout(110)
        await p.locator('main > :nth-child(2)').first().waitFor({ timeout: 7000 })
        if (name === 'home') {
          await p.locator('.overview strong').first().waitFor()
          await p.evaluate(() => document.fonts.ready)
          const readable = await p.locator('.overview strong').evaluateAll((values) =>
            values.length === 4 && values.every((value) => {
              const rect = value.getBoundingClientRect()
              const label = value.previousElementSibling!.getBoundingClientRect()
              return rect.top >= label.bottom && rect.height <= parseFloat(getComputedStyle(value).lineHeight) + 1
            }),
          )
          if (!readable) problems.push(`Home metric placement at ${width} in ${mode} mode`)
        }
        if (name === 'labels') await p.locator('.label-sheet img').first().waitFor()
        if (name === 'lookup') await p.getByText('Open jar').waitFor()
        if (name === 'production') await p.locator('.report-bars').waitFor()
        if (await p.getByRole('alert').count())
          problems.push(name + ' ' + (await p.getByRole('alert').allTextContents()).join())
        await save(p, name + '-' + width + '-' + mode)
        if (width === 1366 && mode === 'light' && name === 'labels') {
          await p.emulateMedia({ media: 'print' })
          await save(p, 'print-label')
          await p.pdf({ path: path.join(out, 'label.pdf'), preferCSSPageSize: true })
          await p.emulateMedia({ media: 'screen' })
        }
      }
      if (width === 1366 && mode === 'light') {
        await p.goto(base + '/#analytics')
        const url = await p.getByText('Print / PDF', { exact: true }).getAttribute('href')
        await p.goto(new URL(url!, base + '/').href)
        await p.emulateMedia({ media: 'print' })
        await save(p, 'print-report')
      } else if (width === 360) {
        await p.getByRole('button', { name: 'More', exact: true }).click()
        await save(p, 'more-' + mode)
        await p.keyboard.press('Escape')
        await p.getByRole('link', { name: 'Log', exact: true }).click()
        await p.getByRole('heading', { name: 'Quick log' }).waitFor()
        await p.goBack()
        await p.getByRole('heading', { name: 'Notifications' }).waitFor()
      }
      console.log(width, mode, problems)
      await p.close()
    }
  }
  assert.deepEqual(problems, [])
  console.log('All viewport and theme checks passed.')
} finally {
  await browser.close()
  api.kill()
  stub.close()
  await once(api, 'exit')
  rmSync(dir, { recursive: true, force: true })
}
