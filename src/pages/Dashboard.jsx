import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId, ACTIVE } from '../lib/scope'
import { today, weekStart, pct } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { CampaignSelect, Err, Empty } from '../components/ui'

// % of target is total output / (daily target x days with output), per item.
// Utilization is productive hours / paid hours from the attendance log.
const Bar = ({ v }) => v == null ? <span className="muted">–</span> : (
  <span className="bar"><span className={v >= 100 ? 'fill good' : v >= 85 ? 'fill warn' : 'fill bad'} style={{ width: `${Math.min(v, 120) / 1.2}%` }} /><b>{pct(v)}</b></span>
)

export default function Dashboard() {
  const { me, access } = useAuth()
  const own = access('dashboard') === 'own'
  const [from, setFrom] = useState(weekStart(today()))
  const [to, setTo] = useState(today())
  const [camp, setCamp] = useState('')
  const scope = useLoad(() => loadScope(), [])
  const { data, error } = useLoad(async () => {
    let p = supabase.from('productivity_daily').select('work_date,campaign_id,employee_id,metric_id,metric,quantity,daily_target').gte('work_date', from).lte('work_date', to)
    let a = supabase.from('attendance_logs').select('employee_id,campaign_id,status,paid_hours,productive_hours,minutes_late').gte('work_date', from).lte('work_date', to)
    if (own) { p = p.eq('employee_id', me.id); a = a.eq('employee_id', me.id) }
    const [prod, att] = await Promise.all([p.then(must), a.then(must)])
    return { prod, att }
  }, [from, to, own])

  const people = byId(scope.data?.allPeople); const camps = byId(scope.data?.allCampaigns)
  // A record counts for the campaign it happened in (people who moved keep their history with the old campaign).
  const recCamp = (r) => r.campaign_id || people[r.employee_id]?.campaign_id
  const inCamp = (r) => !camp || recCamp(r) === camp

  const view = useMemo(() => {
    if (!data) return null
    const metrics = {}; const agents = {}; const byCamp = {}
    for (const r of data.prod) {
      if (!inCamp(r)) continue
      const a = agents[`${r.employee_id}|${recCamp(r)}`] ||= { prod: {}, paid: 0, productive: 0, days: 0, present: 0, lates: 0 }
      const m = a.prod[r.metric_id] ||= { qty: 0, target: 0 }
      m.qty += Number(r.quantity); if (r.daily_target) m.target += Number(r.daily_target)
      metrics[r.metric_id] = { label: r.metric, campaign_id: r.campaign_id }
      const c = byCamp[r.campaign_id] ||= { qty: 0, target: 0, paid: 0, productive: 0, days: 0, present: 0 }
      c.qty += Number(r.quantity); if (r.daily_target) c.target += Number(r.daily_target)
    }
    for (const l of data.att) {
      if (!inCamp(l)) continue
      const a = agents[`${l.employee_id}|${recCamp(l)}`] ||= { prod: {}, paid: 0, productive: 0, days: 0, present: 0, lates: 0 }
      a.paid += Number(l.paid_hours || 0); a.productive += Number(l.productive_hours || 0)
      if (!['rest_day', 'on_leave'].includes(l.status)) a.days++
      if (['present', 'late', 'undertime', 'half_day'].includes(l.status)) a.present++
      if (l.minutes_late > 0 || l.status === 'late') a.lates++
      const cid = recCamp(l)
      if (cid) { const c = byCamp[cid] ||= { qty: 0, target: 0, paid: 0, productive: 0, days: 0, present: 0 }; c.paid += Number(l.paid_hours || 0); c.productive += Number(l.productive_hours || 0); if (!['rest_day', 'on_leave'].includes(l.status)) c.days++; if (['present', 'late', 'undertime', 'half_day'].includes(l.status)) c.present++ }
    }
    const agentRows = Object.entries(agents).map(([key, a]) => {
      const [id, cid] = key.split('|')
      const ms = Object.values(a.prod).filter((m) => m.target > 0)
      return { id, key, name: people[id]?.full_name || '(not in your scope)', campaign: camps[cid]?.name, moved: cid && people[id] && people[id].campaign_id !== cid, prod: a.prod,
        toTarget: ms.length ? ms.reduce((s, m) => s + (100 * m.qty) / m.target, 0) / ms.length : null,
        util: a.paid > 0 ? (100 * a.productive) / a.paid : null, att: a.days ? (100 * a.present) / a.days : null, lates: a.lates }
    }).sort((x, y) => (y.toTarget ?? -1) - (x.toTarget ?? -1))
    const tot = Object.values(byCamp).reduce((s, c) => ({ qty: s.qty + c.qty, target: s.target + c.target, paid: s.paid + c.paid, productive: s.productive + c.productive, days: s.days + c.days, present: s.present + c.present }), { qty: 0, target: 0, paid: 0, productive: 0, days: 0, present: 0 })
    const withTarget = agentRows.filter((r) => r.toTarget != null)
    return { metrics, agentRows, byCamp, tot,
      avgTarget: withTarget.length ? withTarget.reduce((s, r) => s + r.toTarget, 0) / withTarget.length : null,
      atTarget: withTarget.filter((r) => r.toTarget >= 100).length, withTarget: withTarget.length }
  }, [data, scope.data, camp])

  const headcount = (scope.data?.people || []).filter((p) => p.role === 'agent' && ACTIVE.includes(p.status) && (!camp || p.campaign_id === camp)).length
  const metricCols = Object.entries(view?.metrics || {}).filter(([, m]) => !camp || m.campaign_id === camp)

  return (
    <div>
      <h1>{own ? 'My performance' : 'Performance dashboard'}</h1>
      <div className="filters">
        <label className="inline">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="inline">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {!own && <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} />}
        {!own && view && <button className="secondary" onClick={() => downloadCsv('performance.csv', view.agentRows.map((r) => ({ name: r.name, campaign: r.campaign, pct_to_target: r.toTarget?.toFixed(1), utilization_pct: r.util?.toFixed(1), attendance_pct: r.att?.toFixed(1), lates: r.lates, ...Object.fromEntries(metricCols.map(([id, m]) => [m.label, r.prod[id]?.qty ?? ''])) })))}>Export CSV</button>}
      </div>
      <Err>{error || scope.error}</Err>
      {view && (
        <div className="stats">
          {!own && <div className="stat"><span>Active agents</span><b>{headcount}</b></div>}
          <div className="stat"><span>{own ? 'My % to target' : 'Avg % to target'}</span><b>{pct(view.avgTarget)}</b>{!own && <small>{view.atTarget} of {view.withTarget} at target</small>}</div>
          <div className="stat"><span>Utilization</span><b>{pct(view.tot.paid ? (100 * view.tot.productive) / view.tot.paid : (own ? view.agentRows[0]?.util : null))}</b><small>productive ÷ paid hours</small></div>
          <div className="stat"><span>Attendance</span><b>{pct(view.tot.days ? (100 * view.tot.present) / view.tot.days : (own ? view.agentRows[0]?.att : null))}</b></div>
        </div>
      )}
      {!own && view && Object.keys(view.byCamp).length > 1 && !camp && (
        <><h3>By campaign</h3><div className="table-wrap"><table>
          <thead><tr><th>Campaign</th><th>Output vs target</th><th>Utilization</th><th>Attendance</th></tr></thead>
          <tbody>{Object.entries(view.byCamp).map(([cid, c]) => <tr key={cid}><td>{camps[cid]?.name}</td><td><Bar v={c.target ? (100 * c.qty) / c.target : null} /></td><td><Bar v={c.paid ? (100 * c.productive) / c.paid : null} /></td><td>{pct(c.days ? (100 * c.present) / c.days : null)}</td></tr>)}</tbody>
        </table></div></>
      )}
      {view && (!view.agentRows.length ? <Empty>No production or attendance logged for these dates.</Empty> : (
        <><h3>{own ? 'Detail' : 'By agent'}</h3><div className="table-wrap"><table>
          <thead><tr><th>Name</th>{metricCols.map(([id, m]) => <th key={id}>{m.label}</th>)}<th>% to target</th><th>Utilization</th><th>Attendance</th><th>Lates</th></tr></thead>
          <tbody>{view.agentRows.map((r) => (
            <tr key={r.key}><td>{r.name}{((!camp && !own) || r.moved) && <div className="muted small">{r.campaign}{r.moved ? ' (earlier campaign)' : ''}</div>}</td>
              {metricCols.map(([id]) => <td key={id}>{r.prod[id] ? <>{r.prod[id].qty}{r.prod[id].target ? <span className="muted small"> / {r.prod[id].target}</span> : null}</> : ''}</td>)}
              <td><Bar v={r.toTarget} /></td><td><Bar v={r.util} /></td><td>{pct(r.att)}</td><td>{r.lates || ''}</td></tr>
          ))}</tbody>
        </table></div></>
      ))}
    </div>
  )
}
