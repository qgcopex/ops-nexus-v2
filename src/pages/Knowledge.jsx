import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { loadScope, byId, ACTIVE } from '../lib/scope'
import { fmtDateTime } from '../lib/format'
import { Err, Empty, Badge, Modal } from '../components/ui'

export const KB_CAT = { sop: 'SOP', process: 'Process / workflow', client_rules: 'Client rules', policy: 'Policy', faq: 'FAQ', training: 'Training material', other: 'Other' }
const ST = { draft: 'Draft', published: 'Published', archived: 'Archived' }

export default function Knowledge() {
  const { me, access } = useAuth()
  const canEdit = access('kb') === 'edit'
  const scope = useLoad(() => loadScope(), [])
  const { data, error, reload } = useLoad(async () => ({
    articles: must(await supabase.from('kb_articles').select('id,title,category,campaign_id,tags,status,version,needs_ack,updated_at,published_at,created_by').order('updated_at', { ascending: false })),
    reads: must(await supabase.from('kb_reads').select('article_id,employee_id,version')),
  }), [])
  const [camp, setCamp] = useState(''); const [cat, setCat] = useState(''); const [st, setSt] = useState(''); const [q, setQ] = useState('')
  const [open, setOpen] = useState(null); const [edit, setEdit] = useState(null)
  const camps = byId(scope.data?.allCampaigns)
  const readByMe = useMemo(() => new Set((data?.reads || []).filter((r) => r.employee_id === me.id).map((r) => `${r.article_id}|${r.version}`)), [data, me.id])
  const isUnread = (a) => a.status === 'published' && a.needs_ack && !readByMe.has(`${a.id}|${a.version}`)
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
        <select value={st} onChange={(e) => setSt(e.target.value)}><option value="">Current</option><option value="unread">Not yet read by me ({unread})</option>{canEdit && Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      <Err>{error || scope.error}</Err>
      {unread > 0 && <p className="notice">{unread} article{unread > 1 ? 's' : ''} for you to read and confirm. <button className="link" onClick={() => setSt('unread')}>Show them</button></p>}
      {!rows.length ? <Empty>{data ? 'No articles here yet.' : 'Loading…'}</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Title</th><th>Category</th><th>For</th><th>Updated</th>{canEdit && <th>Status</th>}<th></th></tr></thead>
          <tbody>{rows.map((a) => (
            <tr key={a.id} className="click" onClick={() => setOpen(a.id)}>
              <td><b>{a.title}</b>{a.tags && <div className="muted small">{a.tags}</div>}</td><td>{KB_CAT[a.category]}</td>
              <td>{a.campaign_id ? camps[a.campaign_id]?.name : 'Everyone'}</td><td className="small">{fmtDateTime(a.updated_at)}<div className="muted">v{a.version}</div></td>
              {canEdit && <td><Badge kind={a.status === 'published' ? 'approved' : a.status === 'draft' ? 'submitted' : ''}>{ST[a.status]}</Badge></td>}
              <td>{isUnread(a) ? <Badge kind="open">To read</Badge> : a.status === 'published' && a.needs_ack ? <Badge kind="approved">Read</Badge> : ''}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {open && <Article id={open} me={me} camps={camps} scope={scope.data} reads={data?.reads || []} onEdit={(a) => { setOpen(null); setEdit(a) }} onClose={() => { setOpen(null); reload() }} />}
      {edit && <Editor me={me} rec={edit.id ? edit : null} scope={scope.data} onClose={() => setEdit(null)} onSaved={(id) => { setEdit(null); reload(); setOpen(id) }} />}
    </div>
  )
}

function Article({ id, me, camps, scope, reads, onEdit, onClose }) {
  const { data: a, error, reload } = useLoad(async () => {
    const art = must(await supabase.from('kb_articles').select('*').eq('id', id).single())
    const canEdit = (await supabase.rpc('kb_can_edit', { cid: art.campaign_id })).data === true
    return { ...art, canEdit }
  }, [id])
  const [err, setErr] = useState(''); const [showReads, setShowReads] = useState(false)
  if (!a) return <Modal title="Article" onClose={onClose}><Err>{error}</Err></Modal>
  const mine = reads.some((r) => r.article_id === a.id && r.employee_id === me.id && r.version === a.version)
  const ack = async () => { setErr(''); try { must(await supabase.from('kb_reads').insert({ article_id: a.id, employee_id: me.id, version: a.version })); onClose() } catch (e) { setErr(e.message) } }
  const setStatus = async (status) => {
    setErr('')
    try { must(await supabase.from('kb_articles').update({ status, updated_by: me.id, ...(status === 'published' ? { published_at: new Date().toISOString() } : {}) }).eq('id', a.id)); reload() } catch (e) { setErr(e.message) }
  }
  const del = async () => { if (!window.confirm('Delete this draft?')) return; try { must(await supabase.from('kb_articles').delete().eq('id', a.id)); onClose() } catch (e) { setErr(e.message) } }
  // Who should have read it: active people in the article's campaign (or everyone), minus those who have.
  const audience = (scope?.people || []).filter((p) => ACTIVE.includes(p.status) && p.role !== 'admin' && (!a.campaign_id || p.campaign_id === a.campaign_id))
  const readers = new Set(reads.filter((r) => r.article_id === a.id && r.version === a.version).map((r) => r.employee_id))
  return (
    <Modal title={a.title} onClose={onClose} wide>
      <p><Badge>{KB_CAT[a.category]}</Badge> <Badge kind={a.status === 'published' ? 'approved' : 'submitted'}>{ST[a.status]}</Badge> <span className="muted small">For {a.campaign_id ? camps[a.campaign_id]?.name : 'everyone'} · version {a.version} · updated {fmtDateTime(a.updated_at)}</span></p>
      {a.canEdit && <div className="row">
        <button className="secondary" onClick={() => onEdit(a)}>Edit</button>
        {a.status !== 'published' && <button onClick={() => setStatus('published')}>Publish</button>}
        {a.status === 'published' && <button className="secondary" onClick={() => setStatus('archived')}>Archive</button>}
        {a.status === 'draft' && <button className="secondary" onClick={del}>Delete draft</button>}
        {a.status === 'published' && a.needs_ack && <button className="link" onClick={() => setShowReads(!showReads)}>Read by {audience.filter((p) => readers.has(p.id)).length} of {audience.length}</button>}
      </div>}
      {showReads && <div className="card"><p className="small"><b>Not yet read (v{a.version}):</b> {audience.filter((p) => !readers.has(p.id)).map((p) => p.full_name).join(', ') || 'everyone has read it'}</p></div>}
      <div className="kb-body pre">{a.body || 'No content yet.'}</div>
      {a.tags && <p className="muted small">Tags: {a.tags}</p>}
      {a.status === 'published' && a.needs_ack && (mine ? <p className="ok">You confirmed you've read this version.</p>
        : <div className="card sign-step"><p>Please confirm once you've read and understood this {KB_CAT[a.category]}.</p><button onClick={ack}>I've read and understood this</button></div>)}
      <Err>{err}</Err>
    </Modal>
  )
}

function Editor({ me, rec, scope, onClose, onSaved }) {
  const [f, setF] = useState({ title: rec?.title || '', category: rec?.category || 'sop', campaign_id: rec?.campaign_id || '', body: rec?.body || '', tags: rec?.tags || '', needs_ack: rec?.needs_ack ?? true })
  const [bump, setBump] = useState(rec?.status === 'published')
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const global = ['admin', 'support'].includes(me.role)
  const save = async () => {
    setErr(''); setBusy(true)
    const row = { ...f, campaign_id: f.campaign_id || null, updated_by: me.id }
    try {
      const saved = rec
        ? must(await supabase.from('kb_articles').update({ ...row, ...(bump ? { version: rec.version + 1 } : {}) }).eq('id', rec.id).select('id').single())
        : must(await supabase.from('kb_articles').insert({ ...row, created_by: me.id }).select('id').single())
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
      <label>Content<textarea rows={16} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} placeholder={'Purpose\n\nSteps\n1. …\n2. …\n\nExceptions / escalation'} /></label>
      <label className="check"><input type="checkbox" checked={f.needs_ack} onChange={(e) => setF({ ...f, needs_ack: e.target.checked })} /> Ask readers to confirm they've read it</label>
      {rec?.status === 'published' && <label className="check"><input type="checkbox" checked={bump} onChange={(e) => setBump(e.target.checked)} /> This is a real change: make it a new version so everyone confirms again</label>}
      <p className="muted small">New articles are saved as drafts. Open it and click Publish when it's ready. Don't put patient details in articles.</p>
      <Err>{err}</Err>
      <button onClick={save} disabled={busy || !f.title || (!global && !f.campaign_id)}>{busy ? 'Saving…' : 'Save'}</button>
    </Modal>
  )
}
