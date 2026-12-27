import { useEffect, useState } from 'react'
import {
  Bell,
  ChartColumn,
  ChevronRight,
  ClipboardList,
  Ellipsis,
  House,
  Layers3,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  QrCode,
  ScanLine,
  Search as SearchIcon,
  Settings2,
  Thermometer,
  Wrench,
  Microscope,
} from 'lucide-react'
import { useLab } from './context'
import { usePreference } from './hooks'
import { Screen, titles, useRoute } from './routes'
import Dialog from '../components/Dialog'
import Search from '../components/Search'
import { request } from '../api'

const links = [
  ['home', House],
  ['batches', Layers3],
  ['activities', ClipboardList],
  ['environment', Thermometer],
  ['analytics', ChartColumn],
  ['equipment', Microscope],
  ['labels', QrCode],
  ['tools', Wrench],
  ['settings', Settings2],
] as const

export default function Shell({ storageError, problem }: { storageError: boolean; problem: string }) {
  const route = useRoute()
  const { operator, pending, failed, refresh, timezone } = useLab()
  const [slim, setSlim] = usePreference('sidebar', 'expanded')
  const [modal, setModal] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const close = () => setModal('')
  const active: Record<string, string> = {
    batch: 'batches',
    activity: 'activities',
    trash: 'activities',
    queue: 'activities',
    reports: 'analytics',
    lookup: 'labels',
    backup: 'settings',
    migration: 'settings',
  }
  const current = active[route.name] || route.name
  useEffect(() => {
    const check = () =>
      request<{ ok: boolean }>('health', { signal: AbortSignal.timeout(7000) })
        .then((r) => setOnline(r.ok))
        .catch(() => setOnline(false))
    const lost = () => setOnline(false)
    const resume = () => {
      void check()
      refresh()
    }
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setModal('search')
      }
    }
    const interval = setInterval(() => {
      if (!document.hidden) void check()
    }, 60000)
    window.addEventListener('offline', lost)
    window.addEventListener('online', resume)
    window.addEventListener('keydown', key)
    return () => {
      clearInterval(interval)
      window.removeEventListener('offline', lost)
      window.removeEventListener('online', resume)
      window.removeEventListener('keydown', key)
    }
  }, [refresh])
  const collapsed = slim === 'compact'
  const nav = links.map(([name, Icon]) => (
    <a
      key={name}
      title={titles[name]}
      href={'#' + name}
      onClick={close}
      aria-current={current === name ? 'page' : undefined}
    >
      <Icon size={19} />
      <span>{titles[name]}</span>
    </a>
  ))
  const count = failed + pending
  return (
    <div className={'layout ' + (collapsed ? 'compact' : '')}>
      <a
        href="#content"
        className="skip"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('content')?.focus()
        }}
      >
        Skip to content
      </a>
      <aside className="sidebar">
        <a className="brand" href="#home" aria-label="AryaShrooms LabOS">
          <img src="./mark.svg" alt="" />
          <span>
            AryaShrooms <b>LabOS</b>
          </span>
        </a>
        <nav aria-label="Main">
          {nav.slice(0, 5)}
          <hr />
          {nav.slice(5)}
        </nav>
        <div className="sidebar-tail">
          <button
            className="collapse"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setSlim(collapsed ? 'expanded' : 'compact')}
          >
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
            <span>Collapse sidebar</span>
          </button>
          <a href="#settings" className="operator" title={operator || 'Set operator'}>
            <b>{operator.trim().slice(0, 2).toUpperCase() || '+'}</b>
            <span>
              {operator || 'Set operator'}
              <small>Lab operator</small>
            </span>
            <ChevronRight size={16} />
          </a>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <a className="mobile-brand" href="#home">
            <img src="./mark.svg" alt="" />
            LabOS
          </a>
          <button className="search" aria-label="Search the lab" onClick={() => setModal('search')}>
            <SearchIcon />
            <span>Search records</span>
            <kbd>Ctrl K</kbd>
          </button>
          <span className={'status ' + (!online || problem ? 'offline' : '')}>
            {!online ? 'Offline' : problem ? 'Connection error' : 'Connected'}
          </span>
          <a className="icon" title="QR lookup" aria-label="QR lookup" href="#lookup">
            <ScanLine />
          </a>
          <a className="icon bell" aria-label="Notifications" href="#notifications">
            <Bell />
            {count > 0 && <b>{count}</b>}
          </a>
          <a className="button primary quick" href="#log">
            <Plus />
            Quick log
          </a>
        </header>
        <main id="content" tabIndex={-1}>
          <div className="between page-heading">
            <h1>{titles[route.name] || 'Page unavailable'}</h1>
            {route.name === 'home' && (
              <span className="muted">
                {new Date().toLocaleDateString('en-GB', {
                  timeZone: timezone,
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })}
              </span>
            )}
          </div>
          {(!online || problem || storageError) && (
            <div className="row badge warning offline-note" role="status">
              {storageError
                ? 'Browser storage unavailable. Drafts and retries may fail.'
                : problem || 'Offline. New entries will wait on this device.'}
              <button onClick={refresh}>Retry</button>
            </div>
          )}
          <Screen {...route} />
        </main>
      </div>
      <nav aria-label="Mobile" className="bottom-nav">
        {nav.slice(0, 2)}
        <a className="log" href="#log">
          <Plus size={20} />
          Log
        </a>
        {nav[4]}
        <button onClick={() => setModal('more')}>
          <Ellipsis size={20} />
          More
        </button>
      </nav>
      {modal === 'more' && (
        <Dialog title="AryaShrooms LabOS" close={close}>
          <nav className="more">
            {nav.slice(2, 4)}
            {nav.slice(5)}
            <a href="#queue" onClick={close}>
              Drafts and submissions ({count})
            </a>
          </nav>
        </Dialog>
      )}
      {modal === 'search' && <Search close={close} />}
    </div>
  )
}
