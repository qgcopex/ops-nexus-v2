import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId, ACTIVE } from '../lib/scope'
import { today, dayLabel, fmtDateTime } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { CampaignSelect, Err, Empty, Badge, Modal } from '../components/ui'

const TYPE = { new: 'New access', change: 'Change access', remove: 'Remove access', reset: 'Password / unlock' }
const ST = { pending_manager: 'Waiting for manager', pending_it: 'Waiting for IT', done: 'Done', rejected: 'Rejected', cancelled: 'Cancelled' }
const STK = { pending_manager: 'submitted', pending_it: 'in_progress', done: 'approved', rejected: 'rejected', cancelled: '' }

export default function Requests() {
  const { me, access, loadTasks } = useAuth()
  const isMgr = ['campaign_manager', 'ops_manager', 'admin'].includes(me.role) && access('requests') === 'edit'
  const isIT = me.role === 'admin' || (me.role === 'support' && me.support_team === 'it')
  const scope = useLoad(() => loadScope(), [])
  const { data, error, reload } = useLoad(() => supabase.from('access_requests').select('*').order('created_at', { ascending: false }).limit(1000).then(must), [])
  const [view, setView] = useState('open'); const [camp, setCamp] = useState(''); const [q, setQ] = useState('')
  const [open, setOpen] = useState(null); const [adding, setAdding] = useState(false)
  const people = byId(scope.data?.allPeople); const camps = byId(scope.data?.allCampaigns)
  const name = (id) => people[id]?.full_name || (id === me.id ? me.full_name : '–')
  const mineToAct = (r) => (r.status === 'pending_manager' && isMgr && r.employee_id !== me.id) || (r.status === 'pending_it' && isIT)
  const rows = useMemo(() => (data || []).filter((r) => (view === 'all' || (view === 'open' ? ['pending_manager', 'pending_it'].includes(r.status) : view === 'mine' ? mineToAct(r) : r.status === view))
    && (!camp || r.campaign_id === camp) && (!q || `${r.system} ${name(r.employee_id)}`.toLowerCase().includes(q.toLowerCase()))), [data, view, camp, q, scope.data])
  const toAct = (data || []).filter(mineToAct).length
  const refresh = () => { reload(); loadTasks() }
  return (
    <div>
      <div className="row between"><h1>Access requests</h1><button onClick={() => setAdding(true)}>New request</button></div>
      <div className="filters">
        <select value={view} onChange={(e) => setView(e.target.value)}><option value="open">Open</option>{(isMgr || isIT) && <option value="mine">Waiting for me ({toAct})</option>}<option value="all">All</option>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {access('requests') !== 'own' && <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} />}
        <input placeholder="Search system or name" value={q} onChange={(e) => setQ(e.target.value)} />
        {access('requests') !== 'own' && <button className="secondary" onClick={() => downloadCsv('access-requests.csv', rows.map((r) => ({ id: r.id, for: name(r.employee_id), employee_id: people[r.employee_id]?.employee_id, campaign: camps[r.campaign_id]?.name, system: r.system, type: TYPE[r.access_type], needed_by: r.needed_by, status: ST[r.status], requested: r.created_at, requested_by: name(r.requested_by), manager: r.manager_id ? name(r.manager_id) : '', it: r.it_id ? name(r.it_id) : '', done_at: r.done_at })))}>Export CSV</button>}
      </div>
      <Err>{error || scope.error}</Err>
      {toAct > 0 && <p className="notice">{toAct} request{toAct > 1 ? 's are' : ' is'} waiting for you. <button className="link" onClick={() => setView('mine')}>Show them</button></p>}
      {!rows.length ? <Empty>{data ? 'No requests here.' : 'Loading…'}</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>#</th><th>For</th><th>System</th><th>Type</th><th>Needed by</th><th>Status</th><th>Requested</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="click" onClick={() => setOpen(r)}>
              <td>{r.id}</td><td>{name(r.employee_id)}<div className="muted small">{camps[r.campaign_id]?.name}</div></td><td>{r.system}</td><td>{TYPE[r.access_type]}</td>
              <td className={r.needed_by && r.needed_by < today() && ['pending_manager', 'pending_it'].includes(r.status) ? 'bad' : ''}>{r.needed_by ? dayLabel(r.needed_by) : '–'}</td>
              <td><Badge kind={STK[r.status]}>{ST[r.status]}</Badge>{mineToAct(r) && <div className="small strong-orange">Your turn</div>}</td>
              <td className="small">{fmtDateTime(r.created_at)}<div className="muted">{r.requested_by !== r.employee_id ? `by ${name(r.requested_by)}` : ''}</div></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {adding && <NewRequest me={me} isMgr={isMgr} scope={scope.data} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh() }} />}
      {open && <Detail r={open} me={me} name={name} camps={camps} canAct={mineToAct(open)} onClose={() => { setOpen(null); refresh() }} />}
    </div>
  )
}

function NewRequest({ me, isMgr, scope, onClose, onSaved }) {
  const [f, setF] = useState({ employee_id: me.id, system: '', access_type: 'new', details: '', needed_by: '' })
  const [camp, setCamp] = useState(scope?.campaigns[0]?.id || '')
  const [err, setErr] = useState('')
  const team = (scope?.people || []).filter((p) => p.role === 'agent' && p.campaign_id === camp && ACTIVE.includes(p.status))
  const save = async () => {
    setErr('')
    try { must(await supabase.from('access_requests').insert({ ...f, requested_by: me.id, needed_by: f.needed_by || null, status: 'pending_manager' })); onSaved() } catch (e) { setErr(e.message) }
  }
  return (
    <Modal title="New access request" onClose={onClose}>
      {isMgr && <div className="form2">
        <label>Campaign<CampaignSelect campaigns={scope?.campaigns || []} value={camp} onChange={(v) => { setCamp(v); setF({ ...f, employee_id: me.id }) }} all={false} /></label>
        <label>For<select value={f.employee_id} onChange={(e) => setF({ ...f, employee_id: e.target.value })}><option value={me.id}>Myself</option>{team.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
      </div>}
      <div className="form2">
        <label>System / tool<input value={f.system} onChange={(e) => setF({ ...f, system: e.target.value })} placeholder="e.g. Availity portal, CRM, VPN, shared mailbox" /></label>
        <label>Request type<select value={f.access_type} onChange={(e) => setF({ ...f, access_type: e.target.value })}>{Object.entries(TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Needed by<input type="date" value={f.needed_by} onChange={(e) => setF({ ...f, needed_by: e.target.value })} /></label>
      </div>
      <label>Details<textarea rows={3} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} placeholder="What access is needed and why (role, permissions, start date). Never put passwords here." /></label>
      <p className="muted small">{isMgr && f.employee_id !== me.id ? 'Because you are their manager, this goes straight to IT.' : 'Your manager approves it first, then IT sets it up.'}</p>
      <Err>{err}</Err>
      <button onClick={save} disabled={!f.system.trim()}>Submit request</button>
    </Modal>
  )
}

function Detail({ r, me, name, camps, canAct, onClose }) {
  const [note, setNote] = useState(''); const [err, setErr] = useState('')
  const step = async (s) => { setErr(''); try { must(await supabase.rpc('access_request_step', { req_id: r.id, step: s, note })); onClose() } catch (e) { setErr(e.message) } }
  return (
    <Modal title={`Request #${r.id} · ${r.system}`} onClose={onClose}>
      <p><Badge kind={STK[r.status]}>{ST[r.status]}</Badge> {TYPE[r.access_type]} · for <b>{name(r.employee_id)}</b> · {camps[r.campaign_id]?.name || '–'}{r.needed_by ? ` · needed by ${dayLabel(r.needed_by)}` : ''}</p>
      {r.details && <p className="pre">{r.details}</p>}
      <table><tbody>
        <tr><td className="muted">Requested</td><td>{fmtDateTime(r.created_at)} by {name(r.requested_by)}</td></tr>
        {r.manager_at && <tr><td className="muted">Manager</td><td>{fmtDateTime(r.manager_at)} · {name(r.manager_id)}{r.manager_note ? ` · "${r.manager_note}"` : ''}</td></tr>}
        {r.done_at && <tr><td className="muted">IT</td><td>{fmtDateTime(r.done_at)} · {name(r.it_id)}{r.it_note ? ` · "${r.it_note}"` : ''}</td></tr>}
      </tbody></table>
      {canAct && <div className="card sign-step">
        <label>Note (optional){r.status === 'pending_it' && ' (no passwords)'}<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {r.status === 'pending_manager' ? <div className="row"><button onClick={() => step('approve')}>Approve, send to IT</button><button className="secondary" onClick={() => step('reject')}>Reject</button></div>
          : <div className="row"><button onClick={() => step('done')}>Mark done</button><button className="secondary" onClick={() => step('reject')}>Reject</button></div>}
      </div>}
      {r.requested_by === me.id && ['pending_manager', 'pending_it'].includes(r.status) && <button className="secondary" onClick={() => step('cancel')}>Cancel this request</button>}
      <Err>{err}</Err>
    </Modal>
  )
}
