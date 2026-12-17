// OPS Nexus: login management (create logins, reset one-time PINs, deactivate).
// Runs on Supabase Edge Functions with the service role key, which Supabase gives
// the function automatically and which never reaches the browser.
// Admins manage everyone. Roster editors (managers, HR, WFM) can create and reset
// logins for agents in their own scope.
import { createClient } from 'npm:@supabase/supabase-js@2'

const LOGIN_DOMAIN = 'opsnexus.local'
const ROLES = ['agent', 'campaign_manager', 'ops_manager', 'support', 'executive', 'admin']
const TEAMS = ['qa', 'hr', 'training', 'wfm', 'it', 'other']
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
// Accept the plain names people type in spreadsheets, e.g. "Operations Manager", "QA", "WF & Deployment".
const key = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
const ROLE_ALIASES: Record<string, string> = {
  agent: 'agent', agents: 'agent', employee: 'agent',
  campaign_manager: 'campaign_manager', cm: 'campaign_manager', manager: 'campaign_manager', team_lead: 'campaign_manager', tl: 'campaign_manager', supervisor: 'campaign_manager',
  ops_manager: 'ops_manager', operations_manager: 'ops_manager', operation_manager: 'ops_manager', om: 'ops_manager', ops_mgr: 'ops_manager',
  support: 'support', executive: 'executive', exec: 'executive', admin: 'admin', administrator: 'admin',
}
const TEAM_ALIASES: Record<string, string> = {
  qa: 'qa', quality: 'qa', quality_assurance: 'qa', hr: 'hr', human_resources: 'hr', training: 'training', trainer: 'training',
  wfm: 'wfm', wf: 'wfm', workforce: 'wfm', workforce_management: 'wfm', wf_and_deployment: 'wfm', wfm_and_deployment: 'wfm', deployment: 'wfm',
  it: 'it', information_technology: 'it', other: 'other', others: 'other',
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

// 8-character one-time PIN without look-alike characters.
function makePin() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  const buf = new Uint32Array(8)
  crypto.getRandomValues(buf)
  return Array.from(buf, (n) => chars[n % chars.length]).join('')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const url = Deno.env.get('SUPABASE_URL')!
  const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const authHeader = req.headers.get('Authorization') || ''

  // Caller's own client: RLS and helper functions run as them.
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
  const { data: meRow } = await asCaller.rpc('me')
  const me = Array.isArray(meRow) ? meRow[0] : meRow
  if (!me?.id) return json({ error: 'Not signed in' }, 401)
  const isAdmin = me.role === 'admin'
  const { data: rosterAccess } = await asCaller.rpc('my_access', { tool: 'roster' })

  // May the caller manage this employee's login?
  async function canManage(emp: { role: string; campaign_id: string | null }) {
    if (isAdmin) return true
    if (rosterAccess !== 'edit' || emp.role !== 'agent') return false
    const { data } = await asCaller.rpc('can_write', { tool: 'roster', cid: emp.campaign_id })
    return data === true
  }
  const audit = (action: string, entity_id: string, details: unknown = null) =>
    svc.from('audit_events').insert({ actor_id: me.id, action, entity: 'employees', entity_id, details })

  const body = await req.json().catch(() => ({}))

  // Create employees (and their logins). body.users: [{employee_id, full_name, role?, support_team?, campaign?, position?, hire_date?, site?, mobile?, personal_email?, work_email?}]
  if (body.action === 'create') {
    const { data: camps } = await svc.from('campaigns').select('id,name')
    const campId = (v?: string) => v ? camps?.find((c) => c.name.toLowerCase() === String(v).trim().toLowerCase())?.id ?? null : null
    const results = []
    for (const u of body.users ?? []) {
      const employee_id = String(u.employee_id ?? '').trim()
      const role = ROLE_ALIASES[key(u.role || 'agent')] ?? key(u.role)
      const support_team = u.support_team ? (TEAM_ALIASES[key(u.support_team)] ?? key(u.support_team)) : null
      const campaign_id = u.campaign_id ?? campId(u.campaign)
      if (!employee_id || !u.full_name || !ROLES.includes(role)) { results.push({ employee_id, ok: false, error: !employee_id || !u.full_name ? 'Missing Employee ID or name' : `Unknown role "${u.role}". Use Agent, Campaign Manager, Operations Manager, Support, Executive or Admin` }); continue }
      if (role === 'support' && !TEAMS.includes(support_team ?? '')) { results.push({ employee_id, ok: false, error: 'Support staff need a team: ' + TEAMS.join(', ') }); continue }
      if (u.campaign && !campaign_id) { results.push({ employee_id, ok: false, error: `Campaign "${u.campaign}" not found` }); continue }
      if (!(await canManage({ role, campaign_id }))) { results.push({ employee_id, ok: false, error: 'You can only add agents to your own campaigns' }); continue }

      const pin = makePin()
      const { data: created, error } = await svc.auth.admin.createUser({
        email: `${employee_id.toLowerCase()}@${LOGIN_DOMAIN}`, password: pin, email_confirm: true,
      })
      if (error) { results.push({ employee_id, ok: false, error: error.message.includes('already') ? 'Employee ID already has a login' : error.message }); continue }
      const { data: emp, error: eErr } = await svc.from('employees').insert({
        user_id: created.user.id, employee_id, full_name: String(u.full_name).trim(), role,
        support_team: role === 'support' ? support_team : null, campaign_id,
        position: u.position || null, hire_date: u.hire_date || null, site: u.site || null,
        mobile: u.mobile || null, personal_email: u.personal_email || null, work_email: u.work_email || null,
      }).select('id').single()
      if (eErr) { await svc.auth.admin.deleteUser(created.user.id); results.push({ employee_id, ok: false, error: eErr.message }); continue }
      await audit('create_login', emp.id, { employee_id, role })
      results.push({ employee_id, full_name: u.full_name, ok: true, pin })
    }
    return json({ results })
  }

  // New one-time PINs for many people at once (Admin only). body.employee_ids: [uuid]
  if (body.action === 'reset_pins') {
    if (!isAdmin) return json({ error: 'Admins only' }, 403)
    const ids = (body.employee_ids ?? []).slice(0, 200)
    const { data: list } = await svc.from('employees').select('id,user_id,employee_id,full_name,status').in('id', ids)
    const results = []
    for (const e of list ?? []) {
      if (['resigned', 'terminated'].includes(e.status)) { results.push({ employee_id: e.employee_id, ok: false, error: 'Resigned or terminated' }); continue }
      const pin = makePin()
      let uid = e.user_id
      if (uid) {
        const { error } = await svc.auth.admin.updateUserById(uid, { password: pin, ban_duration: 'none' })
        if (error) { results.push({ employee_id: e.employee_id, ok: false, error: error.message }); continue }
      } else {
        const { data: created, error } = await svc.auth.admin.createUser({ email: `${e.employee_id.toLowerCase()}@${LOGIN_DOMAIN}`, password: pin, email_confirm: true })
        if (error) { results.push({ employee_id: e.employee_id, ok: false, error: error.message }); continue }
        uid = created.user.id
      }
      await svc.from('employees').update({ user_id: uid, must_change_password: true }).eq('id', e.id)
      await audit('reset_pin', e.id)
      results.push({ employee_id: e.employee_id, full_name: e.full_name, ok: true, pin })
    }
    return json({ results })
  }

  // Everything below acts on one existing employee.
  const { data: emp } = await svc.from('employees').select('id,user_id,role,campaign_id,employee_id,status').eq('id', body.employee_id ?? '').maybeSingle()
  if (!emp) return json({ error: 'Employee not found' }, 404)
  if (!(await canManage(emp))) return json({ error: 'Not allowed' }, 403)

  if (body.action === 'reset_pin') {
    if (['resigned', 'terminated'].includes(emp.status)) return json({ error: 'Set their status back to Active first' }, 400)
    const pin = makePin()
    if (emp.user_id) {
      const { error } = await svc.auth.admin.updateUserById(emp.user_id, { password: pin, ban_duration: 'none' })
      if (error) return json({ error: error.message }, 400)
    } else {
      const { data: created, error } = await svc.auth.admin.createUser({
        email: `${emp.employee_id.toLowerCase()}@${LOGIN_DOMAIN}`, password: pin, email_confirm: true,
      })
      if (error) return json({ error: error.message }, 400)
      await svc.from('employees').update({ user_id: created.user.id }).eq('id', emp.id)
    }
    await svc.from('employees').update({ must_change_password: true }).eq('id', emp.id)
    await audit('reset_pin', emp.id)
    return json({ pin })
  }

  if (body.action === 'set_access') {
    // Turn a login off (e.g. resigned) or back on.
    if (!emp.user_id) return json({ ok: true })
    const active = body.active === true
    const { error } = await svc.auth.admin.updateUserById(emp.user_id, { ban_duration: active ? 'none' : '876000h' })
    if (error) return json({ error: error.message }, 400)
    await audit(active ? 'login_on' : 'login_off', emp.id)
    return json({ ok: true })
  }

  if (body.action === 'set_role') {
    if (!isAdmin) return json({ error: 'Admins only' }, 403)
    const role = String(body.role)
    const support_team = role === 'support' ? String(body.support_team || '') : null
    if (!ROLES.includes(role) || (role === 'support' && !TEAMS.includes(support_team!))) return json({ error: 'Invalid role or team' }, 400)
    const { error } = await svc.from('employees').update({ role, support_team }).eq('id', emp.id)
    if (error) return json({ error: error.message }, 400)
    await audit('set_role', emp.id, { role, support_team })
    return json({ ok: true })
  }

  return json({ error: 'Unknown action' }, 400)
})
