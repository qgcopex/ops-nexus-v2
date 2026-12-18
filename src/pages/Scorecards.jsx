import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId } from '../lib/scope'
import { today, addDays, pct } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { CampaignSelect, Err, Empty, Badge, Modal } from '../components/ui'

// Monthly scorecard per agent, built from the other tools:
//   Performance = output vs daily targets, Quality = average QA score,
//   Attendance = days present vs scheduled working days, Errors = 100 minus a penalty per error.
// Overall = weighted average of the parts that have data (weights are set per campaign).
const DEFAULT_W = { productivity: 40, quality: 30, attendance: 20, errors: 10, error_penalty: 10 }
export const rating = (v) => v == null ? null : v >= 95 ? ['Exceeds', 'approved'] : v >= 85 ? ['Meets', 'low'] : v >= 75 ? ['Needs improvement', 'medium'] : ['Below expectations', 'critical']
const monthEnd = (m) => { const [y, mo] = m.split('-').map(Number); return addDays(mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`, -1) }

export default function Scorecards() {
  const { me, access } = useAuth()
  const own = access('scorecards') === 'own'; const canEdit = access('scorecards') === 'edit'
  const [month, setMonth] = useState(today().slice(0, 7))
  const [camp, setCamp] = useState(''); const [weightsOpen, setWeightsOpen] = useState(false)
  const from = `${month}-01`; const to = monthEnd(month)
  const scope = useLoad(() => loadScope(), [])
  const { data, error, reload } = useLoad(async () => {
    const f = (q) => own ? q.eq('employee_id', me.id) : q
    const [prod, qa, att, errs, w] = await Promise.all([
      f(supabase.from('productivity_daily').select('employee_id,campaign_id,metric_id,quantity,daily_target').gte('work_date', from).lte('work_date', to)).then(must),
      f(supabase.from('qa_audits').select('employee_id,campaign_id,score').gte('audit_date', from).lte('audit_date', to)).then(must),
      f(supabase.from('attendance_logs').select('employee_id,campaign_id,status').gte('work_date', from).lte('work_date', to)).then(must),
      f(supabase.from('error_logs').select('employee_id,campaign_id,status').gte('error_date', from).lte('error_date', to)).then(must),
      supabase.from('scorecard_weights').select('*').then(must),
    ])
    return { prod, qa, att, errs, weights: byId(w.map((x) => ({ ...x, id: x.campaign_id }))) }
  }, [month, own])
  const people = byId(scope.data?.allPeople); const camps = byId(scope.data?.allCampaigns)

  const rows = useMemo(() => {
    if (!data || !scope.data) return []
    const acc = {}
    // One row per person per campaign: a record counts for the campaign it happened in, so moves don't mix campaigns.
    const get = (r) => { const cid = r.campaign_id || people[r.employee_id]?.campaign_id || ''; return acc[`${r.employee_id}|${cid}`] ||= { id: r.employee_id, cid, prod: {}, qa: [], days: 0, present: 0, errors: 0 } }
    for (const r of data.prod) { if (!r.daily_target) continue; const m = get(r).prod[r.metric_id] ||= { q: 0, t: 0 }; m.q += Number(r.quantity); m.t += Number(r.daily_target) }
    for (const r of data.qa) if (r.score != null) get(r).qa.push(Number(r.score))
    for (const r of data.att) { const a = get(r); if (!['rest_day', 'on_leave'].includes(r.status)) a.days++; if (['present', 'late', 'undertime', 'half_day'].includes(r.status)) a.present++ }
    for (const r of data.errs) if (r.status !== 'disputed') get(r).errors++
    return Object.values(acc).map((a) => {
      const id = a.id; const p = people[id]; if (!p || (camp && a.cid !== camp)) return null
      const w = { ...DEFAULT_W, ...(data.weights[a.cid] || {}) }
      const ms = Object.values(a.prod)
      const parts = {
        productivity: ms.length ? ms.reduce((s, m) => s + (100 * m.q) / m.t, 0) / ms.length : null,
        quality: a.qa.length ? a.qa.reduce((s, x) => s + x, 0) / a.qa.length : null,
        attendance: a.days ? (100 * a.present) / a.days : null,
        errors: Math.max(0, 100 - a.errors * Number(w.error_penalty)),
      }
      let tw = 0, sum = 0
      for (const k of ['productivity', 'quality', 'attendance', 'errors']) if (parts[k] != null) { const c = Math.min(parts[k], 120); sum += c * Number(w[k]); tw += Number(w[k]) }
      return { id, key: `${id}|${a.cid}`, name: p.full_name, employee_id: p.employee_id, campaign: camps[a.cid]?.name, moved: a.cid !== p.campaign_id, ...parts, errorCount: a.errors, audits: a.qa.length, overall: tw ? sum / tw : null }
    }).filter(Boolean).sort((x, y) => (y.overall ?? -1) - (x.overall ?? -1))
  }, [data, scope.data, camp])

  const exportRows = () => downloadCsv(`scorecards-${month}.csv`, rows.map((r) => ({ employee_id: r.employee_id, name: r.name, campaign: r.campaign, productivity: r.productivity?.toFixed(1), quality: r.quality?.toFixed(1), audits: r.audits, attendance: r.attendance?.toFixed(1), errors: r.errorCount, overall: r.overall?.toFixed(1), rating: rating(r.overall)?.[0] })))

  return (
    <div>
      <div className="row between"><h1>{own ? 'My scorecard' : 'Scorecards'}</h1>{canEdit && <button className="secondary" onClick={() => setWeightsOpen(true)}>Weights</button>}</div>
      <div className="filters">
        <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        {!own && <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} />}
        {!own && <button className="secondary" onClick={exportRows} disabled={!rows.length}>Export CSV</button>}
      </div>
      <Err>{error || scope.error}</Err>
      {own ? (rows.length ? rows.map((r) => <div key={r.key}>{rows.length > 1 && <h3>{r.campaign}</h3>}<MyCard r={r} /></div>) : <Empty>No data for this month yet.</Empty>) : !rows.length ? <Empty>No data for this month yet.</Empty> : (
        <>
          <div className="stats">{['Exceeds', 'Meets', 'Needs improvement', 'Below expectations'].map((k) => <div key={k} className="stat"><span>{k}</span><b>{rows.filter((r) => rating(r.overall)?.[0] === k).length}</b></div>)}</div>
          <div className="table-wrap"><table>
            <thead><tr><th>#</th><th>Name</th><th>Performance</th><th>Quality</th><th>Attendance</th><th>ZTP</th><th>Overall</th><th>Rating</th></tr></thead>
            <tbody>{rows.map((r, i) => { const rt = rating(r.overall); return (
              <tr key={r.key}><td>{i + 1}</td><td>{r.name}{(!camp || r.moved) && <div className="muted small">{r.campaign}{r.moved ? ' (earlier campaign)' : ''}</div>}</td>
                <td>{pct(r.productivity)}</td><td>{pct(r.quality)}<div className="muted small">{r.audits} audits</div></td><td>{pct(r.attendance)}</td><td>{r.errorCount}</td>
                <td><strong>{pct(r.overall)}</strong></td><td>{rt && <Badge kind={rt[1]}>{rt[0]}</Badge>}</td></tr>
            ) })}</tbody>
          </table></div>
        </>
      )}
      <p className="muted small">Performance: output vs daily targets. Quality: average QA score. Attendance: days present vs scheduled working days (approved leave excluded). ZTP: 100 minus a set number of points per ZTP case (10 by default; disputed cases don't count). Ratings: Exceeds 95%+, Meets 85%+, Needs improvement 75%+.</p>
      {weightsOpen && <Weights campaigns={scope.data?.campaigns || []} weights={data?.weights || {}} onClose={() => { setWeightsOpen(false); reload() }} />}
    </div>
  )
}

function MyCard({ r }) {
  const rt = rating(r.overall)
  return (
    <div>
      <div className="stats">
        <div className="stat"><span>Overall</span><b>{pct(r.overall)}</b>{rt && <small><Badge kind={rt[1]}>{rt[0]}</Badge></small>}</div>
        <div className="stat"><span>Performance</span><b>{pct(r.productivity)}</b><small>vs daily targets</small></div>
        <div className="stat"><span>Quality</span><b>{pct(r.quality)}</b><small>{r.audits} audits</small></div>
        <div className="stat"><span>Attendance</span><b>{pct(r.attendance)}</b></div>
        <div className="stat"><span>ZTP</span><b>{r.errorCount}</b></div>
      </div>
    </div>
  )
}

function Weights({ campaigns, weights, onClose }) {
  const [camp, setCamp] = useState(campaigns[0]?.id || '')
  const cur = { ...DEFAULT_W, ...(weights[camp] || {}) }
  const [w, setW] = useState(cur); const [err, setErr] = useState(''); const [msg, setMsg] = useState('')
  const total = ['productivity', 'quality', 'attendance', 'errors'].reduce((s, k) => s + Number(w[k] || 0), 0)
  const save = async () => {
    setErr(''); setMsg('')
    try { must(await supabase.from('scorecard_weights').upsert({ campaign_id: camp, productivity: Number(w.productivity), quality: Number(w.quality), attendance: Number(w.attendance), errors: Number(w.errors), error_penalty: Number(w.error_penalty), updated_at: new Date().toISOString() })); setMsg('Saved.') } catch (e) { setErr(e.message) }
  }
  return (
    <Modal title="Scorecard weights" onClose={onClose}>
      <CampaignSelect campaigns={campaigns} value={camp} onChange={(v) => { setCamp(v); setW({ ...DEFAULT_W, ...(weights[v] || {}) }); setMsg('') }} all={false} />
      <div className="form2">
        {['productivity', 'quality', 'attendance', 'errors'].map((k) => <label key={k}>{k === 'errors' ? 'ZTP' : k === 'productivity' ? 'Performance' : k[0].toUpperCase() + k.slice(1)} weight %<input type="number" min="0" value={w[k]} onChange={(e) => setW({ ...w, [k]: e.target.value })} /></label>)}
        <label>Points off per ZTP case<input type="number" min="0" value={w.error_penalty} onChange={(e) => setW({ ...w, error_penalty: e.target.value })} /></label>
      </div>
      <p className={total === 100 ? 'ok' : 'error'}>Total {total}%{total !== 100 && ' (should add up to 100)'}</p>
      <Err>{err}</Err>{msg && <p className="ok">{msg}</p>}
      <button onClick={save} disabled={!camp || total !== 100}>Save</button>
    </Modal>
  )
}
