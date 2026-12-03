import { useState } from 'react'
import { KeyRound, Trash2, UserPlus } from 'lucide-react'
import { del, get, patch, post } from './api'
import { ErrBox, Field, Page, Switch, useAction, useLoad } from './ui'

interface U { id: number; username: string; is_admin: number; disabled: number; bash_enabled: number; api_key_hint: string | null; sessions: number; cost: number }

export default function Admin() {
  const { data, err: lerr, reload } = useLoad(() => get<U[]>('/admin/users'))
  const [nu, setNu] = useState({ username: '', password: '', isAdmin: false })
  const { err, busy, run } = useAction()
  const upd = async (u: U, body: object) => { await run(() => patch(`/admin/users/${u.id}`, body)); reload() }
  return (
    <Page title="Admin" sub="Manage users on this server.">
      <ErrBox e={lerr || err} />
      <div className="glass card" style={{ maxWidth: 720 }}>
        <h3 style={{ marginTop: 0 }}>Create user</h3>
        <div className="row wrap">
          <div className="grow"><Field label="Username"><input className="input" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} /></Field></div>
          <div className="grow"><Field label="Password"><input className="input" type="password" autoComplete="new-password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} /></Field></div>
        </div>
        <div className="row">
          <label className="row small"><input type="checkbox" checked={nu.isAdmin} onChange={(e) => setNu({ ...nu, isAdmin: e.target.checked })} /> Admin</label>
          <div className="grow" />
          <button className="btn primary" disabled={busy || !nu.username || !nu.password} onClick={async () => { if (await run(() => post('/admin/users', nu))) { setNu({ username: '', password: '', isAdmin: false }); reload() } }}><UserPlus size={14} /> Create</button>
        </div>
      </div>
      {data?.map((u) => (
        <div key={u.id} className="glass card" style={{ maxWidth: 720, opacity: u.disabled ? .6 : 1 }}>
          <div className="row wrap">
            <b>{u.username}</b>{!!u.is_admin && <span className="badge warn">admin</span>}{!!u.disabled && <span className="badge error">disabled</span>}
            <span className="grow small muted">{u.sessions} sessions · ${Number(u.cost).toFixed(2)} · key {u.api_key_hint || 'none'}</span>
          </div>
          <div className="row wrap" style={{ marginTop: 10 }}>
            <span className="small">Bash</span><Switch on={!!u.bash_enabled} onChange={(v) => upd(u, { bashEnabled: v })} />
            <span className="small" style={{ marginLeft: 10 }}>Disabled</span><Switch on={!!u.disabled} onChange={(v) => upd(u, { disabled: v })} />
            <div className="grow" />
            <button className="btn sm" onClick={() => { const p = prompt(`New password for ${u.username} (min 10 chars)`); if (p) upd(u, { password: p }) }}><KeyRound size={12} /> Reset password</button>
            <button className="btn sm danger" onClick={async () => { if (confirm(`Delete ${u.username} and all their data?`)) { await run(() => del(`/admin/users/${u.id}`)); reload() } }}><Trash2 size={12} /></button>
          </div>
        </div>
      ))}
    </Page>
  )
}
