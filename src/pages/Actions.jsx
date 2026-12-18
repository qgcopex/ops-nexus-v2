import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId, ACTIVE } from '../lib/scope'
import { today, dayLabel, fmtDateTime, roleText } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { Err, Empty, Badge, Modal } from '../components/ui'

const SRC = { meeting: 'Meeting', qbr: 'QBR / client review', escalation: 'Escalation', coaching: 'Coaching', audit: 'Audit / QA', client: 'Client request', other: 'Other' }
const PRI = { high: 'High', medium: 'Medium', low: 'Low' }
const ST = { open: 'Open', in_progress: 'In progress', done: 'Done', cancelled: 'Cancelled' }
const STK = { open: 'submitted', in_progress: 'in_progress', done: 'approved', cancelled: '' }

export default function Actions() {
  const { me, access, loadTasks } = useAuth()
  const canAssign = access('actions') === 'edit'
  const scope = useLoad(() => loadScope(), [])
  const { data, error, reload } = useLoad(() => supabase.from('action_items').select('*').order('due_date', { ascending: true, nullsFirst: false }).limit(2000).then(must), [])
  const [view, setView] = useState('mine'); const [camp, setCamp] = useState(''); const [pri, setPri] = useState(''); const [q, setQ] = useState('')
  const [edit, setEdit] = useState(null)
  const people = byId(scope.data?.allPeople); const camps = byId(scope.data?.allCampaigns)
  const name = (id) => people[id]?.full_name || (id === me.id ? me.full_name : '–')
  const isOpen = (a) => ['open', 'in_progress'].includes(a.status)
  const overdue = (a) => isOpen(a) && a.due_date && a.due_date < today()
  const rows = useMemo(() => (data || []).filter((a) => (view === 'mine' ? a.owner_id === me.id && isOpen(a) : view === 'assigned' ? a.created_by === me.id && a.owner_id !== me.id && isOpen(a)
    : view === 'open' ? isOpen(a) : view === 'overdue' ? overdue(a) : view === 'all' ? true : a.status === view)
    && (!camp || (camp === 'none' ? !a.campaign_id : a.campaign_id === camp)) && (!pri || a.priority === pri)
    && (!q || `${a.title} ${name(a.owner_id)}`.toLowerCase().includes(q.toLowerCase()))), [data, view, camp, pri, q, scope.data])
  const all = data || []
  const refresh = () => { reload(); loadTasks() }
  const setStatus = async (a, status) => {
    try { must(await supabase.from('action_items').update({ status, done_at: status === 'done' ? new Date().toISOString() : null }).eq('id', a.id)); refresh() } catch (e) { window.alert(e.message) }
  }
  return (
    <div>
      <div className="row between"><h1>Action items</h1><button onClick={() => setEdit({})}>New action item</button></div>
      <div className="filters">
        <select value={view} onChange={(e) => setView(e.target.value)}>
          <option value="mine">Mine (open)</option>{canAssign && <option value="assigned">Assigned by me (open)</option>}<option value="open">All open</option><option value="overdue">Overdue</option><option value="done">Done</option><option value="all">Everything</option></select>
        {access('actions') !== 'own' && <select value={camp} onChange={(e) => setCamp(e.target.value)}><option value="">All campaigns</option><option value="none">No campaign</option>{(scope.data?.campaigns || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
        <select value={pri} onChange={(e) => setPri(e.target.value)}><option value="">Any priority</option>{Object.entries(PRI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <input placeholder="Search title or owner" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="secondary" onClick={() => downloadCsv('action-items.csv', rows.map((a) => ({ id: a.id, title: a.title, owner: name(a.owner_id), campaign: camps[a.campaign_id]?.name || '', source: SRC[a.source], priority: PRI[a.priority], due: a.due_date, status: ST[a.status], update: a.update_note, created_by: name(a.created_by), created: a.created_at })))}>Export CSV</button>
      </div>
      <Err>{error || scope.error}</Err>
      <div className="stats">
        <div className="stat"><span>My open items</span><b>{all.filter((a) => a.owner_id === me.id && isOpen(a)).length}</b></div>
        <div className="stat"><span>Overdue</span><b className={all.some(overdue) ? 'bad' : ''}>{all.filter(overdue).length}</b></div>
        <div className="stat"><span>Due this week</span><b>{all.filter((a) => isOpen(a) && a.due_date && a.due_date >= today() && a.due_date <= addDaysIso(7)).length}</b></div>
        <div className="stat"><span>Done (30 days)</span><b>{all.filter((a) => a.status === 'done' && a.done_at && a.done_at.slice(0, 10) >= addDaysIso(-30)).length}</b></div>
      </div>
      {!rows.length ? <Empty>{data ? 'Nothing here.' : 'Loading…'}</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Action</th><th>Owner</th><th>Campaign</th><th>Priority</th><th>Due</th><th>Status</th><th></th></tr></thead>
          <tbody>{rows.map((a) => (
            <tr key={a.id}>
              <td className="click" onClick={() => setEdit(a)}><b>{a.title}</b><div className="muted small">{SRC[a.source]}{a.update_note ? ` · ${a.update_note.slice(0, 80)}` : ''}</div></td>
              <td>{name(a.owner_id)}</td><td>{camps[a.campaign_id]?.name || '–'}</td>
              <td><Badge kind={a.priority}>{PRI[a.priority]}</Badge></td>
              <td className={overdue(a) ? 'bad' : ''}>{a.due_date ? dayLabel(a.due_date) : '–'}</td>
              <td><Badge kind={STK[a.status]}>{ST[a.status]}</Badge></td>
              <td className="nowrap">{isOpen(a) && (a.owner_id === me.id || a.created_by === me.id || canAssign) && <>
                {a.status === 'open' && <button className="link small" onClick={() => setStatus(a, 'in_progress')}>Start</button>} <button className="link small" onClick={() => setStatus(a, 'done')}>Done</button></>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {edit && <Editor me={me} rec={edit.id ? edit : null} canAssign={canAssign} scope={scope.data} name={name} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
    </div>
  )
}

const addDaysIso = (n) => { const d = new Date(today() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

function Editor({ me, rec, canAssign, scope, name, onClose, onSaved }) {
  const [f, setF] = useState({ title: rec?.title || '', details: rec?.details || '', campaign_id: rec?.campaign_id || '', owner_id: rec?.owner_id || me.id, source: rec?.source || 'meeting', priority: rec?.priority || 'medium', due_date: rec?.due_date || '', status: rec?.status || 'open', update_note: rec?.update_note || '' })
  const [err, setErr] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const canEditAll = !rec || rec.created_by === me.id || canAssign
  // Owners to pick from: people in the chosen campaign plus its managers; leaders with no campaign can pick anyone they can see.
  const owners = useMemo(() => {
    const staff = new Set((scope?.staff || []).filter((s) => s.campaign_id === f.campaign_id).map((s) => s.employee_id))
    return (scope?.people || []).filter((p) => ACTIVE.includes(p.status) && (p.id === me.id || !f.campaign_id ? true : p.campaign_id === f.campaign_id || staff.has(p.id)))
  }, [scope, f.campaign_id, me.id])
  const save = async () => {
    setErr('')
    const row = { ...f, campaign_id: f.campaign_id || null, due_date: f.due_date || null, done_at: f.status === 'done' ? (rec?.done_at || new Date().toISOString()) : null }
    try {
      if (rec) must(await supabase.from('action_items').update(canEditAll ? row : { status: row.status, update_note: row.update_note, done_at: row.done_at }).eq('id', rec.id))
      else must(await supabase.from('action_items').insert({ ...row, created_by: me.id }))
      onSaved()
    } catch (e) { setErr(e.message.includes('row-level') ? 'You can only assign items to others for your own campaigns. Items for yourself are always fine.' : e.message) }
  }
  const del = async () => { if (!window.confirm('Delete this action item?')) return; try { must(await supabase.from('action_items').delete().eq('id', rec.id)); onSaved() } catch (e) { setErr(e.message) } }
  return (
    <Modal title={rec ? 'Action item' : 'New action item'} onClose={onClose}>
      <label>What needs to be done<input value={f.title} onChange={set('title')} disabled={!canEditAll} placeholder="e.g. Send revised SOP for Aetna denials to client" /></label>
      <div className="form2">
        <label>Campaign<select value={f.campaign_id} onChange={set('campaign_id')} disabled={!canEditAll}><option value="">None / general</option>{(scope?.campaigns || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Owner<select value={f.owner_id} onChange={set('owner_id')} disabled={!canEditAll || !canAssign}>{owners.map((p) => <option key={p.id} value={p.id}>{p.id === me.id ? `Me (${p.full_name || me.full_name})` : `${p.full_name}${p.role !== 'agent' ? ` · ${roleText(p)}` : ''}`}</option>)}{!owners.some((p) => p.id === me.id) && <option value={me.id}>Me</option>}</select></label>
        <label>Source<select value={f.source} onChange={set('source')} disabled={!canEditAll}>{Object.entries(SRC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Priority<select value={f.priority} onChange={set('priority')} disabled={!canEditAll}>{Object.entries(PRI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Due date<input type="date" value={f.due_date} onChange={set('due_date')} disabled={!canEditAll} /></label>
        {rec && <label>Status<select value={f.status} onChange={set('status')}>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
      </div>
      <label>Details<textarea rows={3} value={f.details} onChange={set('details')} disabled={!canEditAll} /></label>
      {rec && <label>Latest update<textarea rows={2} value={f.update_note} onChange={set('update_note')} placeholder="Progress, blockers, what's next" /></label>}
      {rec && <p className="muted small">Created by {name(rec.created_by)} · {fmtDateTime(rec.created_at)}{rec.done_at ? ` · done ${fmtDateTime(rec.done_at)}` : ''}</p>}
      <Err>{err}</Err>
      <div className="row"><button onClick={save} disabled={!f.title.trim()}>Save</button>{rec && rec.created_by === me.id && <button className="secondary" onClick={del}>Delete</button>}</div>
    </Modal>
  )
}
