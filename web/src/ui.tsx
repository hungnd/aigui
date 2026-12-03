import { useEffect, useState, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

export const Md = ({ text }: { text: string }) => (
  <div className="md">
    <Markdown remarkPlugins={[remarkGfm]} components={{ a: (p) => <a {...p} target="_blank" rel="noreferrer noopener" /> }}>{text}</Markdown>
  </div>
)

export const Badge = ({ status }: { status: string }) => (
  <span className={`badge ${status}`}><span className="dot" />{status}</span>
)

export const Switch = ({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) => (
  <button type="button" role="switch" aria-checked={on} disabled={disabled} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)} />
)

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="f"><span>{label}</span>{children}</label>
)

export const Page = ({ title, sub, actions, children }: { title: string; sub?: string; actions?: ReactNode; children: ReactNode }) => (
  <div className="page">
    <div className="row wrap" style={{ marginBottom: 6 }}>
      <div className="grow"><h1>{title}</h1>{sub && <div className="sub" style={{ marginBottom: 0 }}>{sub}</div>}</div>
      {actions}
    </div>
    <div className="spacer" />
    {children}
  </div>
)

export const ErrBox = ({ e }: { e: string }) => (e ? <div className="err">{e}</div> : null)

/** Small helper: run an async action, track busy + error. */
export function useAction() {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async <T,>(f: () => Promise<T>): Promise<T | undefined> => {
    setErr(''); setBusy(true)
    try { return await f() } catch (e: any) { setErr(e.message || String(e)) } finally { setBusy(false) }
  }
  return { err, setErr, busy, run }
}

export function useLoad<T>(f: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [err, setErr] = useState('')
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    f().then((d) => live && setData(d)).catch((e) => live && setErr(e.message))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, ...deps])
  return { data, err, reload: () => setN((x) => x + 1), setData }
}
