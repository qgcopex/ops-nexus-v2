import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must, adminUsers } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId, ACTIVE } from '../lib/scope'
import { STATUS_LABEL, roleText, fmtDateTime } from '../lib/format'
import { parseCsv, downloadCsv, readCsvFile } from '../lib/csv'
import { CampaignSelect, Err, Badge, Empty, Modal } from '../components/ui'

const EDIT_FIELDS = 'id,employee_id,full_name,role,support_team,position,campaign_id,team_id,status,hire_date,end_date,site,mobile,personal_email,work_email,user_id'

export default function Roster() {
  const { me, access } = useAuth()
  const canEdit = access('roster') === 'edit'
  const { data, error, reload } = useLoad(async () => {
    const s = await loadScope()
    s.people = await supabase.from('employees').select(EDIT_FIELDS).order('full_name').then(must)
    return s
  }, [])
  const [camp, setCamp] = useState('')
  const [status, setStatus] = useState('current')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState(null)
  const [adding, setAdding] = useState(false)
  const [teamsOpen, setTeamsOpen] = useState(false)
  const [pins, setPins] = useState(null)

  const camps = byId(data?.allCampaigns); const teams = byId(data?.teams); const peopleById = byId(data?.people)
  const isMgr = ['campaign_manager', 'ops_manager'].includes(me.role)
  const mine = useMemo(() => new Set((data?.campaigns || []).map((c) => c.id)), [data])
  const rows = useMemo(() => (data?.people || []).filter((p) =>
    (!camp || p.campaign_id === camp) && (!isMgr || p.role !== 'agent' || mine.has(p.campaign_id)) &&
    (status === 'all' || (status === 'current' ? ACTIVE.includes(p.status) : p.status === status)) &&
    (!q || `${p.full_name} ${p.employee_id}`.toLowerCase().includes(q.toLowerCase()))
  ), [data, camp, status, q, isMgr, mine])

  if (access('roster') === 'own') return <MyProfile me={me} camps={camps} teams={teams} />

  const counts = rows.reduce((a, p) => ({ ...a, [p.status]: (a[p.status] || 0) + 1 }), {})
  const exportRows = () => downloadCsv('roster.csv', rows.map((p) => ({
    employee_id: p.employee_id, full_name: p.full_name, role: roleText(p), position: p.position, campaign: camps[p.campaign_id]?.name,
    team: teams[p.team_id]?.name, lead: peopleById[teams[p.team_id]?.lead_id]?.full_name, status: STATUS_LABEL[p.status], hire_date: p.hire_date, site: p.site,
  })))

  return (
    <div>
      <div className="row between"><h1>Roster</h1>
        <div className="row">
          {canEdit && <button onClick={() => setAdding(true)}>Add people</button>}
          {canEdit && <button className="secondary" onClick={() => setTeamsOpen(true)}>Teams</button>}
          <button className="secondary" onClick={exportRows}>Export CSV</button>
        </div>
      </div>
      <Err>{error}</Err>
      <div className="filters">
        <CampaignSelect campaigns={data?.campaigns || []} value={camp} onChange={setCamp} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="current">Current headcount</option><option value="all">Everyone</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input placeholder="Search name or ID" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <p className="muted small">{rows.length} people · {Object.entries(counts).map(([k, v]) => `${STATUS_LABEL[k]} ${v}`).join(' · ')}</p>
      {!rows.length ? <Empty>No one matches these filters.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Employee ID</th><th>Name</th><th>Role</th><th>Campaign</th><th>Team / Lead</th><th>Status</th><th></th></tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.id}>
              <td>{p.employee_id}</td><td>{p.full_name}<div className="muted small">{p.position}</div></td><td>{roleText(p)}</td>
              <td>{camps[p.campaign_id]?.name || '–'}</td>
              <td>{teams[p.team_id]?.name || '–'}<div className="muted small">{peopleById[teams[p.team_id]?.lead_id]?.full_name}</div></td>
              <td><Badge kind={p.status}>{STATUS_LABEL[p.status]}</Badge>{!p.user_id && <div className="muted small">No login</div>}</td>
              <td>{canEdit && <button className="link" onClick={() => setEditing(p)}>Edit</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {editing && <EditPerson person={editing} data={data} me={me} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload() }} onPin={setPins} />}
      {adding && <AddPeople data={data} me={me} onClose={() => setAdding(false)} onDone={(r) => { setAdding(false); setPins(r); reload() }} />}
      {teamsOpen && <Teams data={data} onClose={() => { setTeamsOpen(false); reload() }} />}
      {pins && <PinList results={pins} onClose={() => setPins(null)} />}
    </div>
  )
}

function MyProfile({ me, camps, teams }) {
  return (
    <div><h1>My profile</h1>
      <div className="card narrow"><dl>
        <dt>Employee ID</dt><dd>{me.employee_id}</dd><dt>Name</dt><dd>{me.full_name}</dd>
        <dt>Position</dt><dd>{me.position || '–'}</dd><dt>Campaign</dt><dd>{camps[me.campaign_id]?.name || '–'}</dd>
        <dt>Team</dt><dd>{teams[me.team_id]?.name || '–'}</dd><dt>Status</dt><dd>{STATUS_LABEL[me.status]}</dd>
        <dt>Hire date</dt><dd>{me.hire_date || '–'}</dd>
      </dl><p className="muted small">See something wrong? Tell your Campaign Manager or HR.</p></div>
    </div>
  )
}

function EditPerson({ person, data, me, onClose, onSaved, onPin }) {
  const [f, setF] = useState({ ...person })
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value || null })
  const save = async () => {
    setBusy(true); setErr('')
    try {
      const { full_name, position, campaign_id, team_id, status, hire_date, end_date, site, mobile, personal_email, work_email } = f
      must(await supabase.from('employees').update({ full_name, position, campaign_id, team_id: team_id && data.teams.find((t) => t.id === team_id)?.campaign_id === campaign_id ? team_id : null, status, hire_date, end_date, site, mobile, personal_email, work_email }).eq('id', person.id))
      if (['resigned', 'terminated'].includes(status) && !['resigned', 'terminated'].includes(person.status) && person.user_id) await adminUsers({ action: 'set_access', employee_id: person.id, active: false })
      if (!['resigned', 'terminated'].includes(status) && ['resigned', 'terminated'].includes(person.status) && person.user_id) await adminUsers({ action: 'set_access', employee_id: person.id, active: true })
      onSaved()
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const resetPin = async () => {
    setBusy(true); setErr('')
    try { const r = await adminUsers({ action: 'reset_pin', employee_id: person.id }); onPin([{ ok: true, employee_id: person.employee_id, full_name: person.full_name, pin: r.pin }]) } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const canLogin = me.role === 'admin' || person.role === 'agent'
  return (
    <Modal title={`Edit ${person.full_name}`} onClose={onClose}>
      <div className="form2">
        <label>Full name<input value={f.full_name || ''} onChange={set('full_name')} /></label>
        <label>Position<input value={f.position || ''} onChange={set('position')} /></label>
        <label>Campaign<CampaignSelect campaigns={data.campaigns} value={f.campaign_id || ''} onChange={(v) => setF({ ...f, campaign_id: v || null })} all={false} /></label>
        <label>Team<select value={f.team_id || ''} onChange={set('team_id')}><option value="">No team</option>{data.teams.filter((t) => t.campaign_id === f.campaign_id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Status<select value={f.status} onChange={set('status')}>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Site<input value={f.site || ''} onChange={set('site')} /></label>
        <label>Hire date<input type="date" value={f.hire_date || ''} onChange={set('hire_date')} /></label>
        <label>End date<input type="date" value={f.end_date || ''} onChange={set('end_date')} /></label>
        <label>Mobile<input value={f.mobile || ''} onChange={set('mobile')} /></label>
        <label>Personal email<input value={f.personal_email || ''} onChange={set('personal_email')} /></label>
        <label>Work email<input value={f.work_email || ''} onChange={set('work_email')} /></label>
      </div>
      <p className="muted small">Setting Resigned or Terminated turns their login off. Role changes are made by an Admin in the Admin console. Moving someone to another campaign keeps their history: past records stay with the old campaign, and the new manager can read (not edit) them.</p>
      <MoveHistory person={person} camps={byId(data.allCampaigns)} people={byId(data.people)} />
      <Err>{err}</Err>
      <div className="row"><button onClick={save} disabled={busy}>Save</button>{canLogin && <button className="secondary" onClick={resetPin} disabled={busy}>{person.user_id ? 'Reset PIN' : 'Create login'}</button>}</div>
    </Modal>
  )
}

const SAMPLE = 'employee_id,full_name,role,support_team,campaign,position,hire_date,site\n10234,Juan Dela Cruz,agent,,Sample Campaign,AR Specialist,2026-11-03,Manila'

function AddPeople({ data, me, onClose, onDone }) {
  const [mode, setMode] = useState('one')
  const [f, setF] = useState({ role: 'agent' })
  const [csv, setCsv] = useState('')
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const isAdmin = me.role === 'admin'
  const submit = async () => {
    setBusy(true); setErr('')
    try {
      const users = mode === 'one' ? [{ ...f, campaign: data.campaigns.find((c) => c.id === f.campaign_id)?.name }] : parseCsv(csv)
      if (!users.length) throw new Error('Nothing to add.')
      const r = await adminUsers({ action: 'create', users })
      onDone(r.results)
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal title="Add people" onClose={onClose}>
      <div className="row"><button className={mode === 'one' ? '' : 'secondary'} onClick={() => setMode('one')}>One person</button><button className={mode === 'csv' ? '' : 'secondary'} onClick={() => setMode('csv')}>Upload CSV</button></div>
      {mode === 'one' ? (
        <div className="form2">
          <label>Employee ID<input value={f.employee_id || ''} onChange={set('employee_id')} /></label>
          <label>Full name<input value={f.full_name || ''} onChange={set('full_name')} /></label>
          {isAdmin && <label>Access level<select value={f.role} onChange={set('role')}>
            <option value="agent">Agent</option><option value="campaign_manager">Campaign Manager</option><option value="ops_manager">Operations Manager</option>
            <option value="support">Support</option><option value="executive">Executive</option><option value="admin">Admin</option></select></label>}
          {f.role === 'support' && <label>Support team<select value={f.support_team || ''} onChange={set('support_team')}><option value="">Choose…</option><option value="qa">QA</option><option value="hr">HR</option><option value="training">Training</option><option value="wfm">WF & Deployment</option><option value="it">IT</option><option value="other">Other</option></select></label>}
          <label>Campaign<CampaignSelect campaigns={data.campaigns} value={f.campaign_id || ''} onChange={(v) => setF({ ...f, campaign_id: v })} all={false} /></label>
          <label>Position<input value={f.position || ''} onChange={set('position')} /></label>
          <label>Hire date<input type="date" value={f.hire_date || ''} onChange={set('hire_date')} /></label>
        </div>
      ) : (
        <div>
          <p className="muted small">Paste rows with these columns (first row is the header). Role can be agent, campaign_manager, ops_manager, support, executive or admin{isAdmin ? '' : ' (you can add agents only)'}. Support needs support_team: qa, hr, training, wfm, it or other.</p>
          <textarea rows={8} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={SAMPLE} />
          <input type="file" accept=".csv" onChange={async (e) => setCsv(await readCsvFile(e.target.files[0]))} />
        </div>
      )}
      <p className="muted small">Each person gets a one-time PIN to sign in with their Employee ID. You'll see the PINs next.</p>
      <Err>{err}</Err>
      <button onClick={submit} disabled={busy}>{busy ? 'Adding…' : 'Add'}</button>
    </Modal>
  )
}

function PinList({ results, onClose }) {
  return (
    <Modal title="Logins" onClose={onClose}>
      <p className="muted small">Give each person their one-time PIN privately. They'll set their own password at first sign-in. PINs are not shown again.</p>
      <table><thead><tr><th>Employee ID</th><th>Name</th><th>PIN / result</th></tr></thead>
        <tbody>{results.map((r, i) => <tr key={i}><td>{r.employee_id}</td><td>{r.full_name}</td><td>{r.ok ? <code>{r.pin}</code> : <span className="error">{r.error}</span>}</td></tr>)}</tbody></table>
      <div className="row"><button className="secondary" onClick={() => downloadCsv('pins.csv', results.filter((r) => r.ok).map(({ employee_id, full_name, pin }) => ({ employee_id, full_name, pin })))}>Download CSV</button><button onClick={onClose}>Done</button></div>
    </Modal>
  )
}

function Teams({ data, onClose }) {
  const [camp, setCamp] = useState(data.campaigns[0]?.id || '')
  const [teams, setTeams] = useState(data.teams)
  const [name, setName] = useState(''); const [err, setErr] = useState('')
  const staff = data.people.filter((p) => ACTIVE.includes(p.status))
  const refresh = async () => setTeams(must(await supabase.from('teams').select('id,name,campaign_id,lead_id').order('name')))
  const add = async () => { setErr(''); try { must(await supabase.from('teams').insert({ campaign_id: camp, name })); setName(''); refresh() } catch (e) { setErr(e.message) } }
  const setLead = async (id, lead_id) => { setErr(''); try { must(await supabase.from('teams').update({ lead_id: lead_id || null }).eq('id', id)); refresh() } catch (e) { setErr(e.message) } }
  const del = async (id) => { setErr(''); try { must(await supabase.from('teams').delete().eq('id', id)); refresh() } catch (e) { setErr(e.message) } }
  return (
    <Modal title="Teams" onClose={onClose}>
      <CampaignSelect campaigns={data.campaigns} value={camp} onChange={setCamp} all={false} />
      <table><thead><tr><th>Team</th><th>Lead</th><th></th></tr></thead><tbody>
        {teams.filter((t) => t.campaign_id === camp).map((t) => (
          <tr key={t.id}><td>{t.name}</td><td><select value={t.lead_id || ''} onChange={(e) => setLead(t.id, e.target.value)}><option value="">No lead</option>{staff.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></td><td><button className="link" onClick={() => del(t.id)}>Remove</button></td></tr>
        ))}</tbody></table>
      <div className="row"><input placeholder="New team name" value={name} onChange={(e) => setName(e.target.value)} /><button onClick={add} disabled={!name || !camp}>Add team</button></div>
      <Err>{err}</Err>
    </Modal>
  )
}

// Campaign moves for one person, newest first.
function MoveHistory({ person, camps, people }) {
  const { data } = useLoad(() => supabase.from('employee_moves').select('from_campaign,to_campaign,moved_at,moved_by').eq('employee_id', person.id).order('moved_at', { ascending: false }).then(must), [person.id])
  if (!data?.length) return null
  return (
    <div className="card small">
      <b>Campaign history</b>
      <ul className="moves">{data.map((m, i) => <li key={i}>{fmtDateTime(m.moved_at)}: moved from <b>{camps[m.from_campaign]?.name || 'no campaign'}</b> to <b>{camps[m.to_campaign]?.name || 'no campaign'}</b>{m.moved_by && people[m.moved_by] ? ` by ${people[m.moved_by].full_name}` : ''}</li>)}</ul>
    </div>
  )
}
