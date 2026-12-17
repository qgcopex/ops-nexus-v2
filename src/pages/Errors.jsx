import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId, ACTIVE } from '../lib/scope'
import { today, dayLabel } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { CampaignSelect, Err, Empty, Badge, Modal, AgentResponse } from '../components/ui'

const SRC = { internal_qa: 'Internal QA', client: 'Client', self: 'Self-reported', system: 'System', other: 'Other' }
const SEV = { minor: 'Minor', major: 'Major', critical: 'Critical' }
const ST = { open: 'Awaiting agent', acknowledged: 'Acknowledged', disputed: 'Disputed', closed: 'Closed' }
const SEVKIND = { minor: 'low', major: 'medium', critical: 'critical' }

export default function Errors() {
  const { me, access } = useAuth()
  const canEdit = access('errors') === 'edit'; const own = access('errors') === 'own'
  const scope = useLoad(() => loadScope(), [])
  const [from, setFrom] = useState(today().slice(0, 8) + '01'); const [to, setTo] = useState(today())
  const [camp, setCamp] = useState(''); const [sev, setSev] = useState('')
  const [open, setOpen] = useState(null); const [adding, setAdding] = useState(false); const [types, setTypes] = useState(false)
  const { data, error, reload } = useLoad(async () => ({
    rows: must(await supabase.from('error_logs').select('*').gte('error_date', from).lte('error_date', to).order('error_date', { ascending: false }).limit(1000)),
    types: must(await supabase.from('error_types').select('*').order('name')),
  }), [from, to])
  const people = byId(scope.data?.people); const camps = byId(scope.data?.allCampaigns); const typeById = byId(data?.types)
  const rows = useMemo(() => (data?.rows || []).filter((r) => (!camp || r.campaign_id === camp) && (!sev || r.severity === sev)), [data, camp, sev])
  const byType = useMemo(() => Object.entries(rows.reduce((a, r) => { const k = typeById[r.error_type_id]?.name || 'Other'; a[k] = (a[k] || 0) + 1; return a }, {})).sort((a, b) => b[1] - a[1]).slice(0, 5), [rows, data])
  const impact = rows.reduce((s, r) => s + Number(r.financial_impact || 0), 0)
  return (
    <div>
      <div className="row between"><h1>{own ? 'My errors' : 'Error log'}</h1>
        {canEdit && <div className="row"><button onClick={() => setAdding(true)}>Log error</button><button className="secondary" onClick={() => setTypes(true)}>Error types</button></div>}
      </div>
      <div className="filters">
        <label className="inline">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="inline">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {!own && <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} />}
        <select value={sev} onChange={(e) => setSev(e.target.value)}><option value="">Any severity</option>{Object.entries(SEV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {!own && <button className="secondary" onClick={() => downloadCsv('errors.csv', rows.map((r) => ({ date: r.error_date, agent: people[r.employee_id]?.full_name, campaign: camps[r.campaign_id]?.name, type: typeById[r.error_type_id]?.name, severity: r.severity, source: SRC[r.source], reference: r.reference, financial_impact: r.financial_impact, root_cause: r.root_cause, corrective_action: r.corrective_action, status: ST[r.status] })))}>Export CSV</button>}
      </div>
      <Err>{error || scope.error}</Err>
      <div className="stats">
        <div className="stat"><span>Errors</span><b>{rows.length}</b><small>{rows.filter((r) => r.severity === 'critical').length} critical</small></div>
        <div className="stat"><span>From client</span><b>{rows.filter((r) => r.source === 'client').length}</b></div>
        <div className="stat"><span>Financial impact</span><b>{impact ? impact.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }) : '–'}</b></div>
        {!own && <div className="stat"><span>Top error types</span><small>{byType.map(([k, v]) => `${k} (${v})`).join(' · ') || '–'}</small></div>}
      </div>
      {!rows.length ? <Empty>No errors logged for these dates.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Date</th>{!own && <th>Agent</th>}<th>Campaign</th><th>Type</th><th>Severity</th><th>Source</th><th>Reference</th><th>Status</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="click" onClick={() => setOpen(r)}>
              <td>{dayLabel(r.error_date)}</td>{!own && <td>{people[r.employee_id]?.full_name}</td>}<td>{camps[r.campaign_id]?.name}</td>
              <td>{typeById[r.error_type_id]?.name || '–'}</td><td><Badge kind={SEVKIND[r.severity]}>{SEV[r.severity]}</Badge></td><td>{SRC[r.source]}</td><td>{r.reference}</td>
              <td><Badge kind={r.status === 'disputed' ? 'open' : r.status === 'open' ? 'submitted' : 'approved'}>{ST[r.status]}</Badge></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {adding && <ErrorForm me={me} scope={scope.data} types={(data?.types || []).filter((t) => t.active)} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload() }} />}
      {open && <ErrorDetail rec={open} me={me} canEdit={canEdit} people={people} camps={camps} typeById={typeById} onClose={() => { setOpen(null); reload() }} />}
      {types && <TypeList campaigns={scope.data?.campaigns || []} onClose={() => { setTypes(false); reload() }} />}
    </div>
  )
}

function ErrorForm({ me, scope, types, onClose, onSaved }) {
  const [f, setF] = useState({ campaign_id: scope?.campaigns[0]?.id || '', employee_id: '', error_date: today(), source: 'internal_qa', error_type_id: '', severity: 'major', reference: '', financial_impact: '', description: '', root_cause: '', corrective_action: '' })
  const [err, setErr] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const agents = (scope?.people || []).filter((p) => p.role === 'agent' && p.campaign_id === f.campaign_id && ACTIVE.includes(p.status))
  const save = async () => {
    setErr('')
    try { must(await supabase.from('error_logs').insert({ ...f, error_type_id: f.error_type_id || null, financial_impact: f.financial_impact === '' ? null : Number(f.financial_impact), logged_by: me.id })); onSaved() } catch (e) { setErr(e.message) }
  }
  return (
    <Modal title="Log an error" onClose={onClose}>
      <div className="form2">
        <label>Campaign<CampaignSelect campaigns={scope?.campaigns || []} value={f.campaign_id} onChange={(v) => setF({ ...f, campaign_id: v, employee_id: '' })} all={false} /></label>
        <label>Agent<select value={f.employee_id} onChange={set('employee_id')}><option value="">Choose…</option>{agents.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
        <label>Date of error<input type="date" value={f.error_date} onChange={set('error_date')} /></label>
        <label>Found by<select value={f.source} onChange={set('source')}>{Object.entries(SRC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Error type<select value={f.error_type_id} onChange={(e) => { const t = types.find((x) => x.id === e.target.value); setF({ ...f, error_type_id: e.target.value, severity: t?.default_severity || f.severity }) }}><option value="">Choose…</option>{types.filter((t) => !t.campaign_id || t.campaign_id === f.campaign_id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Severity<select value={f.severity} onChange={set('severity')}>{Object.entries(SEV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Claim / account no.<input value={f.reference} onChange={set('reference')} placeholder="No patient details" /></label>
        <label>Financial impact (USD)<input type="number" min="0" value={f.financial_impact} onChange={set('financial_impact')} /></label>
      </div>
      <label>What happened<textarea rows={3} value={f.description} onChange={set('description')} /></label>
      <div className="form2"><label>Root cause<textarea rows={2} value={f.root_cause} onChange={set('root_cause')} /></label><label>Corrective action<textarea rows={2} value={f.corrective_action} onChange={set('corrective_action')} /></label></div>
      <Err>{err}</Err>
      <button onClick={save} disabled={!f.employee_id}>Save</button>
    </Modal>
  )
}

function ErrorDetail({ rec, me, canEdit, people, camps, typeById, onClose }) {
  const [r, setR] = useState(rec); const [err, setErr] = useState('')
  const upd = async (patch) => { setErr(''); try { setR(must(await supabase.from('error_logs').update(patch).eq('id', r.id).select().single())) } catch (e) { setErr(e.message) } }
  return (
    <Modal title={`Error · ${people[r.employee_id]?.full_name || 'Me'} · ${dayLabel(r.error_date)}`} onClose={onClose}>
      <p><Badge kind={SEVKIND[r.severity]}>{SEV[r.severity]}</Badge> <Badge>{ST[r.status]}</Badge> {typeById[r.error_type_id]?.name} · {camps[r.campaign_id]?.name}</p>
      <p className="muted small">Found by {SRC[r.source]} · Ref {r.reference || '–'} · Logged by {people[r.logged_by]?.full_name || '–'}{r.financial_impact ? ` · Impact $${r.financial_impact}` : ''}</p>
      {r.description && <><h4>What happened</h4><p className="pre">{r.description}</p></>}
      {r.root_cause && <><h4>Root cause</h4><p className="pre">{r.root_cause}</p></>}
      {r.corrective_action && <><h4>Corrective action</h4><p className="pre">{r.corrective_action}</p></>}
      {r.agent_comment && <><h4>Agent's comment</h4><p className="pre">{r.agent_comment}</p></>}
      {r.employee_id === me.id && r.status === 'open' && <AgentResponse kind="error" record={r} onDone={onClose} />}
      {canEdit && r.status !== 'closed' && <button className="secondary" onClick={() => upd({ status: 'closed' })}>Close this error</button>}
      <Err>{err}</Err>
    </Modal>
  )
}

function TypeList({ campaigns, onClose }) {
  const [err, setErr] = useState('')
  const { data, reload } = useLoad(async () => must(await supabase.from('error_types').select('*').order('name')), [])
  const [n, setN] = useState({ name: '', campaign_id: '', default_severity: 'major' })
  const run = async (p) => { setErr(''); try { must(await p); reload() } catch (e) { setErr(e.message) } }
  return (
    <Modal title="Error types" onClose={onClose}>
      <table><thead><tr><th>Type</th><th>Campaign</th><th>Default severity</th><th>Active</th></tr></thead><tbody>
        {(data || []).map((t) => <tr key={t.id}><td>{t.name}</td><td>{campaigns.find((c) => c.id === t.campaign_id)?.name || 'All'}</td><td>{SEV[t.default_severity]}</td><td><input type="checkbox" checked={t.active} onChange={(e) => run(supabase.from('error_types').update({ active: e.target.checked }).eq('id', t.id))} /></td></tr>)}
      </tbody></table>
      <div className="row">
        <input placeholder="New error type" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} />
        <select value={n.campaign_id} onChange={(e) => setN({ ...n, campaign_id: e.target.value })}><option value="">All campaigns</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select value={n.default_severity} onChange={(e) => setN({ ...n, default_severity: e.target.value })}>{Object.entries(SEV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button disabled={!n.name} onClick={() => { run(supabase.from('error_types').insert({ ...n, campaign_id: n.campaign_id || null })); setN({ ...n, name: '' }) }}>Add</button>
      </div>
      <p className="muted small">Types for "All campaigns" can be changed by QA or an Admin. Managers can add types for their own campaigns.</p>
      <Err>{err}</Err>
    </Modal>
  )
}
