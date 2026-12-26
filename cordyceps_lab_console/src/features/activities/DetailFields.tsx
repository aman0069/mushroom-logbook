import { CycleTimes } from '../../CycleTimes'
import { useLab } from '../../app/context'
import { detailFields, displayKey, groups, processLabel, type Detail, type Fields } from './fields'

export function ProcessOptions() {
  return <>{Object.entries(groups).map(([group, names]) => <optgroup key={group} label={group}>
    {names.map(name => <option key={name} value={name}>{processLabel(name)}</option>)}
  </optgroup>)}</>
}

export default function DetailFields({ process, values, change, legacy = false }: {
  process: string; values: Fields; change: (patch: Fields) => void; legacy?: boolean
}) {
  const { rooms, equipment } = useLab()
  const fields: Detail[] = [...detailFields(process)]
  if (legacy) {
    for (const key of Object.keys(values)) {
      if (!fields.some(([name]) => name === key) && key !== 'autoclaveCycleNumber' && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)) fields.push([key, displayKey(key)])
    }
  }
  return <>
    {fields.map(([key, label, kind, min, max]) => {
      if (key === 'endTime') return null
      if (key === 'startTime') return <CycleTimes key={key} startTime={values.startTime ?? ''} endTime={values.endTime ?? ''} onChange={change} />
      const list = key === 'equipmentId' ? 'log-equipment' : ['sourceLocation', 'location', 'destination'].includes(key) ? 'log-rooms' : undefined
      const numeric = kind === 'integer' || kind === 'decimal'
      const props = { value: values[key] ?? '', name: key, required: key === 'recordId' }
      return <label key={key}>{label}
        {kind === 'status' ? <select {...props} onChange={e => change({ [key]: e.target.value })}>
          <option value="">Not recorded</option><option>Pass</option><option>Fail</option>
        </select> : <input {...props} onChange={e => change({ [key]: e.target.value })} list={list}
          type={numeric ? 'number' : 'text'} min={numeric ? min ?? 0 : undefined} max={max}
          step={kind === 'decimal' ? 'any' : kind === 'integer' ? 1 : undefined}
          inputMode={kind === 'decimal' ? 'decimal' : kind === 'integer' ? 'numeric' : undefined} maxLength={5000} />}
      </label>
    })}
    <datalist id="log-rooms">{rooms.map(room => <option key={room}>{room}</option>)}</datalist>
    <datalist id="log-equipment">{equipment.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</datalist>
  </>
}
