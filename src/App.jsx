import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './lib/auth'
import { supabase } from './lib/supabase'
import { TOOL_PATH, toolPath } from './lib/format'
import Login from './pages/Login'
import ChangePassword from './pages/ChangePassword'
import Layout from './components/Layout'
import Home from './pages/Home'
import Roster from './pages/Roster'
import Schedule from './pages/Schedule'
import Attendance from './pages/Attendance'
import Production from './pages/Production'
import Dashboard from './pages/Dashboard'
import Escalations from './pages/Escalations'
import Admin from './pages/Admin'
import Quality from './pages/Quality'
import Errors from './pages/Errors'
import Scorecards from './pages/Scorecards'
import Leave from './pages/Leave'
import Coaching from './pages/Coaching'
import ExecDashboard from './pages/ExecDashboard'
import Clients from './pages/Clients'
import Knowledge from './pages/Knowledge'
import Requests from './pages/Requests'
import Actions from './pages/Actions'
import Calibration from './pages/Calibration'
import Qbr from './pages/Qbr'
import Pulse from './pages/Pulse'

// Each tool's page. A route only exists for people whose access level includes the tool.
const PAGES = { roster: Roster, schedule: Schedule, attendance: Attendance, production: Production, dashboard: Dashboard, escalations: Escalations,
  qa: Quality, errors: Errors, scorecards: Scorecards, leave: Leave, coaching: Coaching,
  exec: ExecDashboard, clients: Clients, kb: Knowledge, requests: Requests, actions: Actions,
  calibration: Calibration, qbr: Qbr, pulse: Pulse }

function Gate() {
  const { session, me, tools, error } = useAuth()
  if (session === undefined) return <div className="center muted">Loading…</div>
  if (!session) return <Login />
  if (!me) return <div className="center login-bg"><div className="card narrow login-card"><p>{error || 'Loading…'}</p><SignOut /></div></div>
  if (me.must_change_password) return <ChangePassword first />
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        {tools.filter((t) => PAGES[t.key]).map((t) => { const P = PAGES[t.key]; return <Route key={t.key} path={toolPath(t.key).slice(1)} element={<P />} /> })}
        {Object.entries(TOOL_PATH).map(([oldKey, path]) => <Route key={'old-' + oldKey} path={oldKey} element={<Navigate to={'/' + path} replace />} />)}
        {me.role === 'admin' && <Route path="admin" element={<Admin />} />}
        <Route path="password" element={<ChangePassword />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

function SignOut() {
  const { session } = useAuth()
  return session ? <button className="secondary" onClick={() => supabase.auth.signOut()}>Sign out</button> : null
}

export default function App() {
  return <AuthProvider><BrowserRouter><Gate /></BrowserRouter></AuthProvider>
}
