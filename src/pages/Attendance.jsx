import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, ACTIVE } from '../lib/scope'
import { today, addDays, dayLabel, fmtTime } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { CampaignSelect, Err, Empty, Badge } from '../components/ui'

export const ATT = { present: 'Present', late: 'Late', undertime: 'Undertime', half_day: 'Half day', absent: 'Absent', ncns: 'No call no show', on_leave: 'On leave', rest_day: 'Rest day' }
const shiftHours = (s) => {
  if (!s || s.is_rest_day) return null
  const [h1, m1] = s.start_time.split(':').map(Number); const [h2, m2] = s.end_time.split(':').map(Number)
  let mins = h2 * 60 + m2 - (h1 * 60 + m1); if (mins <= 0) mins += 1440
  return Math.max(0, (mins - (s.break_minutes || 0)) / 60)
}

export default function Attendance() {
  const { access } = useAuth()
  const [tab, setTab] = useState(access('attendance') === 'own' ? 'summary' : 'daily')
  return (
    <div>
      <div className="row between"><h1>{access('attendance') === 'own' ? 'My attendance' : 'Attendance'}</h1>
        {access('attendance') !== 'own' && <div className="row"><button className={tab === 'daily' ? '' : 'secondary'} onClick={() => setTab('daily')}>Daily log</button><button className={tab === 'summary' ? '' : 'secondary'} onClick={() => setTab('summary')}>Summary</button></div>}
      </div>
      {tab === 'daily' ? <Daily /> : <Summary />}
    </div>
  )
}

function Daily() {
  const { me, access } = useAuth()
  const canEdit = access('attendance') === 'edit'
  const [date, setDate] = useState(addDays(today(), -1))
  const [camp, setCamp] = useState('')
  const [drafts, setDrafts] = useState({})
  const [err, setErr] = useState(''); const [saved, setSaved] = useState('')
  const scope = useLoad(() => loadScope(), [])
  const { data, error, reload } = useLoad(async () => {
    const [shifts, logs] = await Promise.all([
      supabase.from('shifts').select('*').eq('work_date', date).then(must),
      supabase.from('attendance_logs').select('*').eq('work_date', date).then(must),
    ])
    setDrafts({})
    return { shifts: Object.fromEntries(shifts.map((s) => [s.employee_id, s])), logs: Object.fromEntries(logs.map((l) => [l.employee_id, l])) }
  }, [date])
  const people = useMemo(() => (scope.data?.people || []).filter((p) => p.role === 'agent' && ACTIVE.includes(p.status) && (!camp || p.campaign_id === camp)), [scope.data, camp])
  const row = (p) => drafts[p.id] || data?.logs[p.id] || null
  const edit = (p, k, v) => {
    const base = row(p) || { status: 'present', minutes_late: 0, minutes_undertime: 0, paid_hours: shiftHours(data?.shifts[p.id]), productive_hours: null, reason: '' }
    setDrafts({ ...drafts, [p.id]: { ...base, [k]: v } })
  }
  const fillScheduled = () => {
    const next = { ...drafts }
    for (const p of people) {
      if (row(p)) continue
      const s = data?.shifts[p.id]
      if (!s) continue
      next[p.id] = s.is_rest_day ? { status: 'rest_day', minutes_late: 0, minutes_undertime: 0, paid_hours: 0 } : { status: 'present', minutes_late: 0, minutes_undertime: 0, paid_hours: shiftHours(s), productive_hours: null }
    }
    setDrafts(next)
  }
  const save = async () => {
    setErr(''); setSaved('')
    try {
      const rows = Object.entries(drafts).map(([employee_id, d]) => ({
        employee_id, work_date: date, status: d.status, minutes_late: Number(d.minutes_late) || 0, minutes_undertime: Number(d.minutes_undertime) || 0,
        paid_hours: d.paid_hours === '' || d.paid_hours == null ? null : Number(d.paid_hours),
        productive_hours: d.productive_hours === '' || d.productive_hours == null ? null : Number(d.productive_hours),
        reason: d.reason || null, logged_by: me.id,
      }))
      if (!rows.length) return
      must(await supabase.from('attendance_logs').upsert(rows, { onConflict: 'employee_id,work_date' }))
      setSaved(`Saved ${rows.length} records.`); reload()
    } catch (e) { setErr(e.message) }
  }
  const dirty = Object.keys(drafts).length
  return (
    <div>
      <div className="filters">
        <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} />
        {canEdit && <><button className="secondary" onClick={fillScheduled}>Fill from schedule</button><button onClick={save} disabled={!dirty}>Save {dirty || ''} changes</button></>}
      </div>
      {canEdit && <p className="muted small">"Fill from schedule" marks everyone scheduled as present (or rest day) with their shift hours. Then change only the exceptions and save. Productive hours feed the utilization numbers.</p>}
      <Err>{error || scope.error || err}</Err>{saved && <p className="ok">{saved}</p>}
      {!people.length ? <Empty>No people to show.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Name</th><th>Shift</th><th>Status</th><th>Mins late</th><th>Mins undertime</th><th>Paid hrs</th><th>Productive hrs</th><th>Reason</th></tr></thead>
          <tbody>{people.map((p) => { const r = row(p); const s = data?.shifts[p.id]; const dis = !canEdit; return (
            <tr key={p.id} className={drafts[p.id] ? 'dirty' : ''}>
              <td>{p.full_name}</td>
              <td className="small">{s ? (s.is_rest_day ? 'RD' : `${fmtTime(s.start_time)}–${fmtTime(s.end_time)}`) : <span className="muted">none</span>}</td>
              <td><select disabled={dis} value={r?.status || ''} onChange={(e) => edit(p, 'status', e.target.value)}><option value="" disabled>–</option>{Object.entries(ATT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
              <td><input disabled={dis} className="num" type="number" min="0" value={r?.minutes_late ?? ''} onChange={(e) => edit(p, 'minutes_late', e.target.value)} /></td>
              <td><input disabled={dis} className="num" type="number" min="0" value={r?.minutes_undertime ?? ''} onChange={(e) => edit(p, 'minutes_undertime', e.target.value)} /></td>
              <td><input disabled={dis} className="num" type="number" min="0" step="0.25" value={r?.paid_hours ?? ''} onChange={(e) => edit(p, 'paid_hours', e.target.value)} /></td>
              <td><input disabled={dis} className="num" type="number" min="0" step="0.25" value={r?.productive_hours ?? ''} onChange={(e) => edit(p, 'productive_hours', e.target.value)} /></td>
              <td><input disabled={dis} value={r?.reason || ''} onChange={(e) => edit(p, 'reason', e.target.value)} /></td>
            </tr>
          ) })}</tbody>
        </table></div>
      )}
    </div>
  )
}

function Summary() {
  const { me, access } = useAuth()
  const own = access('attendance') === 'own'
  const [from, setFrom] = useState(today().slice(0, 8) + '01')
  const [to, setTo] = useState(today())
  const [camp, setCamp] = useState('')
  const scope = useLoad(() => loadScope(), [])
  const { data: logs, error } = useLoad(async () => {
    let q = supabase.from('attendance_logs').select('*').gte('work_date', from).lte('work_date', to).order('work_date', { ascending: false })
    if (own) q = q.eq('employee_id', me.id)
    return q.then(must)
  }, [from, to, own])
  const peopleById = Object.fromEntries((scope.data?.people || []).map((p) => [p.id, p]))
  const rows = useMemo(() => {
    const agg = {}
    for (const l of logs || []) {
      const p = peopleById[l.employee_id]; if (!p || (camp && p.campaign_id !== camp)) continue
      const a = agg[l.employee_id] ||= { name: p.full_name, employee_id: p.employee_id, days: 0, present: 0, late: 0, absent: 0, ncns: 0, leave: 0, mins_late: 0, mins_ut: 0 }
      if (l.status !== 'rest_day') a.days++
      if (['present', 'late', 'undertime', 'half_day'].includes(l.status)) a.present++
      if (l.status === 'late' || l.minutes_late > 0) a.late++
      if (l.status === 'absent') a.absent++
      if (l.status === 'ncns') a.ncns++
      if (l.status === 'on_leave') a.leave++
      a.mins_late += l.minutes_late; a.mins_ut += l.minutes_undertime
    }
    return Object.values(agg).sort((a, b) => b.absent + b.ncns - (a.absent + a.ncns) || b.late - a.late)
  }, [logs, scope.data, camp])
  return (
    <div>
      <div className="filters">
        <label className="inline">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="inline">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {!own && <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} />}
        {!own && <button className="secondary" onClick={() => downloadCsv('attendance-summary.csv', rows)}>Export CSV</button>}
      </div>
      <Err>{error}</Err>
      {!rows.length ? <Empty>No attendance logged for these dates.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Name</th><th>Work days</th><th>Present</th><th>Lates</th><th>Absent</th><th>NCNS</th><th>Leave</th><th>Mins late</th><th>Mins undertime</th><th>Attendance %</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.employee_id}><td>{r.name}</td><td>{r.days}</td><td>{r.present}</td><td>{r.late}</td><td>{r.absent}</td><td>{r.ncns}</td><td>{r.leave}</td><td>{r.mins_late}</td><td>{r.mins_ut}</td><td>{r.days ? Math.round((100 * r.present) / (r.days - r.leave || 1)) + '%' : '–'}</td></tr>)}</tbody>
        </table></div>
      )}
      {own && logs?.length > 0 && (
        <><h3>Daily detail</h3><table><thead><tr><th>Date</th><th>Status</th><th>Mins late</th><th>Reason</th></tr></thead>
          <tbody>{logs.map((l) => <tr key={l.id}><td>{dayLabel(l.work_date)}</td><td><Badge kind={l.status}>{ATT[l.status]}</Badge></td><td>{l.minutes_late || ''}</td><td>{l.reason}</td></tr>)}</tbody></table></>
      )}
    </div>
  )
}
