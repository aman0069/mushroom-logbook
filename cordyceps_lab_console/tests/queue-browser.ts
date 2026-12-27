import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, type Browser, type Page } from 'playwright-core'

assert.ok(existsSync('dist/index.html'), 'Run npm run build before this test.')
const temp = mkdtempSync(path.join(tmpdir(), 'labos-browser-'))
const env = { ...process.env, DATABASE_URL: 'file:' + path.join(temp, 'test.db'), HA_TOKEN: '', SUPERVISOR_TOKEN: '', HA_URL: '' }
const host = '127.0.0.1'
const prefix = '/api/hassio_ingress/synthetic-session/'
const listen = async (server: Server) => {
  server.listen(0, host)
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return address.port
}
const socket = createServer()
const port = await listen(socket)
socket.close()
await once(socket, 'close')
execFileSync(process.execPath, ['--import', 'tsx', 'server/migrate.ts'], { env })
const api = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...env, PORT: String(port) }, stdio: 'inherit' })
let loseReceipt = false
const postStatuses: number[] = []
const unexpectedPaths: string[] = []
// Strip the same kind of prefix as HA Ingress. A root-relative API, asset or
// photo URL would bypass this prefix and fail the test.
const proxy = createServer((req, res) => {
  const url = req.url ?? ''
  if (!url.startsWith(prefix)) {
    if (url !== '/favicon.ico') unexpectedPaths.push(url)
    res.writeHead(404).end()
    return
  }
  const target = '/' + url.slice(prefix.length)
  const upstream = request({ host, port, path: target, method: req.method, headers: req.headers }, remote => {
    if (target === '/api/activities' && req.method === 'POST') {
      postStatuses.push(remote.statusCode!)
      if (loseReceipt) {
        loseReceipt = false
        remote.resume()
        res.writeHead(502, {'Content-Type':'application/json'}).end(JSON.stringify({error:'Lost upstream response'}))
        return
      }
    }
    res.writeHead(remote.statusCode!, remote.headers)
    remote.pipe(res)
  })
  upstream.on('error', () => res.writeHead(502).end())
  req.pipe(upstream)
})
const base = 'http://' + host + ':' + await listen(proxy) + prefix
async function rows() {
  const response = await fetch(base + 'api/activities')
  assert.ok(response.ok)
  return await response.json() as { id: string; activityDateTime: string; notes: string; clientRequestId: string; photos: {id:string}[] }[]
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const status = (page: Page, text: string) => page.getByText(text, {exact:true}).first().waitFor({timeout:15_000})
const pending = (page: Page) => status(page, 'Pending')
const empty = (page: Page) => status(page, 'No drafts or unsynced activities on this device.')
let browser: Browser | undefined

try {
  for (let i=0; i<100; i++) {
    if (api.exitCode !== null) throw Error('Isolated API exited before startup.')
    if ((await fetch(base+'api/health')).ok) break
    await delay(100)
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
  const context = await browser.newContext({ viewport: {width:360,height:800}, timezoneId:'America/New_York' })
  context.setDefaultTimeout(8_000)
  const errors: string[]=[]
  context.on('page', page => page.on('pageerror', err => errors.push(err.message)))
  const tab = await context.newPage()
  const start = async () => {
    await tab.goto(base+'#log')
    await button(tab, 'Other / custom activity').click()
    await tab.getByLabel('Operator', {exact:true}).fill('Test operator')
  }

  // Drafts include attachments. Loading them later must preserve the lab
  // wall time even when the browser itself is in another time zone.
  await start()
  await button(tab,'Save activity').click()
  await status(tab,'Describe the activity or add a note.')
  await tab.getByLabel('Date and time').fill('2026-04-07T09:15')
  await tab.getByLabel('Notes').fill('Pending test record')
  await tab.getByLabel('Attach photos').setInputFiles('icon.png')
  await button(tab, 'Remove icon.jpg').waitFor()
  await status(tab, 'Draft saved on this device')
  await tab.reload()
  await tab.goto(base+'#queue')
  await tab.getByRole('link', {name:'Resume draft'}).click()
  await button(tab, 'Remove icon.jpg').waitFor()
  assert.equal(await tab.getByLabel('Notes').inputValue(), 'Pending test record')
  assert.equal(await tab.getByLabel('Date and time').inputValue(), '2026-04-07T09:15')
  assert.equal((await rows()).length,0)

  // Submit with no network. On recovery, lose the successful receipt after
  // commit. Both tabs can see the queue, but only one may post per attempt.
  await context.setOffline(true)
  await button(tab,'Save activity').click()
  await pending(tab)
  assert.equal((await rows()).length,0)
  loseReceipt = true
  await context.setOffline(false)
  await tab.reload()
  const other = await context.newPage()
  await other.goto(base+'#queue')
  await pending(other)
  await pending(tab)
  await tab.getByText(/2 attempts/).waitFor({timeout:15_000})
  assert.deepEqual(postStatuses, [201])
  await pending(other)
  const retryButtons=await Promise.all([button(tab,'Retry').elementHandle(),button(other,'Retry').elementHandle()])
  await Promise.all(retryButtons.map(btn => {
    assert.ok(btn)
    return btn.evaluate(el => (el as HTMLButtonElement).click())
  }))
  await Promise.all([empty(tab),empty(other)])
  assert.deepEqual(postStatuses,[201,200])
  const [entry,...extra] = await rows()
  assert.equal(extra.length,0)
  assert.equal(entry.notes,'Pending test record')
  assert.equal(entry.activityDateTime,'2026-04-07T03:45:00.000Z')
  assert.equal(entry.photos.length,1)
  assert.ok((await fetch(base+'api/photos/'+entry.photos[0].id)).ok)
  await other.close()

  // An explicit validation failure must stay visible for correction and
  // retain the original key when the operator submits the corrected draft.
  let rejectedId = ''
  await tab.route('**/api/activities', async route => {
    rejectedId = route.request().postDataJSON().clientRequestId
    await route.fulfill({status:400,json:{error:'Synthetic validation failure'}})
  }, {times:1})
  await start()
  await tab.getByLabel('Notes').fill('Before correction')
  await button(tab,'Save activity').click()
  await status(tab,'Failed')
  await button(tab,'Correct entry').click()
  await tab.getByLabel('Notes').fill('Corrected')
  await button(tab,'Save activity').click()
  await tab.waitForURL('**/#activity/*')
  await tab.locator('.record-notes').filter({hasText:'Corrected'}).waitFor()
  assert.equal((await rows()).find(row=>row.notes==='Corrected')?.clientRequestId,rejectedId)
  await button(tab,'Edit').click()
  await tab.getByLabel('Notes').fill('Updated')
  await button(tab,'Save changes').click()
  await tab.locator('.record-notes').filter({hasText:'Updated'}).waitFor()
  await button(tab,'Move to Trash').click()
  await button(tab,'Confirm move to Trash').click()
  await tab.waitForURL('**/#activities')
  assert.equal((await rows()).length,1)
  await tab.goto(base+'#trash')
  await tab.locator('button.history-heading').click()
  await button(tab,'Restore').click()
  await button(tab,'Restore activity').click()
  await status(tab,'No deleted activities found')
  assert.equal((await rows()).length,2)

  // Real legacy storage keys, malformed data, duplicate and missing references.
  // Preview must have no operational side effects, even for complete entries.
  const token='12345678-1234-1234-1234-123456789abc'
  const payload={clientRequestId:'legacy-pending-001',operator:'Recovered',activityDateTime:'2024-02-03T10:15:00.000Z',processType:'Cleaning / sanitation'}
  const unknown={...payload,clientRequestId:'legacy-pending-002',batchId:'unknown-batch'}
  const original={
    'cordyceps.pendingActivities':JSON.stringify([payload,unknown,payload].map(body=>({clientRequestId:body.clientRequestId,payload:body}))),
    'cordyceps.labSettings':JSON.stringify({operatorName:'Recovered'}),
    'cml_f43_agar-batch-id':JSON.stringify('FORM-42'),
    'cml_f43_qr-opaque-ids':JSON.stringify({'old-J001':token}),
    'cml_f43_broken':'{',
  }
  await tab.evaluate(entries=>{for(const [key,value] of Object.entries(entries))localStorage.setItem(key,value)},original)
  await tab.goto(base+'#migration')
  await button(tab,'Preview import').click()
  await status(tab,'Unknown batch.')
  await status(tab,'Duplicate pending row 3.')
  assert.ok(await button(tab,'Confirm selected imports').isDisabled())
  assert.equal((await rows()).length,2)
  assert.equal((await fetch(base+'api/lab-scan?t='+token)).status,404)
  const choices = tab.getByRole('checkbox')
  assert.equal(await choices.count(),5)
  for(const choice of await choices.all()) if (await choice.isEnabled()) await choice.check()
  await button(tab,'Confirm selected imports').click()
  await status(tab,'Import report')
  const saved = await rows()
  assert.equal(saved.length,3)
  assert.equal(saved.find(row=>row.clientRequestId===payload.clientRequestId)?.activityDateTime,payload.activityDateTime)
  const lookup=await (await fetch(base+'api/lab-scan?t='+token)).json()
  assert.equal(lookup.record.code,'old-J001')
  await button(tab,'Preview import').click()
  await status(tab,'Already recorded.')
  assert.ok(await tab.getByLabel(/Previously recovered/).isDisabled())
  assert.deepEqual(await tab.evaluate(keys=>Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)])),Object.keys(original)),original)
  await tab.goto(base+'#queue')
  await tab.getByRole('link',{name:'Resume draft'}).click()
  assert.equal(await tab.getByLabel('Record ID').inputValue(),'FORM-42')
  assert.equal(await tab.getByLabel('Date and time').inputValue(),'')
  // A second tab with an out-of-date revision cannot overwrite the editable
  // draft or submit a stale value after a concurrent local edit.
  const stale = await context.newPage()
  await stale.goto(tab.url())
  await stale.getByLabel('Record ID').waitFor()
  await tab.getByLabel('Notes').fill('Newer edit')
  await status(tab,'Draft saved on this device')
  await stale.getByLabel('Notes').fill('Stale edit')
  await stale.getByText(/draft changed elsewhere/i).waitFor()
  await stale.getByLabel('Date and time').fill('2026-04-07T09:15')
  await button(stale,'Save activity').click()
  await stale.getByRole('alert').filter({hasText:/draft changed elsewhere/i}).waitFor()
  assert.equal((await rows()).length,3)
  await tab.reload()
  assert.equal(await tab.getByLabel('Notes').inputValue(),'Newer edit')
  await stale.close()
  assert.deepEqual(errors,[])
  assert.deepEqual(unexpectedPaths,[])
  console.log('Browser checks passed for Ingress, drafts, offline recovery, concurrent retries, photos, corrections, Trash, restore and legacy preview and import.')
} finally {
  await browser?.close()
  proxy.close()
  proxy.closeAllConnections()
  if (api.exitCode === null) {
    api.kill('SIGTERM')
    await once(api,'exit')
  }
  rmSync(temp,{recursive:true,force:true})
}
