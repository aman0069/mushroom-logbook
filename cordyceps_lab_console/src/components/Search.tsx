import { useState } from 'react'
import { useLab } from '../app/context'
import { useDebounce, useQuery } from '../app/hooks'
import Dialog from './Dialog'

export default function Search({ close }: { close: () => void }) {
  const [value, setValue] = useState('')
  const { equipment } = useLab()
  const q = useDebounce(value.trim())
  const arg = '?limit=6&compact=1&q=' + encodeURIComponent(q)
  const batches = useQuery<{ id: string; batchCode: string }[]>(q ? 'batches' + arg : null)
  const logs = useQuery<{ id: string; type: string; operator: string }[]>(q ? 'activities' + arg : null)
  const matches = equipment.filter((r) => r.name.toLowerCase().includes(q.toLowerCase())).slice(0, 5)
  return (
    <Dialog title="Search the lab" close={close}>
      <input
        type="search"
        aria-label="Search records"
        autoFocus
        placeholder="Batch, jar, activity, operator or equipment"
        maxLength={200}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      {q && (
        <div
          className="stack"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('a')) close()
          }}
        >
          {batches.error || logs.error ? (
            <p role="alert">{batches.error || logs.error}</p>
          ) : (
            <>
              {batches.data?.map((b) => (
                <a key={b.id} href={'#batch/' + b.id}>
                  Batch · {b.batchCode}
                </a>
              ))}
              {logs.data?.map((a) => (
                <a key={a.id} href={'#activity/' + a.id}>
                  {a.type} · {a.operator || 'Operator unknown'}
                </a>
              ))}
              {matches.map((r) => (
                <a key={r.id} href={'#equipment/' + r.id}>
                  Equipment · {r.name}
                </a>
              ))}
              {logs.data?.length === 0 && batches.data?.length === 0 && !matches.length && (
                <p className="muted">No matching records.</p>
              )}
              {!!logs.data?.length && <a href={'#activities?q=' + encodeURIComponent(q)}>All matching activities</a>}
            </>
          )}
          <a href={'#lookup?t=' + encodeURIComponent(q)}>Look up as a label</a>
        </div>
      )}
    </Dialog>
  )
}
