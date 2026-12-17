// Small shared pieces used across tools.
export function CampaignSelect({ campaigns, value, onChange, all = true }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {all && <option value="">All campaigns</option>}
      {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  )
}

export function Err({ children }) { return children ? <p className="error">{children}</p> : null }

export function Badge({ kind, children }) { return <span className={`badge ${kind || ''}`}>{children}</span> }

export function Empty({ children }) { return <p className="muted empty">{children}</p> }

export function Modal({ title, onClose, children }) {
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card modal">
        <div className="row between"><h3>{title}</h3><button className="link" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  )
}
