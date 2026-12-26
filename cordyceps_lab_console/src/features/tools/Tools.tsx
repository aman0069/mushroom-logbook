import { useState } from 'react'
import { Printer } from 'lucide-react'
import { useLab } from '../../app/context'
import { useQuery } from '../../app/hooks'
import { f43RecipeReference, f43Lsfm, f43SeedCulture, ingredientGrams, f43JarRecipe } from '../../f43Recipes'

function Reference({ title, ingredients, scales }: { title: string; ingredients: typeof f43Lsfm; scales: number[] }) {
  const [volume, setVolume] = useState(1000)
  const volumes = [...scales, ...(volume > 0 && !scales.includes(volume) ? [volume] : [])]
  return (
    <section className="panel stack">
      <div className="between">
        <h2>{title}</h2>
        <label>
          Custom volume (mL)
          <input type="number" min={1} value={volume || ''} onChange={(e) => setVolume(Number(e.target.value))} />
        </label>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Ingredient (g)</th>
              {volumes.map((v) => (
                <th key={v}>{v} mL</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ingredients.map((i) => (
              <tr key={i.name}>
                <td>{i.name}</td>
                {volumes.map((v) => (
                  <td key={v}>{ingredientGrams(i, v)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default function Tools() {
  const { settings, pending, failed } = useLab()
  const { data, error } = useQuery<{ database: string }>('health')
  const [target, setTarget] = useState(settings.defaultJarCount)
  const [extra, setExtra] = useState(0)
  const [fresh, setFresh] = useState('')
  const [dry, setDry] = useState('')
  const [retained, setRetained] = useState('')
  const total = Math.ceil(target * (1 + extra / 100))
  const valid = Number.isInteger(target) && target > 0 && extra >= 0 && extra <= 100
  return (
    <div className="stack">
      <div className="grid no-print">
        <section className="stack panel">
          <h2>Data utilities</h2>
          <a href="#migration">Import legacy browser data</a>
          <a href="#analytics">Export CSV, JSON or PDF</a>
          <a href="#backup">Backup and restore</a>
          <a href="#labels">Label configuration</a>
        </section>
        <section className="stack panel">
          <h2>Diagnostics</h2>
          <p>Database · {error || data?.database || 'Checking…'}</p>
          <a href="#queue">
            {pending} pending · {failed} failed
          </a>
          <a href="#trash">Recover deleted records</a>
          <a href="#settings/about">About LabOS</a>
        </section>
      </div>
      <div className="between">
        <h2>F43 reference · {f43RecipeReference}</h2>
        <button onClick={() => window.print()}>
          <Printer />
          Print reference
        </button>
      </div>
      <section className="panel stack">
        <h2>Jar planner</h2>
        <div className="grid">
          <label>
            Target jars
            <input type="number" min={1} value={target || ''} onChange={(e) => setTarget(Number(e.target.value))} />
          </label>
          <label>
            Extra (%)
            <input type="number" min={0} max={100} value={extra} onChange={(e) => setExtra(Number(e.target.value))} />
          </label>
        </div>
        {valid ? (
          <>
            <div className="row">
              <strong>{total} jars</strong>
              <span>Rice · {(total * Number(settings.riceAmountPerJarG)).toFixed(1)} g</span>
              <span>Broth · {(total * Number(settings.nutritionVolumePerJarMl)).toFixed(1)} mL</span>
              <span>Spawn · {total * f43JarRecipe.spawnMl} mL</span>
            </div>
            {total <= 75 ? (
              <a className="button" href={'#log?process=Autoclave%20run&jarCount=' + total}>
                Use count in log
              </a>
            ) : (
              <p>Record each load separately. A run can have up to 75 jars.</p>
            )}
          </>
        ) : (
          <p role="alert">Enter a whole positive jar count and 0–100% extra.</p>
        )}
      </section>
      <section className="panel stack">
        <h2>Yield worksheet</h2>
        <p className="muted">Calculations stay on this screen. Use Quick log for confirmed harvests.</p>
        <div className="grid">
          <label>
            Jars after losses
            <input
              type="number"
              min={1}
              inputMode="numeric"
              value={retained}
              onChange={(e) => setRetained(e.target.value)}
            />
          </label>
          <label>
            Recorded fresh weight (g)
            <input
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              value={fresh}
              onChange={(e) => setFresh(e.target.value)}
            />
          </label>
          <label>
            Recorded dry weight (g)
            <input
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              value={dry}
              onChange={(e) => setDry(e.target.value)}
            />
          </label>
        </div>
        {Number.isInteger(+retained) && +retained > 0 && (
          <div className="row">
            {fresh !== '' && +fresh >= 0 && (
              <span>
                Biological efficiency · {((+fresh / (+retained * f43JarRecipe.riceG)) * 100).toFixed(1)}% using the
                F43 dry mass reference
              </span>
            )}
            {dry !== '' && +dry >= 0 && <span>Dry yield · {(+dry / +retained).toFixed(2)} g per jar</span>}
          </div>
        )}
      </section>
      <Reference
        title="Seed culture reference"
        scales={[900, 1200, 1500, 1800, 2100, 2400, 2700, 3000, 3300, 3600, 3900, 4200, 4500, 4800]}
        ingredients={f43SeedCulture}
      />
      <Reference title="LSFM reference" scales={[1000, 2500, 5000]} ingredients={f43Lsfm} />
    </div>
  )
}
