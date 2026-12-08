// Zugriff auf den Jimmy-Server (gleicher Ursprung, /jimmy/api/). Token liegt im localStorage der Hülle.
export const API = new URL('../api/', location.href).href
const TOKEN_KEY = 'jimmy-tablet-token'

export let token: string | null = null
try { token = localStorage.getItem(TOKEN_KEY) } catch (e) { /* privat */ }
export function setToken(t: string | null) {
  token = t
  try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY) } catch (e) { /* egal */ }
}

export class AuthError extends Error {}
export class HttpError extends Error { status = 0 }

let onAuthFail: (() => void) | null = null
export const setAuthFail = (f: () => void) => { onAuthFail = f }

function authFail() { if (onAuthFail) onAuthFail(); return new AuthError('401') }

export async function api<T>(path: string, opt: { method?: string; body?: unknown; raw?: Blob; type?: string; noAuth?: boolean; timeout?: number; blob?: boolean } = {}): Promise<T> {
  const ctl = new AbortController()
  const tm = setTimeout(() => ctl.abort(), opt.timeout || 15000)
  const headers: Record<string, string> = { Accept: opt.blob ? '*/*' : 'application/json' }
  let body: BodyInit | undefined
  if (opt.raw) { body = opt.raw; headers['Content-Type'] = opt.type || opt.raw.type }
  else if (opt.body !== undefined) { body = JSON.stringify(opt.body); headers['Content-Type'] = 'application/json' }
  if (token && !opt.noAuth) headers.Authorization = 'Bearer ' + token
  try {
    const r = await fetch(API + path, { method: opt.method || (body !== undefined ? 'POST' : 'GET'), headers, cache: 'no-store', signal: ctl.signal, body })
    if (r.status === 401 && !opt.noAuth) throw authFail()
    if (opt.blob && r.ok) return (await r.blob()) as any
    const data = await r.json().catch(() => ({}))
    if (!r.ok) { const e = new HttpError((data && data.detail) || 'HTTP ' + r.status); e.status = r.status; throw e }
    return data as T
  } finally { clearTimeout(tm) }
}

// Chat als Server-Sent Events über fetch (Chrome 84 kann ReadableStream).
export async function chat(message: string, onEv: (ev: string, data: any) => void): Promise<void> {
  const ctl = new AbortController()
  let tm = setTimeout(() => ctl.abort(), 90000)
  try {
    const r = await fetch(API + 'chat', {
      method: 'POST', signal: ctl.signal, cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ message, conversation_id: null, mode: 'sprache', client: 'tablet' }),
    })
    if (r.status === 401) throw authFail()
    if (!r.ok || !r.body) { const d = await r.json().catch(() => ({})); throw new Error(d.detail || 'HTTP ' + r.status) }
    const rd = r.body.getReader(), dec = new TextDecoder()
    let buf = ''
    for (;;) {
      const x = await rd.read()
      if (x.done) break
      clearTimeout(tm); tm = setTimeout(() => ctl.abort(), 60000)
      buf += dec.decode(x.value, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2)
        let ev = 'message', data = ''
        chunk.split('\n').forEach(l => {
          if (l.indexOf('event:') === 0) ev = l.slice(6).trim()
          else if (l.indexOf('data:') === 0) data += l.slice(5).trim()
        })
        if (!data) continue
        let d: any = null
        try { d = JSON.parse(data) } catch (e) { d = { text: data } }
        onEv(ev, d)
        if (ev === 'done' || ev === 'error') { try { ctl.abort() } catch (e) { /* zu */ } return }
      }
    }
  } finally { clearTimeout(tm) }
}
