import assert from 'node:assert/strict'

const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

export async function checkRecords(api: string) {
  async function request(path: string, method = 'GET', body?: unknown, status = 200) {
    const response = await fetch(api + path, {
      method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const result = await response.json()
    assert.equal(response.status, status, `${method} ${path} ${JSON.stringify(result).slice(0, 400)}`)
    return result
  }
  const post = (body: object, status = 201) => request('/activities', 'POST', body, status)
  const input = { processType: 'Petri dish record', clientRequestId: 'dish-new-001', detailsJson: { recordId: 'D-1' } }
  await post({ ...input, detailsJson: {} }, 400)
  await post({ ...input, photos: [{ name: 'bad.jpg', dataUrl: 'data:image/jpeg;base64,AAAA' }] }, 400)
  const dish = await post({ ...input, photos: [{ name: 'pixel.png', dataUrl: 'data:image/png;base64,' + image }] })
  await post({ ...input, clientRequestId: 'dish-new-002' }, 400)
  assert.equal((await request('/lab-scan?t=dish:' + dish.activityId)).activity.id, dish.activityId)
  const path = '/activities/' + dish.activityId
  const record = await request(path)
  assert.equal(record.createdAt, record.timestamp)
  assert.equal(record.photos.length, 1)
  assert.equal(record.photos[0].data, undefined)
  const photoUrl = api + '/photos/' + record.photos[0].id
  const data = await fetch(photoUrl)
  assert.equal(data.headers.get('content-type'), 'image/png')
  assert.equal(Buffer.from(await data.arrayBuffer()).toString('base64'), image)
  await request(path, 'DELETE', { version: 1, reason: 'Test', operator: 'Reviewer' })
  await request(path, 'GET', undefined, 404)
  assert.equal((await fetch(photoUrl)).status, 404)
  assert.equal((await request('/activities?deleted=1&id=' + dish.activityId))[0].deletionReason, 'Test')
  assert.equal((await request('/activities?q=D-1')).length, 0)
  assert.equal((await request('/reports/cultivation?process=Petri%20dish%20record')).total, 0)
  assert.equal((await request(path + '/audit'))[0].operator, 'Reviewer')
  await request(path + '/restore', 'POST', { version: 2, operator: 'Reviewer' })
  assert.equal((await request('/reports/cultivation?process=Petri%20dish%20record')).total, 1)
  assert.equal((await fetch(photoUrl)).status, 200)

  const run = await post({
    processType: 'Autoclave run', activityDateTime: '2025-10-10T02:00:00Z',
    clientRequestId: 'check-new-001', jarCount: 3, createJarLabels: true,
  })
  const batchPath = '/batches/' + run.batchId
  const batch = await request(batchPath + '?compact=1')
  assert.equal(batch.activityLogs, undefined)
  assert.equal(batch.jars.length, 3)
  const changes = { version: batch.version, currentLocation: 'North', rack: 'R', shelf: 'S', operator: 'Reviewer' }
  await request(batchPath, 'PATCH', changes)
  await request(batchPath, 'PATCH', changes, 409)
  const search = await request('/batches?compact=1&location=North')
  assert.equal(search[0].rack, 'R')
  assert.equal(search[0].jars, undefined)
  assert.equal((await request(batchPath + '/audit'))[0].operator, 'Reviewer')
  assert.equal((await request('/lab-scan?t=' + batch.batchCode)).record.id, batch.id)
  assert.equal((await request('/lab-scan?t=LC-001')).kind, 'flask')

  const loss = {
    processType: 'Contamination observation', batchId: batch.id, clientRequestId: 'check-loss-001',
    jarIds: [batch.jars[0].id], detailsJson: { jarsCulled: '2', stage: 'Recorded', contaminationType: 'Test' },
  }
  await post(loss)
  await post({ ...loss, detailsJson: { ...loss.detailsJson, jarsCulled: '1' }, clientRequestId: 'check-loss-002' }, 400)
  await post({ ...loss, jarIds: [batch.jars[1].id], clientRequestId: 'check-loss-003' }, 400)
  await request('/activities/' + run.activityId, 'PATCH', { operator: '', notes: '', details: {}, jarCount: 1 }, 400)
  assert.equal((await request(batchPath)).jarCount, 3)
  await post({ processType: 'Harvest', batchId: batch.id, detailsJson: { dryYield: '-1' }, clientRequestId: 'invalid-yield' }, 400)

  const concurrent = { processType: 'Cleaning / sanitation', clientRequestId: 'simultaneous-test-001' }
  const responses = await Promise.all([1, 2, 3].map(() => fetch(api + '/activities', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(concurrent),
  })))
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 200, 201])
  assert.equal((await request('/activities?clientRequestId=simultaneous-test-001')).length, 1)

  const backup = await request('/backups', 'POST', {}, 201)
  const base = '/backups/' + backup.id
  assert.equal((await request('/backups'))[0].id, backup.id)
  const download = await fetch(api + base)
  assert.equal(download.status, 200)
  assert.equal((await download.arrayBuffer()).byteLength, backup.bytes)
  await request(base + '/restore', 'POST', { confirm: backup.id }, 400)
  await request(path, 'DELETE', { version: 3 })
  const extra = await post({ processType: 'Cleaning / sanitation', clientRequestId: 'after-snapshot' })
  const preview = await request(base + '/preview')
  assert.equal(preview.verified, true)
  assert.equal(preview.photos, 1)
  assert.equal(preview.currentActivities, preview.activities + 1)
  assert.equal(preview.duplicates, preview.activities)
  await request(base + '/restore', 'POST', { confirm: 'wrong-id' }, 400)
  const result = await request(base + '/restore', 'POST', { confirm: backup.id })
  assert.equal((await request(path)).version, 3)
  assert.equal((await fetch(photoUrl)).status, 200)
  await request('/activities/' + extra.activityId, 'GET', undefined, 404)
  const rollback = '/backups/' + result.rollbackId
  assert.equal((await request(rollback + '/preview')).activities, preview.currentActivities)
  await request(rollback + '/restore', 'POST', { confirm: result.rollbackId })
  assert.equal((await request('/activities/' + extra.activityId)).id, extra.activityId)
  assert.equal((await fetch(photoUrl)).status, 404)
  console.log('Record tests passed: photos, validation, versions, trash, audit, QR, balances, concurrent replay, online backup and rollback.')
}
