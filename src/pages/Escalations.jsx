import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId } from '../lib/scope'
import { fmtDateTime } from '../lib/format'
import { CampaignSelect, Err, Empty, Badge, Modal } from '../components/ui'

const CATS = { client: 'Client', system: 'System / tools', attendance: 'Attendance', behavior: 'Behavior', quality: 'Quality', security: 'Security / HIPAA', other: 'Other' }
const SEV = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' }
const STAT = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved', closed: 'Closed' }

export default function Escalations() {
  const { me, access } = useAuth()
  const canManage = access('escalations') === 'edit'
  const scope = useLoad(() => loadScope(), [])
  const [status, setStatus] = useState('active')
  const [camp, setCamp] = useState('')
  const [sev, setSev] = useState('')
  const [open, setOpen] = useState(null)
  const [adding, setAdding] = useState(false)
  const { data, error, reload } = useLoad(() => supabase.from('escalations').select('*').order('created_at', { ascending: false }).limit(500).then(must), [])
  const people = byId(scope.data?.allPeople); const camps = byId(scope.data?.allCampaigns)
  const rows = useMemo(() => (data || []).filter((e) =>
    (status === 'all' || (status === 'active' ? ['open', 'in_progress'].includes(e.status) : e.status === status)) &&
    (!camp || e.campaign_id === camp) && (!sev || e.severity === sev)), [data, status, camp, sev])
  const overdue = (e) => e.due_at && ['open', 'in_progress'].includes(e.status) && new Date(e.due_at) < new Date()
  return (
    <div>
      <div className="row between"><h1>Escalations</h1><button onClick={() => setAdding(true)}>Raise escalation</button></div>
      <div className="filters">
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="active">Open & in progress</option><option value="all">All</option>{Object.entries(STAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {access('escalations') !== 'own' && <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} />}
        <select value={sev} onChange={(e) => setSev(e.target.value)}><option value="">Any severity</option>{Object.entries(SEV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      <Err>{error || scope.error}</Err>
      {!rows.length ? <Empty>No escalations here.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>#</th><th>Title</th><th>Campaign</th><th>Category</th><th>Severity</th><th>Status</th><th>Owner</th><th>Raised</th></tr></thead>
          <tbody>{rows.map((e) => (
            <tr key={e.id} className="click" onClick={() => setOpen(e)}>
              <td>{e.id}</td><td>{e.title}{overdue(e) && <> <Badge kind="critical">Overdue</Badge></>}</td><td>{camps[e.campaign_id]?.name || '–'}</td><td>{CATS[e.category]}</td>
              <td><Badge kind={e.severity}>{SEV[e.severity]}</Badge></td><td><Badge kind={e.status}>{STAT[e.status]}</Badge></td>
              <td>{people[e.owner_id]?.full_name || '–'}</td><td className="small">{fmtDateTime(e.created_at)}<div className="muted">{people[e.raised_by]?.full_name}</div></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {adding && <NewEscalation me={me} scope={scope.data} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload() }} />}
      {open && <Detail esc={open} me={me} canManage={canManage} people={people} camps={camps} scope={scope.data} onClose={() => { setOpen(null); reload() }} />}
    </div>
  )
}

function NewEscalation({ me, scope, onClose, onSaved }) {
  const [f, setF] = useState({ campaign_id: me.campaign_id || '', category: 'client', severity: 'medium', title: '', description: '' })
  const [err, setErr] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const save = async () => {
    setErr('')
    try {
      must(await supabase.from('escalations').insert({ ...f, campaign_id: f.campaign_id || null, about_employee: f.about_employee || null, due_at: f.due_at || null, raised_by: me.id }))
      onSaved()
    } catch (e) { setErr(e.message.includes('row-level') ? 'You can only raise escalations for your own campaign.' : e.message) }
  }
  const campaigns = me.role === 'agent' ? (scope?.campaigns || []).filter((c) => c.id === me.campaign_id) : scope?.campaigns || []
  return (
    <Modal title="Raise an escalation" onClose={onClose}>
      <label>What happened?<input value={f.title} onChange={set('title')} placeholder="Short summary" /></label>
      <div className="form2">
        <label>Campaign<CampaignSelect campaigns={campaigns} value={f.campaign_id} onChange={(v) => setF({ ...f, campaign_id: v })} all={me.role !== 'agent'} /></label>
        <label>Category<select value={f.category} onChange={set('category')}>{Object.entries(CATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Severity<select value={f.severity} onChange={set('severity')}>{Object.entries(SEV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        {me.role !== 'agent' && <label>About (optional)<select value={f.about_employee || ''} onChange={set('about_employee')}><option value="">No one specific</option>{(scope?.people || []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>}
        {me.role !== 'agent' && <label>Due by<input type="datetime-local" value={f.due_at || ''} onChange={set('due_at')} /></label>}
      </div>
      <label>Details<textarea rows={5} value={f.description} onChange={set('description')} placeholder="Who, what, when, client impact, what was done so far. Don't paste patient details (PHI)." /></label>
      <Err>{err}</Err>
      <button onClick={save} disabled={!f.title}>Submit</button>
    </Modal>
  )
}

function Detail({ esc, me, canManage, people, camps, scope, onClose }) {
  const [e, setE] = useState(esc)
  const [note, setNote] = useState(''); const [err, setErr] = useState('')
  const { data: notes, reload } = useLoad(() => supabase.from('escalation_notes').select('*').eq('escalation_id', esc.id).order('created_at').then(must), [esc.id])
  const canUpdate = canManage || e.owner_id === me.id
  const upd = async (patch) => {
    setErr('')
    try {
      if (patch.status && ['resolved', 'closed'].includes(patch.status) && !e.resolved_at) patch.resolved_at = new Date().toISOString()
      if (patch.status && ['open', 'in_progress'].includes(patch.status)) patch.resolved_at = null
      const row = must(await supabase.from('escalations').update(patch).eq('id', e.id).select().single())
      setE(row)
      const what = patch.status ? `Status changed to ${STAT[patch.status]}` : patch.owner_id !== undefined ? `Owner set to ${people[patch.owner_id]?.full_name || 'nobody'}` : null
      if (what) { await supabase.from('escalation_notes').insert({ escalation_id: e.id, author_id: me.id, body: what }); reload() }
    } catch (x) { setErr(x.message) }
  }
  const addNote = async () => { setErr(''); try { must(await supabase.from('escalation_notes').insert({ escalation_id: e.id, author_id: me.id, body: note })); setNote(''); reload() } catch (x) { setErr(x.message) } }
  const staff = (scope?.people || []).filter((p) => p.role !== 'agent')
  return (
    <Modal title={`#${e.id} ${e.title}`} onClose={onClose}>
      <p><Badge kind={e.severity}>{SEV[e.severity]}</Badge> <Badge kind={e.status}>{STAT[e.status]}</Badge> {CATS[e.category]} · {camps[e.campaign_id]?.name || 'No campaign'}</p>
      <p className="muted small">Raised by {people[e.raised_by]?.full_name || 'someone'} on {fmtDateTime(e.created_at)}{e.about_employee && ` · About ${people[e.about_employee]?.full_name || ''}`}{e.due_at && ` · Due ${fmtDateTime(e.due_at)}`}</p>
      {e.description && <p className="pre">{e.description}</p>}
      {canUpdate && (
        <div className="form2">
          <label>Status<select value={e.status} onChange={(x) => upd({ status: x.target.value })}>{Object.entries(STAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          {canManage && <label>Owner<select value={e.owner_id || ''} onChange={(x) => upd({ owner_id: x.target.value || null })}><option value="">Unassigned</option>{staff.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>}
          {canManage && <label>Severity<select value={e.severity} onChange={(x) => upd({ severity: x.target.value })}>{Object.entries(SEV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
        </div>
      )}
      <h4>Updates</h4>
      {(notes || []).map((n) => <div key={n.id} className="note"><div className="muted small">{people[n.author_id]?.full_name || 'Someone'} · {fmtDateTime(n.created_at)}</div><div className="pre">{n.body}</div></div>)}
      {!notes?.length && <p className="muted small">No updates yet.</p>}
      <textarea rows={3} value={note} onChange={(x) => setNote(x.target.value)} placeholder="Add an update" />
      <Err>{err}</Err>
      <button onClick={addNote} disabled={!note}>Post update</button>
    </Modal>
  )
}
