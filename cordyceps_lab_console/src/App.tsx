import { useCallback, useEffect, useState } from 'react'
import { request, send } from './api'
import { LabContext, type Collections, type Workspace } from './app/context'
import { preference, usePreference } from './app/hooks'
import { useQueue } from './services/queue'
import Shell from './app/Shell'

function themeFor(mode: string) {
  if (mode === 'dark' || mode === 'light') return mode
  if (mode === 'ha') {
    try {
      const host = window.parent.document.querySelector('home-assistant') as
        (HTMLElement & { hass?: { themes: { darkMode: boolean } } }) | null
      const dark = host?.hass?.themes.darkMode
      if (typeof dark === 'boolean') return dark ? 'dark' : 'light'
    } catch {
      /* cross-origin iframe, use system scheme */
    }
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export default function App() {
  const [workspace, setWorkspace] = useState<Workspace>()
  const [problem, setProblem] = useState('')
  const [toast, notify] = useState('')
  const [operator, setOperator] = usePreference('operator')
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((v) => v + 1), [])
  const queue = useQueue(refresh)
  useEffect(() => {
    const theme = () => {
      document.documentElement.dataset.theme = themeFor(preference('theme', 'system'))
    }
    const scheme = matchMedia('(prefers-color-scheme: dark)')
    theme()
    scheme.addEventListener('change', theme)
    window.addEventListener('lab-theme', theme)
    window.addEventListener('focus', theme)
    return () => {
      scheme.removeEventListener('change', theme)
      window.removeEventListener('lab-theme', theme)
      window.removeEventListener('focus', theme)
    }
  }, [])
  useEffect(() => {
    const ctrl = new AbortController()
    request<Workspace>('workspace', { signal: ctrl.signal })
      .then((data) => {
        setWorkspace(data)
        setProblem('')
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) setProblem(err.message)
      })
    return () => ctrl.abort()
  }, [revision])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => notify(''), 4000)
    return () => clearTimeout(timer)
  }, [toast])
  if (!workspace)
    return (
      <main className="empty">
        {problem ? (
          <>
            <p role="alert">{problem}</p>
            <button onClick={refresh}>Retry connection</button>
          </>
        ) : (
          <p role="status">Opening AryaShrooms LabOS…</p>
        )}
      </main>
    )
  async function save<K extends keyof Collections>(key: K, value: Collections[K]) {
    const result = await send<{ value: Collections[K]; version: string }>(
      'workspace/' + key,
      { value, version: workspace!.versions[key] ?? null },
      'PUT',
    )
    setWorkspace(
      (prev) => prev && { ...prev, [key]: result.value, versions: { ...prev.versions, [key]: result.version } },
    )
    refresh()
  }
  const { settings, reminders, equipment } = workspace
  return (
    <LabContext.Provider
      value={{
        settings,
        reminders,
        equipment,
        save,
        saveSettings: (patch) => save('settings', { ...settings, ...patch }),
        operator,
        setOperator,
        timezone: settings.timezone,
        rooms: settings.rooms,
        sensors: settings.sensors,
        refresh,
        revision,
        notify,
        pending: queue.pending,
        failed: queue.failed,
      }}
    >
      <Shell storageError={queue.unavailable} problem={problem} />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </LabContext.Provider>
  )
}
