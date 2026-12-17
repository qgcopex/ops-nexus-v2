import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId, ACTIVE } from '../lib/scope'
import { today, dayLabel } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { CampaignSelect, Err, Empty, Badge, Modal, AgentResponse } from '../components/ui'

export const CTYPE = { coaching: 'Coaching', recognition: 'Recognition', verbal_warning: 'Verbal warning', written_warning: 'Written warning', final_warning: 'Final warning' }
const CKIND = { coaching: '', recognition: 'approved', verbal_warning: 'medium', written_warning: 'high', final_warning: 'critical' }
const ST = { open: 'Awaiting agent', acknowledged: 'Acknowledged', disputed: 'Disputed', closed: 'Closed' }
const METRICS = ['Productivity', 'Quality', 'Attendance', 'Errors', 'Behavior', 'Process / SOP', 'Other']

export default function Coaching() {
  const { me, access } = useAuth()
  const canEdit = access('coaching') === 'edit'; const own = access('coaching') === 'own'
  const scope = useLoad(() => loadScope(), [])
  const [camp, setCamp] = useState(''); const [type, setType] = useState(''); const [q, setQ] = useState('')
  const [open, setOpen] = useState(null); const [adding, setAdding] = useState(false)
  const { data, error, reload } = useLoad(async () => must(await supabase.from('coaching_logs').select('*').order('session_date', { ascending: false }).limit(1000)), [])
  const people = byId(scope.data?.people); const camps = byId(scope.data?.allCampaigns)
  const rows = useMemo(() => (data || []).filter((r) => (!camp || r.campaign_id === camp) && (!type || r.type === type) && (!q || (people[r.employee_id]?.full_name || '').toLowerCase().includes(q.toLowerCase()))), [data, camp, type, q, scope.data])
  const dueFollowUps = rows.filter((r) => r.follow_up_date && r.follow_up_date <= today() && r.status !== 'closed').length
  return (
    <div>
      <div className="row between"><h1>{own ? 'My coaching' : 'Coaching'}</h1>{canEdit && <button onClick={() => setAdding(true)}>New coaching log</button>}</div>
      <div className="filters">
        {!own && <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} />}
        <select value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{Object.entries(CTYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {!own && <input placeholder="Search agent" value={q} onChange={(e) => setQ(e.target.value)} />}
        {!own && <button className="secondary" onClick={() => downloadCsv('coaching.csv', rows.map((r) => ({ date: r.session_date, agent: people[r.employee_id]?.full_name, campaign: camps[r.campaign_id]?.name, type: CTYPE[r.type], topic: r.topic, metric: r.related_metric, coach: people[r.coach_id]?.full_name, follow_up: r.follow_up_date, status: ST[r.status] })))}>Export CSV</button>}
      </div>
      <Err>{error || scope.error}</Err>
      {!own && <div className="stats">
        <div className="stat"><span>Sessions</span><b>{rows.length}</b></div>
        <div className="stat"><span>Warnings</span><b>{rows.filter((r) => r.type.endsWith('warning')).length}</b></div>
        <div className="stat"><span>Awaiting agent</span><b>{rows.filter((r) => r.status === 'open').length}</b></div>
        <div className="stat"><span>Follow-ups due</span><b>{dueFollowUps}</b></div>
      </div>}
      {!rows.length ? <Empty>No coaching logs yet.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Date</th>{!own && <th>Agent</th>}<th>Type</th><th>Topic</th><th>Coach</th><th>Follow-up</th><th>Status</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="click" onClick={() => setOpen(r)}>
              <td>{dayLabel(r.session_date)}</td>{!own && <td>{people[r.employee_id]?.full_name}<div className="muted small">{camps[r.campaign_id]?.name}</div></td>}
              <td><Badge kind={CKIND[r.type]}>{CTYPE[r.type]}</Badge></td><td>{r.topic}<div className="muted small">{r.related_metric}</div></td>
              <td>{people[r.coach_id]?.full_name || '–'}</td>
              <td className={r.follow_up_date && r.follow_up_date <= today() && r.status !== 'closed' ? 'bad' : ''}>{r.follow_up_date ? dayLabel(r.follow_up_date) : '–'}</td>
              <td><Badge kind={r.status === 'disputed' ? 'open' : r.status === 'open' ? 'submitted' : 'approved'}>{ST[r.status]}</Badge></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {adding && <CoachingForm me={me} scope={scope.data} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload() }} />}
      {open && <CoachingDetail rec={open} me={me} canEdit={canEdit} people={people} camps={camps} onClose={() => { setOpen(null); reload() }} />}
    </div>
  )
}

function CoachingForm({ me, scope, onClose, onSaved }) {
  const [f, setF] = useState({ campaign_id: scope?.campaigns[0]?.id || '', employee_id: '', session_date: today(), type: 'coaching', topic: '', related_metric: 'Productivity', details: '', action_plan: '', target_date: '', follow_up_date: '' })
  const [err, setErr] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const agents = (scope?.people || []).filter((p) => p.role === 'agent' && p.campaign_id === f.campaign_id && ACTIVE.includes(p.status))
  const save = async () => {
    setErr('')
    try { must(await supabase.from('coaching_logs').insert({ ...f, coach_id: me.id, target_date: f.target_date || null, follow_up_date: f.follow_up_date || null })); onSaved() } catch (e) { setErr(e.message) }
  }
  return (
    <Modal title="New coaching log" onClose={onClose}>
      <div className="form2">
        <label>Campaign<CampaignSelect campaigns={scope?.campaigns || []} value={f.campaign_id} onChange={(v) => setF({ ...f, campaign_id: v, employee_id: '' })} all={false} /></label>
        <label>Agent<select value={f.employee_id} onChange={set('employee_id')}><option value="">Choose…</option>{agents.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
        <label>Session date<input type="date" value={f.session_date} onChange={set('session_date')} /></label>
        <label>Type<select value={f.type} onChange={set('type')}>{Object.entries(CTYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Area<select value={f.related_metric} onChange={set('related_metric')}>{METRICS.map((m) => <option key={m}>{m}</option>)}</select></label>
        <label>Topic<input value={f.topic} onChange={set('topic')} placeholder="e.g. Below target on claims worked" /></label>
      </div>
      <label>Discussion<textarea rows={4} value={f.details} onChange={set('details')} placeholder="What was observed, the agent's side, what was agreed" /></label>
      <label>Action plan<textarea rows={3} value={f.action_plan} onChange={set('action_plan')} /></label>
      <div className="form2"><label>Target date<input type="date" value={f.target_date} onChange={set('target_date')} /></label><label>Follow-up date<input type="date" value={f.follow_up_date} onChange={set('follow_up_date')} /></label></div>
      {f.type.endsWith('warning') && <p className="muted small">Warnings are visible to HR. Make sure the facts and dates are complete.</p>}
      <Err>{err}</Err>
      <button onClick={save} disabled={!f.employee_id || !f.topic}>Save</button>
    </Modal>
  )
}

function CoachingDetail({ rec, me, canEdit, people, camps, onClose }) {
  const [r, setR] = useState(rec); const [err, setErr] = useState('')
  const close = async () => { setErr(''); try { setR(must(await supabase.from('coaching_logs').update({ status: 'closed' }).eq('id', r.id).select().single())) } catch (e) { setErr(e.message) } }
  return (
    <Modal title={`${CTYPE[r.type]} · ${people[r.employee_id]?.full_name || 'Me'}`} onClose={onClose}>
      <p><Badge kind={CKIND[r.type]}>{CTYPE[r.type]}</Badge> <Badge>{ST[r.status]}</Badge> {r.related_metric} · {camps[r.campaign_id]?.name}</p>
      <p className="muted small">{dayLabel(r.session_date)} · Coach {people[r.coach_id]?.full_name || '–'}{r.target_date ? ` · Target ${dayLabel(r.target_date)}` : ''}{r.follow_up_date ? ` · Follow-up ${dayLabel(r.follow_up_date)}` : ''}</p>
      <h4>{r.topic}</h4>
      {r.details && <p className="pre">{r.details}</p>}
      {r.action_plan && <><h4>Action plan</h4><p className="pre">{r.action_plan}</p></>}
      {r.agent_comment && <><h4>Agent's comment</h4><p className="pre">{r.agent_comment}</p></>}
      {r.employee_id === me.id && r.status === 'open' && <AgentResponse kind="coaching" record={r} onDone={onClose} />}
      {canEdit && r.employee_id !== me.id && r.status !== 'closed' && <button className="secondary" onClick={close}>Close after follow-up</button>}
      <Err>{err}</Err>
    </Modal>
  )
}
