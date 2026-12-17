-- OPS Nexus v2, Tier 1 core schema.
-- Six access levels; which tools each level sees lives in role_tools (data, not code),
-- so later tiers (QA, leave, coaching, ...) plug in by adding rows.

-- Organisation -----------------------------------------------------------
create table org_accounts (               -- clients / accounts
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table campaigns (
  id uuid primary key default gen_random_uuid(),
  account_id uuid references org_accounts(id),
  name text unique not null,
  line_of_business text,               -- e.g. AR follow-up, eligibility, coding, calls
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table employees (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,   -- null = no login yet
  employee_id text unique not null,
  full_name text not null,
  role text not null default 'agent'
    check (role in ('agent','campaign_manager','ops_manager','support','executive','admin')),
  support_team text check (support_team in ('qa','hr','training','wfm','it','other')),
  position text,
  campaign_id uuid references campaigns(id),
  team_id uuid,
  status text not null default 'active'
    check (status in ('active','training','on_leave','suspended','resigned','terminated')),
  hire_date date,
  end_date date,
  site text,
  mobile text,
  personal_email text,
  work_email text,
  must_change_password boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (role <> 'support' or support_team is not null)
);

create table teams (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  name text not null,
  lead_id uuid references employees(id),
  unique (campaign_id, name)
);
alter table employees add constraint employees_team_fk foreign key (team_id) references teams(id) on delete set null;

-- Managers assigned to campaigns (a manager can cover several campaigns).
create table campaign_staff (
  campaign_id uuid references campaigns(id) on delete cascade,
  employee_id uuid references employees(id) on delete cascade,
  duty text not null check (duty in ('campaign_manager','ops_manager')),
  primary key (campaign_id, employee_id)
);

-- Tool visibility ----------------------------------------------------------
-- access: own = only your own records, view = read in scope, edit = read+write in scope.
-- Scope: managers = their campaigns; support/executive/admin = all campaigns.
create table tools (
  key text primary key,
  label text not null,
  tier int not null,
  sort int not null default 0,
  enabled boolean not null default true
);
create table role_tools (
  role text not null,
  support_team text not null default '*',     -- '*' = any support team
  tool_key text not null references tools(key) on delete cascade,
  access text not null check (access in ('own','view','edit')),
  primary key (role, support_team, tool_key)
);

insert into tools (key, label, tier, sort) values
  ('roster','Roster',1,10), ('schedule','Scheduling',1,20), ('attendance','Attendance',1,30),
  ('production','Production',1,40), ('dashboard','Productivity dashboard',1,50), ('escalations','Escalations',1,60);

insert into role_tools (role, support_team, tool_key, access) values
  ('agent','*','roster','own'), ('agent','*','schedule','own'), ('agent','*','attendance','own'),
  ('agent','*','production','own'), ('agent','*','dashboard','own'), ('agent','*','escalations','own'),
  ('campaign_manager','*','roster','edit'), ('campaign_manager','*','schedule','edit'), ('campaign_manager','*','attendance','edit'),
  ('campaign_manager','*','production','edit'), ('campaign_manager','*','dashboard','view'), ('campaign_manager','*','escalations','edit'),
  ('ops_manager','*','roster','edit'), ('ops_manager','*','schedule','edit'), ('ops_manager','*','attendance','edit'),
  ('ops_manager','*','production','edit'), ('ops_manager','*','dashboard','view'), ('ops_manager','*','escalations','edit'),
  ('support','*','roster','view'), ('support','*','schedule','view'), ('support','*','attendance','view'),
  ('support','*','production','view'), ('support','*','dashboard','view'), ('support','*','escalations','edit'),
  ('support','hr','roster','edit'), ('support','hr','attendance','edit'),
  ('support','wfm','roster','edit'), ('support','wfm','schedule','edit'), ('support','wfm','attendance','edit'),
  ('executive','*','roster','view'), ('executive','*','schedule','view'), ('executive','*','attendance','view'),
  ('executive','*','production','view'), ('executive','*','dashboard','view'), ('executive','*','escalations','view');
-- admin gets edit on every tool automatically (see my_access).

-- Access helpers -------------------------------------------------------------
create or replace function me() returns employees
language sql stable security definer set search_path = public as
$$ select * from employees where user_id = auth.uid() and status not in ('resigned','terminated') $$;

create or replace function my_emp_id() returns uuid
language sql stable security definer set search_path = public as $$ select (me()).id $$;

-- Best access level for a tool: team-specific row beats the '*' row.
create or replace function my_access(tool text) returns text
language sql stable security definer set search_path = public as $$
  select case when (me()).role = 'admin' then 'edit' else (
    select rt.access from role_tools rt join tools t on t.key = rt.tool_key and t.enabled
    where rt.tool_key = tool and rt.role = (me()).role
      and rt.support_team in ('*', coalesce((me()).support_team, '*'))
    order by (rt.support_team = '*'), case rt.access when 'edit' then 0 when 'view' then 1 else 2 end
    limit 1) end
$$;

-- Tools to show in the menu for the signed-in person.
create or replace function my_tools() returns table (key text, label text, tier int, access text)
language sql stable security definer set search_path = public as $$
  select t.key, t.label, t.tier, my_access(t.key) from tools t
  where t.enabled and my_access(t.key) is not null order by t.sort
$$;

-- Is this campaign in my scope?
create or replace function in_scope(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case (me()).role
    when 'admin' then true when 'executive' then true when 'support' then true
    when 'campaign_manager' then exists (select 1 from campaign_staff s where s.campaign_id = cid and s.employee_id = my_emp_id())
    when 'ops_manager' then exists (select 1 from campaign_staff s where s.campaign_id = cid and s.employee_id = my_emp_id())
    else false end
$$;

create or replace function can_read(tool text, cid uuid, emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case my_access(tool)
    when 'own' then emp = my_emp_id()
    when 'view' then emp = my_emp_id() or in_scope(cid)
    when 'edit' then emp = my_emp_id() or in_scope(cid)
    else false end
$$;

create or replace function can_write(tool text, cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select my_access(tool) = 'edit' and in_scope(cid)
$$;

create or replace function emp_campaign(emp uuid) returns uuid
language sql stable security definer set search_path = public as $$ select campaign_id from employees where id = emp $$;

-- Scheduling -----------------------------------------------------------------
create table shifts (
  id bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  work_date date not null,
  is_rest_day boolean not null default false,
  start_time time,
  end_time time,                       -- may be earlier than start (overnight shift)
  break_minutes int not null default 60,
  notes text,
  created_by uuid references employees(id),
  updated_at timestamptz not null default now(),
  unique (employee_id, work_date),
  check (is_rest_day or (start_time is not null and end_time is not null))
);

-- Attendance -----------------------------------------------------------------
create table attendance_logs (
  id bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  work_date date not null,
  status text not null check (status in ('present','late','undertime','half_day','absent','ncns','on_leave','rest_day')),
  minutes_late int not null default 0,
  minutes_undertime int not null default 0,
  paid_hours numeric(5,2),             -- hours on the clock
  productive_hours numeric(5,2),       -- hours on production work (for utilization)
  reason text,
  logged_by uuid references employees(id),
  updated_at timestamptz not null default now(),
  unique (employee_id, work_date)
);

-- Production -----------------------------------------------------------------
create table production_metrics (          -- what a campaign counts: claims, calls, tasks...
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  key text not null,
  label text not null,
  daily_target numeric,                    -- per agent per day
  higher_is_better boolean not null default true,
  active boolean not null default true,
  sort int not null default 0,
  unique (campaign_id, key)
);

create table production_entries (
  id bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  campaign_id uuid not null references campaigns(id),
  metric_id uuid not null references production_metrics(id) on delete cascade,
  work_date date not null,
  quantity numeric not null check (quantity >= 0),
  source text not null default 'self' check (source in ('self','manager','upload')),
  status text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  entered_by uuid references employees(id),
  approved_by uuid references employees(id),
  updated_at timestamptz not null default now(),
  unique (employee_id, metric_id, work_date)
);

-- Daily productivity per agent per metric vs target, plus utilization.
create or replace view productivity_daily with (security_invoker = true) as
select pe.work_date, pe.campaign_id, pe.employee_id, pm.id as metric_id, pm.label as metric,
       pe.quantity, pm.daily_target,
       case when pm.daily_target > 0 then round(100 * pe.quantity / pm.daily_target, 1) end as pct_of_target,
       al.paid_hours, al.productive_hours,
       case when al.paid_hours > 0 then round(100 * al.productive_hours / al.paid_hours, 1) end as utilization_pct
from production_entries pe
join production_metrics pm on pm.id = pe.metric_id
left join attendance_logs al on al.employee_id = pe.employee_id and al.work_date = pe.work_date
where pe.status <> 'rejected';

-- Escalations ------------------------------------------------------------------
create table escalations (
  id bigint generated always as identity primary key,
  campaign_id uuid references campaigns(id),
  raised_by uuid not null references employees(id),
  about_employee uuid references employees(id),
  category text not null check (category in ('client','system','attendance','behavior','quality','security','other')),
  severity text not null default 'medium' check (severity in ('low','medium','high','critical')),
  title text not null,
  description text,
  status text not null default 'open' check (status in ('open','in_progress','resolved','closed')),
  owner_id uuid references employees(id),
  due_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table escalation_notes (
  id bigint generated always as identity primary key,
  escalation_id bigint not null references escalations(id) on delete cascade,
  author_id uuid not null references employees(id),
  body text not null,
  created_at timestamptz not null default now()
);

-- Audit --------------------------------------------------------------------------
create table audit_events (
  id bigint generated always as identity primary key,
  actor_id uuid references employees(id),
  action text not null,
  entity text,
  entity_id text,
  details jsonb,
  created_at timestamptz not null default now()
);

-- Row level security -------------------------------------------------------------
alter table org_accounts enable row level security;
alter table campaigns enable row level security;
alter table employees enable row level security;
alter table teams enable row level security;
alter table campaign_staff enable row level security;
alter table tools enable row level security;
alter table role_tools enable row level security;
alter table shifts enable row level security;
alter table attendance_logs enable row level security;
alter table production_metrics enable row level security;
alter table production_entries enable row level security;
alter table escalations enable row level security;
alter table escalation_notes enable row level security;
alter table audit_events enable row level security;

create policy oa_read on org_accounts for select using (my_emp_id() is not null);
create policy oa_admin on org_accounts for all using ((me()).role = 'admin') with check ((me()).role = 'admin');
create policy tools_read on tools for select using (my_emp_id() is not null);
create policy tools_admin on tools for all using ((me()).role = 'admin') with check ((me()).role = 'admin');
create policy rt_read on role_tools for select using (my_emp_id() is not null);
create policy rt_admin on role_tools for all using ((me()).role = 'admin') with check ((me()).role = 'admin');
create policy cp_read on campaigns for select using (my_emp_id() is not null);
create policy cp_admin on campaigns for all using ((me()).role = 'admin') with check ((me()).role = 'admin');
create policy cs_read on campaign_staff for select using (my_emp_id() is not null);
create policy cs_admin on campaign_staff for all using ((me()).role = 'admin') with check ((me()).role = 'admin');
create policy teams_read on teams for select using (my_emp_id() is not null);
create policy teams_write on teams for all using (can_write('roster', campaign_id)) with check (can_write('roster', campaign_id));

-- Roster: managers edit people in their campaigns; HR/WFM/admin edit everyone.
-- Role and login changes go through the admin-users function (service role), not here.
create policy emp_read on employees for select using (can_read('roster', campaign_id, id));
-- Managers and support also need to see staff (non-agents) to assign leads and owners.
create policy emp_staff_read on employees for select using (role <> 'agent' and my_access('roster') in ('view','edit'));
create policy emp_insert on employees for insert with check (can_write('roster', campaign_id) and (role = 'agent' or (me()).role = 'admin'));
create policy emp_update on employees for update using (can_write('roster', campaign_id))
  with check (can_write('roster', campaign_id) and (role = 'agent' or (me()).role = 'admin'));

create policy sh_read on shifts for select using (can_read('schedule', emp_campaign(employee_id), employee_id));
create policy sh_write on shifts for all using (can_write('schedule', emp_campaign(employee_id)))
  with check (can_write('schedule', emp_campaign(employee_id)));

create policy at_read on attendance_logs for select using (can_read('attendance', emp_campaign(employee_id), employee_id));
create policy at_write on attendance_logs for all using (can_write('attendance', emp_campaign(employee_id)))
  with check (can_write('attendance', emp_campaign(employee_id)));

create policy pm_read on production_metrics for select using (my_emp_id() is not null);
create policy pm_write on production_metrics for all using (can_write('production', campaign_id)) with check (can_write('production', campaign_id));

create policy pe_read on production_entries for select using (can_read('production', campaign_id, employee_id));
-- Agents log their own output; it stays editable until approved.
create policy pe_self_insert on production_entries for insert
  with check (employee_id = my_emp_id() and source = 'self' and status = 'submitted' and campaign_id = emp_campaign(employee_id));
create policy pe_self_update on production_entries for update
  using (employee_id = my_emp_id() and status = 'submitted')
  with check (employee_id = my_emp_id() and status = 'submitted' and source = 'self' and campaign_id = emp_campaign(employee_id));
create policy pe_mgr on production_entries for all using (can_write('production', campaign_id)) with check (can_write('production', campaign_id));

-- Escalations: anyone can file; you see what you filed, what's about you is hidden
-- unless you are in scope; editors manage in scope.
create policy es_read on escalations for select using (raised_by = my_emp_id() or owner_id = my_emp_id()
  or (my_access('escalations') in ('view','edit') and (campaign_id is null or in_scope(campaign_id))));
create policy es_insert on escalations for insert with check (raised_by = my_emp_id()
  and (campaign_id is null or campaign_id = emp_campaign(my_emp_id()) or in_scope(campaign_id)));
create policy es_update on escalations for update using (owner_id = my_emp_id()
  or (my_access('escalations') = 'edit' and (campaign_id is null or in_scope(campaign_id))));
create policy en_read on escalation_notes for select using (exists (select 1 from escalations e where e.id = escalation_id));
create policy en_insert on escalation_notes for insert with check (author_id = my_emp_id() and exists (select 1 from escalations e where e.id = escalation_id));

create policy ae_read on audit_events for select using ((me()).role in ('admin','executive'));
create policy ae_insert on audit_events for insert with check (actor_id = my_emp_id());

grant select, insert, update, delete on org_accounts, campaigns, employees, teams, campaign_staff, tools, role_tools,
  shifts, attendance_logs, production_metrics, production_entries, escalations, escalation_notes, audit_events to authenticated;
grant select on productivity_daily to authenticated;
grant usage, select on all sequences in schema public to authenticated;

create index on employees (campaign_id);
create index on shifts (work_date);
create index on attendance_logs (work_date);
create index on production_entries (campaign_id, work_date);
create index on escalations (campaign_id, status);

-- Guards -------------------------------------------------------------------------
-- Only admins (or the service role used by the admin-users function) change roles,
-- support teams or login links.
create or replace function guard_employee_fields() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('opsnexus.pw_change', true) = 'on'
     and new.must_change_password = false and new.role = old.role and new.support_team is not distinct from old.support_team
     and new.user_id is not distinct from old.user_id and new.employee_id = old.employee_id then
    return new;
  end if;
  if auth.uid() is not null and coalesce((me()).role, '') <> 'admin' and (
       new.role is distinct from old.role or new.support_team is distinct from old.support_team
    or new.user_id is distinct from old.user_id or new.must_change_password is distinct from old.must_change_password
    or new.employee_id is distinct from old.employee_id) then
    raise exception 'Only an Admin can change role, login or Employee ID';
  end if;
  return new;
end $$;
create trigger employees_guard before update on employees for each row execute function guard_employee_fields();

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger t_emp before update on employees for each row execute function touch_updated_at();
create trigger t_sh before update on shifts for each row execute function touch_updated_at();
create trigger t_at before update on attendance_logs for each row execute function touch_updated_at();
create trigger t_pe before update on production_entries for each row execute function touch_updated_at();
create trigger t_es before update on escalations for each row execute function touch_updated_at();

-- Called after a person sets their own password at first login.
create or replace function password_changed() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('opsnexus.pw_change', 'on', true);
  update employees set must_change_password = false where user_id = auth.uid();
  perform set_config('opsnexus.pw_change', 'off', true);
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function me(), my_emp_id(), my_access(text), my_tools(), in_scope(uuid), can_read(text,uuid,uuid),
  can_write(text,uuid), emp_campaign(uuid), password_changed() to authenticated;
