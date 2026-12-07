import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import { config } from './config.js'
import { db } from './db.js'
import { decrypt } from './crypto.js'
import { emit, emitEphemeral } from './events.js'
import { ensureWorkspace, userHome } from './workspace.js'

/**
 * Kiro provider over ACP (Agent Client Protocol): `kiro-cli acp` is spawned per run, authenticated with the
 * user's own KIRO_API_KEY, and spoken to with newline-delimited JSON-RPC 2.0 over stdio.
 *
 * Mapped features: streaming text/thinking, tool-call cards (tool_call / tool_call_update), interactive approvals
 * (session/request_permission, incl. "always allow"), Stop (session/cancel), session resume (session/load),
 * AIGUI connectors passed as MCP servers (session/new), plans.
 *
 * NOT verified against a real Kiro CLI (no binary/key in the build sandbox): written from the public ACP v1 spec
 * and tested only against a stub agent. Extra CLI flags can be supplied via KIRO_CLI_ARGS.
 * Limits: Kiro's own tools are not confined by AIGUI's path guard; AIGUI's in-process "crew" tools are not exposed.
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

/** Hooks into the runner's approval machinery (kept structural to avoid a circular import). */
export interface KiroApprovals {
  pending: Map<string, { input: any; suggestions?: any[]; resolve: (r: any) => void }>
}

const clip = (s: string, n = 30000) => (s.length > n ? s.slice(0, n) + `\n… [truncated ${s.length - n} chars]` : s)

function mcpServers(uid: number): any[] {
  const out: any[] = []
  const rows = db.prepare('SELECT * FROM connectors WHERE user_id=? AND enabled=1').all(uid) as any[]
  for (const r of rows) {
    try {
      const c = JSON.parse(decrypt(r.config_enc))
      if (r.type === 'stdio')
        out.push({ name: r.name, command: c.command, args: c.args || [], env: Object.entries(c.env || {}).map(([name, value]) => ({ name, value: String(value) })) })
      else
        out.push({ type: r.type, name: r.name, url: c.url, headers: Object.entries(c.headers || {}).map(([name, value]) => ({ name, value: String(value) })) })
    } catch { /* skip broken connector */ }
  }
  return out
}

/** Fallback when the agent cannot load a stored session: carry the prior transcript as context. */
function withHistory(sid: number, prompt: string): string {
  const rows = db.prepare("SELECT type,data FROM events WHERE session_id=? AND type IN ('user','text') ORDER BY id").all(sid) as any[]
  rows.pop() // current prompt was already emitted as the latest 'user' event
  if (!rows.length) return prompt
  const lines = rows.map((r) => `${r.type === 'user' ? 'User' : 'Assistant'}: ${String(JSON.parse(r.data).text || '').slice(0, 4000)}`)
  let hist = lines.join('\n\n')
  if (hist.length > 24_000) hist = '…' + hist.slice(-24_000)
  return `Conversation so far:\n\n${hist}\n\n---\nNew message from the user:\n${prompt}`
}

function contentText(content: any): string {
  if (!Array.isArray(content)) return ''
  return content
    .map((c: any) => {
      const b = c?.content ?? c
      if (c?.type === 'diff') return `diff ${c.path}\n${c.oldText ? '- ' + String(c.oldText).slice(0, 2000) + '\n' : ''}+ ${String(c.newText ?? '').slice(0, 4000)}`
      if (b?.type === 'text') return b.text
      if (b?.type === 'image') return '[image]'
      if (c?.type === 'terminal') return `[terminal ${c.terminalId}]`
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

export function runKiro(o: {
  sid: number; uid: number; prompt: string; apiKey: string; signal: AbortSignal
  acpSessionId?: string | null; unattended: boolean; approvals: KiroApprovals
}): Promise<{ ok: boolean; err: string }> {
  const { sid, uid, signal } = o
  const started = Date.now()
  const cwd = ensureWorkspace(uid)
  emit(sid, 'init', { model: 'kiro', mcp: [], tools: 0, skills: [] })

  return new Promise((resolve) => {
    const child = spawn(config.kiroBin, ['acp', ...config.kiroArgs], {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: userHome(uid), // per-user HOME so no stored server login overrides the key
        LANG: 'C.UTF-8',
        NO_COLOR: '1',
        KIRO_API_KEY: o.apiKey,
      },
    })

    let finished = false
    let errTail = ''
    let nextId = 1
    const waiting = new Map<number, { ok: (v: any) => void; fail: (e: any) => void }>()
    let acpSession = ''
    let replaying = false // suppress history replayed by session/load
    let msgBuf = '', thoughtBuf = ''
    const seenTools = new Set<string>()
    let lastPlan = ''

    const done = (r: { ok: boolean; err: string }) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      for (const p of o.approvals.pending.values()) p.resolve({ behavior: 'deny', message: 'Run ended' })
      o.approvals.pending.clear()
      try { child.kill('SIGTERM') } catch { /* gone */ }
      resolve(r)
    }
    const timer = setTimeout(() => done({ ok: false, err: 'Kiro run timed out after 60 minutes' }), 60 * 60_000)

    const send = (m: any) => { try { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n') } catch { /* closed */ } }
    const request = (method: string, params: any) =>
      new Promise<any>((ok, fail) => { const id = nextId++; waiting.set(id, { ok, fail }); send({ id, method, params }) })

    const flush = () => {
      if (thoughtBuf.trim()) emit(sid, 'thinking', { text: thoughtBuf })
      if (msgBuf.trim()) emit(sid, 'text', { text: msgBuf })
      thoughtBuf = msgBuf = ''
    }

    function onUpdate(u: any) {
      if (!u || replaying) return
      switch (u.sessionUpdate) {
        case 'agent_message_chunk': {
          const t = u.content?.type === 'text' ? u.content.text || '' : ''
          if (t) { if (thoughtBuf) flush(); msgBuf += t; emitEphemeral(sid, 'delta', { text: t }) }
          break
        }
        case 'agent_thought_chunk': {
          const t = u.content?.type === 'text' ? u.content.text || '' : ''
          if (t) thoughtBuf += t
          break
        }
        case 'tool_call': {
          flush()
          seenTools.add(u.toolCallId)
          emit(sid, 'tool_use', { id: u.toolCallId, name: u.title || u.kind || 'tool', input: u.rawInput ?? { kind: u.kind, locations: u.locations }, parent: null })
          const t = contentText(u.content)
          if (u.status === 'completed' || u.status === 'failed') emit(sid, 'tool_result', { id: u.toolCallId, text: clip(t || u.status), isError: u.status === 'failed' })
          break
        }
        case 'tool_call_update': {
          if (!seenTools.has(u.toolCallId)) {
            seenTools.add(u.toolCallId)
            emit(sid, 'tool_use', { id: u.toolCallId, name: u.title || u.kind || 'tool', input: u.rawInput ?? {}, parent: null })
          }
          if (u.status === 'completed' || u.status === 'failed') {
            const t = contentText(u.content) || (u.rawOutput != null ? (typeof u.rawOutput === 'string' ? u.rawOutput : JSON.stringify(u.rawOutput)) : '')
            emit(sid, 'tool_result', { id: u.toolCallId, text: clip(t || u.status), isError: u.status === 'failed' })
          }
          break
        }
        case 'plan': {
          const lines = (u.entries || []).map((e: any) => `${e.status === 'completed' ? '[x]' : e.status === 'in_progress' ? '[~]' : '[ ]'} ${e.content}`).join('\n')
          if (lines && lines !== lastPlan) { lastPlan = lines; flush(); emit(sid, 'notice', { text: `Plan\n${lines}` }) }
          break
        }
        default:
          break // available_commands_update, mode/config updates, etc.: not surfaced yet
      }
    }

    function onPermission(id: number, p: any) {
      const options: any[] = p?.options || []
      const pick = (...kinds: string[]) => options.find((x) => kinds.includes(x.kind))
      const reply = (opt?: any) => send({ id, result: { outcome: opt ? { outcome: 'selected', optionId: opt.optionId } : { outcome: 'cancelled' } } })
      if (o.unattended) return reply(pick('allow_once', 'allow_always'))
      const aid = crypto.randomUUID()
      const always = pick('allow_always')
      const t = setTimeout(() => {
        o.approvals.pending.delete(aid)
        emit(sid, 'approval_resolved', { id: aid, allow: false, timeout: true })
        reply(pick('reject_once', 'reject_always'))
      }, 15 * 60_000)
      o.approvals.pending.set(aid, {
        input: p?.toolCall?.rawInput ?? {},
        suggestions: always ? [{ kiro: always.optionId }] : [],
        resolve: (r: any) => {
          clearTimeout(t)
          if (r?.behavior === 'allow') reply(r.updatedPermissions?.length && always ? always : pick('allow_once') || always)
          else reply(pick('reject_once', 'reject_always'))
        },
      })
      flush()
      emit(sid, 'approval', { id: aid, tool: p?.toolCall?.title || p?.toolCall?.kind || 'tool', input: p?.toolCall?.rawInput ?? {}, canAlways: !!always })
    }

    let buf = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buf += chunk
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (!line) continue
        let m: any
        try { m = JSON.parse(line) } catch { continue }
        if (m.method && m.id !== undefined) {
          // request from the agent
          if (m.method === 'session/request_permission') onPermission(m.id, m.params)
          else send({ id: m.id, error: { code: -32601, message: `Method not supported by AIGUI: ${m.method}` } })
        } else if (m.method) {
          if (m.method === 'session/update') onUpdate(m.params?.update)
        } else if (m.id !== undefined && waiting.has(m.id)) {
          const w = waiting.get(m.id)!
          waiting.delete(m.id)
          m.error ? w.fail(Object.assign(new Error(m.error.message || 'ACP error'), { code: m.error.code, data: m.error.data })) : w.ok(m.result)
        }
      }
    })
    child.stderr.on('data', (b: Buffer) => { errTail = (errTail + b.toString('utf8')).slice(-4000) })
    child.on('error', (e: any) =>
      done({ ok: false, err: e.code === 'ENOENT' ? `Kiro CLI not found (${config.kiroBin}). Install it on the server or set KIRO_CLI_PATH.` : String(e.message || e) }))
    child.on('close', (code) => {
      for (const w of waiting.values()) w.fail(new Error(`Kiro CLI exited (code ${code})${errTail.trim() ? `: ${errTail.trim()}` : ''}`))
      waiting.clear()
      done({ ok: false, err: signal.aborted ? 'Stopped by user' : `Kiro CLI exited with code ${code}${errTail.trim() ? `: ${errTail.trim()}` : ''}` })
    })

    const onAbort = () => {
      if (acpSession) send({ method: 'session/cancel', params: { sessionId: acpSession } })
      setTimeout(() => done({ ok: false, err: 'Stopped by user' }), 5000).unref()
    }
    signal.addEventListener('abort', onAbort, { once: true })

    ;(async () => {
      const init = await request('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'aigui', title: 'AIGUI', version: '0.1.0' },
      })
      const servers = mcpServers(uid)
      const newSession = async () => {
        try { return await request('session/new', { cwd, mcpServers: servers }) }
        catch (e: any) {
          // Some agents demand an explicit authenticate step; the API key is read from KIRO_API_KEY.
          const method = init?.authMethods?.[0]?.id
          if (method && /auth/i.test(String(e.message))) {
            await request('authenticate', { methodId: method })
            return await request('session/new', { cwd, mcpServers: servers })
          }
          throw e
        }
      }

      let text = o.prompt
      if (o.acpSessionId && init?.agentCapabilities?.loadSession) {
        try {
          replaying = true
          await request('session/load', { sessionId: o.acpSessionId, cwd, mcpServers: servers })
          acpSession = o.acpSessionId
        } catch { /* fall through to a fresh session */ } finally { replaying = false }
      }
      if (!acpSession) {
        const s = await newSession()
        acpSession = s.sessionId
        if (o.acpSessionId) { // wanted to resume but could not: replay the transcript instead
          text = withHistory(sid, o.prompt)
          emit(sid, 'notice', { text: 'Could not restore the previous Kiro session; continuing with the transcript as context.' })
        }
      }
      db.prepare('UPDATE sessions SET sdk_session_id=? WHERE id=?').run(acpSession, sid)
      if (signal.aborted) throw new Error('Stopped by user')

      const r = await request('session/prompt', { sessionId: acpSession, prompt: [{ type: 'text', text }] })
      flush()
      const ok = r?.stopReason === 'end_turn' || r?.stopReason === 'max_turn_requests' || r?.stopReason === 'max_tokens'
      const stopped = signal.aborted || r?.stopReason === 'cancelled'
      emit(sid, 'result', { ok: ok && !stopped, subtype: r?.stopReason, text: '', cost: 0, turns: 1, ms: Date.now() - started })
      done({ ok: ok && !stopped, err: stopped ? 'Stopped by user' : ok ? '' : `Kiro stopped: ${r?.stopReason}` })
    })().catch((e: any) => { flush(); done({ ok: false, err: signal.aborted ? 'Stopped by user' : String(e?.message || e) }) })
  })
}
