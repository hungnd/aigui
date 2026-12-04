import { useCallback, useEffect, useState } from 'react'
import { Bot, ListTodo, CalendarClock, Sparkles, Plug, Settings as Cog, Shield, LogOut, Menu } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { get, post, setUnauthHandler, type Me } from './api'
import Login from './Login'
import Chat from './Chat'
import Tasks from './Tasks'
import Schedules from './Schedules'
import Skills from './Skills'
import Connectors from './Connectors'
import Settings from './Settings'
import Admin from './Admin'

export const useHash = () => {
  const [h, setH] = useState(location.hash.slice(1) || '/chat')
  useEffect(() => {
    const f = () => setH(location.hash.slice(1) || '/chat')
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  return h
}
export const go = (p: string) => { location.hash = p }

export default function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  const hash = useHash()
  const [open, setOpen] = useState(false)
  const refresh = useCallback(() => get<Me>('/me').then(setMe).catch(() => setMe(null)), [])
  useEffect(() => { setUnauthHandler(() => setMe(null)); refresh() }, [refresh])
  useEffect(() => setOpen(false), [hash])

  if (me === undefined) return <div className="empty">Loading…</div>
  if (me === null) return <Login onLogin={refresh} />

  const [, page = 'chat', arg] = hash.split('/')
  const nav: [string, string, LucideIcon][] = [
    ['chat', 'Chat', Bot], ['tasks', 'Tasks', ListTodo], ['schedules', 'Schedules', CalendarClock],
    ['skills', 'Skills', Sparkles], ['connectors', 'Connectors', Plug], ['settings', 'Settings', Cog],
  ]
  if (me.user.isAdmin) nav.push(['admin', 'Admin', Shield])
  const logout = async () => { await post('/auth/logout').catch(() => {}); setMe(null); go('/chat') }

  return (
    <div className="shell">
      <nav className={`nav ${open ? 'open' : ''}`}>
        <div className="brand"><i><Bot size={16} /></i><span className="grad-text">AIGUI</span></div>
        {nav.map(([id, label, Icon]) => (
          <a key={id} className={`item ${page === id ? 'active' : ''}`} href={`#/${id}`}><Icon size={17} />{label}</a>
        ))}
        <div className="foot">
          <div className="muted" style={{ marginBottom: 6 }}>{me.user.username}{me.user.isAdmin ? ' · admin' : ''}</div>
          <button className="btn sm" onClick={logout}><LogOut size={13} /> Sign out</button>
        </div>
      </nav>
      <div className={`scrim ${open ? 'show' : ''}`} onClick={() => setOpen(false)} />
      <div className="main">
        <div className="topbar"><button className="btn sm" onClick={() => setOpen(true)}><Menu size={15} /></button><b className="grad-text">AIGUI</b></div>
        {!(me.user.provider === 'kiro' ? me.user.hasKiroKey : me.user.hasApiKey) && page !== 'settings' && (
          <div className="note" style={{ margin: '10px 14px 0' }}>Add your {me.user.provider === 'kiro' ? 'Kiro' : 'Anthropic'} API key in <a href="#/settings">Settings</a> to start using the agent.</div>
        )}
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          {page === 'chat' && <Chat arg={arg} />}
          {page === 'tasks' && <Tasks arg={arg} />}
          {page === 'schedules' && <Schedules />}
          {page === 'skills' && <Skills />}
          {page === 'connectors' && <Connectors me={me} />}
          {page === 'settings' && <Settings me={me} refresh={refresh} />}
          {page === 'admin' && me.user.isAdmin && <Admin />}
        </div>
      </div>
    </div>
  )
}
