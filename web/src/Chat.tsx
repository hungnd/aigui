import { useCallback, useEffect, useState } from 'react'
import { Plus, Trash2, Menu, Pencil } from 'lucide-react'
import { del, get, patch, post, type SessionRow } from './api'
import SessionView from './SessionView'
import SessionList from './SessionList'
import { go } from './App'
import { ErrBox, useAction } from './ui'

export default function Chat({ arg }: { arg?: string }) {
  const [rows, setRows] = useState<SessionRow[]>([])
  const [open, setOpen] = useState(false)
  const [first, setFirst] = useState('')
  const { err, busy, run } = useAction()
  const id = arg ? Number(arg) : undefined
  const load = useCallback(() => { get<SessionRow[]>('/sessions?kind=chat').then(setRows).catch(() => {}) }, [])
  useEffect(load, [load, arg])
  useEffect(() => setOpen(false), [arg])

  const start = async () => {
    const r = await run(() => post('/sessions', { kind: 'chat', prompt: first.trim() || undefined }))
    if (r) { setFirst(''); load(); go(`/chat/${r.id}`) }
  }
  const rm = async () => {
    if (!id || !confirm('Delete this chat?')) return
    await run(() => del(`/sessions/${id}`)); load(); go('/chat')
  }
  const rename = async () => {
    const t = prompt('Rename chat', rows.find((r) => r.id === id)?.title)
    if (t) { await run(() => patch(`/sessions/${id}`, { title: t })); load() }
  }
  const cur = rows.find((r) => r.id === id)

  return (
    <div className="chat">
      <aside className={`slist ${open ? 'open' : ''}`}>
        <div style={{ padding: 10 }}><button className="btn primary" style={{ width: '100%', justifyContent: 'center' }} onClick={() => go('/chat')}><Plus size={15} /> New chat</button></div>
        <div className="items"><SessionList rows={rows} active={id} base="chat" /></div>
      </aside>
      {id ? (
        <SessionView key={id} id={id} session={cur} onChanged={load}
          header={<>
            <button className="btn sm only-m" onClick={() => setOpen(!open)}><Menu size={14} /></button>
            <button className="btn sm ghost" title="Rename" onClick={rename}><Pencil size={14} /></button>
            <button className="btn sm ghost danger" title="Delete" onClick={rm}><Trash2 size={14} /></button>
          </>} />
      ) : (
        <div className="convo">
          <div className="convo-head only-m" style={{ display: 'flex' }}><button className="btn sm only-m" onClick={() => setOpen(!open)}><Menu size={14} /> Chats</button></div>
          <div className="empty"><div style={{ width: '100%', maxWidth: 560 }}>
            <h2 className="grad-text" style={{ fontSize: 30, margin: '0 0 6px' }}>What should we work on?</h2>
            <div className="muted" style={{ marginBottom: 18 }}>Your agent has your skills and connectors. Ask anything.</div>
            <ErrBox e={err} />
            <textarea className="textarea" rows={4} style={{ fontFamily: 'inherit', fontSize: 14 }} value={first} onChange={(e) => setFirst(e.target.value)} placeholder="Describe what you'd like to do…"
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) start() }} />
            <div style={{ marginTop: 10, textAlign: 'right' }}><button className="btn primary" disabled={busy} onClick={start}>{first.trim() ? 'Start chat' : 'Empty chat'}</button></div>
          </div></div>
        </div>
      )}
    </div>
  )
}
