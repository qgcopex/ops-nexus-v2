import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId, ACTIVE } from '../lib/scope'
import { fmtDateTime } from '../lib/format'
import { Err, Empty, Badge, Modal } from '../components/ui'
import SignaturePad from '../components/SignaturePad'

export const KB_CAT = { sop: 'SOP', process: 'Process / workflow', client_rules: 'Client rules', policy: 'Policy', faq: 'FAQ', training: 'Training material', other: 'Other' }
const ST = { draft: 'Draft', published: 'Published', archived: 'Archived' }

export default function Knowledge() {
  const { me, access } = useAuth()
  const canEdit = access('kb') === 'edit'
  const scope = useLoad(() => loadScope(), [])
  const { data, error, reload } = useLoad(async () => ({
    articles: must(await supabase.from('kb_articles').select('id,title,category,campaign_id,tags,status,version,needs_ack,ack_for,file_name,updated_at,published_at,created_by').order('updated_at', { ascending: false })),
    reads: must(await supabase.from('kb_reads').select('article_id,employee_id,version')),
  }), [])
  const [camp, setCamp] = useState(''); const [cat, setCat] = useState(''); const [st, setSt] = useState(''); const [q, setQ] = useState('')
  const [open, setOpen] = useState(null); const [edit, setEdit] = useState(null)
  const camps = byId(scope.data?.allCampaigns)
  const readByMe = useMemo(() => new Set((data?.reads || []).filter((r) => r.employee_id === me.id).map((r) => `${r.article_id}|${r.version}`)), [data, me.id])
  const isUnread = (a) => a.status === 'published' && a.needs_ack && forMe(a, me.id) && !readByMe.has(`${a.id}|${a.version}`)
  const rows = (data?.articles || []).filter((a) => (!camp || a.campaign_id === camp || (camp === 'all' && !a.campaign_id)) && (!cat || a.category === cat)
    && (!st ? a.status !== 'archived' : st === 'unread' ? isUnread(a) : a.status === st)
    && (!q || `${a.title} ${a.tags || ''}`.toLowerCase().includes(q.toLowerCase())))
  const unread = (data?.articles || []).filter(isUnread).length
  return (
    <div>
      <div className="row between"><h1>SOP / Knowledge base</h1>{canEdit && <button onClick={() => setEdit({})}>New article</button>}</div>
      <div className="filters">
        <input placeholder="Search title or tag" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={camp} onChange={(e) => setCamp(e.target.value)}><option value="">All campaigns</option><option value="all">For everyone</option>{(scope.data?.campaigns || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{Object.entries(KB_CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={st} onChange={(e) => setSt(e.target.value)}><option value="">Current</option><option value="unread">Waiting for my signature ({unread})</option>{canEdit && Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      <Err>{error || scope.error}</Err>
      {unread > 0 && <p className="notice">{unread} article{unread > 1 ? 's' : ''} for you to read and sign. <button className="link" onClick={() => setSt('unread')}>Show them</button></p>}
      {!rows.length ? <Empty>{data ? 'No articles here yet.' : 'Loading…'}</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Title</th><th>Category</th><th>For</th><th>Updated</th>{canEdit && <th>Status</th>}<th></th></tr></thead>
          <tbody>{rows.map((a) => (
            <tr key={a.id} className="click" onClick={() => setOpen(a.id)}>
              <td><b>{a.title}</b>{a.file_name && <span title={a.file_name}> 📎</span>}{a.tags && <div className="muted small">{a.tags}</div>}</td><td>{KB_CAT[a.category]}</td>
              <td>{a.campaign_id ? camps[a.campaign_id]?.name : 'Everyone'}</td><td className="small">{fmtDateTime(a.updated_at)}<div className="muted">v{a.version}</div></td>
              {canEdit && <td><Badge kind={a.status === 'published' ? 'approved' : a.status === 'draft' ? 'submitted' : ''}>{ST[a.status]}</Badge></td>}
              <td>{isUnread(a) ? <Badge kind="open">To sign</Badge> : a.status === 'published' && a.needs_ack && forMe(a, me.id) ? <Badge kind="approved">Signed</Badge> : ''}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {open && <Article id={open} me={me} camps={camps} scope={scope.data} reads={data?.reads || []} onEdit={(a) => { setOpen(null); setEdit(a) }} onClose={() => { setOpen(null); reload() }} />}
      {edit && <Editor me={me} rec={edit.id ? edit : null} scope={scope.data} onClose={() => setEdit(null)} onSaved={(id) => { setEdit(null); reload(); setOpen(id) }} />}
    </div>
  )
}


const MAX_FILE = 25 * 1024 * 1024
const ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.txt,.png,.jpg,.jpeg,.gif,.webp'
const fileSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const safeName = (n) => n.replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, ' ').trim().slice(-120) || 'file'
const titleFrom = (n) => n.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
// Pull plain text from Word (.docx) and text files so the article is searchable and readable on screen.
async function textFromFile(file) {
  const ext = file.name.split('.').pop().toLowerCase()
  if (ext === 'txt' || ext === 'csv') return (await file.text()).trim()
  if (ext === 'docx') { const mammoth = await import('mammoth'); return (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value.replace(/\n{3,}/g, '\n\n').trim() }
  return ''
}

function AttachedFile({ a, canDownload }) {
  const [url, setUrl] = useState(null); const [dl, setDl] = useState(null); const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    Promise.all([supabase.storage.from('kb-files').createSignedUrl(a.file_path, 3600), supabase.storage.from('kb-files').createSignedUrl(a.file_path, 3600, { download: a.file_name })])
      .then(([v, d]) => { if (!live) return; if (v.error) setErr(v.error.message); else { setUrl(v.data.signedUrl); setDl(d.data?.signedUrl) } })
    return () => { live = false }
  }, [a.file_path, a.file_name])
  const t = a.file_type || ''
  return (
    <div className="card kb-file no-print">
      <div className="row between"><span>📎 <b>{a.file_name}</b> <span className="muted small">{a.file_size ? fileSize(a.file_size) : ''}</span></span>
        {canDownload && <span className="row">{url && <a className="button secondary" href={url} target="_blank" rel="noreferrer">Open in new tab</a>}{dl && <a className="button secondary" href={dl}>Download file</a>}</span>}</div>
      <Err>{err}</Err>
      {url && t === 'application/pdf' && <iframe className="kb-pdf" src={canDownload ? url : `${url}#toolbar=0&navpanes=0`} title={a.file_name} />}
      {url && t.startsWith('image/') && <img className="kb-img" src={url} alt={a.file_name} draggable={canDownload} onContextMenu={(e) => !canDownload && e.preventDefault()} />}
      {url && t !== 'application/pdf' && !t.startsWith('image/') && <p className="muted small">{canDownload ? `This file type can't be shown on screen. Readers will only see the text in the article${a.body ? '' : ', which is empty'}. Upload a PDF so they can view the document.` : a.body ? 'The content of this document is shown below.' : 'This document can only be viewed by your manager. Please ask them about it.'}</p>}
    </div>
  )
}

const ACK_TEXT = 'I confirm that I have read and understood this document, and I will follow it in my work.'
const forMe = (a, meId) => !a.ack_for?.length || a.ack_for.includes(meId)

function Article({ id, me, camps, scope, reads, onEdit, onClose }) {
  const { data: a, error, reload } = useLoad(async () => {
    const art = must(await supabase.from('kb_articles').select('*').eq('id', id).single())
    const canEdit = (await supabase.rpc('kb_can_edit', { cid: art.campaign_id })).data === true
    const mySig = must(await supabase.from('kb_reads').select('signed_name,signature,ack_text,read_at,version').eq('article_id', id).eq('employee_id', me.id).eq('version', art.version)).at(0) || null
    return { ...art, canEdit, mySig }
  }, [id])
  const [err, setErr] = useState(''); const [report, setReport] = useState(null); const [proof, setProof] = useState(null)
  if (!a) return <Modal title="Article" onClose={onClose}><Err>{error}</Err></Modal>
  const setStatus = async (status) => {
    setErr('')
    try { must(await supabase.from('kb_articles').update({ status, updated_by: me.id, ...(status === 'published' ? { published_at: new Date().toISOString() } : {}) }).eq('id', a.id)); reload() } catch (e) { setErr(e.message) }
  }
  const del = async () => { if (!window.confirm('Delete this draft?')) return; try { must(await supabase.from('kb_articles').delete().eq('id', a.id)); onClose() } catch (e) { setErr(e.message) } }
  // Who must sign: the named people, or else active people in the article's campaign (or everyone).
  const audience = (scope?.people || []).filter((p) => a.ack_for?.length ? a.ack_for.includes(p.id)
    : ACTIVE.includes(p.status) && p.role !== 'admin' && (!a.campaign_id || p.campaign_id === a.campaign_id))
  const readers = new Set(reads.filter((r) => r.article_id === a.id && r.version === a.version).map((r) => r.employee_id))
  const openReport = async () => {
    setErr('')
    try { setReport(must(await supabase.from('kb_reads').select('employee_id,signed_name,signature,ack_text,read_at').eq('article_id', a.id).eq('version', a.version))) } catch (e) { setErr(e.message) }
  }
  const mustSign = a.status === 'published' && a.needs_ack && forMe(a, me.id)
  return (
    <Modal title={a.title} onClose={onClose} wide>
      <div className="row no-print">
        {!proof && a.canEdit && <button className="secondary" onClick={() => window.print()}>{report ? 'Download / print report (PDF)' : 'Download / print (PDF)'}</button>}
        {a.canEdit && !proof && <>
          <button className="secondary" onClick={() => onEdit(a)}>Edit</button>
          {a.status !== 'published' && <button onClick={() => setStatus('published')}>Publish</button>}
          {a.status === 'published' && <button className="secondary" onClick={() => setStatus('archived')}>Archive</button>}
          {a.status === 'draft' && <button className="secondary" onClick={del}>Delete draft</button>}
          {a.status === 'published' && a.needs_ack && <button className="link" onClick={() => { setProof(null); if (report) setReport(null); else openReport() }}>{report ? 'Back to the article' : `Signed by ${audience.filter((p) => readers.has(p.id)).length} of ${audience.length}: sign-off report`}</button>}
        </>}
      </div>
      <Err>{err}</Err>
      {proof ? <>
          <div className="row no-print"><button className="link" onClick={() => setProof(null)}>Back to the sign-off report</button><button className="secondary" onClick={() => window.print()}>Download / print proof (PDF)</button></div>
          <KbDocument a={a} camps={camps} sig={proof.r} me={me} who={proof.p} />
        </>
        : report ? <SignoffReport a={a} camps={camps} audience={audience} rows={report} onProof={(p, r) => setProof({ p, r })} />
        : <>{a.file_path && <AttachedFile a={a} canDownload={a.canEdit} />}<div className={a.canEdit ? '' : 'kb-noprint'}><KbDocument a={a} camps={camps} sig={a.mySig} me={me} /></div></>}
      {!report && !proof && mustSign && !a.mySig && <div className="no-print"><AckSign me={me} a={a} done={() => { reload(); onClose() }} /></div>}
      {!report && a.status === 'published' && a.needs_ack && !forMe(a, me.id) && <p className="muted small no-print">This version only needs a signature from the people it was assigned to.</p>}
    </Modal>
  )
}

function AckSign({ me, a, done }) {
  const [sig, setSig] = useState(null); const [name, setName] = useState(me.full_name || ''); const [agree, setAgree] = useState(false)
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const go = async () => {
    setErr(''); setBusy(true)
    try { must(await supabase.from('kb_reads').insert({ article_id: a.id, employee_id: me.id, version: a.version, signed_name: name.trim(), signature: sig, ack_text: ACK_TEXT })); done() }
    catch (e) { setErr(e.message); setBusy(false) }
  }
  return (
    <div className="card sign-step">
      <h3>Acknowledge and sign (version {a.version})</h3>
      <label>Full name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div><span className="small">Draw your signature</span><SignaturePad onChange={setSig} /></div>
      <label className="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> {ACK_TEXT} I agree that this electronic signature is my signature.</label>
      <Err>{err}</Err>
      <button onClick={go} disabled={!sig || !name.trim() || !agree || busy}>{busy ? 'Saving…' : 'Sign and acknowledge'}</button>
    </div>
  )
}

// Printable article, with the reader's own signed acknowledgment at the end.
function KbDocument({ a, camps, sig, me, who }) {
  const person = who || me
  const Field = ({ label, children }) => <div className="doc-field"><span>{label}</span><b>{children || '–'}</b></div>
  return (
    <div className="doc">
      <header className="doc-head">
        <img src="/logo-full.png" alt="Trualliant" />
        <div><h2>{a.title}</h2><span className="muted small">{KB_CAT[a.category]} · KB-{String(a.id).padStart(5, '0')} · version {a.version}{a.status !== 'published' ? ` · ${ST[a.status]}` : ''}</span></div>
      </header>
      <div className="doc-grid">
        <Field label="For">{a.campaign_id ? camps[a.campaign_id]?.name : 'Everyone'}</Field>
        <Field label="Last updated">{fmtDateTime(a.updated_at)}</Field>
        {a.file_name && <Field label="Attached document">{a.file_name}</Field>}
      </div>
      {(a.body || !a.file_name) && <section><p className="pre kb-doc-body">{a.body || 'No content yet.'}</p></section>}
      {a.tags && <p className="muted small">Tags: {a.tags}</p>}
      {sig && <>
        <h4 className="doc-section">Acknowledgment</h4>
        <p className="small">{sig.ack_text || 'Confirmed as read.'}</p>
        <div className="doc-sigs"><div className="doc-sig">
          <div className="doc-sig-img"><img src={sig.signature} alt={`Signature of ${sig.signed_name}`} /></div>
          <b>{sig.signed_name}</b><span>{person.full_name} · {person.employee_id}</span><span className="muted small">Signed {fmtDateTime(sig.read_at)}</span>
        </div></div>
      </>}
    </div>
  )
}

// Who has signed this version, with their signatures (for the article's managers).
function SignoffReport({ a, camps, audience, rows, onProof }) {
  const by = Object.fromEntries(rows.map((r) => [r.employee_id, r]))
  const list = [...audience].sort((x, y) => (by[x.id] ? 1 : 0) - (by[y.id] ? 1 : 0) || x.full_name.localeCompare(y.full_name))
  return (
    <div className="doc">
      <header className="doc-head">
        <img src="/logo-full.png" alt="Trualliant" />
        <div><h2>Sign-off report</h2><span className="muted small">{a.title} · version {a.version} · for {a.campaign_id ? camps[a.campaign_id]?.name : 'everyone'}{a.ack_for?.length ? ' (assigned people)' : ''}</span></div>
      </header>
      <p className="small">Signed by {list.filter((p) => by[p.id]).length} of {list.length} · printed {fmtDateTime(new Date().toISOString())}</p>
      <table className="signoff">
        <thead><tr><th>Employee</th><th>ID</th><th>Status</th><th>Signed</th><th>Signature</th></tr></thead>
        <tbody>{list.map((p) => { const r = by[p.id]; return (
          <tr key={p.id} className={r ? 'click' : ''} onClick={() => r && onProof(p, r)}><td>{p.full_name}{r && <div className="no-print small link-ish">View proof</div>}</td><td>{p.employee_id}</td><td>{r ? 'Signed' : 'Not yet'}</td><td className="small">{r ? fmtDateTime(r.read_at) : ''}</td>
            <td>{r?.signature ? <img className="sig-thumb" src={r.signature} alt={`Signature of ${r.signed_name}`} /> : r ? <span className="muted small">confirmed (no signature)</span> : ''}</td></tr>) })}</tbody>
      </table>
    </div>
  )
}

function Editor({ me, rec, scope, onClose, onSaved }) {
  const [f, setF] = useState({ title: rec?.title || '', category: rec?.category || 'sop', campaign_id: rec?.campaign_id || '', body: rec?.body || '', tags: rec?.tags || '', needs_ack: rec?.needs_ack ?? true })
  const [pick, setPick] = useState(rec?.ack_for?.length ? new Set(rec.ack_for) : null); const [pq, setPq] = useState('')
  const [bump, setBump] = useState(rec?.status === 'published')
  const [file, setFile] = useState(null); const [dropFile, setDropFile] = useState(false); const [note, setNote] = useState('')
  const pickFile = async (fl) => {
    setErr(''); setNote('')
    if (!fl) return
    if (fl.size > MAX_FILE) { setErr('That file is over 25 MB. Please use a smaller file.'); return }
    setFile(fl); setDropFile(false)
    const next = { ...f }
    if (!next.title.trim()) next.title = titleFrom(fl.name)
    if (!next.body.trim()) { try { const t = await textFromFile(fl); if (t) { next.body = t; setNote('Text copied from the file into Content so people can read and search it. You can edit it.') } } catch { /* keep going without text */ } }
    setF(next)
  }
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const global = ['admin', 'support'].includes(me.role)
  const save = async () => {
    setErr(''); setBusy(true)
    const row = { ...f, campaign_id: f.campaign_id || null, ack_for: f.needs_ack && pick?.size ? [...pick] : null, updated_by: me.id }
    try {
      const saved = rec
        ? must(await supabase.from('kb_articles').update({ ...row, ...(bump ? { version: rec.version + 1 } : {}) }).eq('id', rec.id).select('id').single())
        : must(await supabase.from('kb_articles').insert({ ...row, created_by: me.id }).select('id').single())
      const old = rec?.file_path
      if (file) {
        const path = `${saved.id}/${Date.now()}-${safeName(file.name)}`
        const up = await supabase.storage.from('kb-files').upload(path, file, { contentType: file.type || 'application/octet-stream' })
        if (up.error) throw new Error('The article was saved, but the file did not upload: ' + up.error.message)
        must(await supabase.from('kb_articles').update({ file_path: path, file_name: file.name, file_type: file.type || null, file_size: file.size }).eq('id', saved.id))
      } else if (dropFile && old) {
        must(await supabase.from('kb_articles').update({ file_path: null, file_name: null, file_type: null, file_size: null }).eq('id', saved.id))
      }
      if (old && (file || dropFile)) await supabase.storage.from('kb-files').remove([old])
      onSaved(saved.id)
    } catch (e) { setErr(e.message.includes('row-level') ? 'You can only write articles for your own campaigns.' : e.message); setBusy(false) }
  }
  return (
    <Modal title={rec ? 'Edit article' : 'New article'} onClose={onClose} wide>
      <div className="form2">
        <label>Title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Denial follow-up: CO-197 prior auth" /></label>
        <label>Category<select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(KB_CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>For<select value={f.campaign_id} onChange={(e) => setF({ ...f, campaign_id: e.target.value })}>{global ? <option value="">Everyone (all campaigns)</option> : <option value="">Choose a campaign…</option>}{(scope?.campaigns || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Tags<input value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} placeholder="e.g. denials, Aetna, appeals" /></label>
      </div>
      <div className="card kb-upload">
        <b>Document (optional)</b> <span className="muted small">e.g. a script or SOP sent by the client, up to 25 MB. Readers can view it but can't download or print it. Use a PDF (or an image) so readers can see the document on screen. For Word or text files, readers see the copied text only.</span>
        {rec?.file_name && !file && !dropFile && <p className="small">Current file: <b>{rec.file_name}</b> <button className="link" onClick={() => setDropFile(true)}>Remove</button></p>}
        {dropFile && <p className="small">The current file will be removed when you save. <button className="link" onClick={() => setDropFile(false)}>Undo</button></p>}
        <input type="file" accept={ACCEPT} onChange={(e) => pickFile(e.target.files?.[0])} />
        {file && <p className="small">Will upload: <b>{file.name}</b> ({fileSize(file.size)})</p>}
        {note && <p className="ok small">{note}</p>}
      </div>
      <label>Content{file || rec?.file_name ? ' (optional when a document is attached)' : ''}<textarea rows={16} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} placeholder={'Purpose\n\nSteps\n1. …\n2. …\n\nExceptions / escalation'} /></label>
      <label className="check"><input type="checkbox" checked={f.needs_ack} onChange={(e) => setF({ ...f, needs_ack: e.target.checked })} /> Readers must acknowledge and e-sign it</label>
      {f.needs_ack && <div className="card ack-who">
        <label className="check"><input type="radio" checked={!pick} onChange={() => setPick(null)} /> Everyone the article is for must sign</label>
        <label className="check"><input type="radio" checked={!!pick} onChange={() => setPick(new Set())} /> Only the people I pick must sign{pick ? ` (${pick.size} picked)` : ''}</label>
        {pick && <>
          <input placeholder="Search name or ID" value={pq} onChange={(e) => setPq(e.target.value)} />
          <div className="pick-list">{(scope?.people || []).filter((p) => ACTIVE.includes(p.status) && p.role !== 'admin' && (!f.campaign_id || p.campaign_id === f.campaign_id || pick.has(p.id))
            && (!pq || `${p.full_name} ${p.employee_id}`.toLowerCase().includes(pq.toLowerCase()))).map((p) => (
            <label key={p.id} className="check"><input type="checkbox" checked={pick.has(p.id)} onChange={(e) => { const n = new Set(pick); if (e.target.checked) n.add(p.id); else n.delete(p.id); setPick(n) }} /> {p.full_name} <span className="muted small">{p.employee_id}</span></label>))}</div>
        </>}
      </div>}
      {rec?.status === 'published' && <label className="check"><input type="checkbox" checked={bump} onChange={(e) => setBump(e.target.checked)} /> This is a real change: make it a new version so everyone has to sign again</label>}
      <p className="muted small">New articles are saved as drafts. Open it and click Publish when it's ready. Don't put patient details in articles.</p>
      <Err>{err}</Err>
      <button onClick={save} disabled={busy || !f.title || (!global && !f.campaign_id) || (f.needs_ack && pick && !pick.size)}>{busy ? 'Saving…' : 'Save'}</button>
    </Modal>
  )
}
