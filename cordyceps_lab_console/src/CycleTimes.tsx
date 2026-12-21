import { useState } from 'react'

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
      {startTime && <div className="mt-1 text-xs text-slate-400">
        {endTime && endTime < startTime && 'Next day · '}
        {suggested === endTime ? '1 hour after start' :
          <button type="button" className="underline" onClick={() => onChange(cycleTimes(startTime))}>Use 1 hour</button>}
      </div>}
    </div>
  </>
}

export function SavedCycleTimes({ startTime, endTime }: Times) {
  const [times, setTimes] = useState({ startTime, endTime })
  return <CycleTimes {...times} onChange={setTimes} />
}

// Keep the worksheet's existing printable range format and preserve free-form legacy entries.
export function WorksheetTimes({ cycle, value, save }: { cycle: number; value: string; save: (range: string) => void }) {
  const match = value.match(/^(\d\d:\d\d)?\s*[-–]\s*(\d\d:\d\d)?(?: \(next day\))?$/)
  if (value && !match) {
    return <input aria-label={`Cycle ${cycle} start and end time`} value={value}
      onChange={event => save(event.target.value)} />
  }
  return <CycleTimes prefix={`Cycle ${cycle} `} startTime={match?.[1] ?? ''} endTime={match?.[2] ?? ''}
    onChange={({ startTime, endTime }) => save(startTime || endTime
      ? `${startTime} – ${endTime}${endTime && endTime < startTime ? ' (next day)' : ''}` : '')} />
}
