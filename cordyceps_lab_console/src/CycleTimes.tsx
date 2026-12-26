
export function oneHourLater(start: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) return ''
  return String((Number(start.slice(0, 2)) + 1) % 24).padStart(2, '0') + start.slice(2)
}

export function cycleTimes(startTime: string) {
  return { startTime, endTime: oneHourLater(startTime) }
}

type Times = ReturnType<typeof cycleTimes>

export function CycleTimes({ startTime, endTime, onChange, prefix = '' }: Times & {
  onChange: (times: Times) => void
  prefix?: string
}) {
  const suggested = oneHourLater(startTime)
  return <>
    <label className="field">Start time
      <input type="time" name="detail-startTime" aria-label={prefix + 'Start time'} value={startTime}
        onChange={event => onChange(cycleTimes(event.target.value))} />
    </label>
    <div>
      <label className="field">End time
        <input type="time" name="detail-endTime" aria-label={prefix + 'End time'} value={endTime}
          onChange={event => onChange({ startTime, endTime: event.target.value })} />
      </label>
      {startTime && <div className="muted">
        {endTime && endTime < startTime && 'Next day · '}
        {suggested === endTime ? '1 hour after start' :
          <button type="button" className="link" onClick={() => onChange(cycleTimes(startTime))}>Use 1 hour</button>}
      </div>}
    </div>
  </>
}

