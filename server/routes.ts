import fs from 'node:fs'
import path from 'node:path'
import { Router, type Request } from 'express'
import { db, now } from './db.js'
import { config, MODELS } from './config.js'
import { encrypt, decrypt } from './crypto.js'
import {
  assertNotThrottled, checkPassword, clearAuthCookie, hashPassword, loginThrottle, me, requireAdmin, requireAuth,
  setAuthCookie, validatePassword, validateUsername,
} from './auth.js'
import { kiroInstalled, validKiroKey } from './kiro.js'
import { subscribe } from './events.js'
import { bashAllowed, isRunning, respondApproval, startRun, stopRun } from './runner.js'
import { HttpError, createSchedule, nextRunAfter, validateCron } from './schedules.js'
import { ensureWorkspace, skillsDir, userWorkspace } from './workspace.js'

export const api = Router()
const MASK = '••••••••'
const str = (v: unknown, max = 100_000) => {
  if (typeof v !== 'string') throw new HttpError(400, 'Invalid input')
  if (v.length > max) throw new HttpError(400, 'Input too long')
  return v
}
const pubUser = (u: any) => ({
  id: u.id, username: u.username, isAdmin: !!u.is_admin, provider: u.provider, hasApiKey: !!u.api_key_enc,
  apiKeyHint: u.api_key_hint, kiroKeyHint: u.kiro_key_hint, hasKiroKey: !!u.kiro_key_enc, model: u.model, bashEnabled: !!u.bash_enabled,
})

// ---------- auth ----------
api.post('/auth/login', (req, res) => {
  const username = str(req.body?.username, 64), password = str(req.body?.password, 200)
  const key = `${req.ip}|${username.toLowerCase()}`
  assertNotThrottled(key)
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(username) as any
  if (!u || u.disabled || !checkPassword(password, u.pw_hash)) {
    loginThrottle(key)
    throw new HttpError(401, 'Invalid username or password')
  }
  loginThrottle(key, true)
  setAuthCookie(res, u)
  res.json({ user: pubUser(u) })
})
api.post('/auth/signup', (req, res) => {
  if (!config.allowSignup) throw new HttpError(403, 'Sign-up is disabled. Ask an admin for an account.')
  const username = validateUsername(req.body?.username), password = validatePassword(req.body?.password)
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) throw new HttpError(409, 'Username taken')
  const info = db.prepare('INSERT INTO users(username,pw_hash,created_at) VALUES (?,?,?)').run(username, hashPassword(password), now())
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid) as any
  setAuthCookie(res, u)
  res.json({ user: pubUser(u) })
})
api.post('/auth/logout', (_req, res) => { clearAuthCookie(res); res.json({ ok: true }) })
api.get('/auth/config', (_req, res) => res.json({ allowSignup: config.allowSignup }))

api.use(requireAuth)

function kiroProvider(u: any) {
  const allowed = !!(u.is_admin || config.allowKiroForUsers)
  const installed = kiroInstalled()
  const note = !allowed ? 'disabled for non-admin users on this server' : !installed ? 'Kiro CLI is not installed on this server' : ''
  return { id: 'kiro', label: 'Kiro (API key, headless CLI)', ready: allowed && installed, note }
}

api.get('/me', (req, res) =>
  res.json({
    user: pubUser(me(req)),
    models: MODELS,
    bashAllowed: !!(me(req).is_admin || config.allowBashForUsers),
    stdioAllowed: !!(me(req).is_admin || config.allowStdioForUsers),
    providers: [{ id: 'claude', label: 'Claude (Anthropic API key)', ready: true }, kiroProvider(me(req))],
  }),
)

api.put('/me/apikey', async (req, res) => {
  const key = str(req.body?.apiKey, 500).trim()
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) throw new HttpError(400, 'That does not look like an Anthropic API key (sk-ant-…)')
  try {
    const r = await fetch(`${config.anthropicBaseUrl || 'https://api.anthropic.com'}/v1/models?limit=1`, {
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(10_000),
    })
    if (r.status === 401 || r.status === 403) throw new HttpError(400, 'Anthropic rejected this API key')
  } catch (e) {
    if (e instanceof HttpError) throw e // network trouble: accept the key, it will fail loudly at run time
  }
  db.prepare('UPDATE users SET api_key_enc=?, api_key_hint=? WHERE id=?').run(encrypt(key), `…${key.slice(-4)}`, me(req).id)
  res.json({ ok: true })
})
api.delete('/me/apikey', (req, res) => {
  db.prepare('UPDATE users SET api_key_enc=NULL, api_key_hint=NULL WHERE id=?').run(me(req).id)
  res.json({ ok: true })
})
api.put('/me/kiro-key', (req, res) => {
  const key = str(req.body?.apiKey, 500).trim()
  if (!validKiroKey(key)) throw new HttpError(400, 'That does not look like a Kiro API key (ksk_…)')
  db.prepare('UPDATE users SET kiro_key_enc=?, kiro_key_hint=? WHERE id=?').run(encrypt(key), `…${key.slice(-4)}`, me(req).id)
  res.json({ ok: true })
})
api.delete('/me/kiro-key', (req, res) => {
  db.prepare('UPDATE users SET kiro_key_enc=NULL, kiro_key_hint=NULL WHERE id=?').run(me(req).id)
  res.json({ ok: true })
})
api.put('/me/settings', (req, res) => {
  const u = me(req)
  if (req.body?.provider != null) {
    const prov = str(req.body.provider, 20)
    if (prov === 'kiro') {
      const k = kiroProvider(u)
      if (!k.ready) throw new HttpError(400, `Kiro is unavailable: ${k.note}`)
    } else if (prov !== 'claude') throw new HttpError(400, 'Unknown provider')
    db.prepare('UPDATE users SET provider=? WHERE id=?').run(prov, u.id)
  }
  const model = req.body?.model ? str(req.body.model, 80) : u.model
  if (!MODELS.some((m) => m.id === model)) throw new HttpError(400, 'Unknown model')
  let bash = u.bash_enabled
  if (req.body?.bashEnabled != null) {
    if (req.body.bashEnabled && !(u.is_admin || config.allowBashForUsers)) throw new HttpError(403, 'Shell access is disabled on this server')
    bash = req.body.bashEnabled ? 1 : 0
  }
  db.prepare('UPDATE users SET model=?, bash_enabled=? WHERE id=?').run(model, bash, u.id)
  res.json({ ok: true })
})
api.put('/me/password', (req, res) => {
  const u = me(req)
  if (!checkPassword(str(req.body?.current, 200), u.pw_hash)) throw new HttpError(400, 'Current password is wrong')
  db.prepare('UPDATE users SET pw_hash=? WHERE id=?').run(hashPassword(validatePassword(req.body?.password)), u.id)
  setAuthCookie(res, db.prepare('SELECT * FROM users WHERE id=?').get(u.id))
  res.json({ ok: true })
})

// ---------- sessions (chat / task / scheduled) ----------
const ownSession = (req: Request) => {
  const s = db.prepare('SELECT * FROM sessions WHERE id=? AND user_id=?').get(Number(req.params.id), me(req).id) as any
  if (!s) throw new HttpError(404, 'Session not found')
  return s
}
api.get('/sessions', (req, res) => {
  const kinds = String(req.query.kind || 'chat,task,scheduled').split(',').filter((k) => ['chat', 'task', 'scheduled'].includes(k))
  const rows = db
    .prepare(`SELECT id,kind,title,status,cost_usd,schedule_id,created_at,updated_at FROM sessions WHERE user_id=? AND kind IN (${kinds.map(() => '?').join(',') || "''"}) ORDER BY updated_at DESC LIMIT 200`)
    .all(me(req).id, ...kinds)
  res.json(rows)
})
api.post('/sessions', (req, res) => {
  const kind = req.body?.kind === 'task' ? 'task' : 'chat'
  const prompt = req.body?.prompt ? str(req.body.prompt, 50_000).trim() : ''
  const title = (req.body?.title ? str(req.body.title, 200) : prompt.split('\n')[0].slice(0, 80)) || 'New chat'
  const info = db
    .prepare('INSERT INTO sessions(user_id,kind,title,created_at,updated_at) VALUES (?,?,?,?,?)')
    .run(me(req).id, kind, title, now(), now())
  const id = Number(info.lastInsertRowid)
  if (prompt) {
    try { startRun({ userId: me(req).id, sessionId: id, prompt }) } catch (e) { db.prepare('DELETE FROM sessions WHERE id=?').run(id); throw e }
  }
  res.json({ id })
})
api.get('/sessions/:id', (req, res) => res.json({ ...ownSession(req), running: isRunning(Number(req.params.id)) }))
api.patch('/sessions/:id', (req, res) => {
  const s = ownSession(req)
  db.prepare('UPDATE sessions SET title=? WHERE id=?').run(str(req.body?.title, 200).trim() || s.title, s.id)
  res.json({ ok: true })
})
api.delete('/sessions/:id', (req, res) => {
  const s = ownSession(req)
  stopRun(s.id, s.user_id)
  db.prepare('DELETE FROM sessions WHERE id=?').run(s.id)
  res.json({ ok: true })
})
api.post('/sessions/:id/messages', (req, res) => {
  const s = ownSession(req)
  startRun({ userId: s.user_id, sessionId: s.id, prompt: str(req.body?.prompt, 50_000).trim() })
  res.json({ ok: true })
})
api.post('/sessions/:id/stop', (req, res) => res.json({ ok: stopRun(ownSession(req).id, me(req).id) }))
api.post('/sessions/:id/approvals/:aid', (req, res) => {
  const s = ownSession(req)
  res.json({ ok: respondApproval(s.id, s.user_id, req.params.aid as string, !!req.body?.allow, !!req.body?.always) })
})
api.get('/sessions/:id/stream', (req, res) => {
  const s = ownSession(req)
  subscribe(s.id, res, Number(req.query.after || req.headers['last-event-id'] || 0))
})

// ---------- skills (files in the user's workspace) ----------
const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/
function parseSkill(md: string) {
  const m = md.match(/^---\n([\s\S]*?)\n---/)
  const get = (k: string) => m?.[1].match(new RegExp(`^${k}:\\s*(.*)$`, 'm'))?.[1]?.trim().replace(/^["']|["']$/g, '') || ''
  return { description: get('description') }
}
api.get('/skills', (req, res) => {
  ensureWorkspace(me(req).id)
  const dir = skillsDir(me(req).id)
  const out = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'SKILL.md')))
    .map((d) => ({ name: d.name, ...parseSkill(fs.readFileSync(path.join(dir, d.name, 'SKILL.md'), 'utf8')) }))
  res.json(out)
})
api.get('/skills/:name', (req, res) => {
  const n = req.params.name as string
  if (!SKILL_NAME.test(n)) throw new HttpError(400, 'Bad name')
  const f = path.join(skillsDir(me(req).id), n, 'SKILL.md')
  if (!fs.existsSync(f)) throw new HttpError(404, 'Not found')
  res.json({ name: n, content: fs.readFileSync(f, 'utf8') })
})
api.put('/skills/:name', (req, res) => {
  const n = req.params.name as string
  if (!SKILL_NAME.test(n)) throw new HttpError(400, 'Skill name: lowercase letters, digits, hyphens')
  const content = str(req.body?.content, 200_000)
  if (!/^---\n[\s\S]*?\n---/.test(content)) throw new HttpError(400, 'SKILL.md needs YAML frontmatter with name and description')
  ensureWorkspace(me(req).id)
  const dir = path.join(skillsDir(me(req).id), n)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), content)
  res.json({ ok: true })
})
api.delete('/skills/:name', (req, res) => {
  const n = req.params.name as string
  if (!SKILL_NAME.test(n)) throw new HttpError(400, 'Bad name')
  fs.rmSync(path.join(skillsDir(me(req).id), n), { recursive: true, force: true })
  res.json({ ok: true })
})
api.get('/memory', (req, res) => {
  ensureWorkspace(me(req).id)
  res.json({ content: fs.readFileSync(path.join(userWorkspace(me(req).id), 'CLAUDE.md'), 'utf8') })
})
api.put('/memory', (req, res) => {
  ensureWorkspace(me(req).id)
  fs.writeFileSync(path.join(userWorkspace(me(req).id), 'CLAUDE.md'), str(req.body?.content, 200_000))
  res.json({ ok: true })
})

// ---------- connectors (MCP) ----------
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\..*|10\..*|192\.168\..*|172\.(1[6-9]|2\d|3[01])\..*|169\.254\..*|\[?(::1|f[cd][0-9a-f:]*)\]?)$/i
function maskConfig(c: any) {
  const m = (o?: Record<string, string>) => Object.fromEntries(Object.keys(o || {}).map((k) => [k, MASK]))
  return { ...c, headers: m(c.headers), env: m(c.env) }
}
function mergeSecrets(next: Record<string, string> | undefined, prev: Record<string, string> | undefined) {
  return Object.fromEntries(Object.entries(next || {}).map(([k, v]) => [k, v === MASK ? prev?.[k] ?? '' : String(v)]))
}
function buildConnector(req: Request, body: any, prev?: any) {
  const u = me(req)
  const type = body?.type
  if (!['http', 'sse', 'stdio'].includes(type)) throw new HttpError(400, 'type must be http, sse or stdio')
  const name = str(body?.name, 40)
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(name) || name === 'crew') throw new HttpError(400, 'Name: letters, digits, _ and - only')
  let cfg: any
  if (type === 'stdio') {
    if (!(u.is_admin || config.allowStdioForUsers)) throw new HttpError(403, 'Local (stdio) connectors are disabled for non-admin users')
    cfg = { command: str(body?.command, 500), args: (body?.args || []).map((a: unknown) => str(a, 1000)), env: mergeSecrets(body?.env, prev?.env) }
  } else {
    let url: URL
    try { url = new URL(str(body?.url, 2000)) } catch { throw new HttpError(400, 'Invalid URL') }
    if (!u.is_admin) {
      if (url.protocol !== 'https:') throw new HttpError(400, 'Connector URLs must use https')
      if (PRIVATE_HOST.test(url.hostname)) throw new HttpError(400, 'Private/local addresses are not allowed')
    } else if (!/^https?:$/.test(url.protocol)) throw new HttpError(400, 'Invalid URL')
    cfg = { url: url.toString(), headers: mergeSecrets(body?.headers, prev?.headers) }
  }
  return { name, type, cfg }
}
api.get('/connectors', (req, res) => {
  const rows = db.prepare('SELECT * FROM connectors WHERE user_id=? ORDER BY name').all(me(req).id) as any[]
  res.json(rows.map((r) => ({ id: r.id, name: r.name, type: r.type, enabled: !!r.enabled, ...maskConfig(JSON.parse(decrypt(r.config_enc))) })))
})
api.post('/connectors', (req, res) => {
  const { name, type, cfg } = buildConnector(req, req.body)
  try {
    db.prepare('INSERT INTO connectors(user_id,name,type,config_enc,created_at) VALUES (?,?,?,?,?)').run(me(req).id, name, type, encrypt(JSON.stringify(cfg)), now())
  } catch { throw new HttpError(409, 'A connector with this name already exists') }
  res.json({ ok: true })
})
api.put('/connectors/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM connectors WHERE id=? AND user_id=?').get(Number(req.params.id), me(req).id) as any
  if (!row) throw new HttpError(404, 'Not found')
  if (req.body?.toggle) {
    db.prepare('UPDATE connectors SET enabled=? WHERE id=?').run(req.body.enabled ? 1 : 0, row.id)
    return void res.json({ ok: true })
  }
  const { name, type, cfg } = buildConnector(req, req.body, JSON.parse(decrypt(row.config_enc)))
  db.prepare('UPDATE connectors SET name=?, type=?, config_enc=? WHERE id=?').run(name, type, encrypt(JSON.stringify(cfg)), row.id)
  res.json({ ok: true })
})
api.delete('/connectors/:id', (req, res) => {
  db.prepare('DELETE FROM connectors WHERE id=? AND user_id=?').run(Number(req.params.id), me(req).id)
  res.json({ ok: true })
})

// ---------- schedules ----------
api.get('/schedules', (req, res) =>
  res.json(db.prepare('SELECT * FROM schedules WHERE user_id=? ORDER BY id DESC').all(me(req).id)))
api.post('/schedules', (req, res) => {
  const id = createSchedule(me(req).id, {
    name: str(req.body?.name, 100), cron: str(req.body?.cron, 100), tz: req.body?.tz ? str(req.body.tz, 60) : 'UTC', prompt: str(req.body?.prompt, 50_000),
  })
  res.json({ id })
})
api.patch('/schedules/:id', (req, res) => {
  const s = db.prepare('SELECT * FROM schedules WHERE id=? AND user_id=?').get(Number(req.params.id), me(req).id) as any
  if (!s) throw new HttpError(404, 'Not found')
  const b = req.body || {}
  const cron = b.cron != null ? str(b.cron, 100) : s.cron, tz = b.tz != null ? str(b.tz, 60) : s.tz
  validateCron(cron, tz)
  const enabled = b.enabled != null ? (b.enabled ? 1 : 0) : s.enabled
  db.prepare('UPDATE schedules SET name=?, cron=?, tz=?, prompt=?, enabled=?, next_run_at=? WHERE id=?').run(
    b.name != null ? str(b.name, 100) : s.name, cron, tz, b.prompt != null ? str(b.prompt, 50_000) : s.prompt, enabled,
    enabled ? nextRunAfter(cron, tz) : null, s.id,
  )
  res.json({ ok: true })
})
api.delete('/schedules/:id', (req, res) => {
  db.prepare('DELETE FROM schedules WHERE id=? AND user_id=?').run(Number(req.params.id), me(req).id)
  res.json({ ok: true })
})
api.post('/schedules/:id/run', (req, res) => {
  const s = db.prepare('SELECT * FROM schedules WHERE id=? AND user_id=?').get(Number(req.params.id), me(req).id) as any
  if (!s) throw new HttpError(404, 'Not found')
  const info = db.prepare("INSERT INTO sessions(user_id,kind,title,schedule_id,created_at,updated_at) VALUES (?, 'scheduled', ?, ?, ?, ?)")
    .run(s.user_id, `${s.name} · manual`, s.id, now(), now())
  const id = Number(info.lastInsertRowid)
  try { startRun({ userId: s.user_id, sessionId: id, prompt: s.prompt }) } catch (e) { db.prepare('DELETE FROM sessions WHERE id=?').run(id); throw e }
  db.prepare('UPDATE schedules SET last_run_at=?, last_session_id=? WHERE id=?').run(now(), id, s.id)
  res.json({ id })
})

// ---------- admin ----------
api.get('/admin/users', requireAdmin, (_req, res) =>
  res.json(db.prepare('SELECT id,username,is_admin,disabled,bash_enabled,api_key_hint,created_at,(SELECT COUNT(*) FROM sessions s WHERE s.user_id=users.id) sessions,(SELECT COALESCE(SUM(cost_usd),0) FROM sessions s WHERE s.user_id=users.id) cost FROM users ORDER BY id').all()))
api.post('/admin/users', requireAdmin, (req, res) => {
  const username = validateUsername(req.body?.username), pw = validatePassword(req.body?.password)
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) throw new HttpError(409, 'Username taken')
  db.prepare('INSERT INTO users(username,pw_hash,is_admin,created_at) VALUES (?,?,?,?)').run(username, hashPassword(pw), req.body?.isAdmin ? 1 : 0, now())
  res.json({ ok: true })
})
api.patch('/admin/users/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id), b = req.body || {}
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(id) as any
  if (!u) throw new HttpError(404, 'Not found')
  if (id === me(req).id && (b.disabled || b.isAdmin === false)) throw new HttpError(400, 'You cannot demote or disable yourself')
  if (b.password) db.prepare('UPDATE users SET pw_hash=? WHERE id=?').run(hashPassword(validatePassword(b.password)), id)
  if (b.disabled != null) db.prepare('UPDATE users SET disabled=? WHERE id=?').run(b.disabled ? 1 : 0, id)
  if (b.isAdmin != null) db.prepare('UPDATE users SET is_admin=? WHERE id=?').run(b.isAdmin ? 1 : 0, id)
  if (b.bashEnabled != null) db.prepare('UPDATE users SET bash_enabled=? WHERE id=?').run(b.bashEnabled ? 1 : 0, id)
  if (b.disabled) for (const s of db.prepare("SELECT id FROM sessions WHERE user_id=? AND status='running'").all(id) as any[]) stopRun(s.id, id)
  res.json({ ok: true })
})
api.delete('/admin/users/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id)
  if (id === me(req).id) throw new HttpError(400, 'You cannot delete yourself')
  for (const s of db.prepare("SELECT id FROM sessions WHERE user_id=? AND status='running'").all(id) as any[]) stopRun(s.id, id)
  db.prepare('DELETE FROM users WHERE id=?').run(id)
  fs.rmSync(path.dirname(userWorkspace(id)), { recursive: true, force: true })
  res.json({ ok: true })
})
void bashAllowed
