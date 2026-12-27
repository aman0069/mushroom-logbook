import { createContext, useContext } from 'react'
import type { SensorInput } from '../SensorSettings'
import type { f43RecipeDefaults } from '../f43Recipes'

export type Equipment = { id: string; name: string; location: string; notes: string }
export type Reminder = { id: string; title: string; date: string; done: boolean }
export type Settings = typeof f43RecipeDefaults & {
  company: string
  timezone: string
  rooms: string[]
  sensors: SensorInput[]
  defaultJarCount: number
  createJarLabels: boolean
}
export type Collections = { settings: Settings; reminders: Reminder[]; equipment: Equipment[] }
export type Workspace = Collections & { versions: Partial<Record<keyof Collections, string>> }
export type Lab = Collections & {
  timezone: string
  rooms: string[]
  sensors: SensorInput[]
  operator: string
  setOperator: (value: string) => void
  revision: number
  refresh: () => void
  notify: (message: string) => void
  saveSettings: (patch: Partial<Settings>) => Promise<void>
  save: <K extends keyof Collections>(key: K, value: Collections[K]) => Promise<void>
  pending: number
  failed: number
}
export const LabContext = createContext<Lab | null>(null)
export function useLab() {
  const lab = useContext(LabContext)
  if (!lab) throw Error('Missing workspace')
  return lab
}
