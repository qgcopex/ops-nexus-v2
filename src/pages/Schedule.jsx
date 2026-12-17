import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, ACTIVE } from '../lib/scope'
import { today, addDays, weekStart, dayLabel, fmtTime, roleText } from '../lib/format'
import { CampaignSelect, Err, Empty, Modal } from '../components/ui'

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const cellText = (s) => !s ? '' : s.is_rest_day ? 'RD' : `${fmtTime(s.start_time)}–${fmtTime(s.end_time)}`

export default function Schedule() {
  const { me, access } = useAuth()
  const canEdit = access('schedule') === 'edit'
  const own = access('schedule') === 'own'
  const [start, setStart] = useState(weekStart(today()))
  const days = [...Array(7)].map((_, i) => addDays(start, i))
  const [camp, setCamp] = useState(''); const [mgr, setMgr] = useState(''); const [role, setRole] = useState(''); const [q, setQ] = useState('')
  const [selected, setSelected] = useState([])
  const [cell, setCell] = useState(null)
  const [bulk, setBulk] = useState(false)
  const [err, setErr] = useState('')

  const scope = useLoad(() => loadScope(), [])
  const { data: shifts, error, reload } = useLoad(async () =>
    supabase.from('shifts').select('*').gte('work_date', days[0]).lte('work_date', days[6]).then(must), [start])

  // Campaigns a person belongs to: their home campaign, plus campaigns they manage.
  const campsOf = useMemo(() => {
    const m = {}
    for (const p of scope.data?.people || []) m[p.id] = new Set(p.campaign_id ? [p.campaign_id] : [])
    for (const l of scope.data?.staff || []) (m[l.employee_id] ||= new Set()).add(l.campaign_id)
    return m
  }, [scope.data])
  const managers = useMemo(() => (scope.data?.people || []).filter((p) => ['campaign_manager', 'ops_manager'].includes(p.role) && ACTIVE.includes(p.status)), [scope.data])
  const people = useMemo(() => {
    if (own) return [me]
    const mgrCamps = mgr ? campsOf[mgr] || new Set() : null
    return (scope.data?.people || []).filter((p) => p.role !== 'admin' && ACTIVE.includes(p.status)
      && (!role || p.role === role)
      && (!camp || campsOf[p.id]?.has(camp))
      && (!mgrCamps || p.id === mgr || [...(campsOf[p.id] || [])].some((c) => mgrCamps.has(c)))
      && (!q || p.full_name.toLowerCase().includes(q.toLowerCase()) || p.employee_id.toLowerCase().includes(q.toLowerCase())))
  }, [scope.data, camp, mgr, role, q, own, me, campsOf])
  const map = useMemo(() => Object.fromEntries((shifts || []).map((s) => [`${s.employee_id}|${s.work_date}`, s])), [shifts])

  const copyLastWeek = async () => {
    setErr('')
    try {
      const prev = must(await supabase.from('shifts').select('employee_id,work_date,is_rest_day,start_time,end_time,break_minutes,notes').gte('work_date', addDays(start, -7)).lte('work_date', addDays(start, -1)).in('employee_id', people.map((p) => p.id)))
      if (!prev.length) throw new Error('Last week has no shifts for these people.')
      must(await supabase.from('shifts').upsert(prev.map((s) => ({ ...s, work_date: addDays(s.work_date, 7), created_by: me.id })), { onConflict: 'employee_id,work_date' }))
      reload()
    } catch (e) { setErr(e.message) }
  }

  return (
    <div>
      <div className="row between"><h1>{own ? 'My schedule' : 'Scheduling'}</h1>
        <div className="row">
          <button className="secondary" onClick={() => setStart(addDays(start, -7))}>◀</button>
          <input type="date" value={start} onChange={(e) => e.target.value && setStart(weekStart(e.target.value))} />
          <button className="secondary" onClick={() => setStart(addDays(start, 7))}>▶</button>
        </div>
      </div>
      <Err>{error || scope.error || err}</Err>
      {!own && <div className="filters">
        <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={(v) => { setCamp(v); setSelected([]) }} />
        <select value={mgr} onChange={(e) => { setMgr(e.target.value); setSelected([]) }}><option value="">All managers</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}</select>
        <select value={role} onChange={(e) => { setRole(e.target.value); setSelected([]) }}><option value="">All roles</option><option value="agent">Agents</option><option value="campaign_manager">Campaign Managers</option><option value="ops_manager">Operations Managers</option><option value="support">Support</option><option value="executive">Executives</option></select>
        <input placeholder="Search name or ID" value={q} onChange={(e) => setQ(e.target.value)} />
        {canEdit && <><button onClick={() => setBulk(true)} disabled={!selected.length}>Plot schedule{selected.length ? ` (${selected.filter((id) => people.some((p) => p.id === id)).length})` : ''}</button>
          <button className="secondary" onClick={copyLastWeek} disabled={!people.length}>Copy last week</button></>}
      </div>}
      {canEdit && <p className="muted small">Tick names (or the box at the top for everyone shown), then Plot schedule to set many people and days at once. Click a single cell to change one day.</p>}
      {!people.length ? <Empty>{scope.data && !own ? 'No one matches these filters. Agents show under a campaign once their Campaign is set (Roster or the People import); managers show under the campaigns they are assigned to.' : 'No people to show.'}</Empty> : (
        <div className="table-wrap"><table className="sched">
          <thead><tr>
            {canEdit && <th><input type="checkbox" checked={selected.length === people.length} onChange={(e) => setSelected(e.target.checked ? people.map((p) => p.id) : [])} /></th>}
            <th>Name</th>{days.map((d) => <th key={d}>{dayLabel(d)}</th>)}</tr></thead>
          <tbody>{people.map((p) => (
            <tr key={p.id}>
              {canEdit && <td><input type="checkbox" checked={selected.includes(p.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id))} /></td>}
              <td>{p.full_name}{!own && p.role !== 'agent' && <div className="muted small">{roleText(p)}</div>}</td>
              {days.map((d) => { const s = map[`${p.id}|${d}`]; return (
                <td key={d} className={`${s?.is_rest_day ? 'rd' : ''} ${canEdit ? 'click' : ''}`} onClick={() => canEdit && setCell({ person: p, date: d, shift: s })}>{cellText(s) || (canEdit ? <span className="muted">+</span> : '')}</td>
              ) })}
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {cell && <DayEdit cell={cell} me={me} onClose={() => setCell(null)} onSaved={() => { setCell(null); reload() }} />}
      {bulk && <WeekPattern ids={selected.filter((id) => people.some((p) => p.id === id))} days={days} me={me} onClose={() => setBulk(false)} onSaved={() => { setBulk(false); reload() }} />}
    </div>
  )
}

function DayEdit({ cell, me, onClose, onSaved }) {
  const s = cell.shift || {}
  const [rd, setRd] = useState(!!s.is_rest_day)
  const [st, setSt] = useState(s.start_time?.slice(0, 5) || '22:00')
  const [en, setEn] = useState(s.end_time?.slice(0, 5) || '07:00')
  const [notes, setNotes] = useState(s.notes || '')
  const [err, setErr] = useState('')
  const save = async () => {
    try {
      must(await supabase.from('shifts').upsert({ employee_id: cell.person.id, work_date: cell.date, is_rest_day: rd, start_time: rd ? null : st, end_time: rd ? null : en, notes: notes || null, created_by: me.id }, { onConflict: 'employee_id,work_date' }))
      onSaved()
    } catch (e) { setErr(e.message) }
  }
  const clear = async () => { try { must(await supabase.from('shifts').delete().eq('id', s.id)); onSaved() } catch (e) { setErr(e.message) } }
  return (
    <Modal title={`${cell.person.full_name} · ${dayLabel(cell.date)}`} onClose={onClose}>
      <label className="check"><input type="checkbox" checked={rd} onChange={(e) => setRd(e.target.checked)} /> Rest day</label>
      {!rd && <div className="form2"><label>Start<input type="time" value={st} onChange={(e) => setSt(e.target.value)} /></label><label>End<input type="time" value={en} onChange={(e) => setEn(e.target.value)} /></label></div>}
      <label>Notes<input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      <Err>{err}</Err>
      <div className="row"><button onClick={save}>Save</button>{s.id && <button className="secondary" onClick={clear}>Clear day</button>}</div>
    </Modal>
  )
}

function WeekPattern({ ids, days, me, onClose, onSaved }) {
  const [st, setSt] = useState('22:00'); const [en, setEn] = useState('07:00'); const [brk, setBrk] = useState(60)
  const [work, setWork] = useState([0, 1, 2, 3, 4])           // Mon–Fri ticked by default
  const [restOthers, setRestOthers] = useState(true)
  const [weeks, setWeeks] = useState(1)
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const lastDay = addDays(days[0], weeks * 7 - 1)
  const save = async () => {
    setBusy(true); setErr('')
    try {
      const rows = []
      for (let w = 0; w < weeks; w++) for (let i = 0; i < 7; i++) {
        const d = addDays(days[0], w * 7 + i)
        for (const id of ids) {
          if (work.includes(i)) rows.push({ employee_id: id, work_date: d, is_rest_day: false, start_time: st, end_time: en, break_minutes: Number(brk) || 0, created_by: me.id })
          else if (restOthers) rows.push({ employee_id: id, work_date: d, is_rest_day: true, start_time: null, end_time: null, created_by: me.id })
        }
      }
      for (let i = 0; i < rows.length; i += 500) must(await supabase.from('shifts').upsert(rows.slice(i, i + 500), { onConflict: 'employee_id,work_date' }))
      onSaved()
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  return (
    <Modal title={`Plot schedule for ${ids.length} ${ids.length === 1 ? 'person' : 'people'}`} onClose={onClose}>
      <div className="form2">
        <label>Start<input type="time" value={st} onChange={(e) => setSt(e.target.value)} /></label>
        <label>End<input type="time" value={en} onChange={(e) => setEn(e.target.value)} /></label>
        <label>Break (minutes)<input type="number" min="0" value={brk} onChange={(e) => setBrk(e.target.value)} /></label>
        <label>Apply for<select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>{[1, 2, 3, 4, 6, 8].map((n) => <option key={n} value={n}>{n === 1 ? 'This week only' : `${n} weeks`}</option>)}</select></label>
      </div>
      <p><b>Working days</b> <button type="button" className="link small" onClick={() => setWork([0, 1, 2, 3, 4, 5, 6])}>All</button> <button type="button" className="link small" onClick={() => setWork([0, 1, 2, 3, 4])}>Mon–Fri</button> <button type="button" className="link small" onClick={() => setWork([])}>None</button></p>
      <div className="row">{DOW.map((d, i) => <label key={d} className="check"><input type="checkbox" checked={work.includes(i)} onChange={(e) => setWork(e.target.checked ? [...work, i] : work.filter((x) => x !== i))} /> {d}</label>)}</div>
      <label className="check"><input type="checkbox" checked={restOthers} onChange={(e) => setRestOthers(e.target.checked)} /> Mark the unticked days as rest days</label>
      <p className="muted small">Covers {dayLabel(days[0])} to {dayLabel(lastDay)}. Ticked days get {fmtTime(st)}–{fmtTime(en)}{restOthers ? ', unticked days become rest days' : ', unticked days are left as they are'}. Existing shifts on those days are replaced.</p>
      <Err>{err}</Err>
      <button onClick={save} disabled={busy || (!work.length && !restOthers)}>{busy ? 'Saving…' : 'Save schedule'}</button>
    </Modal>
  )
}
