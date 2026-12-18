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
  ['highlights', 'Highlights and wins', 'What went well this quarter: targets met, improvements, recognition'],
  ['challenges', 'Challenges and root causes', 'What fell short and why'],
  ['initiatives', 'Improvement initiatives', 'What we did or are doing about it'],
  ['client_asks', 'Asks of the client', 'What we need from the client: access, files, decisions, feedback'],
  ['next_quarter', 'Plan for next quarter', 'Goals, targets and changes coming up'],
]

// Calendar quarters, newest first.
function quarters(n = 8) {
  const t = today(); let y = Number(t.slice(0, 4)); let q = Math.floor((Number(t.slice(5, 7)) - 1) / 3) + 1
  const out = []
  for (let i = 0; i < n; i++) {
    const m1 = (q - 1) * 3 + 1; const m3 = m1 + 2; const last = new Date(Date.UTC(y, m3, 0)).getUTCDate()
    out.push({ label: `Q${q} ${y}`, start: `${y}-${String(m1).padStart(2, '0')}-01`, end: `${y}-${String(m3).padStart(2, '0')}-${last}` })
    q -= 1; if (q === 0) { q = 4; y -= 1 }
  }
  return out
}
const prevQuarter = (start) => { const qs = quarters(16); const i = qs.findIndex((q) => q.start === start); return qs[i + 1] || null }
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

async function buildMetrics(r, campaigns, people) {
  const camps = campaigns.filter((c) => c.account_id === r.account_id)
  const ids = camps.map((c) => c.id)
  const pq = prevQuarter(r.period_start)
  const [cur, prev, actions, profile] = await Promise.all([
    supabase.rpc('exec_summary', { d1: r.period_start, d2: r.period_end }).then(must),
    pq ? supabase.rpc('exec_summary', { d1: pq.start, d2: pq.end }).then(must) : Promise.resolve([]),
    ids.length ? supabase.from('action_items').select('title,owner_id,due_date,status,priority,campaign_id').in('campaign_id', ids).in('status', ['open', 'in_progress']).order('due_date').then(must) : Promise.resolve([]),
    supabase.from('client_profiles').select('*').eq('account_id', r.account_id).maybeSingle().then(must),
  ])
  return { campaigns: camps.map((c) => ({ id: c.id, name: c.name, lob: c.line_of_business })), cur: summarize(cur, ids), prev: pq ? { ...summarize(prev, ids), label: pq.label } : null, actions: actions.map((a) => ({ ...a, owner: people[a.owner_id]?.full_name || '' })), profile, built_at: new Date().toISOString() }
}

export default function Qbr() {
  const { me, access } = useAuth()
  const canEdit = access('qbr') === 'edit'
  const scope = useLoad(() => loadScope(), [])
  const accounts = useLoad(() => supabase.from('org_accounts').select('id,name').order('name').then(must), [])
  const { data, error, reload } = useLoad(() => supabase.from('qbr_reports').select('id,account_id,title,period_start,period_end,status,updated_at,finalized_at').order('period_start', { ascending: false }).then(must), [])
  const [open, setOpen] = useState(null); const [adding, setAdding] = useState(false); const [acct, setAcct] = useState('')
  const accById = byId(accounts.data)
  const myAccounts = (accounts.data || []).filter((a) => (scope.data?.campaigns || []).some((c) => c.account_id === a.id))
  const rows = (data || []).filter((r) => !acct || r.account_id === acct)
  return (
    <div>
      <div className="row between"><h1>QBR generator</h1>{canEdit && <button onClick={() => setAdding(true)}>New QBR</button>}</div>
      <p className="muted small">Pick a client and a quarter. The numbers come from OPS Nexus (attendance, performance, QA, ZTP, escalations, coaching, action items) and are compared with the quarter before. Add the story, finalise it to lock the numbers, then print or save it as a PDF for the review.</p>
      <div className="filters"><select value={acct} onChange={(e) => setAcct(e.target.value)}><option value="">All clients</option>{myAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
      <Err>{error || scope.error || accounts.error}</Err>
      {!rows.length ? <Empty>{data ? (canEdit ? 'No QBRs yet. Click New QBR to build one.' : 'No finalised QBRs for your clients yet.') : 'Loading…'}</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>QBR</th><th>Client</th><th>Period</th><th>Status</th><th>Updated</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="click" onClick={() => setOpen(r.id)}>
              <td><b>{r.title}</b></td><td>{accById[r.account_id]?.name}</td><td className="small">{r.period_start} to {r.period_end}</td>
              <td>{r.status === 'final' ? <Badge kind="approved">Final</Badge> : <Badge kind="submitted">Draft</Badge>}</td><td className="small">{fmtDateTime(r.updated_at)}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {adding && <NewQbr me={me} accounts={myAccounts} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); reload(); setOpen(id) }} />}
      {open && <QbrView id={open} me={me} canEdit={canEdit} scope={scope.data} accById={accById} onClose={() => { setOpen(null); reload() }} />}
    </div>
  )
}

function NewQbr({ me, accounts, onClose, onSaved }) {
  const qs = quarters()
  const [acc, setAcc] = useState(''); const [q, setQ] = useState(qs[0].start); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const save = async () => {
    setErr(''); setBusy(true)
    const quarter = qs.find((x) => x.start === q); const name = accounts.find((a) => a.id === acc)?.name
    try { const r = must(await supabase.from('qbr_reports').insert({ account_id: acc, title: `${name} · ${quarter.label} Quarterly Business Review`, period_start: quarter.start, period_end: quarter.end, created_by: me.id, updated_by: me.id }).select('id').single()); onSaved(r.id) }
    catch (e) { setErr(e.message); setBusy(false) }
  }
  return (
    <Modal title="New QBR" onClose={onClose}>
      <label>Client<select value={acc} onChange={(e) => setAcc(e.target.value)}><option value="">Choose…</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label>Quarter<select value={q} onChange={(e) => setQ(e.target.value)}>{qs.map((x) => <option key={x.start} value={x.start}>{x.label} ({x.start} to {x.end})</option>)}</select></label>
      <Err>{err}</Err>
      <button onClick={save} disabled={!acc || busy}>{busy ? 'Building…' : 'Build QBR'}</button>
    </Modal>
  )
}

function QbrView({ id, me, canEdit, scope, accById, onClose }) {
  const { data: r, error, reload } = useLoad(() => supabase.from('qbr_reports').select('*').eq('id', id).single().then(must), [id])
  const live = useLoad(async () => (r && r.status !== 'final' && scope ? buildMetrics(r, scope.allCampaigns || [], byId(scope.people)) : null), [r?.id, r?.status, r?.period_start, !!scope])
  const [f, setF] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  if (!r) return <Modal title="QBR" onClose={onClose}><Err>{error}</Err>{!error && <p className="muted">Loading…</p>}</Modal>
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
    if (!window.confirm('Finalise this QBR? The numbers are locked as they are now, and Campaign Managers can then see it.')) return
    await save({ status: 'final', snapshot: { ...m, built_at: new Date().toISOString() }, finalized_at: new Date().toISOString() })
  }
  const reopen = async () => { if (window.confirm('Reopen as a draft? The numbers will refresh from live data.')) await save({ status: 'draft', snapshot: null, finalized_at: null }) }
  const del = async () => { if (!window.confirm('Delete this QBR?')) return; try { must(await supabase.from('qbr_reports').delete().eq('id', r.id)); onClose() } catch (e) { setErr(e.message) } }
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
        <p className="muted small">Write the story here. It appears in the QBR below.</p>
        {NARRATIVE.map(([k, label, ph]) => <label key={k}>{label}<textarea rows={3} value={form[k]} onChange={(e) => setF({ ...form, [k]: e.target.value })} placeholder={ph} /></label>)}
      </div>}
      {!m?.cur ? <p className="muted">{live.error ? '' : r.status === 'final' ? 'This QBR has no saved numbers. Reopen it as a draft to rebuild them.' : 'Building the numbers…'}</p> : <QbrDocument r={{ ...r, ...form }} m={m} client={accById[r.account_id]?.name} people={byId(scope?.people)} />}
    </Modal>
  )
}

function Trend({ cur, prev, unit = '%', lowerBetter }) {
  if (cur == null || prev == null) return null
  const d = Math.round((cur - prev) * 10) / 10
  if (d === 0) return <span className="trend">no change</span>
  const good = lowerBetter ? d < 0 : d > 0
  return <span className={`trend ${good ? 'up' : 'down'}`}>{d > 0 ? '▲' : '▼'} {Math.abs(d)}{unit === '%' ? ' pts' : ''} vs last quarter</span>
}

function QbrDocument({ r, m, client, people }) {
  const t = m.cur.tot; const p = m.prev?.tot
  const Kpi = ({ label, v, rag, prev, sub, lowerBetter, unit }) => (
    <div className={`qbr-kpi rag-${rag || ''}`}><span>{label}</span><b>{unit === 'n' ? v : pct(v)}</b>{sub && <small>{sub}</small>}<Trend cur={v} prev={prev} unit={unit} lowerBetter={lowerBetter} /></div>
  )
  const prof = m.profile
  return (
    <div className="doc qbr">
      <header className="doc-head">
        <img src="/logo-full.png" alt="Trualliant" />
        <div><h2>Quarterly Business Review</h2><span className="muted">{client} · {longDate(r.period_start)} to {longDate(r.period_end)}</span></div>
      </header>
      {prof && <>
        <h4 className="doc-section">Engagement</h4>
        <div className="doc-grid">
          {prof.services && <div className="doc-field"><span>Services</span><b>{prof.services}</b></div>}
          {(prof.contract_start || prof.contract_end) && <div className="doc-field"><span>Contract</span><b>{longDate(prof.contract_start)} to {longDate(prof.contract_end) || 'ongoing'}</b></div>}
          {prof.sla_summary && <div className="doc-field wide"><span>SLAs</span><b className="pre">{prof.sla_summary}</b></div>}
        </div>
      </>}
      <h4 className="doc-section">Scorecard{m.prev ? ` (compared with ${m.prev.label})` : ''}</h4>
      <div className="qbr-kpis">
        <Kpi label="Agents" v={t.hc} unit="n" sub={`${m.cur.rows.length} campaign${m.cur.rows.length === 1 ? '' : 's'}`} prev={p?.hc} />
        <Kpi label="Attendance" v={t.att} rag={RAG.att(t.att)} prev={p?.att} sub={`${t.absent} absences · ${t.ncns} NCNS`} />
        <Kpi label="Performance vs target" v={t.perf} rag={RAG.perf(t.perf)} prev={p?.perf} />
        <Kpi label="Utilization" v={t.util} prev={p?.util} />
        <Kpi label="QA average" v={t.qa} rag={RAG.qa(t.qa)} prev={p?.qa} sub={`${t.audits} audits${t.qacrit ? ` · ${t.qacrit} critical` : ''}`} />
        <Kpi label="ZTP cases" v={t.ztp} unit="n" prev={p?.ztp} lowerBetter sub={`${t.ztpc} critical`} />
      </div>
      {m.cur.rows.length > 1 && <>
        <h4 className="doc-section">By campaign</h4>
        <table className="exec qbr-table">
          <thead><tr><th>Campaign</th><th>Agents</th><th>Attendance</th><th>Performance</th><th>QA</th><th>ZTP</th><th>Open escalations</th></tr></thead>
          <tbody>{m.cur.rows.map((x) => <tr key={x.campaign_id}><td>{m.campaigns.find((c) => c.id === x.campaign_id)?.name}</td><td>{x.headcount}</td>
            <td className={`rag-${RAG.att(x.att_pct)}`}>{pct(x.att_pct)}</td><td className={`rag-${RAG.perf(x.perf_pct)}`}>{pct(x.perf_pct)}</td>
            <td className={`rag-${RAG.qa(x.qa_avg)}`}>{pct(x.qa_avg)}</td><td>{x.ztp_count}</td><td>{x.esc_open}</td></tr>)}</tbody>
        </table>
      </>}
      {NARRATIVE.map(([k, label]) => r[k]?.trim() ? <section key={k}><h4>{label}</h4><p className="pre">{r[k]}</p></section> : null)}
      {m.actions?.length > 0 && <>
        <h4 className="doc-section">Open action items</h4>
        <table className="qbr-table"><thead><tr><th>Action</th><th>Owner</th><th>Due</th><th>Status</th></tr></thead>
          <tbody>{m.actions.map((a, i) => <tr key={i}><td>{a.title}</td><td>{a.owner || people[a.owner_id]?.full_name || '–'}</td><td>{a.due_date || '–'}</td><td>{a.status === 'in_progress' ? 'In progress' : 'Open'}</td></tr>)}</tbody></table>
      </>}
      <p className="muted small">Prepared by Trualliant Operations{m.built_at ? ` · data as of ${fmtDateTime(m.built_at)}` : ''}. Attendance excludes approved leave; performance is against the campaign's KPI targets.</p>
    </div>
  )
}
