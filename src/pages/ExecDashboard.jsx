import { useMemo, useState } from 'react'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId } from '../lib/scope'
import { today, addDays, pct } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { Err, Empty } from '../components/ui'

// Green / amber / red thresholds. Kept simple and visible so leaders know what the colors mean.
const RAG = {
  att: (v) => (v == null ? '' : v >= 95 ? 'g' : v >= 90 ? 'a' : 'r'),
  perf: (v) => (v == null ? '' : v >= 100 ? 'g' : v >= 90 ? 'a' : 'r'),
  qa: (v) => (v == null ? '' : v >= 95 ? 'g' : v >= 90 ? 'a' : 'r'),
}
const monthStart = () => today().slice(0, 8) + '01'

export default function ExecDashboard() {
  const [from, setFrom] = useState(monthStart()); const [to, setTo] = useState(today())
  const [acct, setAcct] = useState(''); const [sort, setSort] = useState('name')
  const scope = useLoad(() => loadScope(), [])
  const accounts = useLoad(() => supabase.from('org_accounts').select('id,name').order('name').then(must), [])
  const { data, error } = useLoad(() => supabase.rpc('exec_summary', { d1: from, d2: to }).then(must), [from, to])
  const camps = byId(scope.data?.allCampaigns); const accById = byId(accounts.data)
  const mine = new Set((scope.data?.campaigns || []).map((c) => c.id))
  const rows = useMemo(() => (data || [])
    .filter((r) => mine.has(r.campaign_id) && camps[r.campaign_id] && (!acct || camps[r.campaign_id].account_id === acct))
    .map((r) => {
      const worked = Number(r.att_days) - Number(r.att_leave)
      return { ...r, name: camps[r.campaign_id].name, client: accById[camps[r.campaign_id].account_id]?.name || '–',
        att_pct: worked > 0 ? (100 * Number(r.att_present)) / worked : null, perf_pct: r.perf_pct == null ? null : Number(r.perf_pct), qa_avg: r.qa_avg == null ? null : Number(r.qa_avg) }
    })
    .filter((r) => Number(r.headcount) > 0 || Number(r.att_days) > 0 || r.perf_pct != null || Number(r.qa_audits) > 0 || Number(r.esc_open) > 0)
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'risk' ? risk(b) - risk(a) : (a[sort] ?? 999) - (b[sort] ?? 999)),
  [data, scope.data, accounts.data, acct, sort])
  const tot = useMemo(() => {
    const s = (k) => rows.reduce((t, r) => t + Number(r[k] || 0), 0)
    const wavg = (k, w) => { const d = rows.filter((r) => r[k] != null); const ws = d.reduce((t, r) => t + Number(r[w] || 1), 0); return ws ? d.reduce((t, r) => t + r[k] * Number(r[w] || 1), 0) / ws : null }
    const worked = s('att_days') - s('att_leave')
    return { hc: s('headcount'), att: worked > 0 ? (100 * s('att_present')) / worked : null, perf: wavg('perf_pct', 'headcount'), qa: wavg('qa_avg', 'qa_audits'),
      audits: s('qa_audits'), ztp: s('ztp_count'), ztpc: s('ztp_critical'), esc: s('esc_open'), coach: s('coaching'), warn: s('warnings'), pip: s('pips'), ncns: s('att_ncns') }
  }, [rows])
  const quick = (days) => { setFrom(addDays(today(), -days + 1)); setTo(today()) }
  return (
    <div>
      <div className="row between"><h1>Executive dashboard</h1>
        <button className="secondary" onClick={() => downloadCsv(`exec-summary-${from}-to-${to}.csv`, rows.map((r) => ({ client: r.client, campaign: r.name, headcount: r.headcount, attendance_pct: r.att_pct?.toFixed(1), absences: r.att_absent, ncns: r.att_ncns, lates: r.att_late, performance_pct: r.perf_pct, utilization_pct: r.util_pct, qa_audits: r.qa_audits, qa_avg: r.qa_avg, qa_critical_fails: r.qa_crit, ztp: r.ztp_count, ztp_critical: r.ztp_critical, open_escalations: r.esc_open, coaching: r.coaching, warnings: r.warnings, pip: r.pips })))}>Export CSV</button></div>
      <div className="filters">
        <label className="inline">From<input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="inline">To<input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <button className="link" onClick={() => { setFrom(monthStart()); setTo(today()) }}>Month to date</button>
        <button className="link" onClick={() => quick(7)}>Last 7 days</button>
        <button className="link" onClick={() => quick(30)}>Last 30 days</button>
        <select value={acct} onChange={(e) => setAcct(e.target.value)}><option value="">All clients</option>{(accounts.data || []).filter((a) => (scope.data?.campaigns || []).some((c) => c.account_id === a.id)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <select value={sort} onChange={(e) => setSort(e.target.value)}><option value="name">Sort: campaign</option><option value="risk">Sort: most at risk</option><option value="perf_pct">Sort: lowest performance</option><option value="att_pct">Sort: lowest attendance</option><option value="qa_avg">Sort: lowest QA</option></select>
      </div>
      <Err>{error || scope.error}</Err>
      <div className="stats">
        <div className="stat"><span>Agents</span><b>{tot.hc}</b><small>{rows.length} campaigns</small></div>
        <div className={`stat rag-${RAG.att(tot.att)}`}><span>Attendance</span><b>{pct(tot.att)}</b><small>{tot.ncns} NCNS</small></div>
        <div className={`stat rag-${RAG.perf(tot.perf)}`}><span>Performance</span><b>{pct(tot.perf)}</b><small>vs KPI targets</small></div>
        <div className={`stat rag-${RAG.qa(tot.qa)}`}><span>QA average</span><b>{pct(tot.qa)}</b><small>{tot.audits} audits</small></div>
        <div className="stat"><span>ZTP</span><b>{tot.ztp}</b><small>{tot.ztpc} critical</small></div>
        <div className="stat"><span>Open escalations</span><b>{tot.esc}</b></div>
        <div className="stat"><span>Coaching</span><b>{tot.coach}</b><small>{tot.warn} warnings · {tot.pip} PIP</small></div>
      </div>
      {!rows.length ? <Empty>{data ? 'No campaign data for these dates yet.' : 'Loading…'}</Empty> : (
        <div className="table-wrap"><table className="exec">
          <thead><tr><th>Campaign</th><th>Agents</th><th>Attendance</th><th>Performance</th><th>Utilization</th><th>QA</th><th>ZTP</th><th>Escalations</th><th>Coaching</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.campaign_id}>
              <td><b>{r.name}</b><div className="muted small">{r.client}</div></td>
              <td>{r.headcount}</td>
              <td className={`rag-${RAG.att(r.att_pct)}`}>{pct(r.att_pct)}<div className="small muted">{Number(r.att_absent) + Number(r.att_ncns) ? `${r.att_absent} abs · ${r.att_ncns} NCNS` : ''}</div></td>
              <td className={`rag-${RAG.perf(r.perf_pct)}`}>{pct(r.perf_pct)}</td>
              <td>{pct(r.util_pct)}</td>
              <td className={`rag-${RAG.qa(r.qa_avg)}`}>{pct(r.qa_avg)}<div className="small muted">{Number(r.qa_audits) ? `${r.qa_audits} audits${Number(r.qa_crit) ? ` · ${r.qa_crit} critical` : ''}` : ''}</div></td>
              <td className={Number(r.ztp_critical) ? 'rag-r' : ''}>{r.ztp_count}{Number(r.ztp_critical) ? <div className="small">{r.ztp_critical} critical</div> : null}</td>
              <td className={Number(r.esc_open) ? 'rag-a' : ''}>{r.esc_open}</td>
              <td>{r.coaching}{Number(r.warnings) + Number(r.pips) ? <div className="small muted">{r.warnings} warn · {r.pips} PIP</div> : null}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <p className="muted small">Colors: green / amber / red. Attendance ≥95% / ≥90%; performance vs KPI targets ≥100% / ≥90%; QA ≥95% / ≥90%. Attendance excludes approved leave. Disputed ZTP cases and upheld QA disputes are not counted. Agents = current active headcount.</p>
    </div>
  )
}

function risk(r) {
  let s = 0
  if (r.att_pct != null && r.att_pct < 90) s += 2; else if (r.att_pct != null && r.att_pct < 95) s += 1
  if (r.perf_pct != null && r.perf_pct < 90) s += 2; else if (r.perf_pct != null && r.perf_pct < 100) s += 1
  if (r.qa_avg != null && r.qa_avg < 90) s += 2; else if (r.qa_avg != null && r.qa_avg < 95) s += 1
  return s + Number(r.ztp_critical) * 2 + Number(r.esc_open)
}
