import { useState } from 'react'
import { Play, Plus, Trash2, Pencil } from 'lucide-react'
import { del, get, patch, post, ago } from './api'
import { go } from './App'
import { ErrBox, Field, Page, Switch, useAction, useLoad } from './ui'

interface Sch { id: number; name: string; cron: string; tz: string; prompt: string; enabled: number; next_run_at: number | null; last_run_at: number | null; last_session_id: number | null }
const empty = { name: '', cron: '0 9 * * *', tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', prompt: '' }

export default function Schedules() {
  const { data, err: lerr, reload } = useLoad(() => get<Sch[]>('/schedules'))
  const [form, setForm] = useState<(typeof empty & { id?: number }) | null>(null)
  const { err, busy, run } = useAction()
  const save = async () => {
    if (!form) return
    const r = await run(() => (form.id ? patch(`/schedules/${form.id}`, form) : post('/schedules', form)))
    if (r) { setForm(null); reload() }
  }
  const toggle = async (s: Sch, v: boolean) => { await run(() => patch(`/schedules/${s.id}`, { enabled: v })); reload() }
  const rm = async (s: Sch) => { if (confirm(`Delete schedule "${s.name}"?`)) { await run(() => del(`/schedules/${s.id}`)); reload() } }
  const runNow = async (s: Sch) => { const r = await run(() => post(`/schedules/${s.id}/run`)); if (r) go(`/tasks/${r.id}`) }
  const f = (k: keyof typeof empty, v: string) => setForm({ ...form!, [k]: v })

  return (
    <Page title="Schedules" sub="Run a prompt on a cron schedule (min. 5 minutes apart). Runs are unattended."
      actions={<button className="btn primary" onClick={() => setForm({ ...empty })}><Plus size={15} /> New schedule</button>}>
      <ErrBox e={lerr || err} />
      {form && (
        <div className="glass card" style={{ maxWidth: 720 }}>
          <h3 style={{ marginTop: 0 }}>{form.id ? 'Edit schedule' : 'New schedule'}</h3>
          <Field label="Name"><input className="input" value={form.name} onChange={(e) => f('name', e.target.value)} /></Field>
          <div className="row wrap">
            <div className="grow"><Field label="Cron (min hour day month weekday)"><input className="input mono" value={form.cron} onChange={(e) => f('cron', e.target.value)} /></Field></div>
            <div className="grow"><Field label="Timezone (IANA)"><input className="input" value={form.tz} onChange={(e) => f('tz', e.target.value)} /></Field></div>
          </div>
          <Field label="Prompt"><textarea className="textarea" rows={5} value={form.prompt} onChange={(e) => f('prompt', e.target.value)} /></Field>
          <div className="row"><button className="btn primary" disabled={busy} onClick={save}>Save</button><button className="btn" onClick={() => setForm(null)}>Cancel</button></div>
        </div>
      )}
      {data?.length === 0 && !form && <div className="muted">No schedules yet.</div>}
      <div className="grid2">
        {data?.map((s) => (
          <div key={s.id} className="glass card">
            <div className="row"><b className="grow">{s.name}</b><Switch on={!!s.enabled} onChange={(v) => toggle(s, v)} /></div>
            <div className="mono small" style={{ margin: '6px 0' }}>{s.cron} <span className="muted">· {s.tz}</span></div>
            <div className="small muted" style={{ marginBottom: 6, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{s.prompt}</div>
            <div className="small muted">Next: {s.enabled && s.next_run_at ? new Date(s.next_run_at).toLocaleString() : '—'}
              {' · '}Last: {s.last_run_at ? (s.last_session_id ? <a href={`#/tasks/${s.last_session_id}`}>{ago(s.last_run_at)}</a> : ago(s.last_run_at)) : 'never'}</div>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn sm" onClick={() => runNow(s)}><Play size={12} /> Run now</button>
              <button className="btn sm" onClick={() => setForm({ id: s.id, name: s.name, cron: s.cron, tz: s.tz, prompt: s.prompt })}><Pencil size={12} /> Edit</button>
              <button className="btn sm danger" onClick={() => rm(s)}><Trash2 size={12} /></button>
            </div>
          </div>
        ))}
      </div>
    </Page>
  )
}
