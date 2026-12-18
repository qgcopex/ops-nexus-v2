import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, ACTIVE } from '../lib/scope'
import { today } from '../lib/format'
import { parseCsv, downloadCsv, readCsvFile } from '../lib/csv'
import { CampaignSelect, Err, Empty, Badge, Modal } from '../components/ui'

export default function Production() {
  const { access } = useAuth()
  return access('production') === 'own' ? <MyProduction /> : <TeamProduction />
}

function MyProduction() {
  const { me } = useAuth()
  const [date, setDate] = useState(today())
  const [vals, setVals] = useState({})
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('')
  const { data, error, reload } = useLoad(async () => {
    const [metrics, entries] = await Promise.all([
      supabase.from('production_metrics').select('*').eq('campaign_id', me.campaign_id).eq('active', true).order('sort').then(must),
      supabase.from('production_entries').select('*').eq('employee_id', me.id).eq('work_date', date).then(must),
    ])
    return { metrics, entries: Object.fromEntries(entries.map((e) => [e.metric_id, e])) }
  }, [date, me.id])
  useEffect(() => { setVals({}); setMsg('') }, [date])
  const save = async () => {
    setErr(''); setMsg('')
    try {
      const rows = Object.entries(vals).filter(([, v]) => v !== '').map(([metric_id, v]) => ({ employee_id: me.id, campaign_id: me.campaign_id, metric_id, work_date: date, quantity: Number(v), source: 'self', status: 'submitted', entered_by: me.id }))
      if (!rows.length) return
      must(await supabase.from('production_entries').upsert(rows, { onConflict: 'employee_id,metric_id,work_date' }))
      setVals({}); setMsg('Saved. Your manager will review it.'); reload()
    } catch (e) { setErr(e.message.includes('row-level') ? 'This entry is already approved and can no longer be changed. Ask your manager if it needs fixing.' : e.message) }
  }
  if (!me.campaign_id) return <div><h1>My performance</h1><Empty>You are not assigned to a campaign yet.</Empty></div>
  return (
    <div>
      <h1>My performance</h1>
      <div className="filters"><input type="date" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
      <Err>{error || err}</Err>{msg && <p className="ok">{msg}</p>}
      {!data?.metrics.length ? <Empty>Your campaign has no KPIs set up yet.</Empty> : (
        <div className="card narrow">
          {data.metrics.map((m) => { const e = data.entries[m.id]; const locked = e && e.status !== 'submitted'; return (
            <label key={m.id}>{m.label} {m.daily_target ? <span className="muted small">(target {m.daily_target})</span> : null} {e && <Badge kind={e.status}>{e.status}</Badge>}
              <input type="number" min="0" disabled={locked} value={vals[m.id] ?? e?.quantity ?? ''} onChange={(ev) => setVals({ ...vals, [m.id]: ev.target.value })} />
            </label>
          ) })}
          <button onClick={save} disabled={!Object.keys(vals).length}>Save</button>
        </div>
      )}
    </div>
  )
}

function TeamProduction() {
  const { me, access } = useAuth()
  const canEdit = access('production') === 'edit'
  const scope = useLoad(() => loadScope(), [])
  const [camp, setCamp] = useState('')
  const [date, setDate] = useState(today())
  const [vals, setVals] = useState({})
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('')
  const [setup, setSetup] = useState(false); const [upload, setUpload] = useState(false); const [bulkKpi, setBulkKpi] = useState(false)
  useEffect(() => { if (!camp && scope.data?.campaigns.length) setCamp(scope.data.campaigns[0].id) }, [scope.data, camp])
  const { data, error, reload } = useLoad(async () => {
    if (!camp) return { metrics: [], entries: {} }
    const [metrics, entries] = await Promise.all([
      supabase.from('production_metrics').select('*').eq('campaign_id', camp).order('sort').then(must),
      supabase.from('production_entries').select('*').eq('campaign_id', camp).eq('work_date', date).then(must),
    ])
    setVals({})
    return { metrics, entries: Object.fromEntries(entries.map((e) => [`${e.employee_id}|${e.metric_id}`, e])) }
  }, [camp, date])
  const metrics = (data?.metrics || []).filter((m) => m.active)
  const people = useMemo(() => (scope.data?.people || []).filter((p) => p.role === 'agent' && p.campaign_id === camp && ACTIVE.includes(p.status)), [scope.data, camp])
  const submitted = Object.values(data?.entries || {}).filter((e) => e.status === 'submitted')

  const save = async () => {
    setErr(''); setMsg('')
    try {
      const rows = Object.entries(vals).filter(([, v]) => v !== '').map(([k, v]) => { const [employee_id, metric_id] = k.split('|'); return { employee_id, metric_id, campaign_id: camp, work_date: date, quantity: Number(v), source: 'manager', status: 'approved', entered_by: me.id, approved_by: me.id } })
      if (!rows.length) return
      must(await supabase.from('production_entries').upsert(rows, { onConflict: 'employee_id,metric_id,work_date' }))
      setMsg(`Saved ${rows.length} entries.`); reload()
    } catch (e) { setErr(e.message) }
  }
  const setStatus = async (ids, status) => {
    setErr('')
    try { must(await supabase.from('production_entries').update({ status, approved_by: me.id }).in('id', ids)); reload() } catch (e) { setErr(e.message) }
  }
  return (
    <div>
      <div className="row between"><h1>Performance</h1>
        {canEdit && <div className="row"><button className="secondary" onClick={() => setUpload(true)} disabled={!camp}>Upload CSV</button><button className="secondary" onClick={() => setSetup(true)} disabled={!camp}>KPIs & targets</button><button className="secondary" onClick={() => setBulkKpi(true)}>Bulk KPI setup</button></div>}
      </div>
      <div className="filters">
        <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} all={false} />
        <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        {canEdit && <button onClick={save} disabled={!Object.keys(vals).length}>Save changes</button>}
        {canEdit && submitted.length > 0 && <button className="secondary" onClick={() => setStatus(submitted.map((e) => e.id), 'approved')}>Approve {submitted.length} submitted</button>}
      </div>
      <Err>{error || scope.error || err}</Err>{msg && <p className="ok">{msg}</p>}
      {!metrics.length ? <Empty>{canEdit ? 'Set up the KPIs this campaign counts (claims, calls, tasks…) under "KPIs & targets", or for many campaigns at once with "Bulk KPI setup".' : 'This campaign has no KPIs yet.'}</Empty>
        : !people.length ? <Empty>No active agents in this campaign.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th>{metrics.map((m) => <th key={m.id}>{m.label}{m.daily_target ? <div className="muted small">target {m.daily_target}</div> : null}</th>)}</tr></thead>
            <tbody>{people.map((p) => (
              <tr key={p.id}><td>{p.full_name}</td>
                {metrics.map((m) => { const k = `${p.id}|${m.id}`; const e = data.entries[k]; const hit = m.daily_target && e ? (m.higher_is_better ? e.quantity >= m.daily_target : e.quantity <= m.daily_target) : null; return (
                  <td key={m.id} className={hit === true ? 'good' : hit === false ? 'bad' : ''}>
                    {canEdit ? <input className="num" type="number" min="0" value={vals[k] ?? e?.quantity ?? ''} onChange={(ev) => setVals({ ...vals, [k]: ev.target.value })} /> : (e?.quantity ?? '')}
                    {e?.status === 'submitted' && <div className="small">{canEdit ? <><button className="link" onClick={() => setStatus([e.id], 'approved')}>approve</button> · <button className="link" onClick={() => setStatus([e.id], 'rejected')}>reject</button></> : 'submitted'}</div>}
                    {e?.status === 'rejected' && <div className="small error">rejected</div>}
                  </td>
                ) })}
              </tr>
            ))}</tbody>
          </table></div>
        )}
      {bulkKpi && <BulkKpi campaigns={scope.data?.campaigns || []} onClose={() => { setBulkKpi(false); reload() }} />}
      {setup && <MetricSetup camp={camp} metrics={data?.metrics || []} onClose={() => { setSetup(false); reload() }} />}
      {upload && <Upload camp={camp} metrics={metrics} people={people} me={me} onClose={() => { setUpload(false); reload() }} />}
    </div>
  )
}

function MetricSetup({ camp, metrics, onClose }) {
  const [list, setList] = useState(metrics)
  const [err, setErr] = useState('')
  const [n, setN] = useState({ label: '', daily_target: '', higher_is_better: true })
  const refresh = async () => setList(must(await supabase.from('production_metrics').select('*').eq('campaign_id', camp).order('sort')))
  const upd = async (id, patch) => { setErr(''); try { must(await supabase.from('production_metrics').update(patch).eq('id', id)); refresh() } catch (e) { setErr(e.message) } }
  const add = async () => {
    setErr('')
    try {
      const key = n.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
      must(await supabase.from('production_metrics').insert({ campaign_id: camp, key, label: n.label, daily_target: n.daily_target === '' ? null : Number(n.daily_target), higher_is_better: n.higher_is_better, sort: list.length }))
      setN({ label: '', daily_target: '', higher_is_better: true }); refresh()
    } catch (e) { setErr(e.message) }
  }
  return (
    <Modal title="KPIs & daily targets" onClose={onClose}>
      <p className="muted small">What each agent produces per day on this campaign, e.g. Claims worked, Calls made, Denials resolved. The target is per agent per day.</p>
      <table><thead><tr><th>KPI / metric</th><th>Code</th><th>Daily target</th><th>Lower is better</th><th>Active</th></tr></thead><tbody>
        {list.map((m) => <tr key={m.id}><td>{m.label}</td><td className="muted small">{m.key}</td>
          <td><input className="num" type="number" defaultValue={m.daily_target ?? ''} onBlur={(e) => upd(m.id, { daily_target: e.target.value === '' ? null : Number(e.target.value) })} /></td>
          <td><input type="checkbox" checked={!m.higher_is_better} onChange={(e) => upd(m.id, { higher_is_better: !e.target.checked })} /></td>
          <td><input type="checkbox" checked={m.active} onChange={(e) => upd(m.id, { active: e.target.checked })} /></td></tr>)}
      </tbody></table>
      <div className="row"><input placeholder="New KPI, e.g. Claims worked" value={n.label} onChange={(e) => setN({ ...n, label: e.target.value })} />
        <input className="num" type="number" placeholder="Target" value={n.daily_target} onChange={(e) => setN({ ...n, daily_target: e.target.value })} />
        <label className="check"><input type="checkbox" checked={!n.higher_is_better} onChange={(e) => setN({ ...n, higher_is_better: !e.target.checked })} /> lower is better</label>
        <button onClick={add} disabled={!n.label}>Add</button></div>
      <Err>{err}</Err>
    </Modal>
  )
}

function Upload({ camp, metrics, people, me, onClose }) {
  const [text, setText] = useState('')
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('')
  const go = async () => {
    setErr(''); setMsg('')
    try {
      const byEmp = Object.fromEntries(people.map((p) => [p.employee_id.toLowerCase(), p.id]))
      const byMetric = Object.fromEntries(metrics.flatMap((m) => [[m.key, m.id], [m.label.toLowerCase(), m.id]]))
      const bad = []; const rows = []
      parseCsv(text).forEach((r, i) => {
        const employee_id = byEmp[(r.employee_id || '').toLowerCase()]; const metric_id = byMetric[(r.kpi || r.metric || r.item || '').toLowerCase()]
        const work_date = r.date; const quantity = Number(r.quantity)
        if (!employee_id || !metric_id || !/^\d{4}-\d{2}-\d{2}$/.test(work_date || '') || Number.isNaN(quantity)) { bad.push(i + 2); return }
        rows.push({ employee_id, metric_id, campaign_id: camp, work_date, quantity, source: 'upload', status: 'approved', entered_by: me.id, approved_by: me.id })
      })
      if (rows.length) must(await supabase.from('production_entries').upsert(rows, { onConflict: 'employee_id,metric_id,work_date' }))
      setMsg(`Loaded ${rows.length} rows.${bad.length ? ` Skipped lines ${bad.slice(0, 20).join(', ')} (unknown Employee ID or KPI, or bad date/number).` : ''}`)
    } catch (e) { setErr(e.message) }
  }
  return (
    <Modal title="Upload performance (CSV)" onClose={onClose}>
      <div className="row between"><p className="muted small">Columns: employee_id, date (YYYY-MM-DD), kpi (name or code of the KPI), quantity. Existing numbers for the same person, KPI and day are replaced.</p>
        <button className="secondary" onClick={() => downloadCsv('template-performance.csv', (people.length ? people : [{ employee_id: '10234' }]).flatMap((p) => (metrics.length ? metrics : [{ label: 'Claims worked' }]).map((m) => ({ employee_id: p.employee_id, name: p.full_name || '', date: today(), kpi: m.label, quantity: '' }))))}>Download template</button></div>
      <p className="muted small">The template lists everyone in this campaign with each KPI for today, so you only fill in the quantities (change the date if needed). Delete rows you don't need.</p>
      <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={`employee_id,date,kpi,quantity\n10234,${today()},${metrics[0]?.label || 'Claims worked'},85`} />
      <input type="file" accept=".csv" onChange={async (e) => setText(await readCsvFile(e.target.files[0]))} />
      <Err>{err}</Err>{msg && <p className="ok">{msg}</p>}
      <button onClick={go} disabled={!text}>Load</button>
    </Modal>
  )
}

// Set up KPIs and daily targets for many campaigns at once from one CSV.
const yes = (v, dflt) => { const t = String(v ?? '').trim().toLowerCase(); return t === '' ? dflt : ['yes', 'y', 'true', '1', 'active', 'on', 'enabled'].includes(t) }
const kpiKey = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
function BulkKpi({ campaigns, onClose }) {
  const [text, setText] = useState(''); const [out, setOut] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const rows = text ? parseCsv(text) : []
  const template = () => downloadCsv('template-kpis.csv', [
    { campaign: campaigns[0]?.name || 'HealthPro ACA', kpi: 'Claims worked', daily_target: 100, lower_is_better: 'no', active: 'yes' },
    { campaign: campaigns[0]?.name || 'HealthPro ACA', kpi: 'Average handle time (mins)', daily_target: 6, lower_is_better: 'yes', active: 'yes' },
  ])
  const go = async () => {
    setBusy(true); setErr(''); const res = []
    try {
      const byName = Object.fromEntries(campaigns.map((c) => [c.name.toLowerCase(), c.id]))
      const ids = [...new Set(rows.map((r) => byName[(r.campaign || '').trim().toLowerCase()]).filter(Boolean))]
      const existing = ids.length ? must(await supabase.from('production_metrics').select('id,campaign_id,key,sort').in('campaign_id', ids)) : []
      const nextSort = {}; for (const m of existing) nextSort[m.campaign_id] = Math.max(nextSort[m.campaign_id] ?? 0, m.sort + 1)
      const have = new Set(existing.map((m) => `${m.campaign_id}|${m.key}`))
      const up = []
      rows.forEach((r, i) => {
        const line = i + 2; const cid = byName[(r.campaign || '').trim().toLowerCase()]; const label = (r.kpi || r.metric || r.item || '').trim()
        const t = (r.daily_target ?? '').trim(); const target = t === '' ? null : Number(t.replace(/,/g, ''))
        if (!cid) return res.push({ line, msg: `Campaign "${r.campaign}" not found${r.campaign ? ' (or not one of yours)' : ''}`, bad: true })
        if (!label) return res.push({ line, msg: 'No KPI name', bad: true })
        if (Number.isNaN(target)) return res.push({ line, msg: `Target "${t}" is not a number`, bad: true })
        const key = kpiKey(label); const exists = have.has(`${cid}|${key}`)
        const rec = { campaign_id: cid, key, label, daily_target: target, higher_is_better: !yes(r.lower_is_better, false), active: yes(r.active, true) }
        if (!exists) { rec.sort = nextSort[cid] ?? 0; nextSort[cid] = rec.sort + 1; have.add(`${cid}|${key}`) }
        up.push({ rec, exists, line, name: `${r.campaign.trim()} · ${label}` })
      })
      for (const u of up) {
        const { error } = u.exists
          ? await supabase.from('production_metrics').update(u.rec).eq('campaign_id', u.rec.campaign_id).eq('key', u.rec.key)
          : await supabase.from('production_metrics').insert(u.rec)
        res.push({ line: u.line, msg: error ? `${u.name}: ${error.message}` : `${u.name}: ${u.exists ? 'updated' : 'added'}`, bad: !!error })
      }
      setOut(res.sort((a, b) => a.line - b.line))
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const bad = out?.filter((r) => r.bad).length || 0
  return (
    <Modal title="Bulk KPI setup" onClose={onClose}>
      <p className="muted small">One row per campaign and KPI. Columns: campaign, kpi, daily_target (per agent per day), lower_is_better (yes/no, e.g. handle time), active (yes/no). A KPI that already exists on that campaign (same name) is updated, so it's safe to re-upload.</p>
      <div className="row"><button className="secondary" onClick={template}>Download template</button>
        <input type="file" accept=".csv" onChange={async (e) => { const f = e.target.files[0]; if (f) { setText(await readCsvFile(f)); setOut(null) } }} />
        {rows.length > 0 && <span className="muted small">{rows.length} rows ready</span>}</div>
      <Err>{err}</Err>
      {out && <><p className={bad ? 'error' : 'ok'}>{out.length - bad} saved{bad ? `, ${bad} need fixing` : ''}.</p>
        <div className="table-wrap" style={{ maxHeight: 260, overflow: 'auto' }}><table><tbody>{out.map((r, i) => <tr key={i} className={r.bad ? 'bad' : ''}><td className="muted small">Row {r.line}</td><td>{r.msg}</td></tr>)}</tbody></table></div></>}
      <button onClick={go} disabled={!rows.length || busy}>{busy ? 'Saving…' : 'Import KPIs'}</button>
    </Modal>
  )
}
