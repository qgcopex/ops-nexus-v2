import { Fragment, useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId, ACTIVE } from '../lib/scope'
import { today, dayLabel, pct } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import { CampaignSelect, Err, Empty, Badge, Modal, AgentResponse } from '../components/ui'

export const QA_STATUS = { completed: 'Awaiting agent', acknowledged: 'Acknowledged', disputed: 'Disputed', dispute_upheld: 'Dispute upheld', dispute_rejected: 'Dispute rejected' }
const monthStart = () => today().slice(0, 8) + '01'

export default function Quality() {
  const { me, access } = useAuth()
  const canEdit = access('qa') === 'edit'
  const own = access('qa') === 'own'
  const scope = useLoad(() => loadScope(), [])
  const [from, setFrom] = useState(monthStart()); const [to, setTo] = useState(today())
  const [camp, setCamp] = useState(''); const [status, setStatus] = useState('')
  const [open, setOpen] = useState(null); const [adding, setAdding] = useState(false); const [forms, setForms] = useState(false)
  const { data, error, reload } = useLoad(async () => ({
    audits: must(await supabase.from('qa_audits').select('*').gte('audit_date', from).lte('audit_date', to).order('audit_date', { ascending: false }).limit(1000)),
    forms: must(await supabase.from('qa_forms').select('*').order('name')),
  }), [from, to])
  const people = byId(scope.data?.allPeople); const camps = byId(scope.data?.allCampaigns); const formsById = byId(data?.forms)
  const rows = useMemo(() => (data?.audits || []).filter((a) => (!camp || a.campaign_id === camp) && (!status || a.status === status)), [data, camp, status])
  const avg = rows.length ? rows.reduce((s, a) => s + Number(a.score || 0), 0) / rows.length : null
  const passed = rows.filter((a) => Number(a.score) >= (formsById[a.form_id]?.passing_score ?? 90)).length

  return (
    <div>
      <div className="row between"><h1>{own ? 'My quality audits' : 'Quality audits'}</h1>
        {canEdit && <div className="row"><button onClick={() => setAdding(true)}>New audit</button><button className="secondary" onClick={() => setForms(true)}>QA forms</button></div>}
      </div>
      <div className="filters">
        <label className="inline">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="inline">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {!own && <CampaignSelect campaigns={scope.data?.campaigns || []} value={camp} onChange={setCamp} />}
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option>{Object.entries(QA_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {!own && <button className="secondary" onClick={() => downloadCsv('qa-audits.csv', rows.map((a) => ({ date: a.audit_date, agent: people[a.employee_id]?.full_name, campaign: camps[a.campaign_id]?.name, form: formsById[a.form_id]?.name, reference: a.transaction_ref, score: a.score, critical_fail: a.critical_fail, status: QA_STATUS[a.status], auditor: people[a.auditor_id]?.full_name })))}>Export CSV</button>}
      </div>
      <Err>{error || scope.error}</Err>
      <div className="stats">
        <div className="stat"><span>Audits</span><b>{rows.length}</b></div>
        <div className="stat"><span>Average score</span><b>{pct(avg)}</b></div>
        <div className="stat"><span>Passed</span><b>{rows.length ? pct((100 * passed) / rows.length) : '–'}</b><small>{passed} of {rows.length}</small></div>
        <div className="stat"><span>Disputed</span><b>{rows.filter((a) => a.status === 'disputed').length}</b></div>
      </div>
      {!rows.length ? <Empty>No audits for these dates.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Date</th>{!own && <th>Agent</th>}<th>Campaign</th><th>Reference</th><th>Score</th><th>Status</th><th>Auditor</th></tr></thead>
          <tbody>{rows.map((a) => { const pass = Number(a.score) >= (formsById[a.form_id]?.passing_score ?? 90); return (
            <tr key={a.id} className="click" onClick={() => setOpen(a)}>
              <td>{dayLabel(a.audit_date)}</td>{!own && <td>{people[a.employee_id]?.full_name}</td>}<td>{camps[a.campaign_id]?.name}</td><td>{a.transaction_ref}</td>
              <td><Badge kind={pass ? 'approved' : 'rejected'}>{pct(a.score)}</Badge>{a.critical_fail && <> <Badge kind="critical">Critical</Badge></>}</td>
              <td><Badge kind={a.status === 'disputed' ? 'open' : a.status === 'completed' ? 'submitted' : 'approved'}>{QA_STATUS[a.status]}</Badge></td>
              <td>{people[a.auditor_id]?.full_name || '–'}</td>
            </tr>
          ) })}</tbody>
        </table></div>
      )}
      {open && <AuditDetail audit={open} me={me} canEdit={canEdit} form={formsById[open.form_id]} people={people} onClose={() => { setOpen(null); reload() }} />}
      {adding && <NewAudit me={me} scope={scope.data} forms={(data?.forms || []).filter((f) => f.active)} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload() }} />}
      {forms && <FormBuilder campaigns={scope.data?.campaigns || []} onClose={() => { setForms(false); reload() }} />}
    </div>
  )
}

function NewAudit({ me, scope, forms, onClose, onSaved }) {
  const [camp, setCamp] = useState(scope?.campaigns[0]?.id || '')
  const usable = forms.filter((f) => !f.campaign_id || f.campaign_id === camp)
  const [formId, setFormId] = useState('')
  const form = usable.find((f) => f.id === formId) || usable[0]
  const { data: criteria } = useLoad(async () => form ? must(await supabase.from('qa_criteria').select('*').eq('form_id', form.id).order('sort')) : [], [form?.id])
  const [f, setF] = useState({ employee_id: '', audit_date: today(), transaction_ref: '', transaction_date: '', comments: '' })
  const [items, setItems] = useState({})
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const agents = (scope?.people || []).filter((p) => p.role === 'agent' && p.campaign_id === camp && ACTIVE.includes(p.status))
  const live = useMemo(() => {
    let yes = 0, tot = 0, crit = false
    for (const c of criteria || []) { const r = items[c.id]?.result || 'yes'; if (r === 'na') continue; tot += Number(c.weight); if (r === 'yes') yes += Number(c.weight); if (r === 'no' && c.is_critical) crit = true }
    return crit ? 0 : tot ? (100 * yes) / tot : null
  }, [criteria, items])
  const save = async () => {
    setBusy(true); setErr('')
    try {
      const a = must(await supabase.from('qa_audits').insert({ form_id: form.id, campaign_id: camp, employee_id: f.employee_id, auditor_id: me.id, audit_date: f.audit_date, transaction_ref: f.transaction_ref || null, transaction_date: f.transaction_date || null, comments: f.comments || null }).select().single())
      must(await supabase.from('qa_audit_items').insert(criteria.map((c) => ({ audit_id: a.id, criterion_id: c.id, result: items[c.id]?.result || 'yes', comment: items[c.id]?.comment || null }))))
      must(await supabase.rpc('score_qa_audit', { aid: a.id }))
      onSaved()
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const setItem = (id, k, v) => setItems({ ...items, [id]: { ...items[id], [k]: v } })
  let lastSection = null
  return (
    <Modal title="New quality audit" onClose={onClose}>
      <div className="form2">
        <label>Campaign<CampaignSelect campaigns={scope?.campaigns || []} value={camp} onChange={(v) => { setCamp(v); setF({ ...f, employee_id: '' }) }} all={false} /></label>
        <label>Agent<select value={f.employee_id} onChange={(e) => setF({ ...f, employee_id: e.target.value })}><option value="">Choose…</option>{agents.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
        <label>QA form<select value={form?.id || ''} onChange={(e) => { setFormId(e.target.value); setItems({}) }}>{usable.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label>Audit date<input type="date" value={f.audit_date} onChange={(e) => setF({ ...f, audit_date: e.target.value })} /></label>
        <label>Claim / call / ticket no.<input value={f.transaction_ref} onChange={(e) => setF({ ...f, transaction_ref: e.target.value })} placeholder="No patient details" /></label>
        <label>Transaction date<input type="date" value={f.transaction_date} onChange={(e) => setF({ ...f, transaction_date: e.target.value })} /></label>
      </div>
      {!usable.length ? <Empty>No QA form for this campaign yet. Create one under "QA forms".</Empty> : (
        <table className="qa-items"><thead><tr><th>Criterion</th><th>Weight</th><th>Result</th><th>Comment</th></tr></thead><tbody>
          {(criteria || []).map((c) => { const head = c.section && c.section !== lastSection; lastSection = c.section; const r = items[c.id]?.result || 'yes'; return (
            <Fragment key={c.id}>{head && <tr><td colSpan={4} className="section-row">{c.section}</td></tr>}
              <tr><td>{c.label}{c.is_critical && <> <Badge kind="critical">Critical</Badge></>}</td><td>{c.weight}</td>
                <td><div className="seg">{['yes', 'no', 'na'].map((v) => <button key={v} type="button" className={r === v ? `on ${v}` : 'secondary'} onClick={() => setItem(c.id, 'result', v)}>{v === 'na' ? 'N/A' : v === 'yes' ? 'Yes' : 'No'}</button>)}</div></td>
                <td><input value={items[c.id]?.comment || ''} onChange={(e) => setItem(c.id, 'comment', e.target.value)} /></td></tr></Fragment>
          ) })}
        </tbody></table>
      )}
      <label>Overall feedback<textarea rows={3} value={f.comments} onChange={(e) => setF({ ...f, comments: e.target.value })} /></label>
      <p><strong>Score: {pct(live)}</strong> <span className="muted small">(passing {form?.passing_score ?? 90}%)</span></p>
      <Err>{err}</Err>
      <button onClick={save} disabled={busy || !f.employee_id || !form || !criteria?.length}>{busy ? 'Saving…' : 'Save audit'}</button>
    </Modal>
  )
}

function AuditDetail({ audit, me, canEdit, form, people, onClose }) {
  const [a, setA] = useState(audit)
  const [err, setErr] = useState('')
  const { data: items } = useLoad(async () => must(await supabase.from('qa_audit_items').select('result,comment,qa_criteria(label,section,weight,is_critical,sort)').eq('audit_id', audit.id)).sort((x, y) => x.qa_criteria.sort - y.qa_criteria.sort), [audit.id])
  const decide = async (status) => { setErr(''); try { setA(must(await supabase.from('qa_audits').update({ status }).eq('id', a.id).select().single())) } catch (e) { setErr(e.message) } }
  const mine = a.employee_id === me.id
  return (
    <Modal title={`Audit · ${people[a.employee_id]?.full_name || 'Me'} · ${dayLabel(a.audit_date)}`} onClose={onClose}>
      <p><Badge kind={Number(a.score) >= (form?.passing_score ?? 90) ? 'approved' : 'rejected'}>{pct(a.score)}</Badge> {a.critical_fail && <Badge kind="critical">Critical fail</Badge>} <Badge>{QA_STATUS[a.status]}</Badge></p>
      <p className="muted small">{form?.name} · Ref {a.transaction_ref || '–'} · Auditor {people[a.auditor_id]?.full_name || '–'}</p>
      <table><thead><tr><th>Criterion</th><th>Result</th><th>Comment</th></tr></thead><tbody>
        {(items || []).map((i, k) => <tr key={k}><td>{i.qa_criteria.label}{i.qa_criteria.is_critical && ' (critical)'}</td><td><Badge kind={i.result === 'yes' ? 'approved' : i.result === 'no' ? 'rejected' : ''}>{i.result === 'na' ? 'N/A' : i.result}</Badge></td><td>{i.comment}</td></tr>)}
      </tbody></table>
      {a.comments && <><h4>Feedback</h4><p className="pre">{a.comments}</p></>}
      {a.agent_comment && <><h4>Agent's comment</h4><p className="pre">{a.agent_comment}</p></>}
      {mine && a.status === 'completed' && <AgentResponse kind="qa" record={a} onDone={onClose} />}
      {canEdit && a.status === 'disputed' && <div className="row"><button onClick={() => decide('dispute_upheld')}>Uphold dispute</button><button className="secondary" onClick={() => decide('dispute_rejected')}>Reject dispute</button></div>}
      {canEdit && a.status === 'disputed' && <p className="muted small">If you uphold the dispute, log a corrected audit for the same reference so the score is right.</p>}
      <Err>{err}</Err>
    </Modal>
  )
}

function FormBuilder({ campaigns, onClose }) {
  const [err, setErr] = useState('')
  const { data: forms, reload } = useLoad(async () => must(await supabase.from('qa_forms').select('*, qa_criteria(*)').order('name')), [])
  const [sel, setSel] = useState(null)
  const [nf, setNf] = useState({ name: '', campaign_id: '', passing_score: 90 })
  const [nc, setNc] = useState({ section: '', label: '', weight: 1, is_critical: false })
  const run = async (p) => { setErr(''); try { must(await p); reload() } catch (e) { setErr(e.message) } }
  const form = forms?.find((f) => f.id === sel)
  return (
    <Modal title="QA forms" onClose={onClose}>
      <p className="muted small">A form is the checklist auditors score. Weight sets how much each item counts. A "No" on a critical item makes the whole audit 0.</p>
      <div className="row">
        <select value={sel || ''} onChange={(e) => setSel(e.target.value || null)}><option value="">Choose a form…</option>{(forms || []).map((f) => <option key={f.id} value={f.id}>{f.name}{f.active ? '' : ' (inactive)'}</option>)}</select>
      </div>
      {form && (
        <div className="card">
          <div className="row between"><strong>{form.name}</strong><span className="muted small">{campaigns.find((c) => c.id === form.campaign_id)?.name || 'All campaigns'} · pass {form.passing_score}%</span>
            <label className="check"><input type="checkbox" checked={form.active} onChange={(e) => run(supabase.from('qa_forms').update({ active: e.target.checked }).eq('id', form.id))} /> active</label></div>
          <table><thead><tr><th>Section</th><th>Item</th><th>Weight</th><th>Critical</th><th></th></tr></thead><tbody>
            {[...form.qa_criteria].sort((a, b) => a.sort - b.sort).map((c) => <tr key={c.id}><td>{c.section}</td><td>{c.label}</td><td>{c.weight}</td><td>{c.is_critical ? 'Yes' : ''}</td><td><button className="link" onClick={() => run(supabase.from('qa_criteria').delete().eq('id', c.id))}>Remove</button></td></tr>)}
          </tbody></table>
          <div className="row">
            <input placeholder="Section (optional)" value={nc.section} onChange={(e) => setNc({ ...nc, section: e.target.value })} />
            <input placeholder="Item, e.g. Correct claim status" value={nc.label} onChange={(e) => setNc({ ...nc, label: e.target.value })} />
            <input className="num" type="number" min="0" value={nc.weight} onChange={(e) => setNc({ ...nc, weight: e.target.value })} />
            <label className="check"><input type="checkbox" checked={nc.is_critical} onChange={(e) => setNc({ ...nc, is_critical: e.target.checked })} /> critical</label>
            <button disabled={!nc.label} onClick={() => { run(supabase.from('qa_criteria').insert({ form_id: form.id, section: nc.section || null, label: nc.label, weight: Number(nc.weight) || 0, is_critical: nc.is_critical, sort: form.qa_criteria.length })); setNc({ ...nc, label: '', is_critical: false }) }}>Add item</button>
          </div>
        </div>
      )}
      <h4>New form</h4>
      <div className="row">
        <input placeholder="Form name" value={nf.name} onChange={(e) => setNf({ ...nf, name: e.target.value })} />
        <select value={nf.campaign_id} onChange={(e) => setNf({ ...nf, campaign_id: e.target.value })}><option value="">All campaigns</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <label className="inline">Pass %<input className="num" type="number" value={nf.passing_score} onChange={(e) => setNf({ ...nf, passing_score: e.target.value })} /></label>
        <button disabled={!nf.name} onClick={async () => { setErr(''); try { const f = must(await supabase.from('qa_forms').insert({ name: nf.name, campaign_id: nf.campaign_id || null, passing_score: Number(nf.passing_score) || 90 }).select().single()); setNf({ name: '', campaign_id: '', passing_score: 90 }); await reload(); setSel(f.id) } catch (e) { setErr(e.message) } }}>Create</button>
      </div>
      <Err>{err}</Err>
    </Modal>
  )
}
