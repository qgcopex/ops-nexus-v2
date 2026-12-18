import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId } from '../lib/scope'
import { today, fmtDateTime, pct } from '../lib/format'
import { Err, Empty, Badge, Modal } from '../components/ui'

const RAG = {
  att: (v) => (v == null ? '' : v >= 95 ? 'g' : v >= 90 ? 'a' : 'r'),
  perf: (v) => (v == null ? '' : v >= 100 ? 'g' : v >= 90 ? 'a' : 'r'),
  qa: (v) => (v == null ? '' : v >= 95 ? 'g' : v >= 90 ? 'a' : 'r'),
}
const NARRATIVE = [
  ['highlights', 'Highlights and wins', 'What went well this period: targets met, improvements, recognition'],
  ['challenges', 'Challenges and root causes', 'What fell short and why'],
  ['initiatives', 'Improvement initiatives', 'What we did or are doing about it'],
  ['client_asks', 'Asks of the client', 'What we need from the client: access, files, decisions, feedback'],
  ['next_quarter', 'Plan for the next period', 'Goals, targets and changes coming up'],
]

// Review types. Each one has its own period: Monday to Sunday weeks, calendar months or calendar quarters.
const CADENCE = {
  wbr: { short: 'WBR', name: 'Weekly Business Review', unit: 'week', pick: 'Week' },
  mbr: { short: 'MBR', name: 'Monthly Business Review', unit: 'month', pick: 'Month' },
  qbr: { short: 'QBR', name: 'Quarterly Business Review', unit: 'quarter', pick: 'Quarter' },
}
const iso = (d) => d.toISOString().slice(0, 10)
const utc = (s) => new Date(s + 'T00:00:00Z')
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const SHORT = MONTHS.map((x) => x.slice(0, 3))
// The period of a given type that contains date s (YYYY-MM-DD).
function periodOf(cad, s) {
  const d = utc(s); const y = d.getUTCFullYear(); const mo = d.getUTCMonth()
  if (cad === 'wbr') {
    const st = new Date(d); st.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); const en = new Date(st); en.setUTCDate(st.getUTCDate() + 6)
    return { label: `Week of ${SHORT[st.getUTCMonth()]} ${st.getUTCDate()}, ${st.getUTCFullYear()}`, start: iso(st), end: iso(en) }
  }
  if (cad === 'mbr') return { label: `${MONTHS[mo]} ${y}`, start: iso(new Date(Date.UTC(y, mo, 1))), end: iso(new Date(Date.UTC(y, mo + 1, 0))) }
  const q = Math.floor(mo / 3)
  return { label: `Q${q + 1} ${y}`, start: iso(new Date(Date.UTC(y, q * 3, 1))), end: iso(new Date(Date.UTC(y, q * 3 + 3, 0))) }
}
const prevPeriod = (cad, start) => { const d = utc(start); d.setUTCDate(d.getUTCDate() - 1); return periodOf(cad, iso(d)) }
// The latest periods of a type, newest first.
function periods(cad) {
  const n = cad === 'wbr' ? 12 : cad === 'mbr' ? 12 : 8
  const out = [periodOf(cad, today())]
  while (out.length < n) out.push(prevPeriod(cad, out[out.length - 1].start))
  return out
}
const longDate = (d) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '')

// Per-campaign rows and totals from exec_summary, for the client's campaigns only.
function summarize(data, campIds) {
  const rows = (data || []).filter((r) => campIds.includes(r.campaign_id)).map((r) => {
    const worked = Number(r.att_days) - Number(r.att_leave)
    return { ...r, att_pct: worked > 0 ? (100 * Number(r.att_present)) / worked : null, perf_pct: r.perf_pct == null ? null : Number(r.perf_pct), qa_avg: r.qa_avg == null ? null : Number(r.qa_avg), util_pct: r.util_pct == null ? null : Number(r.util_pct) }
  })
  const s = (k) => rows.reduce((t, r) => t + Number(r[k] || 0), 0)
  const wavg = (k, w) => { const d = rows.filter((r) => r[k] != null); const ws = d.reduce((t, r) => t + Number(r[w] || 1), 0); return ws ? d.reduce((t, r) => t + r[k] * Number(r[w] || 1), 0) / ws : null }
  const worked = s('att_days') - s('att_leave')
  return { rows, tot: { hc: s('headcount'), att: worked > 0 ? (100 * s('att_present')) / worked : null, perf: wavg('perf_pct', 'headcount'), util: wavg('util_pct', 'headcount'),
    qa: wavg('qa_avg', 'qa_audits'), audits: s('qa_audits'), qacrit: s('qa_crit'), ztp: s('ztp_count'), ztpc: s('ztp_critical'), esc: s('esc_open'), coach: s('coaching'), ncns: s('att_ncns'), absent: s('att_absent') } }
}

const ROLE = { campaign_manager: 'Campaign Manager', ops_manager: 'Operations Manager' }
// The campaigns a review covers: the client's campaigns, or every campaign the manager is assigned to.
const reviewCampaigns = (r, scope) => {
  const all = scope.allCampaigns || []
  if (!r.manager_id) return all.filter((c) => c.account_id === r.account_id)
  const mine = new Set((scope.staff || []).filter((s) => s.employee_id === r.manager_id).map((s) => s.campaign_id))
  return all.filter((c) => mine.has(c.id) && c.active !== false)
}
// One campaign row in the same shape as the totals, so the same scorecard can show either.
const rowTot = (x) => (x ? { hc: Number(x.headcount || 0), att: x.att_pct, perf: x.perf_pct, util: x.util_pct, qa: x.qa_avg, audits: Number(x.qa_audits || 0), qacrit: Number(x.qa_crit || 0),
  ztp: Number(x.ztp_count || 0), ztpc: Number(x.ztp_critical || 0), esc: Number(x.esc_open || 0), absent: Number(x.att_absent || 0), ncns: Number(x.att_ncns || 0) } : null)

async function buildMetrics(r, scope, accById) {
  const people = byId(scope.allPeople)
  const camps = reviewCampaigns(r, scope)
  const ids = camps.map((c) => c.id)
  const pq = prevPeriod(r.cadence || 'qbr', r.period_start)
  const [cur, prev, actions, profile] = await Promise.all([
    supabase.rpc('exec_summary', { d1: r.period_start, d2: r.period_end }).then(must),
    pq ? supabase.rpc('exec_summary', { d1: pq.start, d2: pq.end }).then(must) : Promise.resolve([]),
    ids.length ? supabase.from('action_items').select('title,owner_id,due_date,status,priority,campaign_id').in('campaign_id', ids).in('status', ['open', 'in_progress']).order('due_date').then(must) : Promise.resolve([]),
    r.account_id ? supabase.from('client_profiles').select('*').eq('account_id', r.account_id).maybeSingle().then(must) : Promise.resolve(null),
  ])
  return { campaigns: camps.map((c) => ({ id: c.id, name: c.name, lob: c.line_of_business, client: accById[c.account_id]?.name || '' })), cur: summarize(cur, ids), prev: pq ? { ...summarize(prev, ids), label: pq.label } : null, actions: actions.map((a) => ({ ...a, owner: people[a.owner_id]?.full_name || '' })), profile, built_at: new Date().toISOString() }
}

export default function Qbr() {
  const { me, access } = useAuth()
  const canEdit = access('qbr') === 'edit'
  const scope = useLoad(() => loadScope(), [])
  const accounts = useLoad(() => supabase.from('org_accounts').select('id,name').order('name').then(must), [])
  const { data, error, reload } = useLoad(() => supabase.from('qbr_reports').select('id,account_id,manager_id,cadence,title,period_start,period_end,status,updated_at,finalized_at').order('period_start', { ascending: false }).then(must), [])
  const [open, setOpen] = useState(null); const [adding, setAdding] = useState(false); const [acct, setAcct] = useState(''); const [cad, setCad] = useState(''); const [kind, setKind] = useState('')
  const accById = byId(accounts.data)
  const myAccounts = (accounts.data || []).filter((a) => (scope.data?.campaigns || []).some((c) => c.account_id === a.id))
  const people = byId(scope.data?.allPeople)
  const rows = (data || []).filter((r) => (!acct || r.account_id === acct) && (!cad || r.cadence === cad) && (!kind || (kind === 'manager') === !!r.manager_id))
  return (
    <div>
      <div className="row between"><h1>BR generator</h1>{canEdit && <button onClick={() => setAdding(true)}>New BR</button>}</div>
      <p className="muted small">Business reviews per client or per manager: WBR (weekly), MBR (monthly) or QBR (quarterly). A client review covers that client's campaigns; a manager review covers every campaign the manager runs, with an overall scorecard and one per campaign. Pick who it is for, the type and the period. The numbers come from OPS Nexus (attendance, performance, QA, ZTP, escalations, coaching, action items) and are compared with the period before. Add the story, finalise it to lock the numbers, then print or save it as a PDF for the review.</p>
      <div className="filters"><select value={acct} onChange={(e) => setAcct(e.target.value)}><option value="">All clients</option>{myAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <select value={cad} onChange={(e) => setCad(e.target.value)}><option value="">All types</option>{Object.entries(CADENCE).map(([k, c]) => <option key={k} value={k}>{c.short} ({c.unit}ly)</option>)}</select>
        <select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Clients and managers</option><option value="client">Client reviews</option><option value="manager">Manager reviews</option></select></div>
      <Err>{error || scope.error || accounts.error}</Err>
      {!rows.length ? <Empty>{data ? (canEdit ? 'No business reviews yet. Click New BR to build one.' : 'No finalised business reviews for your clients yet.') : 'Loading…'}</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Review</th><th>Type</th><th>For</th><th>Period</th><th>Status</th><th>Updated</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="click" onClick={() => setOpen(r.id)}>
              <td><b>{r.title}</b></td><td><Badge>{CADENCE[r.cadence]?.short}</Badge></td><td>{r.manager_id ? <>{people[r.manager_id]?.full_name || 'Manager'} <span className="muted small">· manager</span></> : accById[r.account_id]?.name}</td><td className="small">{r.period_start} to {r.period_end}</td>
              <td>{r.status === 'final' ? <Badge kind="approved">Final</Badge> : <Badge kind="submitted">Draft</Badge>}</td><td className="small">{fmtDateTime(r.updated_at)}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {adding && <NewQbr me={me} accounts={myAccounts} scope={scope.data} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); reload(); setOpen(id) }} />}
      {open && <QbrView id={open} me={me} canEdit={canEdit} scope={scope.data} accById={accById} onClose={() => { setOpen(null); reload() }} />}
    </div>
  )
}

function NewQbr({ me, accounts, scope, onClose, onSaved }) {
  const [cad, setCad] = useState('mbr'); const ps = periods(cad)
  const isMgr = ['campaign_manager', 'ops_manager'].includes(me.role)
  // Managers with at least one campaign this person can see. Managers list themselves first.
  const inScope = new Set((scope?.campaigns || []).map((c) => c.id))
  const mgrIds = new Set((scope?.staff || []).filter((s) => inScope.has(s.campaign_id)).map((s) => s.employee_id))
  const managers = (scope?.people || []).filter((p) => mgrIds.has(p.id) && ROLE[p.role] && p.status !== 'resigned' && p.status !== 'terminated')
    .sort((a, b) => (a.id === me.id ? -1 : b.id === me.id ? 1 : a.role === b.role ? a.full_name.localeCompare(b.full_name) : a.role === 'ops_manager' ? -1 : 1))
  const [forWho, setForWho] = useState(me.role === 'ops_manager' ? 'manager' : 'client'); const [mgr, setMgr] = useState(isMgr ? me.id : '')
  const campCount = (id) => (scope?.staff || []).filter((s) => s.employee_id === id).length
  const [acc, setAcc] = useState(''); const [p, setP] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const period = ps.find((x) => x.start === p) || ps[0]
  const save = async () => {
    setErr(''); setBusy(true)
    const name = forWho === 'manager' ? managers.find((p) => p.id === mgr)?.full_name : accounts.find((a) => a.id === acc)?.name
    const subject = forWho === 'manager' ? { manager_id: mgr, account_id: null } : { account_id: acc, manager_id: null }
    try { const r = must(await supabase.from('qbr_reports').insert({ ...subject, cadence: cad, title: `${name} · ${period.label} ${CADENCE[cad].name}`, period_start: period.start, period_end: period.end, created_by: me.id, updated_by: me.id }).select('id').single()); onSaved(r.id) }
    catch (e) { setErr(e.message); setBusy(false) }
  }
  return (
    <Modal title="New business review" onClose={onClose}>
      <div className="row">
        <label className="inline"><input type="radio" checked={forWho === 'client'} onChange={() => setForWho('client')} /> For a client</label>
        <label className="inline"><input type="radio" checked={forWho === 'manager'} onChange={() => setForWho('manager')} /> For a manager (all their campaigns)</label>
      </div>
      {forWho === 'client'
        ? <label>Client<select value={acc} onChange={(e) => setAcc(e.target.value)}><option value="">Choose…</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        : <label>Manager<select value={mgr} onChange={(e) => setMgr(e.target.value)}><option value="">Choose…</option>{managers.map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.id === me.id ? ' (me)' : ''} · {ROLE[p.role]} · {campCount(p.id)} campaign{campCount(p.id) === 1 ? '' : 's'}</option>)}</select></label>}
      <label>Type<select value={cad} onChange={(e) => { setCad(e.target.value); setP('') }}>{Object.entries(CADENCE).map(([k, c]) => <option key={k} value={k}>{c.short} · {c.name}</option>)}</select></label>
      <label>{CADENCE[cad].pick}<select value={period.start} onChange={(e) => setP(e.target.value)}>{ps.map((x) => <option key={x.start} value={x.start}>{x.label} ({x.start} to {x.end})</option>)}</select></label>
      <Err>{err}</Err>
      <button onClick={save} disabled={(forWho === 'client' ? !acc : !mgr) || busy}>{busy ? 'Building…' : `Build ${CADENCE[cad].short}`}</button>
    </Modal>
  )
}

function QbrView({ id, me, canEdit, scope, accById, onClose }) {
  const { data: r, error, reload } = useLoad(() => supabase.from('qbr_reports').select('*').eq('id', id).single().then(must), [id])
  const live = useLoad(async () => (r && r.status !== 'final' && scope ? buildMetrics(r, scope, accById) : null), [r?.id, r?.status, r?.period_start, !!scope, Object.keys(accById).length])
  const [f, setF] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  if (!r) return <Modal title="Business review" onClose={onClose}><Err>{error}</Err>{!error && <p className="muted">Loading…</p>}</Modal>
  const form = f || Object.fromEntries(NARRATIVE.map(([k]) => [k, r[k] || '']))
  const m = r.status === 'final' ? r.snapshot : live.data
  const editing = canEdit && r.status === 'draft'
  const save = async (extra = {}) => {
    setErr(''); setBusy(true)
    try { must(await supabase.from('qbr_reports').update({ ...form, updated_by: me.id, ...extra }).eq('id', r.id)); setF(null); reload() } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const finalize = async () => {
    if (!m) return
    if (!window.confirm('Finalise this review? The numbers are locked as they are now, and Campaign Managers can then see it.')) return
    await save({ status: 'final', snapshot: { ...m, built_at: new Date().toISOString() }, finalized_at: new Date().toISOString() })
  }
  const reopen = async () => { if (window.confirm('Reopen as a draft? The numbers will refresh from live data.')) await save({ status: 'draft', snapshot: null, finalized_at: null }) }
  const del = async () => { if (!window.confirm('Delete this review?')) return; try { must(await supabase.from('qbr_reports').delete().eq('id', r.id)); onClose() } catch (e) { setErr(e.message) } }
  return (
    <Modal title={r.title} onClose={onClose} wide>
      <div className="row no-print">
        <button className="secondary" onClick={() => window.print()}>Print / save as PDF</button>
        {editing && <><button onClick={() => save()} disabled={busy}>Save</button><button onClick={finalize} disabled={busy || !m}>Finalise</button><button className="secondary" onClick={del}>Delete</button></>}
        {canEdit && r.status === 'final' && <button className="secondary" onClick={reopen}>Reopen as draft</button>}
        <span className="muted small">{r.status === 'final' ? `Final · numbers locked ${fmtDateTime(r.finalized_at)}` : 'Draft · numbers are live'}</span>
      </div>
      <Err>{err || live.error}</Err>
      {editing && <div className="card no-print">
        <p className="muted small">Write the story here. It appears in the review below.</p>
        {NARRATIVE.map(([k, label, ph]) => <label key={k}>{label}<textarea rows={3} value={form[k]} onChange={(e) => setF({ ...form, [k]: e.target.value })} placeholder={ph} /></label>)}
      </div>}
      {!m?.cur ? <p className="muted">{live.error ? '' : r.status === 'final' ? 'This review has no saved numbers. Reopen it as a draft to rebuild them.' : 'Building the numbers…'}</p> : <QbrDocument r={{ ...r, ...form }} m={m} client={accById[r.account_id]?.name} people={byId(scope?.allPeople)} />}
    </Modal>
  )
}

function Trend({ cur, prev, unit = '%', lowerBetter, per = 'quarter' }) {
  if (cur == null || prev == null) return null
  const d = Math.round((cur - prev) * 10) / 10
  if (d === 0) return <span className="trend">no change</span>
  const good = lowerBetter ? d < 0 : d > 0
  return <span className={`trend ${good ? 'up' : 'down'}`}>{d > 0 ? '▲' : '▼'} {Math.abs(d)}{unit === '%' ? ' pts' : ''} vs last {per}</span>
}

// The six scorecard tiles, for the totals or for one campaign.
function Scorecard({ t, p, per, campaigns }) {
  const Kpi = ({ label, v, rag, prev, sub, lowerBetter, unit }) => (
    <div className={`qbr-kpi rag-${rag || ''}`}><span>{label}</span><b>{unit === 'n' ? v : pct(v)}</b>{sub && <small>{sub}</small>}<Trend cur={v} prev={prev} unit={unit} lowerBetter={lowerBetter} per={per} /></div>
  )
  return (
    <div className="qbr-kpis">
      <Kpi label="Agents" v={t.hc} unit="n" sub={campaigns != null ? `${campaigns} campaign${campaigns === 1 ? '' : 's'}` : null} prev={p?.hc} />
      <Kpi label="Attendance" v={t.att} rag={RAG.att(t.att)} prev={p?.att} sub={`${t.absent} absences · ${t.ncns} NCNS`} />
      <Kpi label="Performance vs target" v={t.perf} rag={RAG.perf(t.perf)} prev={p?.perf} />
      <Kpi label="Utilization" v={t.util} prev={p?.util} />
      <Kpi label="QA average" v={t.qa} rag={RAG.qa(t.qa)} prev={p?.qa} sub={`${t.audits} audits${t.qacrit ? ` · ${t.qacrit} critical` : ''}`} />
      <Kpi label="ZTP cases" v={t.ztp} unit="n" prev={p?.ztp} lowerBetter sub={`${t.ztpc} critical · ${t.esc} open escalation${t.esc === 1 ? '' : 's'}`} />
    </div>
  )
}

function Actions({ list, people, showCampaign, campName }) {
  return (
    <table className="qbr-table"><thead><tr><th>Action</th>{showCampaign && <th>Campaign</th>}<th>Owner</th><th>Due</th><th>Status</th></tr></thead>
      <tbody>{list.map((a, i) => <tr key={i}><td>{a.title}</td>{showCampaign && <td>{campName(a.campaign_id)}</td>}<td>{a.owner || people[a.owner_id]?.full_name || '–'}</td><td>{a.due_date || '–'}</td><td>{a.status === 'in_progress' ? 'In progress' : 'Open'}</td></tr>)}</tbody></table>
  )
}

function QbrDocument({ r, m, client, people }) {
  const t = m.cur.tot; const p = m.prev?.tot; const c = CADENCE[r.cadence] || CADENCE.qbr
  const prof = m.profile
  const mgr = r.manager_id ? people[r.manager_id] : null
  const many = m.cur.rows.length > 1
  const camp = (id) => m.campaigns.find((x) => x.id === id)
  const campName = (id) => camp(id)?.name || ''
  const prevRow = (id) => m.prev?.rows?.find((x) => x.campaign_id === id)
  const subject = r.manager_id ? `${mgr?.full_name || 'Manager'}${mgr ? ` · ${ROLE[mgr.role] || ''}` : ''}` : client
  return (
    <div className="doc qbr">
      <header className="doc-head">
        <img src="/logo-full.png" alt="Trualliant" />
        <div><h2>{c.name}</h2><span className="muted">{subject} · {longDate(r.period_start)} to {longDate(r.period_end)}</span></div>
      </header>
      {prof && <>
        <h4 className="doc-section">Engagement</h4>
        <div className="doc-grid">
          {prof.services && <div className="doc-field"><span>Services</span><b>{prof.services}</b></div>}
          {(prof.contract_start || prof.contract_end) && <div className="doc-field"><span>Contract</span><b>{longDate(prof.contract_start)} to {longDate(prof.contract_end) || 'ongoing'}</b></div>}
          {prof.sla_summary && <div className="doc-field wide"><span>SLAs</span><b className="pre">{prof.sla_summary}</b></div>}
        </div>
      </>}
      {r.manager_id && <p className="small"><b>Campaigns covered:</b> {m.campaigns.map((x) => `${x.name}${x.client ? ` (${x.client})` : ''}`).join(', ') || 'none assigned'}</p>}
      <h4 className="doc-section">{many ? 'Overall scorecard' : 'Scorecard'}{m.prev ? ` (compared with ${m.prev.label})` : ''}</h4>
      <Scorecard t={t} p={p} per={c.unit} campaigns={m.cur.rows.length} />
      {many && <>
        <h4 className="doc-section">Campaigns side by side</h4>
        <table className="exec qbr-table">
          <thead><tr><th>Campaign</th>{r.manager_id && <th>Client</th>}<th>Agents</th><th>Attendance</th><th>Performance</th><th>Utilization</th><th>QA</th><th>ZTP</th><th>Open escalations</th></tr></thead>
          <tbody>{m.cur.rows.map((x) => <tr key={x.campaign_id}><td>{campName(x.campaign_id)}</td>{r.manager_id && <td>{camp(x.campaign_id)?.client}</td>}<td>{x.headcount}</td>
            <td className={`rag-${RAG.att(x.att_pct)}`}>{pct(x.att_pct)}</td><td className={`rag-${RAG.perf(x.perf_pct)}`}>{pct(x.perf_pct)}</td><td>{pct(x.util_pct)}</td>
            <td className={`rag-${RAG.qa(x.qa_avg)}`}>{pct(x.qa_avg)}</td><td>{x.ztp_count}</td><td>{x.esc_open}</td></tr>)}</tbody>
        </table>
      </>}
      {NARRATIVE.map(([k, label]) => r[k]?.trim() ? <section key={k}><h4>{label}</h4><p className="pre">{r[k]}</p></section> : null)}
      {!many && m.actions?.length > 0 && <>
        <h4 className="doc-section">Open action items</h4>
        <Actions list={m.actions} people={people} />
      </>}
      {many && m.cur.rows.map((x, i) => {
        const acts = (m.actions || []).filter((a) => a.campaign_id === x.campaign_id)
        return (
          <div key={x.campaign_id} className={`br-camp${i === 0 ? ' first' : ''}`}>
            <h4 className="doc-section">Campaign scorecard · {campName(x.campaign_id)}{camp(x.campaign_id)?.client ? ` · ${camp(x.campaign_id).client}` : ''}</h4>
            <Scorecard t={rowTot(x)} p={rowTot(prevRow(x.campaign_id))} per={c.unit} />
            {acts.length > 0 && <><p className="small"><b>Open action items</b></p><Actions list={acts} people={people} /></>}
          </div>
        )
      })}
      <p className="muted small">Prepared by Trualliant Operations{m.built_at ? ` · data as of ${fmtDateTime(m.built_at)}` : ''}. Attendance excludes approved leave; performance is against the campaign's KPI targets.</p>
    </div>
  )
}
