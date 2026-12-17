import { useState } from 'react'
import { supabase, must, adminUsers } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { byId } from '../lib/scope'
import { ROLE_LABEL, TEAM_LABEL, roleText, fmtDateTime } from '../lib/format'
import { Err, Empty } from '../components/ui'
import BulkImport from './BulkImport'

const TABS = { bulk: 'Bulk import', campaigns: 'Accounts & campaigns', managers: 'Manager assignments', access: 'Access levels', tools: 'Tool visibility', audit: 'Activity log' }

export default function Admin() {
  const [tab, setTab] = useState('bulk')
  return (
    <div>
      <h1>Admin console</h1>
      <div className="row tabs">{Object.entries(TABS).map(([k, v]) => <button key={k} className={tab === k ? '' : 'secondary'} onClick={() => setTab(k)}>{v}</button>)}</div>
      {tab === 'bulk' && <BulkImport />}
      {tab === 'campaigns' && <Campaigns />}
      {tab === 'managers' && <Managers />}
      {tab === 'access' && <AccessLevels />}
      {tab === 'tools' && <ToolMatrix />}
      {tab === 'audit' && <Audit />}
    </div>
  )
}

function Campaigns() {
  const [err, setErr] = useState('')
  const { data, reload } = useLoad(async () => ({
    accounts: must(await supabase.from('org_accounts').select('*').order('name')),
    campaigns: must(await supabase.from('campaigns').select('*').order('name')),
  }), [])
  const [acc, setAcc] = useState(''); const [c, setC] = useState({ name: '', account_id: '', line_of_business: '' })
  const run = async (p) => { setErr(''); try { must(await p); reload() } catch (e) { setErr(e.message) } }
  return (
    <div className="grid2">
      <div className="card"><h3>Accounts (clients)</h3>
        <table><tbody>{(data?.accounts || []).map((a) => <tr key={a.id}><td>{a.name}</td><td><label className="check"><input type="checkbox" checked={a.active} onChange={(e) => run(supabase.from('org_accounts').update({ active: e.target.checked }).eq('id', a.id))} /> active</label></td></tr>)}</tbody></table>
        <div className="row"><input placeholder="New account" value={acc} onChange={(e) => setAcc(e.target.value)} /><button disabled={!acc} onClick={() => { run(supabase.from('org_accounts').insert({ name: acc })); setAcc('') }}>Add</button></div>
      </div>
      <div className="card"><h3>Campaigns</h3>
        <table><thead><tr><th>Campaign</th><th>Account</th><th>Line of business</th><th>Active</th></tr></thead><tbody>
          {(data?.campaigns || []).map((x) => <tr key={x.id}><td>{x.name}</td>
            <td><select value={x.account_id || ''} onChange={(e) => run(supabase.from('campaigns').update({ account_id: e.target.value || null }).eq('id', x.id))}><option value="">–</option>{(data?.accounts || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></td>
            <td><input defaultValue={x.line_of_business || ''} onBlur={(e) => e.target.value !== (x.line_of_business || '') && run(supabase.from('campaigns').update({ line_of_business: e.target.value || null }).eq('id', x.id))} /></td>
            <td><input type="checkbox" checked={x.active} onChange={(e) => run(supabase.from('campaigns').update({ active: e.target.checked }).eq('id', x.id))} /></td></tr>)}
        </tbody></table>
        <div className="row">
          <input placeholder="Campaign name" value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} />
          <select value={c.account_id} onChange={(e) => setC({ ...c, account_id: e.target.value })}><option value="">Account…</option>{(data?.accounts || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <input placeholder="e.g. AR follow-up" value={c.line_of_business} onChange={(e) => setC({ ...c, line_of_business: e.target.value })} />
          <button disabled={!c.name} onClick={() => { run(supabase.from('campaigns').insert({ name: c.name, account_id: c.account_id || null, line_of_business: c.line_of_business || null })); setC({ name: '', account_id: '', line_of_business: '' }) }}>Add</button>
        </div>
      </div>
      <Err>{err}</Err>
    </div>
  )
}

function Managers() {
  const [err, setErr] = useState('')
  const [mode, setMode] = useState('manager')          // 'manager': pick a manager, tick campaigns. 'campaign': pick a campaign, tick managers.
  const [pick, setPick] = useState(''); const [q, setQ] = useState(''); const [q2, setQ2] = useState(''); const [role, setRole] = useState('')
  const [busy, setBusy] = useState(false)
  const { data, setData } = useLoad(async () => ({
    campaigns: must(await supabase.from('campaigns').select('id,name').eq('active', true).order('name')),
    staff: must(await supabase.from('employees').select('id,full_name,employee_id,role').in('role', ['campaign_manager', 'ops_manager']).not('status', 'in', '(resigned,terminated)').order('full_name')),
    links: must(await supabase.from('campaign_staff').select('*')),
  }), [])
  if (!data) return null
  if (!data.staff.length) return <Empty>Add Campaign Managers or Operations Managers first (Roster, then Add people).</Empty>
  const has = (cid, eid) => data.links.some((l) => l.campaign_id === cid && l.employee_id === eid)
  const set = async (pairs, on) => {               // pairs: [[campaign, manager]]
    if (busy) return
    setErr(''); setBusy(true)
    const todo = pairs.filter(([c, m]) => has(c.id, m.id) !== on)
    try {
      if (on && todo.length) must(await supabase.from('campaign_staff').upsert(todo.map(([c, m]) => ({ campaign_id: c.id, employee_id: m.id, duty: m.role })), { onConflict: 'campaign_id,employee_id' }))
      for (const [c, m] of on ? [] : todo) must(await supabase.from('campaign_staff').delete().eq('campaign_id', c.id).eq('employee_id', m.id))
    } catch (e) { setErr(e.message) }
    const links = must(await supabase.from('campaign_staff').select('*'))
    setData((d) => ({ ...d, links })); setBusy(false)
  }
  const match = (t, s) => !s || t.toLowerCase().includes(s.toLowerCase())
  const byMgr = mode === 'manager'
  const left = byMgr
    ? data.staff.filter((m) => (!role || m.role === role) && (match(m.full_name, q) || match(m.employee_id, q)))
    : data.campaigns.filter((c) => match(c.name, q))
  const sel = (byMgr ? data.staff : data.campaigns).find((x) => x.id === pick)
  const right = !sel ? [] : byMgr ? data.campaigns.filter((c) => match(c.name, q2)) : data.staff.filter((m) => match(m.full_name, q2) || match(m.employee_id, q2))
  const pair = (x) => (byMgr ? [x, sel] : [sel, x])
  const count = (x) => data.links.filter((l) => (byMgr ? l.employee_id : l.campaign_id) === x.id).length
  const names = (x) => data.links.filter((l) => (byMgr ? l.employee_id : l.campaign_id) === x.id)
    .map((l) => (byMgr ? data.campaigns.find((c) => c.id === l.campaign_id)?.name : data.staff.find((m) => m.id === l.employee_id)?.full_name)).filter(Boolean)
  return (
    <div>
      <div className="row between">
        <p className="muted small">Managers only see and edit people and data in the campaigns they're assigned to.</p>
        <div className="row"><button className={byMgr ? '' : 'secondary'} onClick={() => { setMode('manager'); setPick(''); setQ(''); setQ2('') }}>By manager</button>
          <button className={byMgr ? 'secondary' : ''} onClick={() => { setMode('campaign'); setPick(''); setQ(''); setQ2('') }}>By campaign</button></div>
      </div>
      <Err>{err}</Err>
      <div className="assign">
        <div className="card assign-list">
          <div className="row"><input placeholder={byMgr ? 'Search manager or ID' : 'Search campaign'} value={q} onChange={(e) => setQ(e.target.value)} />
            {byMgr && <select value={role} onChange={(e) => setRole(e.target.value)}><option value="">All</option><option value="campaign_manager">Campaign Managers</option><option value="ops_manager">Ops Managers</option></select>}</div>
          <div className="assign-scroll">{left.map((x) => (
            <button key={x.id} className={`assign-item${pick === x.id ? ' on' : ''}`} onClick={() => { setPick(x.id); setQ2('') }}>
              <span><b>{byMgr ? x.full_name : x.name}</b>{byMgr && <span className="muted small"> · {ROLE_LABEL[x.role]}</span>}</span>
              <span className={count(x) ? 'badge approved' : 'badge'}>{count(x)}</span>
            </button>))}
            {!left.length && <p className="muted small">No matches.</p>}</div>
        </div>
        <div className="card assign-detail">
          {!sel ? <p className="muted">{byMgr ? 'Pick a manager on the left to tick their campaigns.' : 'Pick a campaign on the left to tick its managers.'}</p> : (
            <>
              <h3>{byMgr ? sel.full_name : sel.name}</h3>
              <p className="muted small">{names(sel).length ? `Assigned: ${names(sel).join(', ')}` : 'Nothing assigned yet.'}</p>
              <div className="row"><input placeholder={byMgr ? 'Search campaign' : 'Search manager'} value={q2} onChange={(e) => setQ2(e.target.value)} />
                <button className="link" onClick={() => set(right.map(pair), true)}>Tick all shown</button>
                <button className="link" onClick={() => set(right.map(pair), false)}>Untick all shown</button></div>
              <div className="assign-scroll checks">{right.map((x) => {
                const [c, m] = pair(x)
                return <label key={x.id} className="check"><input type="checkbox" checked={has(c.id, m.id)} onChange={(e) => set([[c, m]], e.target.checked)} />
                  {byMgr ? x.name : <>{x.full_name} <span className="muted small">· {ROLE_LABEL[x.role]}</span></>}</label>
              })}</div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function AccessLevels() {
  const [q, setQ] = useState(''); const [err, setErr] = useState(''); const [msg, setMsg] = useState('')
  const { data, reload } = useLoad(() => supabase.from('employees').select('id,employee_id,full_name,role,support_team,status').order('full_name').then(must), [])
  const change = async (p, role, support_team) => {
    setErr(''); setMsg('')
    if (role === 'support' && !support_team) support_team = 'other'
    try { await adminUsers({ action: 'set_role', employee_id: p.id, role, support_team }); setMsg(`${p.full_name} is now ${roleText({ role, support_team })}.`); reload() } catch (e) { setErr(e.message) }
  }
  const rows = (data || []).filter((p) => !q || `${p.full_name} ${p.employee_id}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <div>
      <input placeholder="Search name or ID" value={q} onChange={(e) => setQ(e.target.value)} />
      <Err>{err}</Err>{msg && <p className="ok">{msg}</p>}
      <div className="table-wrap"><table>
        <thead><tr><th>Employee ID</th><th>Name</th><th>Access level</th><th>Support team</th></tr></thead>
        <tbody>{rows.map((p) => <tr key={p.id}><td>{p.employee_id}</td><td>{p.full_name}</td>
          <td><select value={p.role} onChange={(e) => change(p, e.target.value, p.support_team)}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
          <td>{p.role === 'support' && <select value={p.support_team || ''} onChange={(e) => change(p, 'support', e.target.value)}>{Object.entries(TEAM_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</td></tr>)}</tbody>
      </table></div>
    </div>
  )
}

const LEVELS = ['agent', 'campaign_manager', 'ops_manager', 'support', 'executive']
const ACCESS = { '': 'Hidden', own: 'Own only', view: 'View', edit: 'Edit' }

function ToolMatrix() {
  const [err, setErr] = useState('')
  const { data, reload } = useLoad(async () => ({
    tools: must(await supabase.from('tools').select('*').order('sort')),
    rt: must(await supabase.from('role_tools').select('*')),
  }), [])
  if (!data) return null
  const cols = [...LEVELS.map((r) => [r, '*']), ...Object.keys(TEAM_LABEL).map((t) => ['support', t])]
  const get = (role, team, tool) => data.rt.find((x) => x.role === role && x.support_team === team && x.tool_key === tool)?.access || ''
  const set = async (role, team, tool, access) => {
    setErr('')
    try {
      if (!access) must(await supabase.from('role_tools').delete().match({ role, support_team: team, tool_key: tool }))
      else must(await supabase.from('role_tools').upsert({ role, support_team: team, tool_key: tool, access }))
      reload()
    } catch (e) { setErr(e.message) }
  }
  return (
    <div>
      <p className="muted small">Which tools each access level sees, and how much. Support team columns override the general Support column for that team (leave Hidden to use the general one). Admins always see everything. Changes apply at the person's next page load.</p>
      <Err>{err}</Err>
      <div className="table-wrap"><table>
        <thead><tr><th>Tool</th>{cols.map(([r, t]) => <th key={r + t}>{t === '*' ? ROLE_LABEL[r] : `Support: ${TEAM_LABEL[t]}`}</th>)}</tr></thead>
        <tbody>{data.tools.map((tool) => <tr key={tool.key}><td>{tool.label}<div className="muted small">Tier {tool.tier}</div></td>
          {cols.map(([r, t]) => <td key={r + t}><select value={get(r, t, tool.key)} onChange={(e) => set(r, t, tool.key, e.target.value)}>{Object.entries(ACCESS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>)}</tr>)}</tbody>
      </table></div>
    </div>
  )
}

function Audit() {
  const { data } = useLoad(async () => {
    const [ev, emps] = await Promise.all([supabase.from('audit_events').select('*').order('created_at', { ascending: false }).limit(200).then(must), supabase.from('employees').select('id,full_name').then(must)])
    return { ev, emps: byId(emps) }
  }, [])
  if (!data) return null
  return (
    <table><thead><tr><th>When</th><th>Who</th><th>What</th><th>For</th></tr></thead>
      <tbody>{data.ev.map((e) => <tr key={e.id}><td className="small">{fmtDateTime(e.created_at)}</td><td>{data.emps[e.actor_id]?.full_name}</td><td>{e.action.replace(/_/g, ' ')}</td><td>{data.emps[e.entity_id]?.full_name || e.entity_id}{e.details?.role ? ` (${e.details.role})` : ''}</td></tr>)}</tbody></table>
  )
}
