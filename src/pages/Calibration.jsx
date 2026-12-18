import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId } from '../lib/scope'
import { today, fmtDateTime, roleText } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { Err, Empty, Badge, Modal } from '../components/ui'

// A participant is "calibrated" when their score is within this many points of the benchmark
// and they agree with the benchmark on at least this share of items.
const SCORE_GAP = 5
const AGREE_MIN = 90
const RES = { yes: 'Yes', no: 'No', na: 'N/A' }

// Compare each participant with the benchmark (anchor) person, item by item.
export function compare(criteria, items, parts, anchorId) {
  const by = {}; for (const i of items) (by[i.employee_id] ||= {})[i.criterion_id] = i
  const anchor = by[anchorId] || {}
  const anchorScore = parts.find((p) => p.employee_id === anchorId)?.score
  const people = parts.filter((p) => p.submitted_at && p.employee_id !== anchorId).map((p) => {
    const mine = by[p.employee_id] || {}
    const shared = criteria.filter((c) => anchor[c.id] && mine[c.id])
    const same = shared.filter((c) => anchor[c.id].result === mine[c.id].result).length
    const agree = shared.length ? Math.round((100 * same) / shared.length) : null
    const gap = anchorScore != null && p.score != null ? Math.round((p.score - anchorScore) * 10) / 10 : null
    return { ...p, agree, gap, ok: agree != null && gap != null && agree >= AGREE_MIN && Math.abs(gap) <= SCORE_GAP }
  })
  const perItem = criteria.map((c) => {
    const others = people.filter((p) => by[p.employee_id]?.[c.id] && anchor[c.id])
    const same = others.filter((p) => by[p.employee_id][c.id].result === anchor[c.id].result).length
    return { c, agree: others.length ? Math.round((100 * same) / others.length) : null }
  })
  const agrees = people.map((p) => p.agree).filter((v) => v != null)
  return { by, anchorScore, people, perItem, overall: agrees.length ? Math.round(agrees.reduce((a, b) => a + b, 0) / agrees.length) : null }
}

export default function Calibration() {
  const { me, access, loadTasks } = useAuth()
  const canHost = access('calibration') === 'edit'
  const scope = useLoad(() => loadScope(), [])
  const { data, error, reload } = useLoad(async () => ({
    sessions: must(await supabase.from('calib_sessions').select('*').order('created_at', { ascending: false }).limit(500)),
    parts: must(await supabase.from('calib_participants').select('*')),
    forms: must(await supabase.from('qa_forms').select('id,name,campaign_id,active').order('name')),
  }), [])
  const [view, setView] = useState('mine'); const [camp, setCamp] = useState('')
  const [open, setOpen] = useState(null); const [adding, setAdding] = useState(false)
  const people = byId(scope.data?.allPeople); const camps = byId(scope.data?.allCampaigns); const forms = byId(data?.forms)
  const name = (id) => people[id]?.full_name || (id === me.id ? me.full_name : '–')
  const partsOf = (sid) => (data?.parts || []).filter((p) => p.session_id === sid)
  const myPart = (sid) => partsOf(sid).find((p) => p.employee_id === me.id)
  const rows = useMemo(() => (data?.sessions || []).filter((s) => (view === 'mine' ? (myPart(s.id) && !myPart(s.id).submitted_at && s.status === 'open') || (s.host_id === me.id && s.status === 'open')
    : view === 'all' ? true : s.status === view) && (!camp || s.campaign_id === camp)), [data, view, camp])
  const refresh = () => { reload(); loadTasks() }
  const todo = (data?.sessions || []).filter((s) => s.status === 'open' && myPart(s.id) && !myPart(s.id).submitted_at).length
  const exportCsv = () => downloadCsv('calibration-sessions.csv', rows.map((s) => {
    const ps = partsOf(s.id); const a = ps.find((p) => p.employee_id === s.anchor_id)
    return { id: s.id, title: s.title, campaign: camps[s.campaign_id]?.name || '', form: forms[s.form_id]?.name || '', transaction: s.transaction_ref || '', host: name(s.host_id), benchmark: name(s.anchor_id),
      benchmark_score: a?.score ?? '', participants: ps.length, submitted: ps.filter((p) => p.submitted_at).length,
      scores: ps.filter((p) => p.submitted_at).map((p) => `${name(p.employee_id)} ${p.score}`).join('; '), status: s.status, due: s.due_date || '', created: s.created_at }
  }))
  return (
    <div>
      <div className="row between"><h1>QA calibration</h1>{canHost && <button onClick={() => setAdding(true)}>New calibration session</button>}</div>
      <p className="muted small">Everyone scores the same call or transaction on its own, without seeing the others. Then the scores are compared with the benchmark scorer, item by item. Calibrated = within {SCORE_GAP} points of the benchmark and at least {AGREE_MIN}% of items the same.</p>
      <div className="filters">
        <select value={view} onChange={(e) => setView(e.target.value)}><option value="mine">Waiting for me{todo ? ` (${todo})` : ''}</option><option value="open">All open</option><option value="closed">Closed</option><option value="all">Everything</option></select>
        <select value={camp} onChange={(e) => setCamp(e.target.value)}><option value="">All campaigns</option>{(scope.data?.campaigns || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <button className="secondary" onClick={exportCsv}>Export CSV</button>
      </div>
      <Err>{error || scope.error}</Err>
      {!rows.length ? <Empty>{data ? (view === 'mine' ? 'Nothing waiting for you. Pick "All open" or "Closed" to see other sessions.' : 'No sessions here yet.') : 'Loading…'}</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Session</th><th>Campaign</th><th>Form</th><th>Host / benchmark</th><th>Scored</th><th>Due</th><th>Status</th></tr></thead>
          <tbody>{rows.map((s) => { const ps = partsOf(s.id); const mine = myPart(s.id); return (
            <tr key={s.id} className="click" onClick={() => setOpen(s.id)}>
              <td><b>{s.title}</b>{s.transaction_ref && <div className="muted small">{s.transaction_ref}</div>}</td>
              <td>{camps[s.campaign_id]?.name}</td><td>{forms[s.form_id]?.name}</td>
              <td className="small">{name(s.host_id)}<div className="muted">Benchmark: {name(s.anchor_id)}</div></td>
              <td>{ps.filter((p) => p.submitted_at).length} of {ps.length}</td>
              <td className={s.status === 'open' && s.due_date && s.due_date < today() ? 'bad' : ''}>{s.due_date || '–'}</td>
              <td>{s.status === 'closed' ? <Badge kind="approved">Closed</Badge> : mine && !mine.submitted_at ? <Badge kind="open">To score</Badge> : <Badge kind="submitted">Open</Badge>}</td>
            </tr>) })}</tbody>
        </table></div>
      )}
      {adding && <NewSession me={me} scope={scope.data} forms={data?.forms || []} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); refresh(); setOpen(id) }} />}
      {open && <Session id={open} me={me} name={name} camps={camps} forms={forms} scope={scope.data} onClose={() => { setOpen(null); refresh() }} />}
    </div>
  )
}

// Who can score: managers of the campaign, QA and Training, Admin.
const scorers = (scope, cid) => (scope?.people || []).filter((p) => ['active', 'training'].includes(p.status) && (
  p.role === 'admin' || (p.role === 'support' && ['qa', 'training'].includes(p.support_team))
  || (['campaign_manager', 'ops_manager'].includes(p.role) && (scope.staff || []).some((s) => s.campaign_id === cid && s.employee_id === p.id))))

function NewSession({ me, scope, forms, onClose, onSaved }) {
  const [f, setF] = useState({ campaign_id: '', form_id: '', title: '', transaction_ref: '', transaction_date: '', instructions: '', due_date: '' })
  const [pick, setPick] = useState(new Set([me.id])); const [anchor, setAnchor] = useState(me.id)
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const formOpts = forms.filter((x) => x.active && (!x.campaign_id || x.campaign_id === f.campaign_id))
  const list = f.campaign_id ? scorers(scope, f.campaign_id) : []
  if (!list.some((p) => p.id === me.id) && f.campaign_id) list.unshift(me)
  const toggle = (id) => { const n = new Set(pick); if (n.has(id)) n.delete(id); else n.add(id); setPick(n); if (!n.has(anchor)) setAnchor([...n][0] || '') }
  const save = async () => {
    setErr(''); setBusy(true)
    try {
      const s = must(await supabase.from('calib_sessions').insert({ ...f, transaction_date: f.transaction_date || null, due_date: f.due_date || null, host_id: me.id, anchor_id: anchor || me.id }).select('id').single())
      must(await supabase.from('calib_participants').insert([...pick].map((id) => ({ session_id: s.id, employee_id: id }))))
      onSaved(s.id)
    } catch (e) { setErr(e.message.includes('row-level') ? 'You can only run calibration for your own campaigns.' : e.message); setBusy(false) }
  }
  return (
    <Modal title="New calibration session" onClose={onClose} wide>
      <div className="form2">
        <label>Campaign<select value={f.campaign_id} onChange={(e) => setF({ ...f, campaign_id: e.target.value, form_id: '' })}><option value="">Choose…</option>{(scope?.campaigns || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>QA form<select value={f.form_id} onChange={(e) => setF({ ...f, form_id: e.target.value })}><option value="">Choose…</option>{formOpts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label>Session title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. December week 3 calibration" /></label>
        <label>Call / transaction ID<input value={f.transaction_ref} onChange={(e) => setF({ ...f, transaction_ref: e.target.value })} placeholder="CID / Call ID, no patient details" /></label>
        <label>Transaction date<input type="date" value={f.transaction_date} onChange={(e) => setF({ ...f, transaction_date: e.target.value })} /></label>
        <label>Score by<input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></label>
      </div>
      <label>Instructions<textarea rows={2} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} placeholder="Where to find the recording or file, what to focus on" /></label>
      {f.campaign_id && <div className="card">
        <b>Who scores it</b> <span className="muted small">Managers of this campaign, QA, Training and Admin.</span>
        <div className="pick-list">{list.map((p) => <label key={p.id} className="check"><input type="checkbox" checked={pick.has(p.id)} onChange={() => toggle(p.id)} /> {p.full_name} <span className="muted small">{roleText(p)}</span></label>)}</div>
        <label>Benchmark (whose scores are the standard)<select value={anchor} onChange={(e) => setAnchor(e.target.value)}>{[...pick].map((id) => <option key={id} value={id}>{list.find((p) => p.id === id)?.full_name || me.full_name}</option>)}</select></label>
      </div>}
      {!formOpts.length && f.campaign_id && <p className="muted small">No QA form for this campaign yet. Make one in Quality audits first.</p>}
      <Err>{err}</Err>
      <button onClick={save} disabled={busy || !f.campaign_id || !f.form_id || !f.title.trim() || pick.size < 2}>{busy ? 'Saving…' : 'Create and notify scorers'}</button>
      {pick.size < 2 && f.campaign_id && <span className="muted small"> Pick at least two people.</span>}
    </Modal>
  )
}

function Session({ id, me, name, camps, forms, scope, onClose }) {
  const { data, error, reload } = useLoad(async () => {
    const s = must(await supabase.from('calib_sessions').select('*').eq('id', id).single())
    const [criteria, parts, items] = await Promise.all([
      supabase.from('qa_criteria').select('*').eq('form_id', s.form_id).order('sort').then(must),
      supabase.from('calib_participants').select('*').eq('session_id', id).then(must),
      supabase.from('calib_items').select('*').eq('session_id', id).then(must),
    ])
    return { s, criteria, parts, items }
  }, [id])
  const [err, setErr] = useState(''); const [summary, setSummary] = useState(null); const [addId, setAddId] = useState('')
  if (!data) return <Modal title="Calibration" onClose={onClose}><Err>{error}</Err>{!error && <p className="muted">Loading…</p>}</Modal>
  const { s, criteria, parts, items } = data
  const mine = parts.find((p) => p.employee_id === me.id)
  const isHost = s.host_id === me.id || me.role === 'admin'
  const seeAll = s.status === 'closed' || isHost || mine?.submitted_at || ['admin', 'executive'].includes(me.role)
  const cmp = compare(criteria, items, parts, s.anchor_id)
  const act = async (fn) => { setErr(''); try { await fn(); reload() } catch (e) { setErr(e.message) } }
  const close = () => act(async () => { must(await supabase.from('calib_sessions').update({ status: 'closed', summary: summary || null, closed_at: new Date().toISOString() }).eq('id', s.id)); setSummary(null) })
  const reopen = () => act(async () => must(await supabase.from('calib_sessions').update({ status: 'open', closed_at: null }).eq('id', s.id)))
  const del = async () => { if (!window.confirm('Delete this session?')) return; setErr(''); try { must(await supabase.from('calib_sessions').delete().eq('id', s.id)); onClose() } catch (e) { setErr(e.message) } }
  const add = () => act(async () => { must(await supabase.from('calib_participants').insert({ session_id: s.id, employee_id: addId })); setAddId('') })
  const remove = (eid) => act(async () => must(await supabase.from('calib_participants').delete().eq('session_id', s.id).eq('employee_id', eid)))
  const candidates = scorers(scope, s.campaign_id).filter((p) => !parts.some((x) => x.employee_id === p.id))
  return (
    <Modal title={s.title} onClose={onClose} wide>
      <p className="small"><b>{camps[s.campaign_id]?.name}</b> · {forms[s.form_id]?.name} · Host {name(s.host_id)} · Benchmark <b>{name(s.anchor_id)}</b>{s.due_date ? ` · Score by ${s.due_date}` : ''} · {s.status === 'closed' ? <Badge kind="approved">Closed</Badge> : <Badge kind="submitted">Open</Badge>}</p>
      {s.transaction_ref && <p className="small">Transaction: <b>{s.transaction_ref}</b>{s.transaction_date ? ` (${s.transaction_date})` : ''}</p>}
      {s.instructions && <p className="pre small">{s.instructions}</p>}
      <Err>{err}</Err>
      {mine && !mine.submitted_at && s.status === 'open' && <ScoreForm s={s} criteria={criteria} mine={items.filter((i) => i.employee_id === me.id)} me={me} done={reload} />}
      {mine?.submitted_at && <p className="ok">You submitted your scores: {mine.score}%{mine.critical_fail ? ' (critical fail)' : ''}.</p>}

      <h3>Scorers</h3>
      <div className="table-wrap"><table>
        <thead><tr><th>Name</th><th>Status</th><th>Score</th><th>vs benchmark</th><th>Items same as benchmark</th><th>Result</th>{isHost && s.status === 'open' && <th></th>}</tr></thead>
        <tbody>{parts.map((p) => { const c = cmp.people.find((x) => x.employee_id === p.employee_id); const isA = p.employee_id === s.anchor_id; return (
          <tr key={p.employee_id}><td>{name(p.employee_id)}{isA && <Badge kind="approved">Benchmark</Badge>}</td>
            <td>{p.submitted_at ? `Submitted ${fmtDateTime(p.submitted_at)}` : 'Not yet'}</td>
            <td>{seeAll || p.employee_id === me.id ? (p.score ?? '–') : p.submitted_at ? 'hidden until you submit' : '–'}</td>
            <td>{seeAll && c?.gap != null ? `${c.gap > 0 ? '+' : ''}${c.gap}` : isA ? '–' : ''}</td>
            <td>{seeAll && c?.agree != null ? `${c.agree}%` : ''}</td>
            <td>{seeAll && c ? (c.ok ? <Badge kind="approved">Calibrated</Badge> : <Badge kind="rejected">Needs alignment</Badge>) : ''}</td>
            {isHost && s.status === 'open' && <td>{!p.submitted_at && <button className="link" onClick={() => remove(p.employee_id)}>Remove</button>}</td>}
          </tr>) })}</tbody>
      </table></div>
      {isHost && s.status === 'open' && candidates.length > 0 && <div className="row"><select value={addId} onChange={(e) => setAddId(e.target.value)}><option value="">Add a scorer…</option>{candidates.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select><button className="secondary" disabled={!addId} onClick={add}>Add</button></div>}

      {seeAll && cmp.people.length > 0 && cmp.by[s.anchor_id] && <>
        <h3>Item by item {cmp.overall != null && <span className="muted small">· overall agreement {cmp.overall}%</span>}</h3>
        <div className="table-wrap"><table className="calib">
          <thead><tr><th>Item</th><th>{name(s.anchor_id)} (benchmark)</th>{cmp.people.map((p) => <th key={p.employee_id}>{name(p.employee_id)}</th>)}<th>Agreement</th></tr></thead>
          <tbody>{cmp.perItem.map(({ c, agree }) => { const a = cmp.by[s.anchor_id]?.[c.id]; return (
            <tr key={c.id} className={agree != null && agree < 100 ? 'calib-miss' : ''}>
              <td>{c.label}{c.is_critical && <span className="muted small"> (critical)</span>}</td>
              <td><b>{RES[a?.result] || '–'}</b>{a?.comment && <div className="muted small">{a.comment}</div>}</td>
              {cmp.people.map((p) => { const r = cmp.by[p.employee_id]?.[c.id]; const diff = r && a && r.result !== a.result; return <td key={p.employee_id} className={diff ? 'calib-diff' : ''}>{RES[r?.result] || '–'}{r?.comment && <div className="muted small">{r.comment}</div>}</td> })}
              <td>{agree != null ? `${agree}%` : '–'}</td>
            </tr>) })}</tbody>
        </table></div>
        <p className="muted small">Red cells differ from the benchmark. Talk these through in the calibration huddle and write down the agreed rule when you close the session.</p>
      </>}

      {s.summary && <div className="card"><b>Agreed outcome</b><p className="pre">{s.summary}</p><span className="muted small">Closed {fmtDateTime(s.closed_at)}</span></div>}
      {isHost && <div className="row">
        {s.status === 'open' && (summary == null ? <button onClick={() => setSummary('')}>Close session…</button> : <div className="card grow">
          <label>Agreed outcome / rules clarified<textarea rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="e.g. Item 4: a missed callback note is a No even when the claim was resolved." /></label>
          <button onClick={close}>Close session</button> <button className="link" onClick={() => setSummary(null)}>Cancel</button>
          {parts.some((p) => !p.submitted_at) && <p className="muted small">Not everyone has submitted. They can't score once it's closed.</p>}</div>)}
        {s.status === 'closed' && <button className="secondary" onClick={reopen}>Reopen</button>}
        {!parts.some((p) => p.submitted_at) && <button className="secondary" onClick={del}>Delete session</button>}
      </div>}
    </Modal>
  )
}

function ScoreForm({ s, criteria, mine, me, done }) {
  const init = Object.fromEntries(mine.map((i) => [i.criterion_id, { result: i.result, comment: i.comment || '' }]))
  const [items, setItems] = useState(init); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [saved, setSaved] = useState('')
  const set = (cid, k, v) => setItems({ ...items, [cid]: { result: items[cid]?.result, comment: items[cid]?.comment || '', [k]: v } })
  const answered = criteria.filter((c) => items[c.id]?.result).length
  const push = async () => {
    const rows = criteria.filter((c) => items[c.id]?.result).map((c) => ({ session_id: s.id, employee_id: me.id, criterion_id: c.id, result: items[c.id].result, comment: items[c.id].comment || null }))
    if (rows.length) must(await supabase.from('calib_items').upsert(rows))
  }
  const save = async () => { setErr(''); setBusy(true); try { await push(); setSaved('Saved. You can finish later.') } catch (e) { setErr(e.message) } setBusy(false) }
  const submit = async () => {
    if (!window.confirm('Submit your scores? You can\'t change them after this.')) return
    setErr(''); setBusy(true)
    try { await push(); must(await supabase.rpc('calib_submit', { sid: s.id })); done() } catch (e) { setErr(e.message); setBusy(false) }
  }
  let lastSection = null
  return (
    <div className="card sign-step">
      <h3>Your scores</h3>
      <p className="muted small">Score it on your own. You'll see everyone else's answers after you submit.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Item</th><th>Result</th><th>Comment</th></tr></thead>
        <tbody>{criteria.map((c) => { const head = c.section && c.section !== lastSection; lastSection = c.section; const r = items[c.id]?.result; return [
          head && <tr key={c.id + 'h'}><td colSpan={3} className="muted small"><b>{c.section}</b></td></tr>,
          <tr key={c.id}><td>{c.label}{c.is_critical && <span className="muted small"> (critical)</span>}</td>
            <td><div className="seg">{['yes', 'no', 'na'].map((v) => <button key={v} type="button" className={r === v ? `on ${v}` : 'secondary'} onClick={() => set(c.id, 'result', v)}>{RES[v]}</button>)}</div></td>
            <td><input value={items[c.id]?.comment || ''} onChange={(e) => set(c.id, 'comment', e.target.value)} placeholder="Why (optional)" /></td></tr>] })}</tbody>
      </table></div>
      <Err>{err}</Err>{saved && <p className="ok small">{saved}</p>}
      <div className="row"><button className="secondary" onClick={save} disabled={busy}>Save progress</button><button onClick={submit} disabled={busy || answered < criteria.length}>Submit scores ({answered} of {criteria.length})</button></div>
    </div>
  )
}
