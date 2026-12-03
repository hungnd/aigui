import { useEffect, useState } from 'react'
import { Plus, Trash2, Pencil, Save, Brain } from 'lucide-react'
import { del, get, put } from './api'
import { ErrBox, Field, Page, useAction, useLoad } from './ui'

const starter = (n: string) => `---
name: ${n || 'my-skill'}
description: Describe WHEN the agent should use this skill (be specific).
---

# ${n || 'My skill'}

Step-by-step instructions the agent should follow.

1. First …
2. Then …
`

export default function Skills() {
  const { data, err: lerr, reload } = useLoad(() => get<{ name: string; description: string }[]>('/skills'))
  const [tab, setTab] = useState<'skills' | 'memory'>('skills')
  const [ed, setEd] = useState<{ name: string; content: string; isNew: boolean } | null>(null)
  const [mem, setMem] = useState('')
  const [msg, setMsg] = useState('')
  const { err, busy, run } = useAction()
  useEffect(() => { if (tab === 'memory') get('/memory').then((m) => setMem(m.content)).catch(() => {}) }, [tab])

  const open = async (n: string) => { const r = await run(() => get(`/skills/${n}`)); if (r) setEd({ name: n, content: r.content, isNew: false }) }
  const save = async () => {
    if (!ed) return
    const r = await run(() => put(`/skills/${ed.name}`, { content: ed.content }))
    if (r) { setEd(null); reload() }
  }
  const rm = async (n: string) => { if (confirm(`Delete skill "${n}"?`)) { await run(() => del(`/skills/${n}`)); reload() } }
  const saveMem = async () => { const r = await run(() => put('/memory', { content: mem })); if (r) { setMsg('Saved'); setTimeout(() => setMsg(''), 2000) } }

  return (
    <Page title="Skills & memory" sub="Skills are SKILL.md files the agent can load on demand. Memory (CLAUDE.md) is always in context."
      actions={tab === 'skills' && <button className="btn primary" onClick={() => setEd({ name: '', content: starter(''), isNew: true })}><Plus size={15} /> New skill</button>}>
      <div className="tabs">
        <span className={`tab ${tab === 'skills' ? 'active' : ''}`} onClick={() => setTab('skills')}>Skills</span>
        <span className={`tab ${tab === 'memory' ? 'active' : ''}`} onClick={() => setTab('memory')}>Memory</span>
      </div>
      <ErrBox e={lerr || err} />
      {tab === 'memory' ? (
        <div className="glass card" style={{ maxWidth: 800 }}>
          <div className="row" style={{ marginBottom: 8 }}><Brain size={16} /><b>CLAUDE.md</b><span className="muted small">Facts and preferences the agent should always remember.</span></div>
          {msg && <div className="okmsg">{msg}</div>}
          <textarea className="textarea" rows={16} value={mem} onChange={(e) => setMem(e.target.value)} />
          <div style={{ marginTop: 10 }}><button className="btn primary" disabled={busy} onClick={saveMem}><Save size={14} /> Save memory</button></div>
        </div>
      ) : ed ? (
        <div className="glass card" style={{ maxWidth: 800 }}>
          {ed.isNew && <Field label="Skill name (lowercase, digits, hyphens)"><input className="input mono" value={ed.name} onChange={(e) => { const name = e.target.value.toLowerCase(); setEd({ ...ed, name, content: ed.content === starter(ed.name) ? starter(name) : ed.content }) }} /></Field>}
          <Field label={`${ed.name || 'skill'}/SKILL.md`}><textarea className="textarea" rows={18} value={ed.content} onChange={(e) => setEd({ ...ed, content: e.target.value })} /></Field>
          <div className="row"><button className="btn primary" disabled={busy || !ed.name} onClick={save}><Save size={14} /> Save</button><button className="btn" onClick={() => setEd(null)}>Cancel</button></div>
        </div>
      ) : (
        <>
          {data?.length === 0 && <div className="muted">No skills yet. Create one to teach the agent a repeatable procedure.</div>}
          <div className="grid2">
            {data?.map((s) => (
              <div key={s.name} className="glass card">
                <b className="mono">{s.name}</b>
                <div className="small muted" style={{ margin: '6px 0 10px' }}>{s.description || 'No description'}</div>
                <div className="row"><button className="btn sm" onClick={() => open(s.name)}><Pencil size={12} /> Edit</button><button className="btn sm danger" onClick={() => rm(s.name)}><Trash2 size={12} /></button></div>
              </div>
            ))}
          </div>
        </>
      )}
    </Page>
  )
}
