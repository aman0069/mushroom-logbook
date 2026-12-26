import { useEffect, useState } from 'react'
import { lookup } from './service'

export default function Lookup({ initial = '' }: { initial?: string }) {
  const [input, setInput] = useState(initial)
  const [token, setToken] = useState(initial)
  const [tick, setTick] = useState(0)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Awaited<ReturnType<typeof lookup>>>()
  useEffect(() => {
    if (!token) return
    let live = true
    setError('')
    setResult(undefined)
    lookup(token)
      .then((r) => {
        if (live) setResult(r)
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [token, tick])
  return (
    <section className="panel stack">
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault()
          setToken(input)
          setTick((t) => t + 1)
        }}
      >
        <label>
          Scan or paste a label
          <input
            autoFocus
            value={input}
            required
            onChange={(e) => setInput(e.target.value)}
            placeholder="QR value, scan link or code"
          />
        </label>
        <button className="primary">Look up</button>
      </form>
      {error ? (
        <p role="alert">{error}</p>
      ) : result ? (
        <div className="stack">
          <h2>{result.code}</h2>
          <div className="row">
            <a className="button" href={result.href}>
              Open {result.kind}
            </a>
            {result.batch && <a href={'#batch/' + result.batch}>View batch</a>}
            {result.log && (
              <a className="button primary" href={result.log}>
                Log activity
              </a>
            )}
          </div>
        </div>
      ) : token ? (
        <p>Looking up label…</p>
      ) : (
        <p className="muted">
          Accepts existing batch and jar links, IDs from migrated worksheets, and new QR values.
        </p>
      )}
    </section>
  )
}
