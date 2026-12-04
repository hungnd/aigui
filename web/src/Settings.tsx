import { useState } from 'react'
import { del, put, type Me } from './api'
import { ErrBox, Field, Page, Switch, useAction } from './ui'

export default function Settings({ me, refresh }: { me: Me; refresh: () => void }) {
  const u = me.user
  const [key, setKey] = useState('')
  const [kkey, setKkey] = useState('')
  const kiro = u.provider === 'kiro'
  const [cur, setCur] = useState(''), [pw, setPw] = useState('')
  const [msg, setMsg] = useState('')
  const a = useAction(), b = useAction(), c = useAction()
  const ok = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 3000) }

  return (
    <Page title="Settings">
      {msg && <div className="okmsg" style={{ maxWidth: 560 }}>{msg}</div>}
      <div className="glass card" style={{ maxWidth: 560 }}>
        <h3 style={{ marginTop: 0 }}>Provider & API key</h3>
        <ErrBox e={a.err} />
        <Field label="Provider">
          <select className="select" value={u.provider} onChange={async (e) => { if (await a.run(() => put('/me/settings', { provider: e.target.value }))) { ok('Provider updated'); refresh() } }}>
            {me.providers.map((p) => <option key={p.id} value={p.id} disabled={!p.ready}>{p.label}{p.ready ? '' : ` — unavailable${p.note ? ` (${p.note})` : ''}`}</option>)}
          </select>
        </Field>
        <Field label={`Anthropic API key${u.hasApiKey ? ` (current: ${u.apiKeyHint})` : ''}`}>
          <input className="input mono" type="password" autoComplete="off" placeholder={u.hasApiKey ? 'Enter a new key to replace' : 'sk-ant-…'} value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
        <div className="row">
          <button className="btn primary" disabled={a.busy || !key} onClick={async () => { if (await a.run(() => put('/me/apikey', { apiKey: key }))) { setKey(''); ok('API key saved'); refresh() } }}>Save key</button>
          {u.hasApiKey && <button className="btn danger" onClick={async () => { if (await a.run(() => del('/me/apikey'))) { ok('API key removed'); refresh() } }}>Remove</button>}
        </div>
        <div style={{ height: 18 }} />
        <Field label={`Kiro API key${u.hasKiroKey ? ` (current: ${u.kiroKeyHint})` : ''}`}>
          <input className="input mono" type="password" autoComplete="off" placeholder={u.hasKiroKey ? 'Enter a new key to replace' : 'ksk_…'} value={kkey} onChange={(e) => setKkey(e.target.value)} />
        </Field>
        <div className="row">
          <button className="btn primary" disabled={a.busy || !kkey} onClick={async () => { if (await a.run(() => put('/me/kiro-key', { apiKey: kkey }))) { setKkey(''); ok('Kiro key saved'); refresh() } }}>Save Kiro key</button>
          {u.hasKiroKey && <button className="btn danger" onClick={async () => { if (await a.run(() => del('/me/kiro-key'))) { ok('Kiro key removed'); refresh() } }}>Remove</button>}
        </div>
        <div className="small muted" style={{ marginTop: 10 }}>Keys are encrypted at rest and never shown again. With Kiro, output is plain text only (no tool cards, approvals, connectors or skills) and the model setting below does not apply.</div>
      </div>
      <div className="glass card" style={{ maxWidth: 560 }}>
        <h3 style={{ marginTop: 0 }}>Agent</h3>
        <ErrBox e={b.err} />
        <Field label={kiro ? 'Model (Claude provider only)' : 'Model'}>
          <select className="select" value={u.model} onChange={async (e) => { if (await b.run(() => put('/me/settings', { model: e.target.value }))) { ok('Model updated'); refresh() } }}>
            {me.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </Field>
        {me.bashAllowed && (
          <div className="row">
            <div className="grow"><b>Shell (Bash) access</b><div className="small muted">Lets the agent run commands on the server. Each command still needs your approval.</div></div>
            <Switch on={u.bashEnabled} onChange={async (v) => { if (await b.run(() => put('/me/settings', { bashEnabled: v }))) refresh() }} />
          </div>
        )}
      </div>
      <div className="glass card" style={{ maxWidth: 560 }}>
        <h3 style={{ marginTop: 0 }}>Change password</h3>
        <ErrBox e={c.err} />
        <Field label="Current password"><input className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
        <Field label="New password"><input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <button className="btn primary" disabled={c.busy || !cur || !pw} onClick={async () => { if (await c.run(() => put('/me/password', { current: cur, password: pw }))) { setCur(''); setPw(''); ok('Password changed') } }}>Change password</button>
      </div>
    </Page>
  )
}
