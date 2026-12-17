import { useState } from 'react'
import { supabase } from '../lib/supabase'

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

export function Modal({ title, onClose, children, wide }) {
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`card modal${wide ? ' wide' : ''}`}>
        <div className="row between"><h3>{title}</h3><button className="link" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  )
}

// Lets an agent acknowledge or dispute a record about them (QA audit, error, coaching).
export function AgentResponse({ kind, record, onDone }) {
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const send = async (answer) => {
    setErr('')
    const { error } = await supabase.rpc('respond_as_agent', { kind, rec_id: record.id, answer, note: note || null })
    if (error) setErr(error.message); else onDone()
  }
  return (
    <div className="card respond">
      <label>Your comment (optional for acknowledge, needed for dispute)<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="row"><button onClick={() => send('acknowledge')}>Acknowledge</button><button className="secondary" disabled={!note.trim()} onClick={() => send('dispute')}>Dispute</button></div>
      <Err>{err}</Err>
    </div>
  )
}
