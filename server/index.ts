import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import express, { type NextFunction, type Request, type Response } from 'express'
import { config } from './config.js'
import { db, now } from './db.js'
import { hashPassword, originCheck } from './auth.js'
import { api } from './routes.js'
import { HttpError } from './schedules.js'
import { recoverRuns } from './runner.js'
import { startScheduler } from './scheduler.js'

// ---- bootstrap admin ----
if (!(db.prepare('SELECT COUNT(*) c FROM users').get() as any).c) {
  const pw = config.adminPassword || crypto.randomBytes(9).toString('base64url')
  db.prepare('INSERT INTO users(username,pw_hash,is_admin,created_at) VALUES (?,?,1,?)').run(config.adminUser, hashPassword(pw), now())
  console.log('\n  ┌─ First run ─────────────────────────────────────────')
  console.log(`  │ Admin account created:  ${config.adminUser} / ${pw}`)
  if (!config.adminPassword) console.log('  │ (generated password — shown once, change it in Settings)')
  console.log('  └─────────────────────────────────────────────────────\n')
}

const app = express()
app.disable('x-powered-by')
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : process.env.TRUST_PROXY)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'same-origin')
  if (config.isProd)
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'")
  next()
})
app.use(express.json({ limit: '1mb' }))
app.get('/healthz', (_req, res) => void res.json({ ok: true }))
app.use('/api', originCheck, api)

const webDir = path.resolve('dist/web')
if (fs.existsSync(webDir)) {
  app.use(express.static(webDir, { index: false, maxAge: '1h' }))
  app.use((req, res, next) => (req.method === 'GET' && !req.path.startsWith('/api') ? res.sendFile(path.join(webDir, 'index.html')) : next()))
} else {
  app.get('/', (_req, res) => void res.send('API is running. Run `npm run build` for the UI, or `npm run dev` for development.'))
}

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message })
  if (err?.type === 'entity.too.large') return void res.status(413).json({ error: 'Payload too large' })
  if (err instanceof SyntaxError) return void res.status(400).json({ error: 'Invalid JSON' })
  console.error(err)
  res.status(500).json({ error: 'Internal error' })
})

app.listen(config.port, config.host, () => {
  console.log(`AIGUI listening on http://${config.host}:${config.port}`)
  recoverRuns()
  startScheduler()
})
