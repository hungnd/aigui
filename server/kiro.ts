import { spawn, spawnSync } from 'node:child_process'
import { config } from './config.js'
import { db } from './db.js'
import { emit, emitEphemeral } from './events.js'
import { ensureWorkspace, userHome } from './workspace.js'

/**
 * Kiro provider: runs Kiro CLI in headless mode (`kiro-cli chat --no-interactive "<prompt>"`)
 * authenticated with the user's own KIRO_API_KEY.
 *
 * Verified from public docs: the command above and the KIRO_API_KEY env var (keys start with `ksk_`).
 * NOT verified (kiro.dev was unreachable from the build sandbox): further flags, output format,
 * tool-permission behaviour without a TTY. Extra flags can be supplied via KIRO_CLI_ARGS.
 *
 * Limits vs. the Claude provider: output is plain text (no tool cards / approvals), AIGUI connectors,
 * skills and memory tools are not wired in, and Kiro's own tools are NOT confined by AIGUI's path guard.
 */
let availability: boolean | undefined
export function kiroInstalled(): boolean {
  if (availability === undefined) {
    const r = spawnSync(config.kiroBin, ['--version'], { timeout: 10_000, stdio: 'ignore' })
    availability = !r.error && r.status === 0
  }
  return availability
}

export const validKiroKey = (k: string) => /^ksk_[A-Za-z0-9_-]{16,}$/.test(k)

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g
const clean = (s: string) => s.replace(ANSI, '').replace(/\r/g, '')

/** Kiro headless has no verified session-resume flag, so follow-ups carry the prior transcript as context. */
function withHistory(sid: number, prompt: string): string {
  const rows = db.prepare("SELECT type,data FROM events WHERE session_id=? AND type IN ('user','text') ORDER BY id").all(sid) as any[]
  // The current prompt was already emitted as the latest 'user' event; drop it.
  rows.pop()
  if (!rows.length) return prompt
  const lines = rows.map((r) => `${r.type === 'user' ? 'User' : 'Assistant'}: ${String(JSON.parse(r.data).text || '').slice(0, 4000)}`)
  let hist = lines.join('\n\n')
  if (hist.length > 24_000) hist = '…' + hist.slice(-24_000)
  return `Conversation so far:\n\n${hist}\n\n---\nNew message from the user:\n${prompt}`
}

export function runKiro(o: { sid: number; uid: number; prompt: string; apiKey: string; signal: AbortSignal }): Promise<{ ok: boolean; err: string }> {
  const { sid, uid, signal } = o
  const started = Date.now()
  const cwd = ensureWorkspace(uid)
  emit(sid, 'init', { model: 'kiro', mcp: [], tools: 0, skills: [] })
  emit(sid, 'notice', { text: 'Kiro provider (headless). Plain-text output only: no tool cards, approvals, connectors or skills.' })
  return new Promise((resolve) => {
    const child = spawn(config.kiroBin, ['chat', '--no-interactive', ...config.kiroArgs, withHistory(sid, o.prompt)], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        // Per-user HOME also prevents any stored login on the server from taking precedence over the key.
        HOME: userHome(uid),
        LANG: 'C.UTF-8',
        NO_COLOR: '1',
        KIRO_API_KEY: o.apiKey,
      },
    })
    let out = '', errOut = '', done = false
    const finish = (r: { ok: boolean; err: string }) => { if (!done) { done = true; clearTimeout(timer); resolve(r) } }
    const timer = setTimeout(() => child.kill('SIGKILL'), 60 * 60_000)
    signal.addEventListener('abort', () => child.kill('SIGTERM'), { once: true })
    child.stdout.on('data', (b: Buffer) => { const t = clean(b.toString('utf8')); out += t; emitEphemeral(sid, 'delta', { text: t }) })
    child.stderr.on('data', (b: Buffer) => { errOut = (errOut + clean(b.toString('utf8'))).slice(-4000) })
    child.on('error', (e: any) =>
      finish({ ok: false, err: e.code === 'ENOENT' ? `Kiro CLI not found (${config.kiroBin}). Install it on the server or set KIRO_CLI_PATH.` : String(e.message || e) }))
    child.on('close', (code) => {
      const text = out.trim()
      if (text) emit(sid, 'text', { text })
      const ok = code === 0 && !signal.aborted
      emit(sid, 'result', { ok, text, cost: 0, turns: 1, ms: Date.now() - started })
      finish({ ok, err: ok ? '' : signal.aborted ? 'Stopped by user' : `Kiro CLI exited with code ${code}${errOut.trim() ? `: ${errOut.trim()}` : ''}` })
    })
  })
}
