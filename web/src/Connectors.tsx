import { useState } from 'react'
import { Plus, Trash2, Pencil, Plug } from 'lucide-react'
import { del, get, post, put, MASK, type Me } from './api'
import { ErrBox, Field, Page, Switch, useAction, useLoad } from './ui'

interface Conn { id: number; name: string; type: 'http' | 'sse' | 'stdio'; enabled: boolean; url?: string; headers?: Record<string, string>; command?: string; args?: string[]; env?: Record<string, string> }
interface Form { id?: number; name: string; type: 'http' | 'sse' | 'stdio'; url: string; command: string; args: string; headers: [string, string][]; env: [string, string][] }
const blank: Form = { name: '', type: 'http', url: '', command: '', args: '', headers: [], env: [] }
const PRESETS: { label: string; form: Form }[] = [
  { label: 'GitHub', form: { ...blank, name: 'github', url: 'https://api.githubcopilot.com/mcp/', headers: [['Authorization', 'Bearer ']] } },
  { label: 'Context7', form: { ...blank, name: 'context7', url: 'https://mcp.context7.com/mcp', headers: [['Authorization', 'Bearer ']] } },
]

function KV({ label, v, onChange, ph }: { label: string; v: [string, string][]; onChange: (v: [string, string][]) => void; ph: [string, string] }) {
  return (
    <Field label={label}>
      {v.map(([k, val], i) => (
        <div className="row" key={i} style={{ marginBottom: 6 }}>
          <input className="input" style={{ flex: 1 }} placeholder={ph[0]} value={k} onChange={(e) => onChange(v.map((p, j) => (j === i ? [e.target.value, p[1]] : p)))} />
          <input className="input" style={{ flex: 2 }} placeholder={ph[1]} value={val} onFocus={(e) => { if (val === MASK) e.target.select() }} onChange={(e) => onChange(v.map((p, j) => (j === i ? [p[0], e.target.value] : p)))} />
          <button type="button" className="btn sm danger" onClick={() => onChange(v.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <button type="button" className="btn sm" onClick={() => onChange([...v, ['', '']])}><Plus size={12} /> Add</button>
    </Field>
  )
}

export default function Connectors({ me }: { me: Me }) {
  const { data, err: lerr, reload } = useLoad(() => get<Conn[]>('/connectors'))
  const [form, setForm] = useState<Form | null>(null)
  const { err, busy, run } = useAction()
  const toKV = (o?: Record<string, string>): [string, string][] => Object.entries(o || {})
  const edit = (c: Conn) => setForm({ id: c.id, name: c.name, type: c.type, url: c.url || '', command: c.command || '', args: (c.args || []).join('\n'), headers: toKV(c.headers), env: toKV(c.env) })
  const save = async () => {
    if (!form) return
    const obj = (kv: [string, string][]) => Object.fromEntries(kv.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v]))
    const body = { name: form.name.trim(), type: form.type, url: form.url.trim(), command: form.command.trim(), args: form.args.split('\n').filter(Boolean), headers: obj(form.headers), env: obj(form.env) }
    const r = await run(() => (form.id ? put(`/connectors/${form.id}`, body) : post('/connectors', body)))
    if (r) { setForm(null); reload() }
  }
  const toggle = async (c: Conn, v: boolean) => { await run(() => put(`/connectors/${c.id}`, { toggle: true, enabled: v })); reload() }
  const rm = async (c: Conn) => { if (confirm(`Delete connector "${c.name}"?`)) { await run(() => del(`/connectors/${c.id}`)); reload() } }
  const set = (p: Partial<Form>) => setForm({ ...form!, ...p })

  return (
    <Page title="Connectors" sub="MCP servers that give the agent access to external tools and data."
      actions={<button className="btn primary" onClick={() => setForm({ ...blank })}><Plus size={15} /> Add connector</button>}>
      <ErrBox e={lerr || err} />
      {form && (
        <div className="glass card" style={{ maxWidth: 720 }}>
          <h3 style={{ marginTop: 0 }}>{form.id ? 'Edit connector' : 'Add connector'}</h3>
          {!form.id && <div className="row wrap" style={{ marginBottom: 14 }}><span className="muted small">Presets:</span>{PRESETS.map((p) => <button key={p.label} className="btn sm" onClick={() => setForm({ ...p.form })}>{p.label}</button>)}</div>}
          <div className="row wrap">
            <div className="grow"><Field label="Name"><input className="input" value={form.name} onChange={(e) => set({ name: e.target.value })} /></Field></div>
            <div style={{ width: 160 }}><Field label="Type">
              <select className="select" value={form.type} onChange={(e) => set({ type: e.target.value as Form['type'] })}>
                <option value="http">http</option><option value="sse">sse</option>{me.stdioAllowed && <option value="stdio">stdio (local)</option>}
              </select></Field></div>
          </div>
          {form.type === 'stdio' ? (<>
            <Field label="Command"><input className="input mono" value={form.command} onChange={(e) => set({ command: e.target.value })} placeholder="npx" /></Field>
            <Field label="Arguments (one per line)"><textarea className="textarea" rows={3} value={form.args} onChange={(e) => set({ args: e.target.value })} /></Field>
            <KV label="Environment variables" v={form.env} onChange={(env) => set({ env })} ph={['NAME', 'value']} />
          </>) : (<>
            <Field label="URL"><input className="input mono" value={form.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://…" /></Field>
            <KV label="Headers (e.g. Authorization: Bearer <token>)" v={form.headers} onChange={(headers) => set({ headers })} ph={['Authorization', 'Bearer …']} />
          </>)}
          <div className="small muted" style={{ marginBottom: 10 }}>Secrets are stored encrypted and shown masked ({MASK}). Leave a masked value unchanged to keep it.</div>
          <div className="row"><button className="btn primary" disabled={busy || !form.name} onClick={save}>Save</button><button className="btn" onClick={() => setForm(null)}>Cancel</button></div>
        </div>
      )}
      {data?.length === 0 && !form && <div className="muted">No connectors yet. Add GitHub or Context7 to get started.</div>}
      <div className="grid2">
        {data?.map((c) => (
          <div key={c.id} className="glass card" style={{ opacity: c.enabled ? 1 : .6 }}>
            <div className="row"><Plug size={16} color="var(--a2)" /><b className="grow">{c.name}</b><span className="badge">{c.type}</span><Switch on={c.enabled} onChange={(v) => toggle(c, v)} /></div>
            <div className="mono small muted" style={{ margin: '8px 0 10px', wordBreak: 'break-all' }}>{c.type === 'stdio' ? `${c.command} ${(c.args || []).join(' ')}` : c.url}</div>
            <div className="row"><button className="btn sm" onClick={() => edit(c)}><Pencil size={12} /> Edit</button><button className="btn sm danger" onClick={() => rm(c)}><Trash2 size={12} /></button></div>
          </div>
        ))}
      </div>
    </Page>
  )
}
