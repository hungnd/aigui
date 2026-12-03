import { useEffect, useMemo, useRef, useState } from 'react'
import { Bot, Brain, Check, ChevronRight, Loader2, ShieldQuestion, Square, Send, Wrench, X } from 'lucide-react'
import { post, get, type Ev, type SessionRow } from './api'
import { Badge, ErrBox, Md } from './ui'

type Item =
  | { k: 'user'; id: number; text: string; internal: boolean }
  | { k: 'text'; id: number; text: string }
  | { k: 'thinking'; id: number; text: string }
  | { k: 'tool'; id: number; tid: string; name: string; input: any; result?: { text: string; isError: boolean }; parent?: string }
  | { k: 'approval'; id: number; aid: string; tool: string; input: any; canAlways: boolean; resolved?: { allow: boolean; always: boolean; timeout?: boolean } }
  | { k: 'result'; id: number; d: any }
  | { k: 'error'; id: number; text: string }
  | { k: 'notice'; id: number; text: string }

function build(events: Ev[]) {
  const items: Item[] = []
  const tools = new Map<string, Extract<Item, { k: 'tool' }>>()
  const approvals = new Map<string, Extract<Item, { k: 'approval' }>>()
  let status = 'idle', init: any = null
  for (const e of events) {
    const d = e.data || {}
    switch (e.type) {
      case 'user': items.push({ k: 'user', id: e.id, text: d.text, internal: !!d.internal }); break
      case 'text': items.push({ k: 'text', id: e.id, text: d.text }); break
      case 'thinking': items.push({ k: 'thinking', id: e.id, text: d.text }); break
      case 'tool_use': { const t = { k: 'tool' as const, id: e.id, tid: d.id, name: d.name, input: d.input, parent: d.parent }; tools.set(d.id, t); items.push(t); break }
      case 'tool_result': { const t = tools.get(d.id); if (t) t.result = { text: d.text, isError: d.isError }; break }
      case 'approval': { const a = { k: 'approval' as const, id: e.id, aid: d.id, tool: d.tool, input: d.input, canAlways: !!d.canAlways }; approvals.set(d.id, a); items.push(a); break }
      case 'approval_resolved': { const a = approvals.get(d.id); if (a) a.resolved = { allow: !!d.allow, always: !!d.always, timeout: d.timeout }; break }
      case 'init': init = d; break
      case 'result': items.push({ k: 'result', id: e.id, d }); break
      case 'error': items.push({ k: 'error', id: e.id, text: d.message }); break
      case 'notice': items.push({ k: 'notice', id: e.id, text: d.text }); break
      case 'status': status = d.status; break
    }
  }
  return { items, status, init }
}

const brief = (input: any) => {
  if (!input || typeof input !== 'object') return ''
  const v = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.query ?? input.description ?? Object.values(input)[0]
  return typeof v === 'string' ? v : JSON.stringify(v ?? '')
}

function ToolCard({ t }: { t: Extract<Item, { k: 'tool' }> }) {
  const state = !t.result ? 'running' : t.result.isError ? 'error' : 'done'
  return (
    <details className={`tool ${state === 'error' ? 'bad' : ''}`}>
      <summary>
        {state === 'running' ? <Loader2 size={14} className="spin" style={{ animation: 'spin 1s linear infinite' }} /> : state === 'error' ? <X size={14} color="var(--err)" /> : <Check size={14} color="var(--ok)" />}
        <Wrench size={13} className="muted" />
        <span className="tname">{t.name}</span>
        <span className="targ">{brief(t.input)}</span>
        <ChevronRight size={14} className="muted" />
      </summary>
      <pre>{JSON.stringify(t.input, null, 2)}</pre>
      {t.result && <pre style={{ color: t.result.isError ? 'var(--err)' : undefined }}>{t.result.text || '(empty)'}</pre>}
    </details>
  )
}

function Approval({ a, sid, onErr }: { a: Extract<Item, { k: 'approval' }>; sid: number; onErr: (m: string) => void }) {
  const [busy, setBusy] = useState(false)
  const answer = async (allow: boolean, always = false) => {
    setBusy(true)
    try { await post(`/sessions/${sid}/approvals/${encodeURIComponent(a.aid)}`, { allow, always }) } catch (e: any) { onErr(e.message) }
    setBusy(false)
  }
  return (
    <div className={`approval ${a.resolved ? 'resolved' : ''}`}>
      <div className="row"><ShieldQuestion size={16} color="var(--warn)" /><b>{a.tool}</b><span className="muted small">wants permission</span></div>
      <pre className="mono small" style={{ margin: '8px 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 200, overflow: 'auto' }}>{JSON.stringify(a.input, null, 2)}</pre>
      {a.resolved ? (
        <div className="small muted">{a.resolved.timeout ? 'Timed out — denied' : a.resolved.allow ? (a.resolved.always ? 'Always allowed' : 'Allowed') : 'Denied'}</div>
      ) : (
        <div className="row wrap">
          <button className="btn primary sm" disabled={busy} onClick={() => answer(true)}>Allow</button>
          {a.canAlways && <button className="btn sm" disabled={busy} onClick={() => answer(true, true)}>Always allow</button>}
          <button className="btn sm danger" disabled={busy} onClick={() => answer(false)}>Deny</button>
        </div>
      )}
    </div>
  )
}

export default function SessionView({ id, session, onChanged, header }: { id: number; session?: SessionRow | null; onChanged?: () => void; header?: React.ReactNode }) {
  const [events, setEvents] = useState<Ev[]>([])
  const [delta, setDelta] = useState('')
  const [text, setText] = useState('')
  const [err, setErr] = useState('')
  const [meta, setMeta] = useState<any>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const lastStatus = useRef('')
  const stick = useRef(true)

  useEffect(() => {
    setEvents([]); setDelta(''); setErr(''); setMeta(null)
    let maxId = 0
    const load = () => get(`/sessions/${id}`).then(setMeta).catch(() => {})
    load()
    const es = new EventSource(`/api/sessions/${id}/stream?after=0`)
    es.onmessage = (m) => {
      let ev: Ev
      try { ev = JSON.parse(m.data) } catch { return }
      if (ev.id === 0) { if (ev.type === 'delta') setDelta((d) => d + (ev.data?.text || '')); return }
      if (ev.id <= maxId) return
      maxId = ev.id
      if (ev.type === 'text' || ev.type === 'tool_use' || ev.type === 'result' || ev.type === 'thinking') setDelta('')
      setEvents((x) => [...x, ev])
    }
    return () => es.close()
  }, [id])

  const { items, status, init } = useMemo(() => build(events), [events])
  useEffect(() => {
    if (status !== lastStatus.current) { lastStatus.current = status; load2() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])
  const load2 = () => { get(`/sessions/${id}`).then(setMeta).catch(() => {}); onChanged?.() }
  useEffect(() => { if (stick.current) endRef.current?.scrollIntoView({ block: 'end' }) }, [items.length, delta, events.length])

  const running = status === 'running'
  const kind = (meta?.kind || session?.kind) as string | undefined
  const unattended = kind === 'task' || kind === 'scheduled'
  const cost = meta?.cost_usd ?? session?.cost_usd ?? 0
  const pendingApproval = items.some((i) => i.k === 'approval' && !i.resolved)

  const send = async () => {
    const prompt = text.trim()
    if (!prompt) return
    setErr('')
    try { await post(`/sessions/${id}/messages`, { prompt }); setText('') } catch (e: any) { setErr(e.message) }
  }
  const stop = async () => { try { await post(`/sessions/${id}/stop`) } catch (e: any) { setErr(e.message) } }

  return (
    <div className="convo">
      <div className="convo-head">
        {header}
        <div className="grow" style={{ overflow: 'hidden' }}>
          <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{meta?.title || session?.title || `Session ${id}`}</div>
          <div className="small muted">{init?.model || meta?.model || ''}{init?.mcp?.length ? ` · ${init.mcp.length} connectors` : ''}</div>
        </div>
        <span className="small muted">${Number(cost).toFixed(3)}</span>
        <Badge status={running ? 'running' : meta?.status || status} />
        {running && <button className="btn sm danger" onClick={stop}><Square size={12} /> Stop</button>}
      </div>
      <div className="msgs" onScroll={(e) => { const t = e.currentTarget; stick.current = t.scrollHeight - t.scrollTop - t.clientHeight < 80 }}>
        <div className="msgs-inner">
          {unattended && <div className="note">Unattended run — the agent works in the background without waiting for you. Tool calls that need approval are denied automatically unless already allowed.</div>}
          {items.length === 0 && !delta && <div className="muted" style={{ textAlign: 'center', padding: 30 }}>No messages yet.</div>}
          {items.map((i) => {
            switch (i.k) {
              case 'user': return i.internal ? null : <div key={i.id} className="m-user">{i.text}</div>
              case 'text': return <div key={i.id} className="m-text"><Md text={i.text} /></div>
              case 'thinking': return <div key={i.id} className="think"><Brain size={12} /> {i.text.length > 400 ? i.text.slice(0, 400) + '…' : i.text}</div>
              case 'tool': return <ToolCard key={i.id} t={i} />
              case 'approval': return <Approval key={i.id} a={i} sid={id} onErr={setErr} />
              case 'result': return <div key={i.id} className="result-line">{i.d.ok ? '✓ Finished' : '✗ Failed'} · {i.d.turns ?? '?'} turns · ${Number(i.d.cost || 0).toFixed(3)} · {((i.d.ms || 0) / 1000).toFixed(1)}s</div>
              case 'error': return <div key={i.id} className="err">{i.text}</div>
              case 'notice': return <div key={i.id} className="notice">{i.text}</div>
            }
          })}
          {delta && <div className="m-text cursor"><Md text={delta} /></div>}
          {running && !delta && !pendingApproval && <div className="muted small row"><Bot size={14} /> working…</div>}
          <div ref={endRef} />
        </div>
      </div>
      <div className="composer">
        <div className="composer-inner">
          <div className="grow"><ErrBox e={err} />
            <textarea className="textarea" rows={1} style={{ minHeight: 44 }} placeholder={running ? 'Agent is working… you can queue a follow-up after it finishes' : 'Message the agent (Enter to send, Shift+Enter for newline)'}
              value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!running) send() } }} />
          </div>
          <button className="btn primary" style={{ height: 44 }} disabled={running || !text.trim()} onClick={send}><Send size={16} /></button>
        </div>
      </div>
    </div>
  )
}
