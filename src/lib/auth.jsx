import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { supabase } from './supabase'

const AuthCtx = createContext(null)

// Holds the login session, the signed-in employee, and the tools their access level shows.
export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined)
  const [me, setMe] = useState(null)
  const [tools, setTools] = useState([])
  const [error, setError] = useState('')
  const [tasks, setTasks] = useState({})

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  const load = useCallback(async () => {
    if (!session) { setMe(null); setTools([]); return }
    const [{ data: emp, error: e1 }, { data: t, error: e2 }] = await Promise.all([supabase.rpc('me'), supabase.rpc('my_tools')])
    const row = Array.isArray(emp) ? emp[0] : emp
    setMe(row?.id ? row : null)
    setTools(t || [])
    setError(e1?.message || e2?.message || (row?.id ? '' : 'Your login is not linked to an active employee record. Please contact an Admin.'))
  }, [session])
  useEffect(() => { load() }, [load])

  // Coaching logs waiting on the signed-in person: drafts to sign, logs to sign as employee, logs to validate.
  const loadTasks = useCallback(async () => {
    if (!session) { setTasks({}); return }
    const [a, b, c] = await Promise.all([supabase.rpc('my_coaching_tasks'), supabase.rpc('my_tier3_tasks'), supabase.rpc('my_tier4_tasks')])
    setTasks(Object.fromEntries([...(a.data || []), ...(b.data || []), ...(c.data || [])].map((r) => [r.step, Number(r.n)])))
  }, [session])
  useEffect(() => { loadTasks() }, [loadTasks])

  const access = (key) => (me?.role === 'admin' ? 'edit' : tools.find((t) => t.key === key)?.access)
  return <AuthCtx.Provider value={{ session, me, tools, access, error, reload: load, tasks, loadTasks }}>{children}</AuthCtx.Provider>
}

export const useAuth = () => useContext(AuthCtx)
