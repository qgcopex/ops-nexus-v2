import { NavLink, Outlet } from 'react-router-dom'
import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { roleText } from '../lib/format'

export default function Layout() {
  const { me, tools } = useAuth()
  const [open, setOpen] = useState(false)
  return (
    <div className="shell">
      <aside className={open ? 'open' : ''}>
        <div className="brand"><img src="/logo-mark.png" alt="" /><div>OPS NEXUS<small>TRUALLIANT</small></div></div>
        <nav onClick={() => setOpen(false)}>
          <NavLink to="/" end>Home</NavLink>
          {tools.map((t) => <NavLink key={t.key} to={`/${t.key}`}>{t.label}</NavLink>)}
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
