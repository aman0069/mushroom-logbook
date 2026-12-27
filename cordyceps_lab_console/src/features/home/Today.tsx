import { useState } from 'react'
import { CalendarCheck, Plus } from 'lucide-react'
import { useLab, type Reminder } from '../../app/context'
import { newId } from '../../services/queue'
import Dialog from '../../components/Dialog'

export default function Today({ today }: { today: string }) {
  const { reminders, save } = useLab()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const ordered = [...reminders].sort((a, b) => a.date.localeCompare(b.date))
  const due = ordered.filter((r) => r.date === today || (r.date < today && !r.done))
  const later = ordered.filter((r) => r.date > today)
  async function update(items: Reminder[]) {
    setError('')
    setBusy(true)
    try {
      await save('reminders', items)
      setOpen(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const task = (r: Reminder) => (
    <label key={r.id} className="task">
      <input
        type="checkbox"
        disabled={busy}
        checked={r.done}
        onChange={() => update(reminders.map((i) => (i.id === r.id ? { ...i, done: !i.done } : i)))}
      />
      <span>
        {r.done ? <s>{r.title}</s> : r.title}
        {r.date !== today && (
          <small className={r.date < today ? 'warning' : 'muted'}> {r.date.split('-').reverse().join('/')}</small>
        )}
      </span>
    </label>
  )
  return (
    <section className="panel">
      <div className="between">
        <h2>Today</h2>
        <button
          className="link"
          onClick={() => {
            setOpen(true)
            setError('')
          }}
        >
          <Plus />
          Add reminder
        </button>
      </div>
      {due.length ? (
        due.map(task)
      ) : (
        <div className="empty">
          <CalendarCheck />
          <strong>All clear for today</strong>Add a reminder to schedule a task.
        </div>
      )}
      {!!later.length && (
        <details>
          <summary>Upcoming ({later.length})</summary>
          {later.map(task)}
        </details>
      )}
      {error && !open && <p role="alert">{error}</p>}
      {open && (
        <Dialog title="Add reminder" close={() => setOpen(false)}>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              const form = new FormData(event.currentTarget)
              void update([
                ...reminders,
                { id: newId(), title: String(form.get('title')), date: String(form.get('date')), done: false },
              ])
            }}
          >
            <label>
              Task
              <input autoFocus required name="title" maxLength={160} />
            </label>
            <label>
              Due date
              <input type="date" required name="date" defaultValue={today} />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy}>
              Save reminder
            </button>
          </form>
        </Dialog>
      )}
    </section>
  )
}
