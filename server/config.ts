import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const bool = (v: string | undefined, d = false) => (v == null ? d : /^(1|true|yes|on)$/i.test(v))

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data')
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })

// Master secret: used for JWT signing and encrypting API keys / connector tokens.
function loadSecret(): Buffer {
  if (process.env.APP_SECRET) return crypto.createHash('sha256').update(process.env.APP_SECRET).digest()
  const file = path.join(DATA_DIR, 'secret.key')
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 })
  return crypto.createHash('sha256').update(fs.readFileSync(file, 'utf8').trim()).digest()
}

export const config = {
  port: Number(process.env.PORT || 8080),
  host: process.env.HOST || '0.0.0.0',
  secret: loadSecret(),
  adminUser: process.env.ADMIN_USER || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  allowSignup: bool(process.env.ALLOW_SIGNUP, false),
  // Bash gives the agent a shell on THIS server. Admins only unless explicitly opened up.
  allowBashForUsers: bool(process.env.ALLOW_BASH_FOR_USERS, false),
  // Allow non-admin users to register local (stdio) MCP servers = arbitrary command execution.
  allowStdioForUsers: bool(process.env.ALLOW_STDIO_FOR_USERS, false),
  secureCookie: bool(process.env.COOKIE_SECURE, process.env.NODE_ENV === 'production'),
  maxConcurrentRuns: Number(process.env.MAX_RUNS_PER_USER || 3),
  maxSchedulesPerUser: Number(process.env.MAX_SCHEDULES_PER_USER || 20),
  // Kiro provider (headless Kiro CLI). Kiro's own tools are not confined by AIGUI, so non-admins are off by default.
  kiroBin: process.env.KIRO_CLI_PATH || 'kiro-cli',
  kiroArgs: (process.env.KIRO_CLI_ARGS || '').split(/\s+/).filter(Boolean),
  allowKiroForUsers: bool(process.env.ALLOW_KIRO_FOR_USERS, false),
  anthropicBaseUrl: process.env.ANTHROPIC_BASE_URL || '',
  isProd: process.env.NODE_ENV === 'production',
}

export const MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
]
