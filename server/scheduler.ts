import { db, now } from './db.js'
import { nextRunAfter } from './schedules.js'
import { startRun } from './runner.js'

export function startScheduler() {
  const tick = () => {
    const due = db.prepare('SELECT * FROM schedules WHERE enabled=1 AND next_run_at IS NOT NULL AND next_run_at<=?').all(now()) as any[]
    for (const s of due) {
      // Always advance first so a failure/limit never causes a hot loop.
      const next = nextRunAfter(s.cron, s.tz)
      db.prepare('UPDATE schedules SET next_run_at=?, last_run_at=? WHERE id=?').run(next, now(), s.id)
      try {
        const title = `${s.name} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`
        const info = db
          .prepare("INSERT INTO sessions(user_id,kind,title,status,schedule_id,created_at,updated_at) VALUES (?, 'scheduled', ?, 'idle', ?, ?, ?)")
          .run(s.user_id, title, s.id, now(), now())
        const sid = Number(info.lastInsertRowid)
        db.prepare('UPDATE schedules SET last_session_id=? WHERE id=?').run(sid, s.id)
        startRun({ userId: s.user_id, sessionId: sid, prompt: s.prompt })
      } catch (e: any) {
        console.warn(`[scheduler] schedule ${s.id} skipped: ${e.message}`)
      }
    }
  }
  tick()
  return setInterval(tick, 20_000)
}
