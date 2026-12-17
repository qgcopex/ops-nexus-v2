-- OPS Nexus v2, Tier 2: QA audits, error log, scorecards, leave, coaching.

insert into tools (key, label, tier, sort) values
  ('qa','Quality audits',2,70), ('errors','Error log',2,80), ('scorecards','Scorecards',2,90),
  ('leave','Leave',2,100), ('coaching','Coaching',2,110);

insert into role_tools (role, support_team, tool_key, access) values
  ('agent','*','qa','own'), ('agent','*','errors','own'), ('agent','*','scorecards','own'), ('agent','*','leave','own'), ('agent','*','coaching','own'),
  ('campaign_manager','*','qa','view'), ('campaign_manager','*','errors','edit'), ('campaign_manager','*','scorecards','edit'), ('campaign_manager','*','leave','edit'), ('campaign_manager','*','coaching','edit'),
  ('ops_manager','*','qa','view'), ('ops_manager','*','errors','edit'), ('ops_manager','*','scorecards','edit'), ('ops_manager','*','leave','edit'), ('ops_manager','*','coaching','edit'),
  ('support','*','qa','view'), ('support','*','errors','view'), ('support','*','scorecards','view'), ('support','*','leave','own'),
  ('support','qa','qa','edit'), ('support','qa','errors','edit'), ('support','qa','coaching','edit'),
  ('support','training','coaching','edit'),
  ('support','hr','leave','edit'), ('support','hr','coaching','view'),
  ('support','wfm','leave','edit'),
  ('executive','*','qa','view'), ('executive','*','errors','view'), ('executive','*','scorecards','view'), ('executive','*','leave','view'), ('executive','*','coaching','view');

-- Quality audits ---------------------------------------------------------------
create table qa_forms (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid references campaigns(id) on delete cascade,   -- null = usable on every campaign
  name text not null,
  passing_score numeric not null default 90,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table qa_criteria (
  id uuid primary key default gen_random_uuid(),
  form_id uuid not null references qa_forms(id) on delete cascade,
  section text,
  label text not null,
  weight numeric not null default 1 check (weight >= 0),
  is_critical boolean not null default false,   -- a "No" here fails the whole audit (score 0)
  sort int not null default 0
);
create table qa_audits (
  id bigint generated always as identity primary key,
  form_id uuid not null references qa_forms(id),
  campaign_id uuid not null references campaigns(id),
  employee_id uuid not null references employees(id) on delete cascade,
  auditor_id uuid not null references employees(id),
  audit_date date not null default current_date,
  transaction_ref text,                 -- claim/call/ticket number, no patient details
  transaction_date date,
  score numeric,
  critical_fail boolean not null default false,
  comments text,
  status text not null default 'completed' check (status in ('completed','acknowledged','disputed','dispute_upheld','dispute_rejected')),
  agent_comment text,
  responded_at timestamptz,
  created_at timestamptz not null default now()
);
create table qa_audit_items (
  audit_id bigint references qa_audits(id) on delete cascade,
  criterion_id uuid references qa_criteria(id) on delete cascade,
  result text not null check (result in ('yes','no','na')),
  comment text,
  primary key (audit_id, criterion_id)
);

-- Recompute an audit's score from its items: weighted Yes / (Yes + No), critical No = 0.
create or replace function score_qa_audit(aid bigint) returns numeric
language plpgsql security invoker set search_path = public as $$
declare s numeric; crit boolean;
begin
  select case when sum(c.weight) filter (where i.result <> 'na') > 0
              then round(100 * sum(c.weight) filter (where i.result = 'yes') / sum(c.weight) filter (where i.result <> 'na'), 1) end,
         coalesce(bool_or(c.is_critical and i.result = 'no'), false)
    into s, crit
  from qa_audit_items i join qa_criteria c on c.id = i.criterion_id where i.audit_id = aid;
  update qa_audits set score = case when crit then 0 else coalesce(s, 0) end, critical_fail = crit where id = aid;
  return case when crit then 0 else coalesce(s, 0) end;
end $$;

-- Error log ------------------------------------------------------------------------
create table error_types (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid references campaigns(id) on delete cascade,   -- null = all campaigns
  name text not null,
  default_severity text not null default 'major' check (default_severity in ('minor','major','critical')),
  active boolean not null default true
);
insert into error_types (name, default_severity) values
  ('Wrong claim status / note', 'minor'), ('Incorrect payer follow-up', 'major'), ('Missed timely filing', 'critical'),
  ('Wrong appeal / reconsideration', 'major'), ('Eligibility not verified', 'major'), ('Coding error', 'major'),
  ('Posting error', 'major'), ('HIPAA / PHI handling', 'critical'), ('Procedure not followed', 'minor');

create table error_logs (
  id bigint generated always as identity primary key,
  campaign_id uuid not null references campaigns(id),
  employee_id uuid not null references employees(id) on delete cascade,
  error_date date not null,
  logged_by uuid not null references employees(id),
  source text not null default 'internal_qa' check (source in ('internal_qa','client','self','system','other')),
  error_type_id uuid references error_types(id),
  severity text not null default 'major' check (severity in ('minor','major','critical')),
  reference text,                        -- claim/account/ticket number, no patient details
  financial_impact numeric,
  description text,
  root_cause text,
  corrective_action text,
  status text not null default 'open' check (status in ('open','acknowledged','disputed','closed')),
  agent_comment text,
  responded_at timestamptz,
  created_at timestamptz not null default now()
);

-- Coaching -----------------------------------------------------------------------
create table coaching_logs (
  id bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  campaign_id uuid references campaigns(id),
  coach_id uuid not null references employees(id),
  session_date date not null default current_date,
  type text not null default 'coaching' check (type in ('coaching','recognition','verbal_warning','written_warning','final_warning')),
  topic text not null,
  related_metric text,                   -- e.g. Productivity, Quality, Attendance
  details text,
  action_plan text,
  target_date date,
  follow_up_date date,
  status text not null default 'open' check (status in ('open','acknowledged','disputed','closed')),
  agent_comment text,
  responded_at timestamptz,
  created_at timestamptz not null default now()
);

-- Leave --------------------------------------------------------------------------
create table leave_types (
  key text primary key,
  label text not null,
  paid boolean not null default true,
  sort int not null default 0,
  active boolean not null default true
);
insert into leave_types values
  ('vl','Vacation leave',true,10,true), ('sl','Sick leave',true,20,true), ('el','Emergency leave',true,30,true),
  ('bl','Birthday leave',true,40,true), ('ml','Maternity leave',true,50,true), ('pl','Paternity leave',true,60,true),
  ('spl','Solo parent leave',true,70,true), ('lwop','Leave without pay',false,80,true);

create table leave_balances (
  employee_id uuid references employees(id) on delete cascade,
  year int not null,
  leave_type text references leave_types(key),
  credits numeric not null default 0,
  primary key (employee_id, year, leave_type)
);

create table leave_requests (
  id bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  leave_type text not null references leave_types(key),
  start_date date not null,
  end_date date not null,
  half_day boolean not null default false,
  days numeric not null,
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  decided_by uuid references employees(id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

-- When leave is approved, mark those working days "on leave" in attendance (skipping rest days).
-- When an approved leave is cancelled or rejected, remove those marks again.
create or replace function sync_leave_attendance() returns trigger
language plpgsql security definer set search_path = public as $$
declare d date; tag text := 'Leave #' || new.id;
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    for d in select generate_series(new.start_date, new.end_date, interval '1 day')::date loop
      if not exists (select 1 from shifts s where s.employee_id = new.employee_id and s.work_date = d and s.is_rest_day) then
        insert into attendance_logs (employee_id, work_date, status, paid_hours, reason, logged_by)
        values (new.employee_id, d, 'on_leave', 0, tag, new.decided_by)
        on conflict (employee_id, work_date) do nothing;
      end if;
    end loop;
  elsif old.status = 'approved' and new.status <> 'approved' then
    delete from attendance_logs where employee_id = new.employee_id and reason = tag and status = 'on_leave';
  end if;
  return new;
end $$;
create trigger leave_attendance after update on leave_requests for each row execute function sync_leave_attendance();

-- Scorecards ---------------------------------------------------------------------
-- Overall = weighted mix of productivity (% to target), quality (avg QA score),
-- attendance (%), and errors (100 minus a penalty per error).
create table scorecard_weights (
  campaign_id uuid primary key references campaigns(id) on delete cascade,
  productivity numeric not null default 40,
  quality numeric not null default 30,
  attendance numeric not null default 20,
  errors numeric not null default 10,
  error_penalty numeric not null default 10,
  updated_at timestamptz not null default now()
);

-- Agent responses (acknowledge or dispute) --------------------------------------------
-- Agents can only change the status and their own comment on records about them.
create or replace function respond_as_agent(kind text, rec_id bigint, answer text, note text) returns void
language plpgsql security definer set search_path = public as $$
declare st text := case answer when 'acknowledge' then 'acknowledged' when 'dispute' then 'disputed' end; n int;
begin
  if st is null then raise exception 'Answer must be acknowledge or dispute'; end if;
  if kind = 'qa' then
    update qa_audits set status = st, agent_comment = note, responded_at = now() where id = rec_id and employee_id = my_emp_id() and status = 'completed';
  elsif kind = 'error' then
    update error_logs set status = st, agent_comment = note, responded_at = now() where id = rec_id and employee_id = my_emp_id() and status = 'open';
  elsif kind = 'coaching' then
    update coaching_logs set status = st, agent_comment = note, responded_at = now() where id = rec_id and employee_id = my_emp_id() and status = 'open';
  else raise exception 'Unknown record type'; end if;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Not found, not yours, or already answered'; end if;
end $$;

-- Row level security -----------------------------------------------------------------
alter table qa_forms enable row level security;
alter table qa_criteria enable row level security;
alter table qa_audits enable row level security;
alter table qa_audit_items enable row level security;
alter table error_types enable row level security;
alter table error_logs enable row level security;
alter table coaching_logs enable row level security;
alter table leave_types enable row level security;
alter table leave_balances enable row level security;
alter table leave_requests enable row level security;
alter table scorecard_weights enable row level security;

create policy qf_read on qa_forms for select using (my_emp_id() is not null);
create policy qf_write on qa_forms for all using (can_write('qa', campaign_id)) with check (can_write('qa', campaign_id));
create policy qc_read on qa_criteria for select using (my_emp_id() is not null);
create policy qc_write on qa_criteria for all using (exists (select 1 from qa_forms f where f.id = form_id and can_write('qa', f.campaign_id)))
  with check (exists (select 1 from qa_forms f where f.id = form_id and can_write('qa', f.campaign_id)));
create policy qa_read on qa_audits for select using (can_read('qa', campaign_id, employee_id));
create policy qa_write on qa_audits for all using (can_write('qa', campaign_id)) with check (can_write('qa', campaign_id));
create policy qi_read on qa_audit_items for select using (exists (select 1 from qa_audits a where a.id = audit_id));
create policy qi_write on qa_audit_items for all using (exists (select 1 from qa_audits a where a.id = audit_id and can_write('qa', a.campaign_id)))
  with check (exists (select 1 from qa_audits a where a.id = audit_id and can_write('qa', a.campaign_id)));

create policy et_read on error_types for select using (my_emp_id() is not null);
create policy et_write on error_types for all using (can_write('errors', campaign_id)) with check (can_write('errors', campaign_id));
create policy el_read on error_logs for select using (can_read('errors', campaign_id, employee_id));
create policy el_write on error_logs for all using (can_write('errors', campaign_id)) with check (can_write('errors', campaign_id));

create policy cl_read on coaching_logs for select using (can_read('coaching', coalesce(campaign_id, emp_campaign(employee_id)), employee_id));
create policy cl_insert on coaching_logs for insert with check (coach_id = my_emp_id() and employee_id <> my_emp_id()
  and can_write('coaching', coalesce(campaign_id, emp_campaign(employee_id))));
create policy cl_update on coaching_logs for update using (can_write('coaching', coalesce(campaign_id, emp_campaign(employee_id))) and employee_id <> my_emp_id());

create policy lt_read on leave_types for select using (my_emp_id() is not null);
create policy lt_admin on leave_types for all using ((me()).role = 'admin') with check ((me()).role = 'admin');
create policy lb_read on leave_balances for select using (can_read('leave', emp_campaign(employee_id), employee_id));
create policy lb_write on leave_balances for all using (can_write('leave', emp_campaign(employee_id)) and ((me()).role in ('admin','support')))
  with check (can_write('leave', emp_campaign(employee_id)) and ((me()).role in ('admin','support')));
create policy lr_read on leave_requests for select using (can_read('leave', emp_campaign(employee_id), employee_id));
create policy lr_own_insert on leave_requests for insert with check (employee_id = my_emp_id() and status = 'pending');
create policy lr_own_cancel on leave_requests for update using (employee_id = my_emp_id() and status = 'pending')
  with check (employee_id = my_emp_id() and status in ('pending','cancelled'));
-- Approvers decide in their scope, but never on their own leave.
create policy lr_approve on leave_requests for update using (can_write('leave', emp_campaign(employee_id)) and employee_id <> my_emp_id())
  with check (can_write('leave', emp_campaign(employee_id)) and employee_id <> my_emp_id());

create policy sw_read on scorecard_weights for select using (my_emp_id() is not null);
create policy sw_write on scorecard_weights for all using (can_write('scorecards', campaign_id)) with check (can_write('scorecards', campaign_id));

grant select, insert, update, delete on qa_forms, qa_criteria, qa_audits, qa_audit_items, error_types, error_logs,
  coaching_logs, leave_types, leave_balances, leave_requests, scorecard_weights to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke execute on function score_qa_audit(bigint), respond_as_agent(text,bigint,text,text), sync_leave_attendance() from public, anon;
grant execute on function score_qa_audit(bigint), respond_as_agent(text,bigint,text,text) to authenticated;
revoke execute on function sync_leave_attendance() from authenticated;

create index on qa_audits (campaign_id, audit_date);
create index on qa_audits (employee_id);
create index on error_logs (campaign_id, error_date);
create index on coaching_logs (employee_id);
create index on leave_requests (employee_id, start_date);
