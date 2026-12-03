import type { Response } from 'express'
import { db, now } from './db.js'

export interface EventRow { id: number; session_id: number; type: string; data: any; ts: number }

const subs = new Map<number, Set<Response>>()

export function emit(sessionId: number, type: string, data: unknown): number {
  const ts = now()
  const json = JSON.stringify(data)
  const info = db.prepare('INSERT INTO events(session_id,type,data,ts) VALUES (?,?,?,?)').run(sessionId, type, json, ts)
  const id = Number(info.lastInsertRowid)
  db.prepare('UPDATE sessions SET updated_at=? WHERE id=?').run(ts, sessionId)
  push(sessionId, { id, type, data, ts })
  return id
}

/** Ephemeral event (not persisted): streaming deltas. */
export function emitEphemeral(sessionId: number, type: string, data: unknown) {
  push(sessionId, { id: 0, type, data, ts: now() })
}

function push(sessionId: number, ev: { id: number; type: string; data: unknown; ts: number }) {
  const set = subs.get(sessionId)
  if (!set) return
  const frame = `${ev.id ? `id: ${ev.id}\n` : ''}data: ${JSON.stringify(ev)}\n\n`
  for (const res of set) res.write(frame)
}

export function subscribe(sessionId: number, res: Response, after: number) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write('retry: 2000\n\n')
  const rows = db
    .prepare('SELECT id,type,data,ts FROM events WHERE session_id=? AND id>? ORDER BY id')
    .all(sessionId, after) as any[]
  for (const r of rows) res.write(`id: ${r.id}\ndata: ${JSON.stringify({ ...r, data: JSON.parse(r.data) })}\n\n`)
  let set = subs.get(sessionId)
  if (!set) subs.set(sessionId, (set = new Set()))
  set.add(res)
  const ping = setInterval(() => res.write(': ping\n\n'), 25000)
  res.on('close', () => {
    clearInterval(ping)
    set!.delete(res)
    if (!set!.size) subs.delete(sessionId)
  })
}
