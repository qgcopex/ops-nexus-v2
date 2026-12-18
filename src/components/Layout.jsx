import { NavLink, Outlet } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { roleText, toolPath } from '../lib/format'

export default function Layout() {
  const { me, tools, tasks, loadTasks } = useAuth()
  const [open, setOpen] = useState(false)
  const loc = useLocation()
  useEffect(() => { loadTasks() }, [loc.pathname, loadTasks])
  const badge = { coaching: (tasks.draft || 0) + (tasks.sign || 0) + (tasks.validate || 0), requests: (tasks.approve_request || 0) + (tasks.fulfil_request || 0), actions: tasks.my_actions_due || 0, calibration: tasks.calibrate || 0, pulse: tasks.pulse || 0 }
  return (
    <div className="shell">
      <aside className={open ? 'open' : ''}>
        <div className="brand"><img src="/logo-mark.png" alt="" /><div>OPS NEXUS<small>TRUALLIANT</small></div></div>
        <nav onClick={() => setOpen(false)}>
          <NavLink to="/" end>Home</NavLink>
          {tools.map((t) => <NavLink key={t.key} to={toolPath(t.key)}>{t.label}{(badge[t.key] || 0) > 0 && <span className="nav-badge" title="Waiting for you">{badge[t.key]}</span>}</NavLink>)}
          {me.role === 'admin' && <NavLink to="/admin">Admin console</NavLink>}
        </nav>
        <div className="me">
          <div><strong>{me.full_name}</strong></div>
          <div className="muted small">{me.employee_id} · {roleText(me)}</div>
          <NavLink to="/password" className="small" onClick={() => setOpen(false)}>Change password</NavLink>
          <button className="link small" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </aside>
      <main>
        <button className="menu-btn secondary" onClick={() => setOpen(!open)}>☰ Menu</button>
        <Outlet />
      </main>
    </div>
  )
}
