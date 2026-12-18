import { supabase, must } from './supabase'

// Campaigns, teams and the people the signed-in person may see (the database filters by access).
// Campaign and Operations Managers only get the campaigns they are assigned to in the pickers.
export async function loadScope() {
  const [campaigns, teams, people, meRes, staff] = await Promise.all([
    supabase.from('campaigns').select('id,name,account_id,line_of_business,active').order('name').then(must),
    supabase.from('teams').select('id,name,campaign_id,lead_id').order('name').then(must),
    supabase.from('employees').select('id,employee_id,full_name,role,support_team,campaign_id,team_id,status,position').order('full_name').then(must),
    supabase.rpc('me'),
    supabase.from('campaign_staff').select('campaign_id,employee_id').then(must),
  ])
  const me = Array.isArray(meRes.data) ? meRes.data[0] : meRes.data
  let list = campaigns; let current = people
  if (me && ['campaign_manager', 'ops_manager'].includes(me.role)) {
    const mine = new Set(staff.filter((s) => s.employee_id === me.id).map((s) => s.campaign_id))
    list = campaigns.filter((c) => mine.has(c.id))
    // Agents who moved out of my campaigns stay readable for past reports (allPeople) but drop out of today's lists (people).
    current = people.filter((p) => p.role !== 'agent' || p.id === me.id || mine.has(p.campaign_id))
  }
  return { campaigns: list, allCampaigns: campaigns, teams, people: current, allPeople: people, staff }
}

export const byId = (list) => Object.fromEntries((list || []).map((x) => [x.id, x]))
export const ACTIVE = ['active', 'training', 'on_leave', 'suspended']
