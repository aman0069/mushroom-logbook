import React from 'react'
import ReactDOM from 'react-dom/client'
import './styles.css'
import './console-theme.css'
import App from './App'
import CultivationReports from './CultivationReports'

function Workspace() {
  const [isReporting, setIsReporting] = React.useState(window.location.hash === '#reports')

  React.useEffect(() => {
    const updateView = () => setIsReporting(window.location.hash === '#reports')
    window.addEventListener('hashchange', updateView)
    return () => window.removeEventListener('hashchange', updateView)
  }, [])

  return isReporting ? <CultivationReports /> : <App />
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <Workspace />
  </React.StrictMode>,
)
