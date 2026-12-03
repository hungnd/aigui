import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Rocket, Trash2 } from 'lucide-react'
import { del, get, post, type SessionRow } from './api'
import SessionView from './SessionView'
import SessionList from './SessionList'
import { go } from './App'
import { ErrBox, Field, Page, useAction } from './ui'

export default function Tasks({ arg }: { arg?: string }) {
  const [rows, setRows] = useState<SessionRow[]>([])
  const [title, setTitle] = useState(''), [prompt, setPrompt] = useState('')
  const { err, busy, run } = useAction()
  const id = arg ? Number(arg) : undefined
  const load = useCallback(() => { get<SessionRow[]>('/sessions?kind=task,scheduled').then(setRows).catch(() => {}) }, [])
  useEffect(load, [load, arg])
  useEffect(() => {
    if (id) return
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [id, load])

  if (id) {
    const cur = rows.find((r) => r.id === id)
    return <SessionView key={id} id={id} session={cur} onChanged={load} header={<>
      <button className="btn sm" onClick={() => go('/tasks')}><ArrowLeft size={14} /> Tasks</button>
      <button className="btn sm ghost danger" title="Delete" onClick={async () => { if (confirm('Delete this run?')) { await del(`/sessions/${id}`).catch(() => {}); load(); go('/tasks') } }}><Trash2 size={14} /></button>
    </>} />
  }
  const start = async () => {
    const r = await run(() => post('/sessions', { kind: 'task', title: title.trim() || undefined, prompt }))
    if (r) { setTitle(''); setPrompt(''); go(`/tasks/${r.id}`) }
  }
  return (
    <Page title="Tasks" sub="Long-running background work. Tasks keep going when you close the tab and resume after a server restart.">
      <div className="glass card" style={{ maxWidth: 760 }}>
        <ErrBox e={err} />
        <Field label="Title (optional)"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="What should the agent do?"><textarea className="textarea" rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="e.g. Research competitors of … and write a report to report.md" /></Field>
        <div className="row"><div className="small muted grow">Runs unattended: actions needing approval are denied automatically.</div>
          <button className="btn primary" disabled={busy || !prompt.trim()} onClick={start}><Rocket size={15} /> Start task</button></div>
      </div>
      <h3 style={{ margin: '24px 0 10px' }}>Tasks &amp; scheduled runs</h3>
      <div className="glass" style={{ maxWidth: 760, padding: 6 }}><SessionList rows={rows} base="tasks" /></div>
    </Page>
  )
}
