import { useState } from 'react'
import { useLab } from '../../app/context'
import { usePreference } from '../../app/hooks'
import SensorSettings from '../../SensorSettings'
import { f43RecipeDefaults } from '../../f43Recipes'
import { version } from '../../../package.json'

export default function Settings({ section = 'profile' }: { section?: string }) {
  const { operator, setOperator, settings, saveSettings, notify } = useLab()
  const [theme, setTheme] = usePreference('theme', 'system')
  const [draft, setDraft] = useState(settings)
  const [name, setName] = useState(operator)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [rooms, setRooms] = useState(draft.rooms.join('\n'))
  return (
    <div className="stack">
      <nav className="tabs" aria-label="Settings">
        {Object.entries({
          profile: 'Laboratory',
          defaults: 'Log defaults',
          sensors: 'Sensors',
          data: 'Data and backup',
          about: 'About',
        }).map(([key, title]) => (
          <a key={key} aria-current={section === key ? 'page' : undefined} href={'#settings/' + key}>
            {title}
          </a>
        ))}
      </nav>
      {section === 'data' ? (
        <div className="grid">
          <a href="#backup" className="panel">
            Backup and restore
          </a>
          <a href="#migration" className="panel">
            Import browser data
          </a>
          <a href="#queue" className="panel">
            Drafts and submissions
          </a>
          <a href="#trash" className="panel">
            Trash and restoration
          </a>
        </div>
      ) : section === 'about' ? (
        <section className="panel stack">
          <h2>AryaShrooms LabOS · {version}</h2>
          <p>Home Assistant add-on · SQLite · Local storage in /data</p>
          <p>Dates DD/MM/YYYY · 24-hour clock · °C · g and kg · INR</p>
          <a href="#tools">Diagnostics and exports</a>
        </section>
      ) : (
        <form
          className="stack panel"
          onSubmit={async (e) => {
            e.preventDefault()
            setError('')
            setBusy(true)
            try {
              const patch =
                section === 'profile'
                  ? {
                      company: draft.company,
                      timezone: draft.timezone,
                      rooms: rooms
                        .split('\n')
                        .map((r) => r.trim())
                        .filter(Boolean),
                    }
                  : section === 'sensors'
                    ? { sensors: draft.sensors }
                    : draft
              await saveSettings(patch)
              if (section === 'profile') setOperator(name.trim())
              notify('Settings saved')
            } catch (e) {
              setError((e as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          <datalist id="lab-rooms">
            {settings.rooms.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </datalist>
          {section === 'sensors' ? (
            <>
              <SensorSettings
                sensors={draft.sensors}
                setSensors={(update) => setDraft({ ...draft, sensors: update(draft.sensors) })}
              />
              <p className="muted">
                Optional low and high limits highlight readings in Environment. They do not control equipment.
              </p>
            </>
          ) : section === 'defaults' ? (
            <>
              <h2>Activity defaults</h2>
              <div className="grid">
                <label>
                  Default jar count
                  <input
                    type="number"
                    min={1}
                    max={75}
                    required
                    value={draft.defaultJarCount || ''}
                    onChange={(e) => setDraft({ ...draft, defaultJarCount: Number(e.target.value) })}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={draft.createJarLabels}
                    onChange={(e) => setDraft({ ...draft, createJarLabels: e.target.checked })}
                  />
                  Register individual jar labels
                </label>
              </div>
              <div className="grid">
                <label>
                  Rice reference
                  <textarea
                    value={draft.riceRecipe}
                    maxLength={2000}
                    onChange={(e) => setDraft({ ...draft, riceRecipe: e.target.value })}
                  />
                </label>
                <label>
                  Broth reference
                  <textarea
                    value={draft.nutritionRecipe}
                    maxLength={2000}
                    onChange={(e) => setDraft({ ...draft, nutritionRecipe: e.target.value })}
                  />
                </label>
              </div>
              <div className="grid">
                <label>
                  Rice per jar (g)
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="any"
                    value={draft.riceAmountPerJarG}
                    onChange={(e) => setDraft({ ...draft, riceAmountPerJarG: e.target.value })}
                  />
                </label>
                <label>
                  Broth per jar (mL)
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="any"
                    value={draft.nutritionVolumePerJarMl}
                    onChange={(e) => setDraft({ ...draft, nutritionVolumePerJarMl: e.target.value })}
                  />
                </label>
              </div>
              <button type="button" onClick={() => setDraft({ ...draft, ...f43RecipeDefaults })}>
                Use F43 reference values
              </button>
            </>
          ) : (
            <>
              <h2>Laboratory profile</h2>
              <div className="grid">
                <label>
                  Company
                  <input
                    required
                    value={draft.company}
                    maxLength={80}
                    onChange={(e) => setDraft({ ...draft, company: e.target.value })}
                  />
                </label>
                <label>
                  Time zone
                  <input
                    required
                    list="zones"
                    value={draft.timezone}
                    onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}
                  />
                </label>
                <datalist id="zones">
                  {(Intl.supportedValuesOf?.('timeZone') ?? []).map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </datalist>
              </div>
              <div className="grid">
                <label>
                  Operator on this device
                  <input
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                  />
                </label>
                <label>
                  Appearance on this device
                  <select
                    value={theme}
                    onChange={(e) => {
                      setTheme(e.target.value)
                      window.dispatchEvent(new Event('lab-theme'))
                    }}
                  >
                    <option value="system">System</option>
                    <option value="light">Light</option>
                    <option value="dark">Dark</option>
                    <option value="ha">Home Assistant, then system</option>
                  </select>
                </label>
              </div>
              <label>
                Rooms, one per line
                <textarea rows={5} value={rooms} onChange={(e) => setRooms(e.target.value)} required />
              </label>
              <div className="row">
                <a href="#equipment">Manage equipment</a>
                <a href="#labels">Label printing</a>
              </div>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            Save settings
          </button>
        </form>
      )}
    </div>
  )
}
