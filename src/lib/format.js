// Dates are handled as Manila calendar days (YYYY-MM-DD).
export const TZ = 'Asia/Manila'
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
export const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const weekStart = (iso) => { const d = new Date(iso + 'T00:00:00Z'); const dow = (d.getUTCDay() + 6) % 7; return addDays(iso, -dow) } // Monday
export const dayLabel = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
export const fmtTime = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); const ap = h < 12 ? 'AM' : 'PM'; return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ap}` }
export const fmtDateTime = (ts) => ts ? new Date(ts).toLocaleString('en-PH', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' }) : ''
export const pct = (v) => (v == null ? '–' : `${Number(v).toFixed(0)}%`)

export const ROLE_LABEL = {
  agent: 'Agent', campaign_manager: 'Campaign Manager', ops_manager: 'Operations Manager',
  support: 'Support', executive: 'Executive', admin: 'Admin',
}
export const TEAM_LABEL = { qa: 'QA', hr: 'HR', training: 'Training', wfm: 'WF & Deployment', it: 'IT', other: 'Other' }
export const STATUS_LABEL = { active: 'Active', training: 'In training', on_leave: 'On leave', suspended: 'Suspended', resigned: 'Resigned', terminated: 'Terminated' }
export const roleText = (e) => e.role === 'support' ? `Support · ${TEAM_LABEL[e.support_team] || ''}` : ROLE_LABEL[e.role]

// First name for greetings. Handles "LASTNAME, FIRSTNAME MIDDLENAME" (HR masterlist format) and "First Last".
export function firstName(full) {
  const s = (full || '').trim(); if (!s) return ''
  const first = (s.includes(',') ? s.split(',')[1] : s).trim().split(/\s+/)[0] || s
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase()
}

// Web address for each tool. The internal tool key stays the same; only the URL changes.
export const TOOL_PATH = { production: 'performance', dashboard: 'performance-dashboard', errors: 'ztp', qbr: 'business-reviews' }
export const toolPath = (key) => `/${TOOL_PATH[key] || key}`
