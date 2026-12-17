import { createClient } from '@supabase/supabase-js'

// Both values are public by design: access is enforced by database rules (row level security).
const url = import.meta.env.VITE_SUPABASE_URL || 'https://qdzyqcmjtgiihvfkiqhk.supabase.co'
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_cwmxG0njA-ZskTf9cXGTZQ_gZhA48S-'

export const supabase = createClient(url, key)

// Agents have no corporate email, so everyone signs in with their Employee ID.
// Behind the scenes it maps to an internal address that never receives mail.
export const LOGIN_DOMAIN = 'opsnexus.local'
export const idToEmail = (employeeId) => `${employeeId.trim().toLowerCase()}@${LOGIN_DOMAIN}`

// Call the login-management function (create logins, reset PINs, roles).
export async function adminUsers(body) {
  const { data, error } = await supabase.functions.invoke('admin-users', { body })
  if (error) {
    let msg = error.message
    try { msg = (await error.context.json()).error || msg } catch { /* keep default */ }
    throw new Error(msg)
  }
  return data
}

// Throw on Supabase errors so pages can show one message.
export const must = ({ data, error }) => { if (error) throw new Error(error.message); return data }
