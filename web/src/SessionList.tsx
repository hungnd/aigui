import { type SessionRow, ago } from './api'
import { Badge } from './ui'

export default function SessionList({ rows, active, base }: { rows: SessionRow[]; active?: number; base: string }) {
  if (!rows.length) return <div className="muted small" style={{ padding: 14 }}>Nothing here yet.</div>
  return (
    <>
      {rows.map((s) => (
        <a key={s.id} className={`sitem ${active === s.id ? 'active' : ''}`} href={`#/${base}/${s.id}`}>
          <div className="t">{s.title}</div>
          <div className="row small muted" style={{ gap: 8 }}>
            <Badge status={s.status} />
            <span>{s.kind !== 'chat' ? s.kind + ' · ' : ''}{ago(s.updated_at)}</span>
          </div>
        </a>
      ))}
    </>
  )
}
