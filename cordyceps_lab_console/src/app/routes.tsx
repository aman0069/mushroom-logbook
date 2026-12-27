import Queue from '../features/activities/Queue'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useLab } from './context'
import Home from '../features/home/Home'

const Batches = lazy(() => import('../features/batches/Batches'))
const Batch = lazy(() => import('../features/batches/Batch'))
const Activities = lazy(() => import('../features/activities/Activities'))
const Log = lazy(() => import('../features/activities/Log'))
const Migration = lazy(() => import('../features/activities/Migration'))
const Analytics = lazy(() => import('../features/analytics/Analytics'))
const Environment = lazy(() => import('../features/environment/Environment'))
const Tools = lazy(() => import('../features/tools/Tools'))
const Settings = lazy(() => import('../features/settings/Settings'))
const Equipment = lazy(() => import('../features/equipment/Equipment'))
const Labels = lazy(() => import('../features/labels/Labels'))
const Lookup = lazy(() => import('../features/labels/Lookup'))
const Backup = lazy(() => import('../features/settings/Backup'))

function route() {
  const query = new URLSearchParams(location.search)
  if (!location.hash && location.pathname.endsWith('/lab-scan'))
    return 'lookup?t=' + encodeURIComponent(query.get('t') || '')
  if (!location.hash && (query.has('process') || query.has('batchId'))) return 'log?' + query
  return location.hash.slice(1) || 'home'
}
export const titles: Record<string, string> = {
  home: 'Home',
  batches: 'Batches',
  batch: 'Batch details',
  activities: 'Activities',
  activity: 'Activity details',
  log: 'Quick log',
  environment: 'Environment',
  analytics: 'Analytics',
  reports: 'Analytics',
  equipment: 'Equipment',
  labels: 'Labels',
  lookup: 'QR lookup',
  tools: 'Tools',
  settings: 'Settings',
  migration: 'Browser data migration',
  queue: 'Drafts and submissions',
  trash: 'Trash',
  backup: 'Backup and restore',
  notifications: 'Notifications',
}

export function useRoute() {
  const [current, setCurrent] = useState(route)
  const [path, query] = current.split('?')
  const [name, id] = path.split('/')
  useEffect(() => {
    const navigate = () => {
      setCurrent(route())
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])
  useEffect(() => {
    document.title = (titles[name] || 'Page unavailable') + ' · AryaShrooms LabOS'
  }, [name])
  return { current, name, id, params: new URLSearchParams(query) }
}
export type Route = ReturnType<typeof useRoute>
export function Screen({ current, name, id, params }: Route) {
  const { refresh } = useLab()
  const param = (k: string) => params.get(k) || undefined
  const scope = {
    batchId: param('batchId'),
    flaskId: param('flaskId'),
    jarId: param('jarId'),
    equipmentId: param('equipmentId'),
  }
  const choose = () => {
    switch (name) {
      case 'home':
      case 'notifications':
        return <Home alertsOnly={name === 'notifications'} />
      case 'batches':
        return <Batches />
      case 'batch':
        return <Batch id={id} tab={param('tab')} />
      case 'activities':
      case 'activity':
      case 'trash':
        return (
          <Activities
            {...scope}
            activityId={id}
            search={param('q')}
            trash={name === 'trash'}
            incomplete={param('incomplete') === '1'}
          />
        )
      case 'log':
        return <Log {...scope} process={param('process')} jarCount={Number(param('jarCount')) || undefined} />
      case 'queue':
        return <Queue />
      case 'migration':
        return <Migration />
      case 'analytics':
      case 'reports':
        return <Analytics />
      case 'environment':
        return <Environment />
      case 'tools':
        return <Tools />
      case 'equipment':
        return <Equipment selected={id} />
      case 'settings':
        return <Settings section={id} />
      case 'backup':
        return <Backup />
      case 'labels':
        return <Labels params={params} />
      case 'lookup':
        return <Lookup initial={param('t')} />
      default:
        return (
          <div className="empty">
            Page unavailable.{' '}
            <a href="#home" onClick={refresh}>
              Return home
            </a>
          </div>
        )
    }
  }
  return (
    <Suspense
      key={current}
      fallback={
        <div className="skeleton" role="status">
          Loading {titles[name]?.toLowerCase()}…
        </div>
      }
    >
      {choose()}
    </Suspense>
  )
}
