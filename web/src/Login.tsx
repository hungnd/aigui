import { useEffect, useState } from 'react'
import { Bot } from 'lucide-react'
import { get, post } from './api'
import { ErrBox, Field, useAction } from './ui'

export default function Login({ onLogin }: { onLogin: () => void }) {
  const [signup, setSignup] = useState(false)
  const [allow, setAllow] = useState(false)
  const [u, setU] = useState(''), [p, setP] = useState('')
  const { err, busy, run } = useAction()
  useEffect(() => { get('/auth/config').then((c) => setAllow(!!c.allowSignup)).catch(() => {}) }, [])
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = await run(() => post(signup ? '/auth/signup' : '/auth/login', { username: u, password: p }))
    if (r) onLogin()
  }
  return (
    <div className="login">
      <form className="box glass" onSubmit={submit}>
        <div className="row" style={{ marginBottom: 6 }}><Bot size={26} color="var(--a1)" /></div>
        <h1 className="grad-text">AIGUI</h1>
        <div className="muted" style={{ marginBottom: 22 }}>{signup ? 'Create your account' : 'Sign in to your agent workspace'}</div>
        <ErrBox e={err} />
        <Field label="Username"><input className="input" autoFocus autoComplete="username" value={u} onChange={(e) => setU(e.target.value)} /></Field>
        <Field label="Password"><input className="input" type="password" autoComplete={signup ? 'new-password' : 'current-password'} value={p} onChange={(e) => setP(e.target.value)} /></Field>
        <button className="btn primary" style={{ width: '100%', justifyContent: 'center' }} disabled={busy || !u || !p}>{signup ? 'Sign up' : 'Sign in'}</button>
        {allow && (
          <div className="small muted" style={{ marginTop: 14, textAlign: 'center' }}>
            {signup ? 'Have an account?' : 'No account?'}{' '}
            <a href="#/chat" onClick={(e) => { e.preventDefault(); setSignup(!signup) }}>{signup ? 'Sign in' : 'Sign up'}</a>
          </div>
        )}
      </form>
    </div>
  )
}
