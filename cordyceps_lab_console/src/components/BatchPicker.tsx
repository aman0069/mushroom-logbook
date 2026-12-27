import { useState } from 'react'
import { useDebounce, useQuery } from '../app/hooks'
type Option = { id: string; batchCode: string }

export default function BatchPicker({
  value,
  onChange,
  required = false,
}: {
  value: string
  onChange: (id: string) => void
  required?: boolean
}) {
  const [search, setSearch] = useState('')
  const q = useDebounce(search)
  const { data, error } = useQuery<Option[]>('batches?compact=1&limit=30&status=all&q=' + encodeURIComponent(q))
  const selected = useQuery<Option>(
    value && data && !data.some((b) => b.id === value) ? 'batches/' + encodeURIComponent(value) + '?compact=1' : null,
  )
  return (
    <div className="picker">
      <label>
        Batch
        <select value={value} required={required} onChange={(e) => onChange(e.target.value)}>
          <option value="">{required ? 'Choose a batch' : 'No selection'}</option>
          {value && !data?.some((b) => b.id === value) && (
            <option value={value}>{selected.data?.batchCode || 'Selected batch'}</option>
          )}
          {data?.map((b) => (
            <option value={b.id} key={b.id}>
              {b.batchCode}
            </option>
          ))}
        </select>
      </label>
      {(q || search || data?.length === 30) && (
        <input
          type="search"
          aria-label="Find batch by code"
          placeholder="Find by code"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      {(error || selected.error) && <p role="alert">{error || selected.error}</p>}
    </div>
  )
}
