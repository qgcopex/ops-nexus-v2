import { useState } from 'react'
import { supabase, must, adminUsers } from '../lib/supabase'
import { parseCsv, downloadCsv, readCsvFile } from '../lib/csv'
import { Err } from '../components/ui'

// Admin bulk import: one CSV per kind. Each upload is safe to re-run:
// existing clients and campaigns are matched by name and updated, not duplicated.
const KINDS = {
  campaigns: {
    title: '1. Clients & campaigns',
    help: 'One row per campaign. The client is created if it does not exist yet. Re-uploading updates the client and line of business of campaigns with the same name.',
    template: [
      { client: 'Sample Health System', campaign: 'Sample AR Follow-up', line_of_business: 'AR follow-up', active: 'yes' },
      { client: 'Sample Health System', campaign: 'Sample Eligibility', line_of_business: 'Eligibility', active: 'yes' },
    ],
  },
  people: {
    title: '2. People (logins)',
    help: 'Role: agent, campaign_manager, ops_manager, support, executive or admin. Support needs support_team: qa, hr, training, wfm, it or other. Campaign must match a campaign name from step 1. Each new person gets a one-time PIN.',
    template: [
      { employee_id: '10234', full_name: 'Juan Dela Cruz', role: 'agent', support_team: '', campaign: 'Sample AR Follow-up', position: 'AR Specialist', hire_date: '2026-11-03', site: 'Manila', mobile: '', personal_email: '', work_email: '' },
      { employee_id: '20011', full_name: 'Ana Reyes', role: 'campaign_manager', support_team: '', campaign: '', position: 'Campaign Manager', hire_date: '2025-02-10', site: 'Manila', mobile: '', personal_email: '', work_email: 'ana.reyes@trualliant.com' },
      { employee_id: '30005', full_name: 'Mark Lim', role: 'support', support_team: 'wfm', campaign: '', position: 'WFM Analyst', hire_date: '2025-06-01', site: 'Manila', mobile: '', personal_email: '', work_email: 'mark.lim@trualliant.com' },
    ],
  },
  managers: {
    title: '3. Manager assignments',
    help: 'One row per manager and campaign they cover. The manager must already be a Campaign Manager or Operations Manager (step 2).',
    template: [
      { employee_id: '20011', campaign: 'Sample AR Follow-up' },
      { employee_id: '20011', campaign: 'Sample Eligibility' },
    ],
  },
}

const yes = (v) => !/^(no|n|false|0|inactive)$/i.test((v || '').trim())

async function importCampaigns(rows) {
  const out = []
  const accounts = must(await supabase.from('org_accounts').select('id,name'))
  const accId = Object.fromEntries(accounts.map((a) => [a.name.toLowerCase(), a.id]))
  const newClients = [...new Set(rows.map((r) => (r.client || '').trim()).filter((c) => c && !accId[c.toLowerCase()]))]
  if (newClients.length) {
    for (const a of must(await supabase.from('org_accounts').insert(newClients.map((name) => ({ name }))).select('id,name')))
      accId[a.name.toLowerCase()] = a.id
    out.push({ row: '–', result: `Added ${newClients.length} client(s): ${newClients.join(', ')}` })
  }
  const existing = Object.fromEntries(must(await supabase.from('campaigns').select('id,name')).map((c) => [c.name.toLowerCase(), c.id]))
  for (const [i, r] of rows.entries()) {
    const name = (r.campaign || '').trim()
    if (!name) { out.push({ row: i + 2, result: 'Skipped: no campaign name', bad: true }); continue }
    const rec = { name, account_id: r.client ? accId[r.client.trim().toLowerCase()] : null, line_of_business: r.line_of_business || null, active: yes(r.active) }
    const id = existing[name.toLowerCase()]
    const { error } = id ? await supabase.from('campaigns').update(rec).eq('id', id) : await supabase.from('campaigns').insert(rec)
    out.push({ row: i + 2, result: error ? `${name}: ${error.message}` : `${name}: ${id ? 'updated' : 'added'}`, bad: !!error })
  }
  return out
}

async function importPeople(rows, setPins) {
  const out = []; const pins = []
  for (let i = 0; i < rows.length; i += 25) {         // send in batches so large files don't time out
    try {
      const r = await adminUsers({ action: 'create', users: rows.slice(i, i + 25) })
      r.results.forEach((x, j) => {
        out.push({ row: i + j + 2, result: `${x.employee_id || '(no ID)'}: ${x.ok ? 'login created' : x.error}`, bad: !x.ok })
        if (x.ok) pins.push({ employee_id: x.employee_id, full_name: x.full_name, pin: x.pin })
      })
    } catch (e) {
      out.push({ row: `${i + 2}–${Math.min(i + 26, rows.length + 1)}`, result: `This batch didn't finish (${e.message}). Upload these rows again.`, bad: true })
    }
    setPins([...pins])                                  // keep the PINs even if a later batch fails
  }
  return out
}

async function importManagers(rows) {
  const out = []
  const staff = Object.fromEntries(must(await supabase.from('employees').select('id,employee_id,role').in('role', ['campaign_manager', 'ops_manager'])).map((e) => [e.employee_id.toLowerCase(), e]))
  const camps = Object.fromEntries(must(await supabase.from('campaigns').select('id,name')).map((c) => [c.name.toLowerCase(), c.id]))
  for (const [i, r] of rows.entries()) {
    const e = staff[(r.employee_id || '').trim().toLowerCase()]; const cid = camps[(r.campaign || '').trim().toLowerCase()]
    if (!e) { out.push({ row: i + 2, result: `${r.employee_id}: not found as a Campaign or Operations Manager`, bad: true }); continue }
    if (!cid) { out.push({ row: i + 2, result: `Campaign "${r.campaign}" not found`, bad: true }); continue }
    const { error } = await supabase.from('campaign_staff').upsert({ campaign_id: cid, employee_id: e.id, duty: e.role }, { onConflict: 'campaign_id,employee_id' })
    out.push({ row: i + 2, result: error ? error.message : `${r.employee_id} → ${r.campaign}: assigned`, bad: !!error })
  }
  return out
}

export default function BulkImport() {
  return (
    <div>
      <p className="muted small">Do these in order. Download a template, fill it in Excel or Google Sheets, save as CSV, then upload. Rows that fail are listed so you can fix and re-upload just those.</p>
      {Object.keys(KINDS).map((k) => <Section key={k} kind={k} />)}
      <PendingPins />
    </div>
  )
}

function Section({ kind }) {
  const cfg = KINDS[kind]
  const [text, setText] = useState('')
  const [results, setResults] = useState(null)
  const [pins, setPins] = useState([])
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const rows = text ? parseCsv(text) : []
  const run = async () => {
    setBusy(true); setErr(''); setResults(null); setPins([])
    try {
      const r = kind === 'campaigns' ? await importCampaigns(rows) : kind === 'people' ? await importPeople(rows, setPins) : await importManagers(rows)
      setResults(r)
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const bad = results?.filter((r) => r.bad).length || 0
  return (
    <div className="card section">
      <div className="row between"><h3>{cfg.title}</h3><button className="secondary" onClick={() => downloadCsv(`template-${kind}.csv`, cfg.template)}>Download template</button></div>
      <p className="muted small">{cfg.help}</p>
      <div className="row">
        <input type="file" accept=".csv" onChange={async (e) => { const f = e.target.files[0]; if (f) { setText(await readCsvFile(f)); setResults(null) } }} />
        {rows.length > 0 && <span className="muted small">{rows.length} rows ready</span>}
        <button onClick={run} disabled={!rows.length || busy}>{busy ? 'Importing…' : 'Import'}</button>
      </div>
      <Err>{err}</Err>
      {results && (
        <div>
          <p className={bad ? 'error' : 'ok'}>{results.length - bad} done{bad ? `, ${bad} need fixing` : ''}.</p>
          {pins.length > 0 && <p><button onClick={() => downloadCsv('new-logins-pins.csv', pins)}>Download PINs for {pins.length} new logins</button> <span className="muted small">PINs are shown only once. Share each privately.</span></p>}
          <details open={bad > 0}><summary className="small">Row by row</summary>
            <table><tbody>{results.map((r, i) => <tr key={i}><td className="small">Row {r.row}</td><td className={r.bad ? 'error small' : 'small'}>{r.result}</td></tr>)}</tbody></table>
          </details>
        </div>
      )}
    </div>
  )
}

// People who haven't set their own password yet: give them new one-time PINs and download the list.
function PendingPins() {
  const [list, setList] = useState(null); const [role, setRole] = useState(''); const [sel, setSel] = useState(new Set())
  const [pins, setPins] = useState([]); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const load = async () => {
    setErr('')
    try {
      const rows = must(await supabase.from('employees').select('id,employee_id,full_name,role,status').eq('must_change_password', true).not('status', 'in', '(resigned,terminated)').order('full_name'))
      setList(rows); setSel(new Set(rows.map((r) => r.id)))
    } catch (e) { setErr(e.message) }
  }
  const shown = (list || []).filter((r) => !role || r.role === role)
  const picked = shown.filter((r) => sel.has(r.id))
  const toggle = (id) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setSel(n) }
  const run = async () => {
    if (!window.confirm(`Create new one-time PINs for ${picked.length} people? Any PIN they were given before will stop working.`)) return
    setBusy(true); setErr(''); const out = []
    try {
      for (let i = 0; i < picked.length; i += 25) {
        const r = await adminUsers({ action: 'reset_pins', employee_ids: picked.slice(i, i + 25).map((p) => p.id) })
        r.results.filter((x) => x.ok).forEach((x) => out.push({ employee_id: x.employee_id, full_name: x.full_name, pin: x.pin }))
        setPins([...out])
      }
      if (out.length) downloadCsv('one-time-pins.csv', out)
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  return (
    <div className="card section">
      <h3>One-time PINs for people who haven't signed in</h3>
      <p className="muted small">PINs are never stored, so they can't be shown again. This makes new PINs for the people you tick and downloads them. Anyone who already set their own password is not listed.</p>
      {!list ? <button className="secondary" onClick={load}>Show who hasn't signed in yet</button> : (
        <>
          <div className="row">
            <select value={role} onChange={(e) => setRole(e.target.value)}><option value="">All roles</option>{[...new Set(list.map((r) => r.role))].map((r) => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}</select>
            <button className="link" onClick={() => setSel(new Set([...sel, ...shown.map((r) => r.id)]))}>Tick all</button>
            <button className="link" onClick={() => { const n = new Set(sel); shown.forEach((r) => n.delete(r.id)); setSel(n) }}>Untick all</button>
            <span className="muted small">{picked.length} of {shown.length} ticked</span>
          </div>
          {!shown.length ? <p className="muted">Everyone has signed in and set a password.</p> : (
            <div className="table-wrap" style={{ maxHeight: 320, overflow: 'auto' }}><table><tbody>
              {shown.map((r) => <tr key={r.id}><td><input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></td><td>{r.employee_id}</td><td>{r.full_name}</td><td className="muted small">{r.role.replace('_', ' ')}</td></tr>)}
            </tbody></table></div>
          )}
          <div className="row">
            <button onClick={run} disabled={busy || !picked.length}>{busy ? `Working… ${pins.length} done` : `Create new PINs and download (${picked.length})`}</button>
            {pins.length > 0 && !busy && <button className="secondary" onClick={() => downloadCsv('one-time-pins.csv', pins)}>Download again</button>}
          </div>
        </>
      )}
      <Err>{err}</Err>
    </div>
  )
}
