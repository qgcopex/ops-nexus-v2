-- OPS Nexus v2: history stays correct when people move between campaigns.
-- 1) Moves are recorded. 2) Shifts, attendance and leave keep the campaign they happened in.
-- 3) A manager can read (not edit) the earlier history of people now in their campaigns; the old manager keeps their period.

-- 1. Move history ------------------------------------------------------------------------
create table if not exists employee_moves (
  id bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  from_campaign uuid references campaigns(id) on delete set null,
  to_campaign uuid references campaigns(id) on delete set null,
  moved_at timestamptz not null default now(),
  moved_by uuid references employees(id) on delete set null
);
create index if not exists employee_moves_emp on employee_moves(employee_id, moved_at);
alter table employee_moves enable row level security;
create policy mv_read on employee_moves for select using (employee_id = my_emp_id()
  or (my_access('roster') is not null and (in_scope(from_campaign) or in_scope(to_campaign))));
grant select on employee_moves to authenticated;

-- The campaign a person was in on a given day, from the move history.
create or replace function emp_campaign_on(emp uuid, d date) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select m.to_campaign from employee_moves m where m.employee_id = emp and (m.moved_at at time zone 'Asia/Manila')::date <= d order by m.moved_at desc limit 1),
    (select m.from_campaign from employee_moves m where m.employee_id = emp and (m.moved_at at time zone 'Asia/Manila')::date > d order by m.moved_at limit 1),
    (select campaign_id from employees where id = emp))
$$;

-- 2. Records keep their campaign ------------------------------------------------------------
alter table shifts add column if not exists campaign_id uuid references campaigns(id) on delete set null;
alter table attendance_logs add column if not exists campaign_id uuid references campaigns(id) on delete set null;
alter table leave_requests add column if not exists campaign_id uuid references campaigns(id) on delete set null;
update shifts s set campaign_id = e.campaign_id from employees e where e.id = s.employee_id and s.campaign_id is null;
update attendance_logs a set campaign_id = e.campaign_id from employees e where e.id = a.employee_id and a.campaign_id is null;
update leave_requests l set campaign_id = e.campaign_id from employees e where e.id = l.employee_id and l.campaign_id is null;
create index if not exists shifts_campaign on shifts(campaign_id, work_date);
create index if not exists attendance_campaign on attendance_logs(campaign_id, work_date);

create or replace function tag_campaign_by_date() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.campaign_id is null then
    if tg_table_name = 'leave_requests' then new.campaign_id := emp_campaign_on(new.employee_id, new.start_date);
    else new.campaign_id := emp_campaign_on(new.employee_id, new.work_date); end if;
  end if;
  return new;
end $$;
drop trigger if exists t_tag_campaign on shifts;
create trigger t_tag_campaign before insert on shifts for each row execute function tag_campaign_by_date();
drop trigger if exists t_tag_campaign on attendance_logs;
create trigger t_tag_campaign before insert on attendance_logs for each row execute function tag_campaign_by_date();
drop trigger if exists t_tag_campaign on leave_requests;
create trigger t_tag_campaign before insert on leave_requests for each row execute function tag_campaign_by_date();

-- When someone moves: log it, and hand over future shifts and pending leave to the new campaign.
create or replace function log_employee_move() returns trigger
language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Manila')::date;
begin
  if new.campaign_id is distinct from old.campaign_id then
    insert into employee_moves(employee_id, from_campaign, to_campaign, moved_by) values (new.id, old.campaign_id, new.campaign_id, my_emp_id());
    update shifts set campaign_id = new.campaign_id where employee_id = new.id and work_date >= today;
    update leave_requests set campaign_id = new.campaign_id where employee_id = new.id and (status = 'pending' or start_date >= today);
  end if;
  return new;
end $$;
drop trigger if exists t_employee_move on employees;
create trigger t_employee_move after update of campaign_id on employees for each row execute function log_employee_move();

-- 3. Who can read history ------------------------------------------------------------------
-- As before (own records, or records of a campaign in scope), plus read-only: earlier records of people now in my campaigns.
create or replace function hist_read(tool text, cid uuid, emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select can_read(tool, cid, emp) or (my_access(tool) in ('view','edit') and in_scope(emp_campaign(emp)))
$$;
revoke execute on function hist_read(text, uuid, uuid), emp_campaign_on(uuid, date) from public, anon;
grant execute on function hist_read(text, uuid, uuid), emp_campaign_on(uuid, date) to authenticated;

alter policy sh_read on shifts using (hist_read('schedule', coalesce(campaign_id, emp_campaign(employee_id)), employee_id));
alter policy sh_write on shifts using (can_write('schedule', coalesce(campaign_id, emp_campaign(employee_id))))
  with check (can_write('schedule', coalesce(campaign_id, emp_campaign(employee_id))));
alter policy at_read on attendance_logs using (hist_read('attendance', coalesce(campaign_id, emp_campaign(employee_id)), employee_id));
alter policy at_write on attendance_logs using (can_write('attendance', coalesce(campaign_id, emp_campaign(employee_id))))
  with check (can_write('attendance', coalesce(campaign_id, emp_campaign(employee_id))));
alter policy lr_read on leave_requests using (hist_read('leave', coalesce(campaign_id, emp_campaign(employee_id)), employee_id));
alter policy pe_read on production_entries using (hist_read('production', campaign_id, employee_id));
alter policy qa_read on qa_audits using (hist_read('qa', campaign_id, employee_id));
alter policy el_read on error_logs using (hist_read('errors', campaign_id, employee_id));
alter policy cl_read on coaching_logs using ((coach_id = my_emp_id()) or ((status <> 'draft') and ((employee_id = my_emp_id())
  or (hist_read('coaching', coalesce(campaign_id, emp_campaign(employee_id)), employee_id)
      and ((emp_role(employee_id) = 'agent') or ((me()).role = any (array['ops_manager','executive','admin'])) or (((me()).role = 'support') and ((me()).support_team = 'hr')))))));

-- Exec summary: attendance counts for the campaign it happened in.
create or replace function exec_summary(d1 date, d2 date) returns table (
  campaign_id uuid, headcount bigint, att_days bigint, att_present bigint, att_absent bigint, att_ncns bigint, att_late bigint, att_leave bigint,
  perf_pct numeric, util_pct numeric, qa_audits bigint, qa_avg numeric, qa_crit bigint, ztp_count bigint, ztp_critical bigint,
  esc_open bigint, coaching bigint, warnings bigint, pips bigint)
language sql stable security invoker set search_path = public as $$
  with c as (select id from campaigns where active and my_access('exec') is not null and in_scope(id)),
  hc as (select e.campaign_id, count(*) n from employees e where e.role = 'agent' and e.status in ('active','training','on_leave','suspended') group by 1),
  att as (select coalesce(a.campaign_id, e.campaign_id) campaign_id, count(*) filter (where a.status <> 'rest_day') days,
            count(*) filter (where a.status in ('present','late','undertime','half_day')) present,
            count(*) filter (where a.status = 'absent') absent, count(*) filter (where a.status = 'ncns') ncns,
            count(*) filter (where a.status = 'late' or a.minutes_late > 0) late, count(*) filter (where a.status = 'on_leave') leave
          from attendance_logs a join employees e on e.id = a.employee_id where a.work_date between d1 and d2 group by 1),
  perf as (select p.campaign_id, round(avg(least(p.pct_of_target, 200)), 1) pct, round(100 * sum(p.productive_hours) / nullif(sum(p.paid_hours), 0), 1) util
          from productivity_daily p where p.work_date between d1 and d2 and p.pct_of_target is not null group by 1),
  qa as (select q.campaign_id, count(*) n, round(avg(q.score), 1) avg, count(*) filter (where q.critical_fail) crit
          from qa_audits q where q.audit_date between d1 and d2 and q.status <> 'dispute_upheld' group by 1),
  ztp as (select z.campaign_id, count(*) n, count(*) filter (where z.severity = 'critical') crit
          from error_logs z where z.error_date between d1 and d2 and z.status <> 'disputed' group by 1),
  esc as (select s.campaign_id, count(*) n from escalations s where s.status in ('open','in_progress') group by 1),
  co as (select k.campaign_id, count(*) n, count(*) filter (where k.type like '%warning') w, count(*) filter (where k.is_pip) pip
          from coaching_logs k where k.session_date between d1 and d2 and k.status <> 'draft' group by 1)
  select c.id, coalesce(hc.n,0), coalesce(att.days,0), coalesce(att.present,0), coalesce(att.absent,0), coalesce(att.ncns,0), coalesce(att.late,0), coalesce(att.leave,0),
    perf.pct, perf.util, coalesce(qa.n,0), qa.avg, coalesce(qa.crit,0), coalesce(ztp.n,0), coalesce(ztp.crit,0),
    coalesce(esc.n,0), coalesce(co.n,0), coalesce(co.w,0), coalesce(co.pip,0)
  from c left join hc on hc.campaign_id = c.id left join att on att.campaign_id = c.id left join perf on perf.campaign_id = c.id
    left join qa on qa.campaign_id = c.id left join ztp on ztp.campaign_id = c.id left join esc on esc.campaign_id = c.id left join co on co.campaign_id = c.id
$$;

-- 016: managers can still see the name of someone who moved out of their campaigns (for their past reports).
create or replace function was_in_my_scope(emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from employee_moves m where m.employee_id = emp and in_scope(m.from_campaign))
$$;
revoke execute on function was_in_my_scope(uuid) from public, anon;
grant execute on function was_in_my_scope(uuid) to authenticated;
create policy emp_past_read on employees for select using (my_access('roster') in ('view','edit') and was_in_my_scope(id));
