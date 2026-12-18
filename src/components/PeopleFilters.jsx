import { useMemo, useState } from 'react'
import { ACTIVE } from '../lib/scope'
import { CampaignSelect } from './ui'

// Campaign / Manager / Role / name filters shared by people lists (Scheduling, Attendance).
// A person belongs to a campaign if it is their home campaign or a campaign they manage.
export function usePeopleFilters(scope) {
  const [camp, setCamp] = useState(''); const [mgr, setMgr] = useState(''); const [role, setRole] = useState(''); const [q, setQ] = useState('')
  const campsOf = useMemo(() => {
    const m = {}
    for (const p of scope?.people || []) m[p.id] = new Set(p.campaign_id ? [p.campaign_id] : [])
    for (const l of scope?.staff || []) (m[l.employee_id] ||= new Set()).add(l.campaign_id)
    return m
  }, [scope])
  const managers = useMemo(() => (scope?.people || []).filter((p) => ['campaign_manager', 'ops_manager'].includes(p.role) && ACTIVE.includes(p.status)), [scope])
  const match = useMemo(() => {
    const mgrCamps = mgr ? campsOf[mgr] || new Set() : null
    return (p) => p.role !== 'admin'
      && (!role || p.role === role)
      && (!camp || campsOf[p.id]?.has(camp))
      && (!mgrCamps || p.id === mgr || [...(campsOf[p.id] || [])].some((c) => mgrCamps.has(c)))
      && (!q || p.full_name.toLowerCase().includes(q.toLowerCase()) || p.employee_id.toLowerCase().includes(q.toLowerCase()))
  }, [camp, mgr, role, q, campsOf])
  const controls = (
    <>
      <CampaignSelect campaigns={scope?.campaigns || []} value={camp} onChange={setCamp} />
      <select value={mgr} onChange={(e) => setMgr(e.target.value)}><option value="">All managers</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}</select>
      <select value={role} onChange={(e) => setRole(e.target.value)}><option value="">All roles</option><option value="agent">Agents</option><option value="campaign_manager">Campaign Managers</option><option value="ops_manager">Operations Managers</option><option value="support">Support</option><option value="executive">Executives</option></select>
      <input placeholder="Search name or ID" value={q} onChange={(e) => setQ(e.target.value)} />
    </>
  )
  return { match, controls, key: `${camp}|${mgr}|${role}|${q}` }
}
