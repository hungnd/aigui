import crypto from 'node:crypto'
import {
  query,
  type CanUseTool,
  type McpServerConfig,
  type Options,
  type PermissionResult,
} from '@anthropic-ai/claude-agent-sdk'
import { db, now } from './db.js'
import { config } from './config.js'
import { decrypt } from './crypto.js'
import { emit, emitEphemeral } from './events.js'
import { ensureWorkspace, insideWorkspace, userHome } from './workspace.js'
import { HttpError } from './schedules.js'
import { buildCrewServer } from './crew.js'
import { runKiro } from './kiro.js'

interface Pending { resolve: (r: PermissionResult) => void; input: any; suggestions?: any[] }
interface Active { userId: number; abort: AbortController; pending: Map<string, Pending> }
const active = new Map<number, Active>()

export const isRunning = (sessionId: number) => active.has(sessionId)
export const runningCount = (userId: number) => [...active.values()].filter((a) => a.userId === userId).length

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'TodoWrite', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Skill', 'NotebookRead'])
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

export function bashAllowed(user: any) {
  return !!user.bash_enabled && (!!user.is_admin || config.allowBashForUsers)
}

export function startRun(opts: { userId: number; sessionId: number; prompt: string; internal?: boolean }) {
  const session = db.prepare('SELECT * FROM sessions WHERE id=? AND user_id=?').get(opts.sessionId, opts.userId) as any
  if (!session) throw new HttpError(404, 'Session not found')
  if (active.has(session.id)) throw new HttpError(409, 'This session is already running')
  if (runningCount(opts.userId) >= config.maxConcurrentRuns)
    throw new HttpError(429, `Too many concurrent runs (max ${config.maxConcurrentRuns}). Stop one or wait.`)
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(opts.userId) as any
  if (user?.provider === 'kiro') {
    if (!user.kiro_key_enc) throw new HttpError(400, 'Add your Kiro API key in Settings first')
  } else if (!user?.api_key_enc) throw new HttpError(400, 'Add your Claude API key in Settings first')

  const a: Active = { userId: opts.userId, abort: new AbortController(), pending: new Map() }
  active.set(session.id, a)
  db.prepare("UPDATE sessions SET status='running', updated_at=? WHERE id=?").run(now(), session.id)
  emit(session.id, 'user', { text: opts.prompt, internal: !!opts.internal })
  emit(session.id, 'status', { status: 'running' })
  void execute(session, user, opts.prompt, a)
  return session.id as number
}

export function stopRun(sessionId: number, userId: number) {
  const a = active.get(sessionId)
  if (!a || a.userId !== userId) return false
  for (const p of a.pending.values()) p.resolve({ behavior: 'deny', message: 'Stopped by user', interrupt: true })
  a.abort.abort()
  return true
}

export function respondApproval(sessionId: number, userId: number, id: string, allow: boolean, always: boolean) {
  const a = active.get(sessionId)
  const p = a?.pending.get(id)
  if (!a || a.userId !== userId || !p) return false
  a.pending.delete(id)
  emit(sessionId, 'approval_resolved', { id, allow, always })
  p.resolve(
    allow
      ? { behavior: 'allow', updatedInput: p.input, ...(always && p.suggestions?.length ? { updatedPermissions: p.suggestions } : {}) }
      : { behavior: 'deny', message: 'The user denied this action.' },
  )
  return true
}

function text(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content))
    return content.map((c: any) => (c.type === 'text' ? c.text : c.type === 'image' ? '[image]' : JSON.stringify(c))).join('\n')
  return JSON.stringify(content ?? '')
}
const clip = (s: string, n = 30000) => (s.length > n ? s.slice(0, n) + `\n… [truncated ${s.length - n} chars]` : s)

function pathGuard(uid: number, name: string, input: any): string | null {
  if (!(READ_TOOLS.has(name) || WRITE_TOOLS.has(name))) return null
  for (const k of ['file_path', 'path', 'notebook_path']) {
    if (typeof input?.[k] === 'string' && !insideWorkspace(uid, input[k]))
      return `Access outside your workspace is not allowed (${input[k]}).`
  }
  if (name === 'Glob' && typeof input?.pattern === 'string' && (input.pattern.startsWith('/') || input.pattern.includes('..')))
    return 'Glob patterns must stay inside your workspace.'
  return null
}

function connectorServers(userId: number): Record<string, McpServerConfig> {
  const out: Record<string, McpServerConfig> = {}
  const rows = db.prepare('SELECT * FROM connectors WHERE user_id=? AND enabled=1').all(userId) as any[]
  for (const r of rows) {
    try {
      const c = JSON.parse(decrypt(r.config_enc))
      if (r.type === 'stdio') out[r.name] = { type: 'stdio', command: c.command, args: c.args || [], env: c.env || {} }
      else out[r.name] = { type: r.type, url: c.url, headers: c.headers || {} } as McpServerConfig
    } catch {
      /* skip broken connector */
    }
  }
  return out
}

const SYSTEM_APPEND = (unattended: boolean) => `
You are running inside AIGUI, a self-hosted agent workspace. The current directory is the user's private workspace.
- Durable memory lives in ./CLAUDE.md. When you learn a lasting preference, correction or fact, record it with the memory_append tool.
- Skills are folders in ./.claude/skills/<name>/SKILL.md (frontmatter: name, description). When you notice a repeatable procedure, offer to (or just) write it as a skill.
- Connectors (MCP servers) the user configured appear as mcp__<name>__* tools. Prefer them over guessing.
- Use schedule_create / task_start (server "crew") for recurring jobs and long-running background work.
${unattended ? '- This run is UNATTENDED: nobody can answer questions. Make reasonable decisions, keep going until the task is complete, validate your results, and finish with a concise report of what was done and what (if anything) needs human attention.' : ''}`

async function execute(session: any, user: any, prompt: string, a: Active) {
  const sid = session.id as number
  const uid = user.id as number
  const unattended = session.kind !== 'chat'
  let ok = false
  let errMsg = ''
  try {
    if (user.provider === 'kiro') {
      const r = await runKiro({ sid, uid, prompt, apiKey: decrypt(user.kiro_key_enc), signal: a.abort.signal, acpSessionId: session.sdk_session_id, unattended, approvals: a })
      ok = r.ok; errMsg = r.err
      if (!ok && errMsg && !a.abort.signal.aborted) emit(sid, 'error', { message: errMsg })
      return
    }
    const cwd = ensureWorkspace(uid)
    const bash = bashAllowed(user)
    const tools = ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'TodoWrite', 'WebFetch', 'WebSearch', 'Agent', 'Task', ...(bash ? ['Bash', 'BashOutput', 'KillShell'] : [])]

    const canUseTool: CanUseTool = async (name, input, o) => {
      const blocked = pathGuard(uid, name, input)
      if (blocked) return { behavior: 'deny', message: blocked }
      if (READ_TOOLS.has(name) || name.startsWith('mcp__crew__')) return { behavior: 'allow', updatedInput: input }
      if (unattended) {
        if (WRITE_TOOLS.has(name) || name === 'Bash' || name === 'BashOutput' || name === 'KillShell' || name.startsWith('mcp__'))
          return { behavior: 'allow', updatedInput: input }
        return { behavior: 'deny', message: `${name} is not available in unattended runs.` }
      }
      // interactive: ask the human in the UI
      const id = crypto.randomUUID()
      return new Promise<PermissionResult>((resolve) => {
        const t = setTimeout(() => {
          a.pending.delete(id)
          emit(sid, 'approval_resolved', { id, allow: false, timeout: true })
          resolve({ behavior: 'deny', message: 'Approval timed out.' })
        }, 15 * 60_000)
        a.pending.set(id, {
          input,
          suggestions: o.suggestions as any[],
          resolve: (r) => { clearTimeout(t); resolve(r) },
        })
        o.signal?.addEventListener('abort', () => {
          if (a.pending.delete(id)) { clearTimeout(t); resolve({ behavior: 'deny', message: 'Aborted' }) }
        })
        emit(sid, 'approval', { id, tool: name, input, canAlways: !!o.suggestions?.length })
      })
    }

    const env: Record<string, string> = {
      PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
      HOME: userHome(uid),
      LANG: 'C.UTF-8',
      ANTHROPIC_API_KEY: decrypt(user.api_key_enc),
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_AGENT_SDK_CLIENT_APP: 'aigui/0.1.0',
    }
    if (config.anthropicBaseUrl) env.ANTHROPIC_BASE_URL = config.anthropicBaseUrl

    const options: Options = {
      cwd,
      env,
      model: user.model,
      tools,
      settingSources: ['project'],
      skills: 'all',
      systemPrompt: { type: 'preset', preset: 'claude_code', append: SYSTEM_APPEND(unattended) },
      mcpServers: { ...connectorServers(uid), crew: buildCrewServer(uid, sid) },
      canUseTool,
      permissionMode: 'default',
      includePartialMessages: true,
      abortController: a.abort,
      maxTurns: unattended ? 300 : 80,
      ...(session.sdk_session_id ? { resume: session.sdk_session_id } : {}),
    }

    for await (const m of query({ prompt, options }) as AsyncIterable<any>) {
      switch (m.type) {
        case 'system':
          if (m.subtype === 'init') {
            db.prepare('UPDATE sessions SET sdk_session_id=? WHERE id=?').run(m.session_id, sid)
            emit(sid, 'init', { model: m.model, mcp: m.mcp_servers, tools: (m.tools || []).length, skills: m.skills })
          }
          break
        case 'stream_event': {
          const e = m.event
          if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta')
            emitEphemeral(sid, 'delta', { text: e.delta.text, parent: m.parent_tool_use_id })
          break
        }
        case 'assistant':
          for (const b of m.message?.content ?? []) {
            if (b.type === 'text' && b.text?.trim()) emit(sid, 'text', { text: b.text, parent: m.parent_tool_use_id })
            else if (b.type === 'thinking' && b.thinking) emit(sid, 'thinking', { text: b.thinking, parent: m.parent_tool_use_id })
            else if (b.type === 'tool_use') emit(sid, 'tool_use', { id: b.id, name: b.name, input: b.input, parent: m.parent_tool_use_id })
          }
          break
        case 'user':
          if (Array.isArray(m.message?.content))
            for (const b of m.message.content)
              if (b.type === 'tool_result')
                emit(sid, 'tool_result', { id: b.tool_use_id, text: clip(text(b.content)), isError: !!b.is_error })
          break
        case 'result': {
          const cost = Number(m.total_cost_usd || 0)
          db.prepare('UPDATE sessions SET cost_usd=cost_usd+? WHERE id=?').run(cost, sid)
          emit(sid, 'result', { ok: !m.is_error, subtype: m.subtype, text: m.result, cost, turns: m.num_turns, ms: m.duration_ms })
          ok = !m.is_error
          if (m.is_error) errMsg = m.result || m.subtype
          break
        }
      }
    }
  } catch (e: any) {
    errMsg = a.abort.signal.aborted ? 'Stopped by user' : String(e?.message || e)
    emit(sid, 'error', { message: errMsg })
  } finally {
    active.delete(sid)
    const stopped = a.abort.signal.aborted
    const status = ok ? (session.kind === 'chat' ? 'idle' : 'done') : stopped && session.kind === 'chat' ? 'idle' : 'error'
    db.prepare('UPDATE sessions SET status=?, updated_at=? WHERE id=?').run(status, now(), sid)
    emit(sid, 'status', { status })
  }
}

/** On boot: anything still marked running was interrupted by a restart. Resume tasks from their checkpoint (SDK session). */
export function recoverRuns() {
  const rows = db.prepare("SELECT * FROM sessions WHERE status='running'").all() as any[]
  for (const s of rows) {
    if (s.kind === 'task' && s.sdk_session_id && s.resume_count < 3) {
      db.prepare("UPDATE sessions SET status='idle', resume_count=resume_count+1 WHERE id=?").run(s.id)
      try {
        emit(s.id, 'notice', { text: 'Gateway restarted — resuming task from its last checkpoint.' })
        startRun({
          userId: s.user_id,
          sessionId: s.id,
          internal: true,
          prompt: 'The gateway restarted while you were working. Continue the task from where you left off. Do not redo completed steps.',
        })
        continue
      } catch {
        /* fall through to error */
      }
    }
    db.prepare("UPDATE sessions SET status='error' WHERE id=?").run(s.id)
    emit(s.id, 'error', { message: 'Interrupted by gateway restart' })
    emit(s.id, 'status', { status: 'error' })
  }
}
