export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
let onUnauth: () => void = () => {}
export const setUnauthHandler = (f: () => void) => { onUnauth = f }

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch('/api' + url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the server')
  }
  let data: any = null
  try { data = await r.json() } catch { /* empty */ }
  if (r.status === 401 && !url.startsWith('/auth/login')) onUnauth()
  if (!r.ok) throw new ApiError(r.status, data?.error || `Request failed (${r.status})`)
  return data as T
}
export const get = <T = any>(u: string) => api<T>('GET', u)
export const post = <T = any>(u: string, b: unknown = {}) => api<T>('POST', u, b)
export const put = <T = any>(u: string, b: unknown = {}) => api<T>('PUT', u, b)
export const patch = <T = any>(u: string, b: unknown = {}) => api<T>('PATCH', u, b)
export const del = <T = any>(u: string) => api<T>('DELETE', u)

export interface User {
  id: number; username: string; isAdmin: boolean; provider: string; hasApiKey: boolean
  apiKeyHint: string | null; hasKiroKey: boolean; kiroKeyHint: string | null; model: string; bashEnabled: boolean
}
export interface Me {
  user: User
  models: { id: string; label: string }[]
  bashAllowed: boolean
  stdioAllowed: boolean
  providers: { id: string; label: string; ready: boolean; note?: string }[]
}
export interface SessionRow {
  id: number; kind: 'chat' | 'task' | 'scheduled'; title: string; status: string
  cost_usd: number; schedule_id: number | null; created_at: number; updated_at: number
}
export interface Ev { id: number; type: string; data: any; ts: number }

export const MASK = '••••••••'
export const ago = (ts: number) => {
  const s = Math.max(0, (Date.now() - ts) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}
