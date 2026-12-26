export function dateTime(value: string, timezone: string) {
  return new Date(value).toLocaleString('en-GB', {
    timeZone: timezone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
}

export function localISO(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const fields = Object.fromEntries(parts.map((p) => [p.type, p.value]))
  return fields.year + '-' + fields.month + '-' + fields.day + 'T' + fields.hour + ':' + fields.minute
}

export function utcISO(local: string, timezone: string) {
  const stamp = local.length === 10 ? local + 'T00:00' : local.slice(0, 16)
  const target = Date.parse(stamp + ':00Z')
  let candidate = target
  for (let i = 0; i < 4; i++) {
    const formatted = localISO(new Date(candidate), timezone)
    if (formatted === stamp) return new Date(candidate).toISOString()
    candidate += target - Date.parse(formatted + ':00Z')
  }
  throw new RangeError('This local date or time does not exist.')
}
