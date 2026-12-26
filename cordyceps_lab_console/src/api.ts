export const apiUrl = (path: string) => `api/${path.replace(/^\//, '')}`

export async function readJson<T>(response: Response, endpoint: string): Promise<T> {
  const body = await response.text()
  let payload: unknown
  try {
    payload = JSON.parse(body)
  } catch {
    const preview = body.replace(/\s+/g, ' ').trim().slice(0, 160)
    throw new Error(`${endpoint} returned invalid JSON (${response.status}): ${preview || 'empty response'}`)
  }
  if (!response.ok) {
    const message = payload && typeof payload === 'object' && 'error' in payload ? String(payload.error) : `HTTP ${response.status}`
    throw new Error(`${endpoint} failed: ${message}`)
  }
  return payload as T
}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), { cache:'no-store', ...options })
  return readJson<T>(response, path.split('?')[0])
}

export const send = <T>(path:string, value:unknown, method='POST') => request<T>(path, {
  method, headers: { 'Content-Type':'application/json' }, body: JSON.stringify(value),
})
