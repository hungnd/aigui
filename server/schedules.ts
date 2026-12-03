import { CronExpressionParser } from 'cron-parser'
import { db, now } from './db.js'
import { config } from './config.js'

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export function validateCron(expr: string, tz: string): number {
  let it
  try {
    it = CronExpressionParser.parse(expr, { tz })
  } catch (e: any) {
    throw new HttpError(400, `Invalid cron/timezone: ${e.message}`)
  }
  const a = it.next().getTime()
  const b = it.next().getTime()
  if (b - a < 5 * 60_000) throw new HttpError(400, 'Schedules must be at least 5 minutes apart')
  return a
}

export function nextRunAfter(expr: string, tz: string, from = now()): number | null {
  try {
    return CronExpressionParser.parse(expr, { tz, currentDate: new Date(from) }).next().getTime()
  } catch {
    return null
  }
}

export function createSchedule(userId: number, s: { name: string; cron: string; tz?: string; prompt: string }) {
  const tz = s.tz || 'UTC'
  if (!s.name?.trim() || !s.prompt?.trim()) throw new HttpError(400, 'name and prompt are required')
  const first = validateCron(s.cron, tz)
  const count = (db.prepare('SELECT COUNT(*) c FROM schedules WHERE user_id=?').get(userId) as any).c
  if (count >= config.maxSchedulesPerUser) throw new HttpError(429, `Schedule limit reached (${config.maxSchedulesPerUser})`)
  const info = db
    .prepare('INSERT INTO schedules(user_id,name,cron,tz,prompt,next_run_at,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(userId, s.name.trim().slice(0, 100), s.cron.trim(), tz, s.prompt, first, now())
  return Number(info.lastInsertRowid)
}
