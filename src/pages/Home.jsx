import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { supabase, must } from '../lib/supabase'
import { useLoad } from '../lib/useLoad'
import { today, addDays, dayLabel, fmtTime, firstName, toolPath } from '../lib/format'

const BLURB = {
  roster: 'People, campaigns, teams and status',
  schedule: 'Shifts and rest days',
  attendance: 'Lates, absences and hours',
  production: 'Daily KPIs: claims, calls, tasks',
  dashboard: 'Performance and utilization vs targets',
  escalations: 'Raise and track issues',
  qa: 'Audits and quality scores',
  errors: 'Zero tolerance policy (ZTP) cases',
  scorecards: 'Monthly performance ratings',
  leave: 'File and approve leave',
  coaching: 'Coaching sessions and warnings',
  exec: 'All campaigns at a glance',
  clients: 'Client details, contacts and campaigns',
  kb: 'SOPs, processes and client rules',
  requests: 'Request system access; approvals and IT',
  actions: 'Tasks with owners and due dates',
  calibration: 'Score the same call together; align auditors',
  qbr: 'Weekly, monthly and quarterly business reviews per client',
  pulse: 'Quick employee check-in surveys',
}

export default function Home() {
  const { me, tools, tasks } = useAuth()
  const d = today()
  const { data } = useLoad(async () => {
    const [shifts, esc] = await Promise.all([
      supabase.from('shifts').select('work_date,is_rest_day,start_time,end_time').eq('employee_id', me.id).gte('work_date', d).lte('work_date', addDays(d, 6)).order('work_date').then(must),
      supabase.from('escalations').select('id', { count: 'exact', head: true }).in('status', ['open', 'in_progress']),
    ])
    return { shifts, openEsc: esc.count ?? 0 }
  }, [me.id, d])
  return (
    <div>
      <h1>Hi, {firstName(me.full_name)}</h1>
      <p className="muted">{dayLabel(d)}</p>
      {(tasks.sign > 0 || tasks.validate > 0 || tasks.draft > 0 || tasks.approve_request > 0 || tasks.fulfil_request > 0 || tasks.my_actions_due > 0 || tasks.calibrate > 0 || tasks.pulse > 0) && (
        <div className="card action-card">
          <h3>Waiting for you</h3>
          <ul>
            {tasks.sign > 0 && <li><Link to="/coaching">{tasks.sign} coaching log{tasks.sign > 1 ? 's' : ''} to review, commit to and sign</Link></li>}
            {tasks.validate > 0 && <li><Link to="/coaching">{tasks.validate} coaching log{tasks.validate > 1 ? 's' : ''} to validate, sign and close</Link></li>}
            {tasks.approve_request > 0 && <li><Link to="/requests">{tasks.approve_request} access request{tasks.approve_request > 1 ? 's' : ''} to approve</Link></li>}
            {tasks.fulfil_request > 0 && <li><Link to="/requests">{tasks.fulfil_request} access request{tasks.fulfil_request > 1 ? 's' : ''} to set up (IT)</Link></li>}
            {tasks.my_actions_due > 0 && <li><Link to="/actions">{tasks.my_actions_due} action item{tasks.my_actions_due > 1 ? 's' : ''} due or overdue</Link></li>}
            {tasks.calibrate > 0 && <li><Link to="/calibration">{tasks.calibrate} calibration session{tasks.calibrate > 1 ? 's' : ''} to score</Link></li>}
            {tasks.pulse > 0 && <li><Link to="/pulse">{tasks.pulse} pulse survey{tasks.pulse > 1 ? 's' : ''} to answer (takes a minute)</Link></li>}
            {tasks.draft > 0 && <li><Link to="/coaching">{tasks.draft} coaching draft{tasks.draft > 1 ? 's' : ''} to finish, sign and send</Link></li>}
          </ul>
        </div>
      )}
      <div className="grid2">
        <div className="card">
          <h3>My next 7 days</h3>
          {!data?.shifts?.length ? <p className="muted">No schedule posted yet.</p> : (
            <table><tbody>{data.shifts.map((s) => (
              <tr key={s.work_date}><td>{dayLabel(s.work_date)}</td><td>{s.is_rest_day ? <span className="badge">Rest day</span> : `${fmtTime(s.start_time)} – ${fmtTime(s.end_time)}`}</td></tr>
            ))}</tbody></table>
          )}
        </div>
        {tools.some((t) => t.key === 'escalations') && (
          <div className="card"><h3>Open escalations</h3><p className="big">{data?.openEsc ?? '–'}</p><Link to="/escalations">View escalations</Link></div>
        )}
      </div>
      <h3>Your tools</h3>
      <div className="tiles">
        {tools.map((t) => <Link key={t.key} to={toolPath(t.key)} className="tile"><strong>{t.label}</strong><span className="muted small">{BLURB[t.key] || ''}</span></Link>)}
      </div>
    </div>
  )
}
