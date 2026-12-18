import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId } from '../lib/scope'
import { today, dayLabel, addDays } from '../lib/format'
import { parseCsv, downloadCsv, readCsvFile } from '../lib/csv'
import { CampaignSelect, Err, Empty, Badge, Modal } from '../components/ui'

const ST = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' }
const STKIND = { pending: 'submitted', approved: 'approved', rejected: 'rejected', cancelled: '' }
const span = (r) => r.start_date === r.end_date ? dayLabel(r.start_date) : `${dayLabel(r.start_date)} – ${dayLabel(r.end_date)}`

export default function Leave() {
  const { access, me } = useAuth()
  const approver = access('leave') === 'edit'
  const canBalances = approver && ['admin', 'support'].includes(me.role)
  const [tab, setTab] = useState(approver ? 'approvals' : 'mine')
  return (
    <div>
      <div className="row between"><h1>Leave</h1>
        <div className="row">
          {approver && <button className={tab === 'approvals' ? '' : 'secondary'} onClick={() => setTab('approvals')}>Approvals</button>}
          {access('leave') === 'view' && <button className={tab === 'approvals' ? '' : 'secondary'} onClick={() => setTab('approvals')}>All leave</button>}
          <button className={tab === 'mine' ? '' : 'secondary'} onClick={() => setTab('mine')}>My leave</button>
          {canBalances && <button className={tab === 'balances' ? '' : 'secondary'} onClick={() => setTab('balances')}>Leave credits</button>}
        </div>
      </div>
      {tab === 'mine' && <MyLeave />}
      {tab === 'approvals' && <Approvals canDecide={approver} />}
      {tab === 'balances' && <Balances />}
    </div>
  )
}

function MyLeave() {
  const { me } = useAuth()
  const year = Number(today().slice(0, 4))
  const [filing, setFiling] = useState(false); const [err, setErr] = useState('')
  const { data, error, reload } = useLoad(async () => ({
    reqs: must(await supabase.from('leave_requests').select('*').eq('employee_id', me.id).order('start_date', { ascending: false })),
    types: must(await supabase.from('leave_types').select('*').eq('active', true).order('sort')),
    bal: must(await supabase.from('leave_balances').select('*').eq('employee_id', me.id).eq('year', year)),
  }), [me.id])
  const used = (t) => (data?.reqs || []).filter((r) => r.leave_type === t && r.status === 'approved' && r.start_date.startsWith(String(year))).reduce((s, r) => s + Number(r.days), 0)
  const cancel = async (id) => { setErr(''); try { must(await supabase.from('leave_requests').update({ status: 'cancelled' }).eq('id', id)); reload() } catch (e) { setErr(e.message) } }
  const typeLabel = Object.fromEntries((data?.types || []).map((t) => [t.key, t.label]))
  return (
    <div>
      <div className="row between"><h3>My {year} leave credits</h3><button onClick={() => setFiling(true)}>File leave</button></div>
      <Err>{error || err}</Err>
      {data?.bal.length ? (
        <div className="stats">{data.bal.map((b) => <div key={b.leave_type} className="stat"><span>{typeLabel[b.leave_type]}</span><b>{Number(b.credits) - used(b.leave_type)}</b><small>left of {b.credits} · used {used(b.leave_type)}</small></div>)}</div>
      ) : <p className="muted small">HR hasn't loaded your leave credits for {year} yet. You can still file leave.</p>}
      <h3>My requests</h3>
      {!data?.reqs.length ? <Empty>No leave filed yet.</Empty> : (
        <div className="table-wrap"><table><thead><tr><th>Type</th><th>Dates</th><th>Days</th><th>Reason</th><th>Status</th><th></th></tr></thead>
          <tbody>{data.reqs.map((r) => <tr key={r.id}><td>{typeLabel[r.leave_type] || r.leave_type}</td><td>{span(r)}{r.half_day && ' (half day)'}</td><td>{r.days}</td><td>{r.reason}</td>
            <td><Badge kind={STKIND[r.status]}>{ST[r.status]}</Badge>{r.decision_note && <div className="muted small">{r.decision_note}</div>}</td>
            <td>{r.status === 'pending' && <button className="link" onClick={() => cancel(r.id)}>Cancel</button>}</td></tr>)}</tbody></table></div>
      )}
      {filing && <FileLeave me={me} types={data?.types || []} onClose={() => setFiling(false)} onSaved={() => { setFiling(false); reload() }} />}
    </div>
  )
}

function FileLeave({ me, types, onClose, onSaved }) {
  const [f, setF] = useState({ leave_type: types[0]?.key || 'vl', start_date: addDays(today(), 1), end_date: addDays(today(), 1), half_day: false, reason: '' })
  const [err, setErr] = useState('')
  const { data: rest } = useLoad(async () => must(await supabase.from('shifts').select('work_date').eq('employee_id', me.id).eq('is_rest_day', true).gte('work_date', f.start_date).lte('work_date', f.end_date)), [f.start_date, f.end_date])
  const days = useMemo(() => {
    if (f.end_date < f.start_date) return 0
    if (f.half_day) return 0.5
    let n = 0; for (let d = f.start_date; d <= f.end_date; d = addDays(d, 1)) n++
    return n - (rest?.length || 0)
  }, [f, rest])
  const save = async () => {
    setErr('')
    try { must(await supabase.from('leave_requests').insert({ employee_id: me.id, leave_type: f.leave_type, start_date: f.start_date, end_date: f.half_day ? f.start_date : f.end_date, half_day: f.half_day, days, reason: f.reason || null })); onSaved() } catch (e) { setErr(e.message) }
  }
  return (
    <Modal title="File leave" onClose={onClose}>
      <div className="form2">
        <label>Type<select value={f.leave_type} onChange={(e) => setF({ ...f, leave_type: e.target.value })}>{types.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>
        <label className="check" style={{ marginTop: 30 }}><input type="checkbox" checked={f.half_day} onChange={(e) => setF({ ...f, half_day: e.target.checked })} /> Half day</label>
        <label>From<input type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value, end_date: e.target.value > f.end_date ? e.target.value : f.end_date })} /></label>
        {!f.half_day && <label>To<input type="date" value={f.end_date} min={f.start_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></label>}
      </div>
      <label>Reason<textarea rows={3} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></label>
      <p><strong>{days} day{days === 1 ? '' : 's'}</strong> <span className="muted small">(rest days on your schedule are not counted)</span></p>
      <Err>{err}</Err>
      <button onClick={save} disabled={days <= 0}>Submit</button>
    </Modal>
  )
}

function Approvals({ canDecide }) {
  const { me } = useAuth()
  const scope = useLoad(() => loadScope(), [])
  const [camp, setCamp] = useState(''); const [status, setStatus] = useState('pending')
  const [deciding, setDeciding] = useState(null)
  const { data, error, reload } = useLoad(async () => ({
    reqs: must(await supabase.from('leave_requests').select('*').order('start_date', { ascending: true }).limit(1000)),
    types: must(await supabase.from('leave_types').select('key,label')),
  }), [])
  const people = byId(scope.data?.allPeople); const camps = byId(scope.data?.allCampaigns)
  const typeLabel = Object.fromEntries((data?.types || []).map((t) => [t.key, t.label]))
  const rows = useMemo(() => (data?.reqs || []).filter((r) => r.employee_id !== me.id && (!status || r.status === status) && (!camp || people[r.employee_id]?.campaign_id === camp)), [data, status, camp, scope.data])
  const d0 = today(); const d6 = addDays(d0, 6)
  const out = (data?.reqs || []).filter((r) => r.status === 'approved' && r.start_date <= d6 && r.end_date >= d0 && (!camp || people[r.employee_id]?.campaign_id === camp))
  return (
    <div>
      <div className="filters">
        <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="secondary" onClick={() => downloadCsv('leave.csv', rows.map((r) => ({ employee_id: people[r.employee_id]?.employee_id, name: people[r.employee_id]?.full_name, campaign: camps[people[r.employee_id]?.campaign_id]?.name, type: typeLabel[r.leave_type], start: r.start_date, end: r.end_date, days: r.days, status: ST[r.status], reason: r.reason })))}>Export CSV</button>
      </div>
      <Err>{error || scope.error}</Err>
      <div className="card"><strong>On leave in the next 7 days:</strong> {out.length ? out.map((r) => `${people[r.employee_id]?.full_name} (${span(r)})`).join(' · ') : <span className="muted">no one</span>}</div>
      <h3>{status ? ST[status] : 'All'} requests</h3>
      {!rows.length ? <Empty>Nothing here.</Empty> : (
        <div className="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th>Dates</th><th>Days</th><th>Reason</th><th>Filed</th><th>Status</th><th></th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}>
            <td>{people[r.employee_id]?.full_name}<div className="muted small">{camps[people[r.employee_id]?.campaign_id]?.name}</div></td>
            <td>{typeLabel[r.leave_type]}</td><td>{span(r)}{r.half_day && ' (half)'}</td><td>{r.days}</td><td className="small">{r.reason}</td><td className="small">{dayLabel(r.created_at.slice(0, 10))}</td>
            <td><Badge kind={STKIND[r.status]}>{ST[r.status]}</Badge></td>
            <td>{canDecide && ['pending', 'approved'].includes(r.status) && <button className="link" onClick={() => setDeciding(r)}>{r.status === 'pending' ? 'Decide' : 'Cancel'}</button>}</td>
          </tr>)}</tbody></table></div>
      )}
      {deciding && <Decide req={deciding} me={me} who={people[deciding.employee_id]?.full_name} onClose={() => setDeciding(null)} onSaved={() => { setDeciding(null); reload() }} />}
    </div>
  )
}

function Decide({ req, me, who, onClose, onSaved }) {
  const [note, setNote] = useState(''); const [err, setErr] = useState('')
  const go = async (status) => {
    setErr('')
    try { must(await supabase.from('leave_requests').update({ status, decided_by: me.id, decided_at: new Date().toISOString(), decision_note: note || null }).eq('id', req.id)); onSaved() } catch (e) { setErr(e.message) }
  }
  return (
    <Modal title={`${who} · ${span(req)}`} onClose={onClose}>
      <p>{req.days} day(s){req.reason ? ` · ${req.reason}` : ''}</p>
      <label>Note to the agent (optional)<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <p className="muted small">Approving marks those working days as "On leave" in Attendance. Cancelling or rejecting an approved leave removes them again.</p>
      <Err>{err}</Err>
      <div className="row">
        {req.status === 'pending' && <><button onClick={() => go('approved')}>Approve</button><button className="secondary" onClick={() => go('rejected')}>Reject</button></>}
        {req.status === 'approved' && <button className="secondary" onClick={() => go('cancelled')}>Cancel this leave</button>}
      </div>
    </Modal>
  )
}

function Balances() {
  const year0 = Number(today().slice(0, 4))
  const [year, setYear] = useState(year0)
  const [text, setText] = useState(''); const [msg, setMsg] = useState(''); const [err, setErr] = useState('')
  const scope = useLoad(() => loadScope(), [])
  const { data, reload } = useLoad(async () => ({
    bal: must(await supabase.from('leave_balances').select('*').eq('year', year)),
    types: must(await supabase.from('leave_types').select('*').eq('active', true).order('sort')),
  }), [year])
  const people = (scope.data?.people || []).filter((p) => !['resigned', 'terminated'].includes(p.status))
  const get = (e, t) => data?.bal.find((b) => b.employee_id === e && b.leave_type === t)?.credits ?? ''
  const set = async (e, t, v) => { setErr(''); try { must(await supabase.from('leave_balances').upsert({ employee_id: e, year, leave_type: t, credits: Number(v) || 0 })); reload() } catch (x) { setErr(x.message) } }
  const upload = async () => {
    setErr(''); setMsg('')
    try {
      const byEmp = Object.fromEntries(people.map((p) => [p.employee_id.toLowerCase(), p.id])); const keys = new Set((data?.types || []).map((t) => t.key))
      const bad = []; const rows = []
      parseCsv(text).forEach((r, i) => { const e = byEmp[(r.employee_id || '').toLowerCase()]; const t = (r.leave_type || '').toLowerCase(); if (!e || !keys.has(t) || r.credits === '' || isNaN(Number(r.credits))) bad.push(i + 2); else rows.push({ employee_id: e, year, leave_type: t, credits: Number(r.credits) }) })
      if (rows.length) must(await supabase.from('leave_balances').upsert(rows))
      setMsg(`Loaded ${rows.length} credits.${bad.length ? ` Skipped lines ${bad.slice(0, 20).join(', ')}.` : ''}`); reload()
    } catch (x) { setErr(x.message) }
  }
  return (
    <div>
      <div className="filters"><label className="inline">Year<input className="num" type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} /></label></div>
      <details className="card"><summary>Upload credits by CSV</summary>
        <p className="muted small">Columns: employee_id, leave_type ({(data?.types || []).map((t) => t.key).join(', ')}), credits.</p>
        <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={'employee_id,leave_type,credits\n10234,vl,15\n10234,sl,15'} />
        <div className="row"><input type="file" accept=".csv" onChange={async (e) => setText(await readCsvFile(e.target.files[0]))} /><button onClick={upload} disabled={!text}>Load</button></div>
        {msg && <p className="ok">{msg}</p>}
      </details>
      <Err>{err}</Err>
      <div className="table-wrap"><table><thead><tr><th>Name</th>{(data?.types || []).map((t) => <th key={t.key}>{t.label}</th>)}</tr></thead>
        <tbody>{people.map((p) => <tr key={p.id}><td>{p.full_name}<div className="muted small">{p.employee_id}</div></td>
          {(data?.types || []).map((t) => <td key={t.key}><input className="num" type="number" min="0" step="0.5" defaultValue={get(p.id, t.key)} key={`${p.id}${t.key}${get(p.id, t.key)}`} onBlur={(e) => e.target.value !== String(get(p.id, t.key)) && set(p.id, t.key, e.target.value)} /></td>)}</tr>)}</tbody></table></div>
    </div>
  )
}
