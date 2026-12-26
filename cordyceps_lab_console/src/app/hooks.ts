import { useEffect, useState } from 'react'
import { request } from '../api'
import { useLab } from './context'

export function useQuery<T>(path: string | null, tick = 0) {
  const { revision } = useLab()
  const [result, setResult] = useState<{ data?: T; error?: string; key?: string }>({})
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    request<T>(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ data, key: path })
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ error: error.message, key: path })
      })
    return () => controller.abort()
  }, [path, revision, tick])
  return result.key === path ? result : {}
}

export function useDebounce(value: string, delay = 250) {
  const [current, setCurrent] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setCurrent(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return current
}

export function preference(name: string, fallback = '') {
  try {
    return localStorage.getItem('labos.' + name) ?? fallback
  } catch {
    return fallback
  }
}

export function usePreference(name: string, fallback = '') {
  const [value, setValue] = useState(() => preference(name, fallback))
  return [
    value,
    (next: string) => {
      setValue(next)
      try {
        localStorage.setItem('labos.' + name, next)
      } catch {
        /* temporary browser preference */
      }
    },
  ] as const
}
