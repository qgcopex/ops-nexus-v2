import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId, ACTIVE } from '../lib/scope'
import { today, dayLabel, roleText } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { CampaignSelect, Err, Empty, Badge, Modal } from '../components/ui'
import SignaturePad from '../components/SignaturePad'

export const CTYPE = { coaching: 'Coaching', recognition: 'Recognition', verbal_warning: 'Verbal warning', written_warning: 'Written warning', final_warning: 'Final warning' }
const CKIND = { coaching: '', recognition: 'approved', verbal_warning: 'medium', written_warning: 'high', final_warning: 'critical' }
export const CSTEP = { draft: 'Draft (saved, not sent)', pending_employee: 'Waiting for employee', pending_validation: 'Waiting for Ops Manager', closed: 'Closed' }
const STEPKIND = { draft: '', pending_employee: 'submitted', pending_validation: 'open', closed: 'approved' }
const AREAS = ['Performance', 'Quality', 'Attendance', 'ZTP', 'Behavior', 'Process / SOP', 'Other']
const longDate = (d) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '')
const fmtStamp = (t) => (t ? new Date(t).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) : '')

export default function Coaching() {
  const { me, access, loadTasks } = useAuth()
  const canEdit = access('coaching') === 'edit'; const own = access('coaching') === 'own'
  const scope = useLoad(() => loadScope(), [])
  const [camp, setCamp] = useState(''); const [type, setType] = useState(''); const [step, setStep] = useState(''); const [q, setQ] = useState('')
  const [openId, setOpenId] = useState(null); const [editing, setEditing] = useState(null)
  const { data, error, reload } = useLoad(async () => {
    const [logs, val] = await Promise.all([
      supabase.from('coaching_logs').select('id,employee_id,campaign_id,coach_id,session_date,type,topic,related_metric,is_pip,follow_up_date,status,employee_snapshot,coach_name').order('session_date', { ascending: false }).order('id', { ascending: false }).limit(1000).then(must),
      supabase.from('coaching_logs').select('id,campaign_id,coach_id,employee_id').eq('status', 'pending_validation').then(must),
    ])
    const checks = await Promise.all(val.map((r) => supabase.rpc('can_validate_coaching', { cid: r.campaign_id, coach: r.coach_id, emp: r.employee_id }).then((x) => (x.data ? r.id : null))))
    return { logs, canValidate: new Set(checks.filter(Boolean)) }
  }, [])
  const people = byId(scope.data?.allPeople); const camps = byId(scope.data?.allCampaigns)
  const nameOf = (r) => people[r.employee_id]?.full_name || r.employee_snapshot?.full_name || (r.employee_id === me.id ? me.full_name : '–')
  const waitingOnMe = (r) => (r.status === 'draft' && r.coach_id === me.id) || (r.status === 'pending_employee' && r.employee_id === me.id) || (r.status === 'pending_validation' && data?.canValidate.has(r.id))
  const rows = useMemo(() => (data?.logs || []).filter((r) => (!camp || r.campaign_id === camp) && (!type || r.type === type)
    && (!step || (step === 'mine' ? waitingOnMe(r) : r.status === step)) && (!q || nameOf(r).toLowerCase().includes(q.toLowerCase()))), [data, camp, type, step, q, scope.data])
  const refresh = () => { reload(); loadTasks() }
  const dueFollowUps = rows.filter((r) => r.follow_up_date && r.follow_up_date <= today() && r.status === 'closed').length
  const mineCount = (data?.logs || []).filter(waitingOnMe).length
  return (
    <div>
      <div className="row between"><h1>{own ? 'My coaching' : 'Coaching'}</h1>{canEdit && <button onClick={() => setEditing({})}>New coaching log</button>}</div>
      <div className="filters">
        {!own && <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} />}
        <select value={step} onChange={(e) => setStep(e.target.value)}><option value="">Any step</option><option value="mine">Waiting for me ({mineCount})</option>{Object.entries(CSTEP).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{Object.entries(CTYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {!own && <input placeholder="Search employee" value={q} onChange={(e) => setQ(e.target.value)} />}
        {!own && <button className="secondary" onClick={() => downloadCsv('coaching.csv', rows.map((r) => ({ date: r.session_date, employee: nameOf(r), campaign: camps[r.campaign_id]?.name, type: CTYPE[r.type], pip: r.is_pip ? 'Yes' : '', area: r.related_metric, topic: r.topic, coach: people[r.coach_id]?.full_name, follow_up: r.follow_up_date, step: CSTEP[r.status] })))}>Export CSV</button>}
      </div>
      <Err>{error || scope.error}</Err>
      {mineCount > 0 && <p className="notice">{mineCount} coaching log{mineCount > 1 ? 's are' : ' is'} waiting for you. <button className="link" onClick={() => setStep('mine')}>Show them</button></p>}
      {!own && <div className="stats">
        <div className="stat"><span>Logs</span><b>{rows.length}</b></div>
        <div className="stat"><span>Warnings / PIP</span><b>{rows.filter((r) => r.type.endsWith('warning') || r.is_pip).length}</b></div>
        <div className="stat"><span>Not yet closed</span><b>{rows.filter((r) => r.status !== 'closed').length}</b></div>
        <div className="stat"><span>Follow-ups due</span><b>{dueFollowUps}</b></div>
      </div>}
      {!rows.length ? <Empty>No coaching logs here.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Date</th>{!own && <th>Employee</th>}<th>Type</th><th>Topic</th><th>Coach</th><th>Follow-up</th><th>Step</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="click" onClick={() => setOpenId(r.id)}>
              <td>{dayLabel(r.session_date)}</td>{!own && <td>{nameOf(r)}<div className="muted small">{camps[r.campaign_id]?.name}</div></td>}
              <td><Badge kind={CKIND[r.type]}>{CTYPE[r.type]}</Badge>{r.is_pip && <> <Badge kind="critical">PIP</Badge></>}</td>
              <td>{r.topic}<div className="muted small">{r.related_metric}</div></td>
              <td>{people[r.coach_id]?.full_name || r.coach_name || '–'}</td>
              <td className={r.follow_up_date && r.follow_up_date <= today() && r.status === 'closed' ? 'bad' : ''}>{r.follow_up_date ? dayLabel(r.follow_up_date) : '–'}</td>
              <td><Badge kind={STEPKIND[r.status]}>{CSTEP[r.status]}</Badge>{waitingOnMe(r) && <div className="small strong-orange">Your turn</div>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {editing && <CoachingForm me={me} scope={scope.data} rec={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); refresh(); if (id) setOpenId(id) }} />}
      {openId && <CoachingDetail id={openId} me={me} camps={camps} people={people} onEdit={(r) => { setOpenId(null); setEditing(r) }} onClose={() => { setOpenId(null); refresh() }} />}
    </div>
  )
}

// Who can be coached: agents of the campaign; Ops Managers and Admins can also pick the campaign's managers.
function coachable(me, scope, campaignId) {
  const people = scope?.people || []
  const staffIds = new Set((scope?.staff || []).filter((s) => s.campaign_id === campaignId).map((s) => s.employee_id))
  const managersToo = ['ops_manager', 'admin'].includes(me.role)
  return people.filter((p) => p.id !== me.id && ACTIVE.includes(p.status) && (
    (p.role === 'agent' && p.campaign_id === campaignId)
    || (managersToo && ['campaign_manager', 'ops_manager'].includes(p.role) && (staffIds.has(p.id) || p.campaign_id === campaignId))))
}

function CoachingForm({ me, scope, rec, onClose, onSaved }) {
  const blank = { campaign_id: scope?.campaigns[0]?.id || '', employee_id: '', session_date: today(), type: 'coaching', is_pip: false, related_metric: 'Performance', topic: '', successes: '', opportunities: '', feedback_rca: '', action_plan: '', target_date: '', follow_up_date: '' }
  const [f, setF] = useState(rec ? Object.fromEntries(Object.keys(blank).map((k) => [k, rec[k] ?? blank[k]])) : blank)
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const list = coachable(me, scope, f.campaign_id)
  const save = async (andReview) => {
    setErr(''); setBusy(true)
    const row = { ...f, target_date: f.target_date || null, follow_up_date: f.follow_up_date || null }
    try {
      const saved = rec
        ? must(await supabase.from('coaching_logs').update(row).eq('id', rec.id).select('id').single())
        : must(await supabase.from('coaching_logs').insert({ ...row, coach_id: me.id }).select('id').single())
      onSaved(andReview ? saved.id : null)
    } catch (e) { setErr(e.message); setBusy(false) }
  }
  return (
    <Modal title={rec ? 'Edit coaching draft' : 'New coaching log'} onClose={onClose}>
      <div className="form2">
        <label>Campaign<CampaignSelect campaigns={scope?.campaigns || []} value={f.campaign_id} onChange={(v) => setF({ ...f, campaign_id: v, employee_id: '' })} all={false} /></label>
        <label>Employee<select value={f.employee_id} onChange={set('employee_id')}><option value="">Choose…</option>{list.map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.role !== 'agent' ? ` (${roleText(p)})` : ''}</option>)}</select></label>
        <label>Session date<input type="date" value={f.session_date} onChange={set('session_date')} /></label>
        <label>Type<select value={f.type} onChange={set('type')}>{Object.entries(CTYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Area<select value={f.related_metric} onChange={set('related_metric')}>{AREAS.map((m) => <option key={m}>{m}</option>)}</select></label>
        <label>Topic<input value={f.topic} onChange={set('topic')} placeholder="e.g. Below target on claims worked" /></label>
      </div>
      <label className="check"><input type="checkbox" checked={f.is_pip} onChange={(e) => setF({ ...f, is_pip: e.target.checked })} /> Performance Improvement Plan (PIP)</label>
      <label>Successes<textarea rows={3} value={f.successes} onChange={set('successes')} placeholder="What the employee is doing well" /></label>
      <label>Opportunities<textarea rows={3} value={f.opportunities} onChange={set('opportunities')} placeholder="What needs to improve, with facts, dates and numbers" /></label>
      <label>Manager feedback and root cause (RCA)<textarea rows={4} value={f.feedback_rca} onChange={set('feedback_rca')} placeholder="Your feedback, and why it happened (skill, will, process, system…)" /></label>
      <label>Action plan<textarea rows={3} value={f.action_plan} onChange={set('action_plan')} placeholder="Specific steps, who does what, by when" /></label>
      <div className="form2"><label>Target date<input type="date" value={f.target_date} onChange={set('target_date')} /></label><label>Follow-up date<input type="date" value={f.follow_up_date} onChange={set('follow_up_date')} /></label></div>
      <p className="muted small"><b>Save as draft</b> if the 1-on-1 hasn't happened yet: only you can see it, and you can open it from the list (step "Draft") to finish the RCA and action plan after the session. <b>Save and review</b> opens the coaching document so you can sign and send it.</p>
      <Err>{err}</Err>
      <div className="row"><button className="secondary" onClick={() => save(false)} disabled={busy || !f.employee_id || !f.topic}>Save as draft</button>
        <button onClick={() => save(true)} disabled={busy || !f.employee_id || !f.topic}>{busy ? 'Saving…' : 'Save and review'}</button></div>
    </Modal>
  )
}

function CoachingDetail({ id, me, camps, people, onEdit, onClose }) {
  const { data: r, error, reload } = useLoad(async () => {
    const rec = must(await supabase.from('coaching_logs').select('*').eq('id', id).single())
    const canValidate = rec.status === 'pending_validation'
      ? (await supabase.rpc('can_validate_coaching', { cid: rec.campaign_id, coach: rec.coach_id, emp: rec.employee_id })).data : false
    return { ...rec, canValidate }
  }, [id])
  const [err, setErr] = useState('')
  if (!r) return <Modal title="Coaching log" onClose={onClose}><Err>{error}</Err></Modal>
  const del = async () => { if (!window.confirm('Delete this draft?')) return; try { must(await supabase.from('coaching_logs').delete().eq('id', r.id)); onClose() } catch (e) { setErr(e.message) } }
  const isCoach = r.coach_id === me.id; const isEmp = r.employee_id === me.id
  return (
    <Modal title="Coaching document" onClose={onClose} wide>
      <div className="row no-print">
        <button className="secondary" onClick={() => window.print()}>Print / save as PDF</button>
        {isCoach && r.status === 'draft' && <><button className="secondary" onClick={() => onEdit(r)}>Edit</button><button className="secondary" onClick={del}>Delete draft</button></>}
      </div>
      <CoachingDocument r={r} me={me} camps={camps} people={people} />
      <div className="no-print">
        {isCoach && r.status === 'draft' && (!r.feedback_rca?.trim() || !r.action_plan?.trim()) && <p className="notice">This is a draft. After your session with the employee, click <b>Edit</b> to complete the manager feedback / RCA and the action plan, then sign and send it.</p>}
        {isCoach && r.status === 'draft' && r.feedback_rca?.trim() && r.action_plan?.trim() && <SignStep title="Sign and send to the employee" button="Sign and send" note="Once you sign, the content is locked and the employee is asked to review, commit and sign."
          onSign={async ({ sig, name }) => must(await supabase.rpc('coaching_coach_sign', { log_id: r.id, sig, signed_name: name }))} defaultName={me.full_name} done={reload} />}
        {isEmp && r.status === 'pending_employee' && <SignStep title="Your commitment and signature" button="Sign and submit" withText="My commitment" textPlaceholder="What you commit to do, and by when"
          note="By signing you confirm this coaching was discussed with you. Your commitment and signature go to your Operations Manager."
          onSign={async ({ sig, name, text }) => must(await supabase.rpc('coaching_employee_sign', { log_id: r.id, commit_text: text, sig, signed_name: name }))} defaultName={me.full_name} done={reload} />}
        {r.canValidate && <SignStep title="Validate, sign and close" button="Validate and close" withText="Validation notes (optional)" optionalText textPlaceholder="Anything you checked or want on record"
          note="Check that the facts, RCA and action plan are complete and the employee signed. Closing makes the document final."
          onSign={async ({ sig, name, text }) => must(await supabase.rpc('coaching_validate', { log_id: r.id, note: text, sig, signed_name: name }))} defaultName={me.full_name} done={reload} />}
        {r.status === 'pending_validation' && !r.canValidate && !isEmp && <p className="muted small">Waiting for an Operations Manager assigned to this campaign (or an Admin) to validate and close.</p>}
        {isEmp && r.status === 'pending_validation' && <p className="muted small">Thanks, you've signed. It's now with your Operations Manager.</p>}
        <Err>{err || error}</Err>
      </div>
    </Modal>
  )
}

function SignStep({ title, button, note, withText, optionalText, textPlaceholder, onSign, defaultName, done }) {
  const [sig, setSig] = useState(null); const [name, setName] = useState(defaultName || ''); const [text, setText] = useState('')
  const [agree, setAgree] = useState(false); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const go = async () => { setErr(''); setBusy(true); try { await onSign({ sig, name, text }); done() } catch (e) { setErr(e.message) } setBusy(false) }
  const ready = sig && name.trim() && agree && (optionalText || !withText || text.trim())
  return (
    <div className="card sign-step">
      <h3>{title}</h3>
      {withText && <label>{withText}<textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={textPlaceholder} /></label>}
      <label>Full name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div><span className="small">Draw your signature</span><SignaturePad onChange={setSig} /></div>
      <label className="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I agree that this electronic signature is my signature on this coaching document.</label>
      <p className="muted small">{note}</p>
      <Err>{err}</Err>
      <button onClick={go} disabled={!ready || busy}>{busy ? 'Saving…' : button}</button>
    </div>
  )
}

// The printable coaching document.
export function CoachingDocument({ r, me, camps, people }) {
  const live = people[r.employee_id] || (r.employee_id === me.id ? me : null)
  const e = r.employee_snapshot || (live ? { employee_id: live.employee_id, full_name: live.full_name, role: live.role, position: live.position, campaign: camps[r.campaign_id]?.name, hire_date: live.hire_date } : {})
  const Field = ({ label, children }) => <div className="doc-field"><span>{label}</span><b>{children || '–'}</b></div>
  const Block = ({ title, text, big }) => <section className={big ? 'big-block' : ''}><h4>{title}</h4><p className="pre">{text || '–'}</p></section>
  const Sig = ({ label, name, img, at }) => (
    <div className="doc-sig">
      <div className="doc-sig-img">{img ? <img src={img} alt={`Signature of ${name}`} /> : <span className="muted small">Not signed yet</span>}</div>
      <b>{name || ' '}</b><span>{label}</span>{at && <span className="muted small">Signed {fmtStamp(at)}</span>}
    </div>
  )
  return (
    <div className="doc">
      <header className="doc-head">
        <img src="/logo-full.png" alt="Trualliant" />
        <div><h2>{r.type === 'coaching' || r.type === 'recognition' ? 'Coaching Log' : 'Coaching and Disciplinary Action Form'}</h2><span className="muted small">Ref CL-{String(r.id).padStart(5, '0')} · {CSTEP[r.status]}</span></div>
      </header>
      <h4 className="doc-section">Employee details</h4>
      <div className="doc-grid">
        <Field label="Employee name">{e.full_name}</Field><Field label="Employee ID">{e.employee_id}</Field>
        <Field label="Position">{e.position || (e.role ? roleText(e) : '')}</Field><Field label="Campaign">{e.campaign || camps[r.campaign_id]?.name}</Field>
      </div>
      <h4 className="doc-section">Coaching details</h4>
      <div className="doc-grid">
        <Field label="Session date">{longDate(r.session_date)}</Field><Field label="Type">{CTYPE[r.type]}</Field>
        <Field label="Area">{r.related_metric}</Field><Field label="PIP">{r.is_pip ? 'Yes, Performance Improvement Plan' : 'No'}</Field>
        <Field label="Topic">{r.topic}</Field><Field label="Coach">{r.coach_name || people[r.coach_id]?.full_name || (r.coach_id === me.id ? me.full_name : '')}</Field>
        <Field label="Target date">{longDate(r.target_date)}</Field><Field label="Follow-up date">{longDate(r.follow_up_date)}</Field>
      </div>
      <Block title="Successes" text={r.successes} />
      <Block title="Opportunities" text={r.opportunities} />
      <Block big title="Manager feedback and root cause (RCA)" text={r.feedback_rca} />
      <Block big title="Action plan" text={r.action_plan} />
      {r.details && <Block title="Discussion notes" text={r.details} />}
      <Block big title="Employee commitment" text={r.commitment} />
      {r.validator_note && <Block title="Operations Manager validation notes" text={r.validator_note} />}
      <h4 className="doc-section">Signatures</h4>
      <div className="doc-sigs">
        <Sig label="Coach / Manager" name={r.coach_name} img={r.coach_signature} at={r.coach_signed_at} />
        <Sig label="Employee" name={r.employee_name} img={r.employee_signature} at={r.employee_signed_at} />
        <Sig label="Operations Manager" name={r.validator_name} img={r.validator_signature} at={r.validated_at} />
      </div>
    </div>
  )
}
