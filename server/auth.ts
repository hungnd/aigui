import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import type { NextFunction, Request, Response } from 'express'
import { config } from './config.js'
import { db } from './db.js'
import { HttpError } from './schedules.js'

const COOKIE = 'aigui_token'
const secret = config.secret.toString('hex')

export const hashPassword = (p: string) => bcrypt.hashSync(p, 11)
export const checkPassword = (p: string, h: string) => bcrypt.compareSync(p, h)

export function validatePassword(p: unknown): string {
  if (typeof p !== 'string' || p.length < 8) throw new HttpError(400, 'Password must be at least 8 characters')
  if (p.length > 200) throw new HttpError(400, 'Password too long')
  return p
}
export function validateUsername(u: unknown): string {
  if (typeof u !== 'string' || !/^[a-zA-Z0-9._-]{3,32}$/.test(u)) throw new HttpError(400, 'Username: 3-32 chars (letters, digits, . _ -)')
  return u
}

export function setAuthCookie(res: Response, user: any) {
  const token = jwt.sign({ uid: user.id, pv: user.pw_hash.slice(-10) }, secret, { expiresIn: '14d' })
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.secureCookie, maxAge: 14 * 864e5, path: '/' })
}
export const clearAuthCookie = (res: Response) => res.clearCookie(COOKIE, { path: '/' })

function readCookie(req: Request, name: string) {
  const m = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='))
  return m ? decodeURIComponent(m.slice(name.length + 1)) : ''
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const p = jwt.verify(readCookie(req, COOKIE), secret) as any
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(p.uid) as any
    if (!u || u.disabled || u.pw_hash.slice(-10) !== p.pv) throw new Error('bad session')
    ;(req as any).user = u
    next()
  } catch {
    next(new HttpError(401, 'Not authenticated'))
  }
}
export const me = (req: Request) => (req as any).user as any
export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  next(me(req)?.is_admin ? undefined : new HttpError(403, 'Admin only'))
}

/** CSRF defense in depth: cookie is SameSite=Lax; additionally reject cross-origin state changes. */
export function originCheck(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()
  const origin = req.headers.origin
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) return next(new HttpError(403, 'Cross-origin request blocked'))
    } catch {
      return next(new HttpError(403, 'Bad origin'))
    }
  }
  next()
}

const attempts = new Map<string, { n: number; reset: number }>()
export function loginThrottle(key: string, success?: boolean) {
  const t = Date.now()
  const a = attempts.get(key)
  if (success) return void attempts.delete(key)
  if (!a || a.reset < t) attempts.set(key, { n: 1, reset: t + 15 * 60_000 })
  else a.n++
}
export function assertNotThrottled(key: string) {
  const a = attempts.get(key)
  if (a && a.reset > Date.now() && a.n >= 8) throw new HttpError(429, 'Too many failed attempts. Try again in 15 minutes.')
}
setInterval(() => { const t = Date.now(); for (const [k, v] of attempts) if (v.reset < t) attempts.delete(k) }, 600_000).unref()
