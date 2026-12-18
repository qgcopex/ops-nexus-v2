import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope } from '../lib/scope'
import { dayLabel, fmtDateTime } from '../lib/format'
import { Err, Badge } from '../components/ui'

const FIELDS = [
  ['industry', 'Industry / line of business'], ['services', 'Services we provide'],
  ['contract_start', 'Contract start', 'date'], ['contract_end', 'Contract end / renewal', 'date'],
  ['billing_model', 'Billing model (FTE, per hour, per transaction…)'], ['billing_rate', 'Rate / pricing notes'],
  ['sla_summary', 'SLAs and KPIs the client holds us to', 'long'], ['systems', 'Client systems and tools we use', 'long'],
  ['escalation_path', 'Escalation path (who to contact, in what order)', 'long'], ['notes', 'Other notes', 'long'],
]

export default function Clients() {
  const { access, me } = useAuth()
  const managerOnly = ['campaign_manager', 'ops_manager'].includes(me?.role)
  const scope = useLoad(() => loadScope(), [])
  const { data, error, reload } = useLoad(async () => ({
    accounts: must(await supabase.from('org_accounts').select('id,name,active').order('name')),
    profiles: must(await supabase.from('client_profiles').select('*')),
    contacts: must(await supabase.from('client_contacts').select('*').order('is_primary', { ascending: false }).order('name')),
  }), [])
  const [q, setQ] = useState(''); const [pick, setPick] = useState('')
  const campsByAcc = useMemo(() => {
    const m = {}; for (const c of scope.data?.allCampaigns || []) (m[c.account_id] ||= []).push(c); return m
  }, [scope.data])
  const headcount = useMemo(() => {
    const m = {}; for (const p of scope.data?.people || []) if (p.role === 'agent' && p.campaign_id && ['active', 'training', 'on_leave', 'suspended'].includes(p.status)) m[p.campaign_id] = (m[p.campaign_id] || 0) + 1; return m
  }, [scope.data])
  const accounts = (data?.accounts || []).filter((a) => !managerOnly || (scope.data?.campaigns || []).some((c) => c.account_id === a.id)).filter((a) => !q || a.name.toLowerCase().includes(q.toLowerCase()))
  const sel = (data?.accounts || []).find((a) => a.id === pick)
  return (
    <div>
      <h1>Client profiles</h1>
      <Err>{error || scope.error}</Err>
      <div className="assign">
        <div className="card assign-list">
          <input placeholder="Search client" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="assign-scroll">{accounts.map((a) => (
            <button key={a.id} className={`assign-item${pick === a.id ? ' on' : ''}`} onClick={() => setPick(a.id)}>
              <span><b>{a.name}</b>{!a.active && <span className="muted small"> · inactive</span>}</span>
              <span className="badge">{(campsByAcc[a.id] || []).length}</span>
            </button>))}
            {!accounts.length && <p className="muted small">{data ? 'No clients yet. Add them in Admin console › Accounts & campaigns or Bulk import.' : 'Loading…'}</p>}</div>
        </div>
        <div className="card assign-detail">
          {!sel ? <p className="muted">Pick a client to see their profile, contacts and campaigns.</p>
            : <Profile key={sel.id} acc={sel} profile={(data.profiles || []).find((p) => p.account_id === sel.id)} contacts={(data.contacts || []).filter((c) => c.account_id === sel.id)}
              campaigns={campsByAcc[sel.id] || []} headcount={headcount} canEdit={access('clients') === 'edit'} reload={reload} />}
        </div>
      </div>
    </div>
  )
}

function Profile({ acc, profile, contacts, campaigns, headcount, canEdit, reload }) {
  const { me } = useAuth()
  const [editing, setEditing] = useState(false)
  const [f, setF] = useState(() => Object.fromEntries(FIELDS.map(([k]) => [k, profile?.[k] ?? ''])))
  const [err, setErr] = useState('')
  const [nc, setNc] = useState({ name: '', title: '', email: '', phone: '', is_primary: false })
  const save = async () => {
    setErr('')
    try {
      const row = { account_id: acc.id, updated_by: me.id, updated_at: new Date().toISOString() }
      for (const [k, , t] of FIELDS) row[k] = f[k] === '' ? null : t === 'date' ? f[k] : f[k]
      must(await supabase.from('client_profiles').upsert(row, { onConflict: 'account_id' }))
      setEditing(false); reload()
    } catch (e) { setErr(e.message.includes('row-level') ? 'Only Ops Managers of this client\'s campaigns (or Admins) can edit this profile.' : e.message) }
  }
  const run = async (p) => { setErr(''); try { must(await p); reload() } catch (e) { setErr(e.message) } }
  return (
    <div>
      <div className="row between"><h3>{acc.name}</h3>{canEdit && !editing && <button className="secondary" onClick={() => setEditing(true)}>Edit profile</button>}</div>
      {profile?.updated_at && <p className="muted small">Last updated {fmtDateTime(profile.updated_at)}</p>}
      {editing ? (
        <div>
          <div className="form2">{FIELDS.filter(([, , t]) => t !== 'long').map(([k, label, t]) => <label key={k}>{label}<input type={t === 'date' ? 'date' : 'text'} value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}</div>
          {FIELDS.filter(([, , t]) => t === 'long').map(([k, label]) => <label key={k}>{label}<textarea rows={3} value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
          <div className="row"><button onClick={save}>Save profile</button><button className="secondary" onClick={() => setEditing(false)}>Cancel</button></div>
        </div>
      ) : !profile ? <p className="muted">No profile details yet.{canEdit ? ' Click Edit profile to add them.' : ''}</p> : (
        <div className="doc-grid">
          {FIELDS.map(([k, label, t]) => <div key={k} className={`doc-field${t === 'long' ? ' wide' : ''}`}><span>{label}</span><b className="pre">{profile[k] ? (t === 'date' ? dayLabel(profile[k]) : profile[k]) : '–'}</b></div>)}
        </div>
      )}
      <h4 className="doc-section">Client contacts</h4>
      {!contacts.length ? <p className="muted small">No contacts yet.</p> : (
        <table><thead><tr><th>Name</th><th>Title</th><th>Email</th><th>Phone</th>{canEdit && <th></th>}</tr></thead><tbody>
          {contacts.map((c) => <tr key={c.id}><td>{c.name}{c.is_primary && <> <Badge kind="approved">Primary</Badge></>}</td><td>{c.title}</td><td>{c.email}</td><td>{c.phone}</td>
            {canEdit && <td><button className="link" onClick={() => window.confirm(`Remove ${c.name}?`) && run(supabase.from('client_contacts').delete().eq('id', c.id))}>Remove</button></td>}</tr>)}
        </tbody></table>
      )}
      {canEdit && <div className="row">
        <input placeholder="Name" value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} />
        <input placeholder="Title" value={nc.title} onChange={(e) => setNc({ ...nc, title: e.target.value })} />
        <input placeholder="Email" value={nc.email} onChange={(e) => setNc({ ...nc, email: e.target.value })} />
        <input placeholder="Phone" value={nc.phone} onChange={(e) => setNc({ ...nc, phone: e.target.value })} />
        <label className="check"><input type="checkbox" checked={nc.is_primary} onChange={(e) => setNc({ ...nc, is_primary: e.target.checked })} /> Primary</label>
        <button disabled={!nc.name} onClick={() => { run(supabase.from('client_contacts').insert({ ...nc, account_id: acc.id })); setNc({ name: '', title: '', email: '', phone: '', is_primary: false }) }}>Add contact</button>
      </div>}
      <h4 className="doc-section">Campaigns</h4>
      {!campaigns.length ? <p className="muted small">No campaigns under this client.</p> : (
        <table><thead><tr><th>Campaign</th><th>Line of business</th><th>Agents</th><th>Status</th></tr></thead><tbody>
          {campaigns.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.line_of_business || '–'}</td><td>{headcount[c.id] || 0}</td><td><Badge kind={c.active ? 'active' : ''}>{c.active ? 'Active' : 'Inactive'}</Badge></td></tr>)}
        </tbody></table>
      )}
      <Err>{err}</Err>
    </div>
  )
}
