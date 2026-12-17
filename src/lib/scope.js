import { supabase, must } from './supabase'

// Campaigns, teams and the people the signed-in person may see (the database filters by access).
export async function loadScope() {
  const [campaigns, teams, people] = await Promise.all([
    supabase.from('campaigns').select('id,name,account_id,line_of_business,active').order('name').then(must),
    supabase.from('teams').select('id,name,campaign_id,lead_id').order('name').then(must),
    supabase.from('employees').select('id,employee_id,full_name,role,support_team,campaign_id,team_id,status,position').order('full_name').then(must),
  ])
  return { campaigns, teams, people }
}

export const byId = (list) => Object.fromEntries((list || []).map((x) => [x.id, x]))
export const ACTIVE = ['active', 'training', 'on_leave', 'suspended']
