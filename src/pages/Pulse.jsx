import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId, ACTIVE } from '../lib/scope'
import { today, ROLE_LABEL } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { Err, Empty, Badge, Modal } from '../components/ui'

const QTYPE = { scale5: 'Agree scale (1 to 5)', nps: 'Recommend (0 to 10)', text: 'Comment' }
const SCALE = ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree']
const STARTER = [
  { text: 'How likely are you to recommend Trualliant as a place to work to a friend?', type: 'nps' },
  { text: 'I have the tools, access and information I need to do my job well.', type: 'scale5' },
  { text: 'My manager supports me and gives me useful feedback.', type: 'scale5' },
  { text: 'My workload is manageable.', type: 'scale5' },
  { text: 'I see myself still working here a year from now.', type: 'scale5' },
  { text: 'Anything you would like to share or suggest?', type: 'text' },
]
const qid = () => Math.random().toString(36).slice(2, 10)
const isOpen = (s) => s.status === 'open' && today() >= s.opens_on && (!s.closes_on || today() <= s.closes_on)
const STL = { draft: 'Draft', open: 'Open', closed: 'Closed' }

export default function Pulse() {
  const { me, access, loadTasks } = useAuth()
  const lvl = access('pulse'); const canEdit = lvl === 'edit'; const canSee = lvl === 'view' || canEdit
  const scope = useLoad(() => loadScope(), [])
  const { data, error, reload } = useLoad(async () => ({
    surveys: must(await supabase.from('pulse_surveys').select('*').order('created_at', { ascending: false })),
    taken: must(await supabase.from('pulse_takers').select('survey_id,employee_id')),
  }), [])
  const [take, setTake] = useState(null); const [edit, setEdit] = useState(null); const [results, setResults] = useState(null)
  const camps = byId(scope.data?.allCampaigns)
  const done = new Set((data?.taken || []).filter((t) => t.employee_id === me.id).map((t) => t.survey_id))
  const forMe = (s) => (!s.campaign_id || s.campaign_id === me.campaign_id || (scope.data?.staff || []).some((x) => x.campaign_id === s.campaign_id && x.employee_id === me.id))
    && (!s.roles?.length || s.roles.includes(me.role))
  const todo = (data?.surveys || []).filter((s) => isOpen(s) && forMe(s) && !done.has(s.id))
  const others = (data?.surveys || []).filter((s) => canSee || done.has(s.id))
  const refresh = () => { reload(); loadTasks() }
  return (
    <div>
      <div className="row between"><h1>Pulse surveys</h1>{canEdit && <button onClick={() => setEdit({})}>New survey</button>}</div>
      <Err>{error || scope.error}</Err>
      <h3>For you to answer</h3>
      {!todo.length ? <Empty>{data ? 'Nothing to answer right now. Thank you!' : 'Loading…'}</Empty> : (
        <div className="cards">{todo.map((s) => (
          <div key={s.id} className="card">
            <b>{s.title}</b><p className="muted small">{s.questions.length} question{s.questions.length === 1 ? '' : 's'} · about {Math.max(1, Math.round(s.questions.length / 2))} min{s.anonymous ? ' · anonymous' : ''}{s.closes_on ? ` · closes ${s.closes_on}` : ''}</p>
            <button onClick={() => setTake(s)}>Answer now</button>
          </div>))}</div>
      )}
      {others.length > 0 && <>
        <h3>{canSee ? 'All surveys' : 'Answered'}</h3>
        <div className="table-wrap"><table>
          <thead><tr><th>Survey</th><th>For</th><th>Dates</th><th>Status</th>{canEdit && <th>Answered</th>}<th></th></tr></thead>
          <tbody>{others.map((s) => (
            <tr key={s.id}>
              <td><b>{s.title}</b>{s.anonymous && <div className="muted small">Anonymous</div>}</td>
              <td className="small">{s.campaign_id ? camps[s.campaign_id]?.name : 'Everyone'}{s.roles?.length ? ` · ${s.roles.map((r) => ROLE_LABEL[r]).join(', ')}` : ''}</td>
              <td className="small">{s.opens_on}{s.closes_on ? ` to ${s.closes_on}` : ''}</td>
              <td><Badge kind={s.status === 'open' ? 'approved' : s.status === 'draft' ? 'submitted' : ''}>{STL[s.status]}</Badge>{done.has(s.id) && <div className="muted small">You answered</div>}</td>
              {canEdit && <td>{(data.taken || []).filter((t) => t.survey_id === s.id).length}</td>}
              <td className="nowrap">{canSee && s.status !== 'draft' && <button className="link" onClick={() => setResults(s)}>Results</button>} {canEdit && <button className="link" onClick={() => setEdit(s)}>Edit</button>}</td>
            </tr>))}</tbody>
        </table></div>
      </>}
      {take && <Take s={take} onClose={() => setTake(null)} onDone={() => { setTake(null); refresh() }} />}
      {edit && <Editor me={me} rec={edit.id ? edit : null} scope={scope.data} answered={edit.id ? (data?.taken || []).filter((t) => t.survey_id === edit.id).length : 0} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
      {results && <Results s={results} scope={scope.data} camps={camps} canEdit={canEdit} taken={(data?.taken || []).filter((t) => t.survey_id === results.id).length} onClose={() => setResults(null)} />}
    </div>
  )
}

function Take({ s, onClose, onDone }) {
  const [ans, setAns] = useState({}); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const required = s.questions.filter((q) => q.type !== 'text')
  const ready = required.every((q) => ans[q.id] != null)
  const send = async () => { setErr(''); setBusy(true); try { must(await supabase.rpc('pulse_submit', { sid: s.id, ans })); onDone() } catch (e) { setErr(e.message); setBusy(false) } }
  return (
    <Modal title={s.title} onClose={onClose} wide>
      {s.intro && <p className="pre">{s.intro}</p>}
      <p className="muted small">{s.anonymous ? 'This survey is anonymous. Your name is not saved with your answers, and results are only shown for groups of 3 or more people.' : 'This survey is not anonymous. Your name is saved with your answers.'}</p>
      {s.questions.map((q, i) => (
        <div key={q.id} className="card pulse-q">
          <b>{i + 1}. {q.text}</b>
          {q.type === 'scale5' && <div className="seg wrap">{SCALE.map((l, k) => <button key={k} type="button" className={ans[q.id] === k + 1 ? 'on yes' : 'secondary'} onClick={() => setAns({ ...ans, [q.id]: k + 1 })}>{l}</button>)}</div>}
          {q.type === 'nps' && <><div className="seg wrap">{Array.from({ length: 11 }, (_, k) => <button key={k} type="button" className={ans[q.id] === k ? 'on yes' : 'secondary'} onClick={() => setAns({ ...ans, [q.id]: k })}>{k}</button>)}</div><div className="row between muted small"><span>0 = not at all likely</span><span>10 = extremely likely</span></div></>}
          {q.type === 'text' && <textarea rows={3} value={ans[q.id] || ''} onChange={(e) => setAns({ ...ans, [q.id]: e.target.value })} placeholder="Optional" />}
        </div>
      ))}
      <Err>{err}</Err>
      <button onClick={send} disabled={!ready || busy}>{busy ? 'Sending…' : 'Submit'}</button>
    </Modal>
  )
}

function Editor({ me, rec, scope, answered, onClose, onSaved }) {
  const [f, setF] = useState({ title: rec?.title || '', intro: rec?.intro || '', campaign_id: rec?.campaign_id || '', roles: rec?.roles || [], anonymous: rec?.anonymous ?? true,
    opens_on: rec?.opens_on || today(), closes_on: rec?.closes_on || '', questions: rec?.questions || STARTER.map((q) => ({ ...q, id: qid() })) })
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const locked = answered > 0
  const setQ = (i, k, v) => setF({ ...f, questions: f.questions.map((q, j) => (j === i ? { ...q, [k]: v } : q)) })
  const move = (i, d) => { const qs = [...f.questions]; const [x] = qs.splice(i, 1); qs.splice(i + d, 0, x); setF({ ...f, questions: qs }) }
  const save = async (status) => {
    setErr(''); setBusy(true)
    const row = { ...f, campaign_id: f.campaign_id || null, closes_on: f.closes_on || null, roles: f.roles.length ? f.roles : null, questions: f.questions.filter((q) => q.text.trim()), ...(status ? { status } : {}) }
    try { if (rec) must(await supabase.from('pulse_surveys').update(row).eq('id', rec.id)); else must(await supabase.from('pulse_surveys').insert({ ...row, created_by: me.id })); onSaved() }
    catch (e) { setErr(e.message); setBusy(false) }
  }
  const del = async () => { if (!window.confirm('Delete this survey?')) return; try { must(await supabase.from('pulse_surveys').delete().eq('id', rec.id)); onSaved() } catch (e) { setErr(e.message) } }
  return (
    <Modal title={rec ? 'Edit survey' : 'New pulse survey'} onClose={onClose} wide>
      <div className="form2">
        <label>Title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. December pulse check" /></label>
        <label>For<select value={f.campaign_id} onChange={(e) => setF({ ...f, campaign_id: e.target.value })}><option value="">Everyone</option>{(scope?.allCampaigns || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Opens<input type="date" value={f.opens_on} onChange={(e) => setF({ ...f, opens_on: e.target.value })} /></label>
        <label>Closes<input type="date" value={f.closes_on} onChange={(e) => setF({ ...f, closes_on: e.target.value })} /></label>
      </div>
      <div className="row wrap"><span className="small">Roles (none ticked = everyone):</span>{['agent', 'campaign_manager', 'ops_manager', 'support', 'executive'].map((r) => <label key={r} className="check"><input type="checkbox" checked={f.roles.includes(r)} onChange={(e) => setF({ ...f, roles: e.target.checked ? [...f.roles, r] : f.roles.filter((x) => x !== r) })} /> {ROLE_LABEL[r]}</label>)}</div>
      <label>Intro message<textarea rows={2} value={f.intro} onChange={(e) => setF({ ...f, intro: e.target.value })} placeholder="Why we're asking and what we'll do with the answers" /></label>
      <label className="check"><input type="checkbox" checked={f.anonymous} disabled={locked} onChange={(e) => setF({ ...f, anonymous: e.target.checked })} /> Anonymous (recommended): names are not saved with answers; results only show for groups of 3 or more</label>
      <h3>Questions</h3>
      {locked && <p className="muted small">{answered} people have answered, so the questions can no longer be changed.</p>}
      {f.questions.map((q, i) => (
        <div key={q.id} className="row pulse-edit">
          <span className="muted">{i + 1}.</span>
          <input className="grow" value={q.text} disabled={locked} onChange={(e) => setQ(i, 'text', e.target.value)} placeholder="Question" />
          <select value={q.type} disabled={locked} onChange={(e) => setQ(i, 'type', e.target.value)}>{Object.entries(QTYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          {!locked && <><button className="link" disabled={i === 0} onClick={() => move(i, -1)}>↑</button><button className="link" disabled={i === f.questions.length - 1} onClick={() => move(i, 1)}>↓</button><button className="link" onClick={() => setF({ ...f, questions: f.questions.filter((_, j) => j !== i) })}>Remove</button></>}
        </div>
      ))}
      {!locked && <button className="secondary" onClick={() => setF({ ...f, questions: [...f.questions, { id: qid(), text: '', type: 'scale5' }] })}>Add question</button>}
      <Err>{err}</Err>
      <div className="row">
        {(!rec || rec.status === 'draft') && <><button className="secondary" onClick={() => save('draft')} disabled={busy || !f.title.trim()}>Save as draft</button><button onClick={() => save('open')} disabled={busy || !f.title.trim() || !f.questions.some((q) => q.text.trim())}>Publish</button></>}
        {rec?.status === 'open' && <><button onClick={() => save()} disabled={busy}>Save</button><button className="secondary" onClick={() => save('closed')} disabled={busy}>Close survey</button></>}
        {rec?.status === 'closed' && <button className="secondary" onClick={() => save('open')} disabled={busy}>Reopen</button>}
        {rec && !locked && <button className="secondary" onClick={del}>Delete</button>}
      </div>
    </Modal>
  )
}

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

function Results({ s, scope, camps, canEdit, taken, onClose }) {
  const { data, error } = useLoad(() => supabase.rpc('pulse_results', { sid: s.id }).then(must), [s.id])
  const [camp, setCamp] = useState('')
  const rows = useMemo(() => (data || []).filter((r) => !camp || r.campaign_id === camp), [data, camp])
  const campOpts = [...new Set((data || []).map((r) => r.campaign_id).filter(Boolean))]
  const audience = (scope?.people || []).filter((p) => ACTIVE.includes(p.status) && p.role !== 'admin' && (!s.campaign_id || p.campaign_id === s.campaign_id) && (!s.roles?.length || s.roles.includes(p.role))).length
  const stats = s.questions.map((q) => {
    const vals = rows.map((r) => r.answers?.[q.id]).filter((v) => v != null && v !== '')
    if (q.type === 'text') return { q, comments: vals.filter((v) => String(v).trim()) }
    const nums = vals.map(Number)
    if (q.type === 'nps') { const pro = nums.filter((v) => v >= 9).length; const det = nums.filter((v) => v <= 6).length; return { q, n: nums.length, enps: nums.length ? Math.round((100 * (pro - det)) / nums.length) : null, pro, det, pas: nums.length - pro - det } }
    const dist = [1, 2, 3, 4, 5].map((k) => nums.filter((v) => v === k).length)
    return { q, n: nums.length, avg: avg(nums), fav: nums.length ? Math.round((100 * (dist[3] + dist[4])) / nums.length) : null, dist }
  })
  const exportCsv = () => downloadCsv(`pulse-${s.id}-results.csv`, stats.filter((x) => x.q.type !== 'text').map((x) => ({ question: x.q.text, type: QTYPE[x.q.type], answers: x.n,
    average_1_to_5: x.avg?.toFixed(2) ?? '', favourable_pct: x.fav ?? '', enps: x.enps ?? '', promoters: x.pro ?? '', passives: x.pas ?? '', detractors: x.det ?? '' })))
  return (
    <Modal title={`Results: ${s.title}`} onClose={onClose} wide>
      <div className="filters">
        {campOpts.length > 1 && <select value={camp} onChange={(e) => setCamp(e.target.value)}><option value="">All campaigns I can see</option>{campOpts.map((c) => <option key={c} value={c}>{camps[c]?.name || 'Other'}</option>)}</select>}
        <button className="secondary" onClick={exportCsv}>Export CSV</button>
      </div>
      <Err>{error}</Err>
      <p className="small"><b>{rows.length}</b> answers shown{canEdit ? ` · ${taken} answered of about ${audience} people (${audience ? Math.round((100 * taken) / audience) : 0}%)` : ''}.{s.anonymous ? ' Anonymous: campaigns with fewer than 3 answers are left out.' : ''}</p>
      {!rows.length ? <Empty>{data ? 'No results to show yet.' : 'Loading…'}</Empty> : stats.map((x, i) => (
        <div key={x.q.id} className="card pulse-q">
          <b>{i + 1}. {x.q.text}</b>
          {x.q.type === 'scale5' && <><p className="small">Average <b>{x.avg?.toFixed(1)}</b> of 5 · <b>{x.fav}%</b> agree or strongly agree · {x.n} answers</p>
            <div className="pulse-bars">{x.dist.map((c, k) => <div key={k} className="pulse-bar"><span className="small">{SCALE[k]}</span><div className="bar"><i style={{ width: `${x.n ? (100 * c) / x.n : 0}%` }} /></div><span className="small">{c}</span></div>)}</div></>}
          {x.q.type === 'nps' && <p className="small">Employee NPS <b className={x.enps >= 0 ? 'ok' : 'bad'}>{x.enps > 0 ? '+' : ''}{x.enps}</b> · {x.pro} promoters (9 to 10), {x.pas} passives (7 to 8), {x.det} detractors (0 to 6) · {x.n} answers</p>}
          {x.q.type === 'text' && (x.comments.length ? <ul className="pulse-comments">{x.comments.map((c, k) => <li key={k}>{c}</li>)}</ul> : <p className="muted small">No comments.</p>)}
        </div>
      ))}
    </Modal>
  )
}
