import type { RequestHandler } from 'express'
import { prisma } from './db'

function attachmentDate(date = new Date()) {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function csvCell(value: string | number | null | undefined) {
  const text = String(value ?? '')
  const safe = typeof value === 'string' && /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

const csvHeadings = [
  'Activity ID', 'Activity timestamp (UTC)', 'Process', 'Batch ID', 'Batch code', 'Batch strain',
  'Jar code', 'Flask code', 'Operator', 'Jar count', 'Fresh yield (g)', 'Dry yield (g)',
  'Description', 'Notes', 'Activity details (JSON)', 'Sensor snapshots (JSON)',
  'Drying method', 'Quality observation', 'Affected jar count', 'Contamination type', 'Disposition', 'Record saved at (UTC)',
]

function readDetails(detailsJson: string | null) {
  try {
    const details: unknown = JSON.parse(detailsJson || '{}')
    return details && typeof details === 'object' && !Array.isArray(details) ? details as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

function nonNegativeNumber(value: unknown) {
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
  const number = typeof value === 'string' && decimal.test(value.trim()) ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 ? number : null
}

export const exportData: RequestHandler = async (_req, res, next) => {
  try {
    const [
      batches,
      jars,
      activityLogs,
      activityPhotos,
      sensorSnapshots,
      contaminationEvents,
      cultureFlasks,
      cultureFlaskLogs,
    ] = await Promise.all([
      prisma.batch.findMany({
        include: {
          jars: { orderBy: { sequenceNumber: 'asc' } },
          activityLogs: { include: { photos: true, sensorSnapshots: true }, orderBy: { activityDateTime: 'asc' } },
          photos: true,
          sensorSnapshots: true,
          contaminationEvents: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.jar.findMany({
        include: { batch: true, activityLogs: { include: { photos: true, sensorSnapshots: true } }, contaminationEvents: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.activityLog.findMany({
        include: { batch: true, jar: true, photos: true, sensorSnapshots: true, cultureFlaskLog: { include: { flask: true } } },
        orderBy: [{ activityDateTime: 'asc' }, { id: 'asc' }],
      }),
      prisma.activityPhoto.findMany({ include: { activity: true, batch: true }, orderBy: { createdAt: 'asc' } }),
      prisma.sensorSnapshot.findMany({ include: { activity: true, batch: true }, orderBy: { capturedAt: 'asc' } }),
      prisma.contaminationEvent.findMany({ include: { batch: true, jar: true }, orderBy: { createdAt: 'asc' } }),
      prisma.cultureFlask.findMany({
        include: { logs: { include: { activity: { include: { photos: true, sensorSnapshots: true } } }, orderBy: { createdAt: 'asc' } } },
        orderBy: { flaskCode: 'asc' },
      }),
      prisma.cultureFlaskLog.findMany({
        include: { flask: true, activity: { include: { photos: true, sensorSnapshots: true, batch: true, jar: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    ])

    res.setHeader('Cache-Control', 'no-store')
    res.attachment(`AryaShrooms-LabOS-data-${attachmentDate()}.json`)
    res.type('application/json').json({
      schema: 'arya-shrooms-labos-data',
      exportVersion: '1.0',
      exportedAt: new Date().toISOString(),
      batches,
      jars,
      activityLogs,
      activityPhotos,
      sensorSnapshots,
      contaminationEvents,
      cultureFlasks,
      cultureFlaskLogs,
    })
  } catch (error) {
    next(error)
  }
}

export const exportActivitiesCsv: RequestHandler = async (_req, res, next) => {
  try {
    const activities = await prisma.activityLog.findMany({
      include: {
        batch: { select: { batchCode: true, strain: true } },
        jar: { select: { jarCode: true } },
        cultureFlaskLog: { select: { flask: { select: { flaskCode: true } } } },
        sensorSnapshots: { orderBy: [{ roomLocation: 'asc' }, { id: 'asc' }] },
      },
      orderBy: [{ activityDateTime: 'asc' }, { id: 'asc' }],
    })

    const rows = activities.map((activity) => {
      const process = activity.processType || activity.type
      const details = readDetails(activity.detailsJson)
      const affectedValue = ['Contamination observation', 'Liquid culture contamination'].includes(process)
        ? nonNegativeNumber(details.affectedJarCount)
        : null
      const affectedJarCount = Number.isInteger(affectedValue) ? affectedValue : null
      const text = (key: string) => typeof details[key] === 'string' ? details[key] : null
      const isHarvest = process === 'Harvest'
      const isContamination = ['Contamination observation', 'Liquid culture contamination'].includes(process)
      const freshYield = isHarvest ? nonNegativeNumber(details.freshYield) : null
      const dryYield = isHarvest ? nonNegativeNumber(details.dryYield) : null

      return [
        activity.id,
        activity.activityDateTime.toISOString(),
        process,
        activity.batchId,
        activity.batch?.batchCode,
        activity.batch?.strain,
        activity.jar?.jarCode,
        activity.cultureFlaskLog?.flask.flaskCode,
        activity.operator,
        activity.jarCount,
        freshYield,
        dryYield,
        activity.description,
        activity.notes,
        activity.detailsJson,
        JSON.stringify(activity.sensorSnapshots.map(({ activityId, batchId, ...snapshot }) => snapshot)),
        isHarvest ? text('dryingMethod') : null,
        isHarvest ? text('quality') : null,
        affectedJarCount,
        isContamination ? text('contaminationType') : null,
        isContamination ? text('disposition') : null,
        activity.timestamp.getTime() !== activity.activityDateTime.getTime() ? activity.timestamp.toISOString() : null,
      ].map(csvCell).join(',')
    })

    res.setHeader('Cache-Control', 'no-store')
    res.type('text/csv').attachment(`AryaShrooms-LabOS-activities-${attachmentDate()}.csv`)
    res.send(`\uFEFF${[csvHeadings.map(csvCell).join(','), ...rows].join('\r\n')}\r\n`)
  } catch (error) {
    next(error)
  }
}
