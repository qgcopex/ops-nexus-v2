-- OPS Nexus v2, Tier 4: QA calibration, QBR generator, pulse surveys.

insert into tools (key, label, tier, sort) values
  ('calibration','QA calibration',4,170), ('qbr','QBR generator',4,180), ('pulse','Pulse surveys',4,190)
on conflict (key) do nothing;

-- calibration: edit = host sessions and take part; view = see results.
-- qbr: edit = build QBRs; view = read finished ones.
-- pulse: own = answer surveys; view = answer + see results for my scope; edit = create surveys + all results.
insert into role_tools (role, support_team, tool_key, access) values
  ('agent','*','pulse','own'),
  ('campaign_manager','*','calibration','edit'), ('campaign_manager','*','qbr','view'), ('campaign_manager','*','pulse','view'),
  ('ops_manager','*','calibration','edit'), ('ops_manager','*','qbr','edit'), ('ops_manager','*','pulse','view'),
  ('support','*','pulse','own'),
  ('support','qa','calibration','edit'), ('support','training','calibration','edit'),
  ('support','hr','pulse','edit'),
  ('executive','*','calibration','view'), ('executive','*','qbr','edit'), ('executive','*','pulse','view')
on conflict do nothing;

-- QA calibration ------------------------------------------------------------------------
create table calib_sessions (
  id bigint generated always as identity primary key,
  form_id uuid not null references qa_forms(id),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  title text not null,
  transaction_ref text,                  -- call / claim / ticket id everyone scores (no patient details)
  transaction_date date,
  instructions text,
  host_id uuid not null references employees(id),
  anchor_id uuid references employees(id),   -- whose scores are the benchmark (usually the QA lead)
  due_date date,
  status text not null default 'open' check (status in ('open','closed')),
  summary text,                          -- agreed outcome, written when closing
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table calib_participants (
  session_id bigint not null references calib_sessions(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  submitted_at timestamptz,
  score numeric,
  critical_fail boolean not null default false,
  primary key (session_id, employee_id)
);
create table calib_items (
  session_id bigint not null references calib_sessions(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  criterion_id uuid not null references qa_criteria(id) on delete cascade,
  result text not null check (result in ('yes','no','na')),
  comment text,
  primary key (session_id, employee_id, criterion_id)
);
create index on calib_participants (employee_id);
create trigger t_cs before update on calib_sessions for each row execute function touch_updated_at();

create or replace function calib_visible(sid bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from calib_sessions s where s.id = sid and my_access('calibration') is not null and (
    in_scope(s.campaign_id) or s.host_id = my_emp_id()
    or exists (select 1 from calib_participants p where p.session_id = s.id and p.employee_id = my_emp_id())))
$$;
-- Blind scoring: you see other people's answers only after you've submitted, or once the session is closed (host and admin always).
create or replace function calib_can_see_all(sid bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from calib_sessions s where s.id = sid and (
    s.status = 'closed' or s.host_id = my_emp_id() or (me()).role = 'admin'
    or exists (select 1 from calib_participants p where p.session_id = s.id and p.employee_id = my_emp_id() and p.submitted_at is not null)
    or ((me()).role = 'executive')))
$$;

alter table calib_sessions enable row level security;
alter table calib_participants enable row level security;
alter table calib_items enable row level security;
create policy cs_read on calib_sessions for select using (my_access('calibration') is not null and (in_scope(campaign_id) or host_id = my_emp_id()
  or exists (select 1 from calib_participants p where p.session_id = calib_sessions.id and p.employee_id = my_emp_id())));
create policy cs_insert on calib_sessions for insert with check (my_access('calibration') = 'edit' and host_id = my_emp_id() and in_scope(campaign_id));
create policy cs_update on calib_sessions for update using (host_id = my_emp_id() or (me()).role = 'admin') with check (host_id = my_emp_id() or (me()).role = 'admin');
create policy cs_delete on calib_sessions for delete using ((host_id = my_emp_id() or (me()).role = 'admin') and not exists (select 1 from calib_participants p where p.session_id = calib_sessions.id and p.submitted_at is not null));
create policy cp_read on calib_participants for select using (calib_visible(session_id));
create policy cp_write on calib_participants for insert with check (exists (select 1 from calib_sessions s where s.id = session_id and s.status = 'open' and (s.host_id = my_emp_id() or (me()).role = 'admin')));
create policy cp_delete on calib_participants for delete using (submitted_at is null and exists (select 1 from calib_sessions s where s.id = session_id and (s.host_id = my_emp_id() or (me()).role = 'admin')));
create policy ci_read on calib_items for select using (calib_visible(session_id) and (employee_id = my_emp_id() or calib_can_see_all(session_id)));
create policy ci_write on calib_items for all using (employee_id = my_emp_id() and exists (
    select 1 from calib_participants p join calib_sessions s on s.id = p.session_id
    where p.session_id = calib_items.session_id and p.employee_id = my_emp_id() and p.submitted_at is null and s.status = 'open'))
  with check (employee_id = my_emp_id() and exists (
    select 1 from calib_participants p join calib_sessions s on s.id = p.session_id
    where p.session_id = calib_items.session_id and p.employee_id = my_emp_id() and p.submitted_at is null and s.status = 'open'));

-- Submit my scores: scored like a QA audit (weighted Yes / (Yes + No); a critical No = 0), then locked.
create or replace function calib_submit(sid bigint) returns numeric
language plpgsql security definer set search_path = public as $$
declare s numeric; crit boolean; n int; total int;
begin
  if not exists (select 1 from calib_participants p join calib_sessions cs on cs.id = p.session_id
                 where p.session_id = sid and p.employee_id = my_emp_id() and p.submitted_at is null and cs.status = 'open') then
    raise exception 'You are not taking part in this session, or you have already submitted';
  end if;
  select count(*) into total from qa_criteria c join calib_sessions cs on cs.form_id = c.form_id where cs.id = sid;
  select count(*) into n from calib_items i where i.session_id = sid and i.employee_id = my_emp_id();
  if n < total then raise exception 'Please answer every item first (% of % done)', n, total; end if;
  select case when sum(c.weight) filter (where i.result <> 'na') > 0
              then round(100 * sum(c.weight) filter (where i.result = 'yes') / sum(c.weight) filter (where i.result <> 'na'), 1) end,
         coalesce(bool_or(c.is_critical and i.result = 'no'), false)
    into s, crit
  from calib_items i join qa_criteria c on c.id = i.criterion_id where i.session_id = sid and i.employee_id = my_emp_id();
  update calib_participants set submitted_at = now(), score = case when crit then 0 else coalesce(s, 0) end, critical_fail = crit
    where session_id = sid and employee_id = my_emp_id();
  return case when crit then 0 else coalesce(s, 0) end;
end $$;

-- QBR generator -------------------------------------------------------------------------
create table qbr_reports (
  id bigint generated always as identity primary key,
  account_id uuid not null references org_accounts(id) on delete cascade,
  title text not null,
  period_start date not null,
  period_end date not null,
  status text not null default 'draft' check (status in ('draft','final')),
  highlights text, challenges text, initiatives text, client_asks text, next_quarter text,
  snapshot jsonb,                         -- metrics frozen when finalised
  created_by uuid not null references employees(id),
  updated_by uuid references employees(id),
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger t_qbr before update on qbr_reports for each row execute function touch_updated_at();
alter table qbr_reports enable row level security;
create policy qbr_read on qbr_reports for select using (my_access('qbr') is not null and account_in_scope(account_id)
  and (status = 'final' or my_access('qbr') = 'edit'));
create policy qbr_write on qbr_reports for all using (my_access('qbr') = 'edit' and account_in_scope(account_id))
  with check (my_access('qbr') = 'edit' and account_in_scope(account_id));

-- Pulse surveys -------------------------------------------------------------------------
create table pulse_surveys (
  id bigint generated always as identity primary key,
  title text not null,
  intro text,
  questions jsonb not null default '[]',  -- [{id, text, type: 'scale5' | 'nps' | 'text'}]
  campaign_id uuid references campaigns(id) on delete cascade,   -- null = everyone
  roles text[],                            -- null = every role
  anonymous boolean not null default true,
  opens_on date not null default current_date,
  closes_on date,
  status text not null default 'draft' check (status in ('draft','open','closed')),
  created_by uuid not null references employees(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table pulse_takers (                -- who has answered (kept apart from the answers for anonymous surveys)
  survey_id bigint not null references pulse_surveys(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  taken_at timestamptz not null default now(),
  primary key (survey_id, employee_id)
);
create table pulse_responses (
  id bigint generated always as identity primary key,
  survey_id bigint not null references pulse_surveys(id) on delete cascade,
  employee_id uuid references employees(id) on delete set null,    -- null when the survey is anonymous
  campaign_id uuid references campaigns(id) on delete set null,
  role text,
  answers jsonb not null,
  created_at date not null default current_date                    -- date only, so timing can't identify anyone
);
create trigger t_ps before update on pulse_surveys for each row execute function touch_updated_at();
alter table pulse_surveys enable row level security;
alter table pulse_takers enable row level security;
alter table pulse_responses enable row level security;

create or replace function pulse_for_me(sv pulse_surveys) returns boolean
language sql stable security definer set search_path = public as $$
  select (sv.campaign_id is null or sv.campaign_id = (me()).campaign_id
          or exists (select 1 from campaign_staff s where s.campaign_id = sv.campaign_id and s.employee_id = my_emp_id()))
     and (sv.roles is null or cardinality(sv.roles) = 0 or (me()).role = any (sv.roles))
$$;
create policy ps_read on pulse_surveys for select using (
  my_access('pulse') = 'edit' or (my_access('pulse') is not null and status <> 'draft' and (pulse_for_me(pulse_surveys) or my_access('pulse') = 'view')));
create policy ps_write on pulse_surveys for all using (my_access('pulse') = 'edit') with check (my_access('pulse') = 'edit');
create policy pt_read on pulse_takers for select using (employee_id = my_emp_id() or my_access('pulse') = 'edit');
-- No direct access to answers: use pulse_submit and pulse_results.

create or replace function pulse_submit(sid bigint, ans jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare sv pulse_surveys; e employees;
begin
  e := me();
  select * into sv from pulse_surveys where id = sid;
  if sv.id is null or e.id is null or my_access('pulse') is null then raise exception 'Survey not found'; end if;
  if sv.status <> 'open' or current_date < sv.opens_on or (sv.closes_on is not null and current_date > sv.closes_on) then raise exception 'This survey is not open'; end if;
  if not pulse_for_me(sv) then raise exception 'This survey is not for you'; end if;
  if exists (select 1 from pulse_takers where survey_id = sid and employee_id = e.id) then raise exception 'You have already answered this survey'; end if;
  insert into pulse_takers (survey_id, employee_id) values (sid, e.id);
  insert into pulse_responses (survey_id, employee_id, campaign_id, role, answers)
  values (sid, case when sv.anonymous then null else e.id end, e.campaign_id, e.role, ans);
end $$;

-- Results for my scope. Anonymous surveys: a campaign's answers show only when at least 3 people there answered.
create or replace function pulse_results(sid bigint) returns table (campaign_id uuid, role text, employee_id uuid, answers jsonb)
language sql stable security definer set search_path = public as $$
  with sv as (select * from pulse_surveys where id = sid and my_access('pulse') in ('view','edit')),
  r as (select r.* from pulse_responses r, sv where r.survey_id = sv.id
          and (my_access('pulse') = 'edit' or (me()).role in ('executive','admin') or (r.campaign_id is not null and in_scope(r.campaign_id)))),
  ok as (select r.campaign_id from r group by r.campaign_id having count(*) >= 3 or not (select anonymous from sv))
  select r.campaign_id, r.role, r.employee_id, r.answers from r where exists (select 1 from ok where ok.campaign_id is not distinct from r.campaign_id)
$$;

-- Counts for the "Waiting for you" card and menu badges.
create or replace function my_tier4_tasks() returns table (step text, n bigint)
language sql stable security definer set search_path = public as $$
  select 'calibrate', count(*) from calib_participants p join calib_sessions s on s.id = p.session_id
    where p.employee_id = my_emp_id() and p.submitted_at is null and s.status = 'open'
  union all select 'pulse', count(*) from pulse_surveys sv
    where my_access('pulse') is not null and sv.status = 'open' and current_date >= sv.opens_on
      and (sv.closes_on is null or current_date <= sv.closes_on) and pulse_for_me(sv)
      and not exists (select 1 from pulse_takers t where t.survey_id = sv.id and t.employee_id = my_emp_id())
$$;

grant select, insert, update, delete on calib_sessions, calib_participants, calib_items, qbr_reports, pulse_surveys to authenticated;
grant select on pulse_takers to authenticated;
revoke all on pulse_responses from authenticated, anon;
grant execute on function calib_visible(bigint), calib_can_see_all(bigint), calib_submit(bigint), pulse_for_me(pulse_surveys),
  pulse_submit(bigint, jsonb), pulse_results(bigint), my_tier4_tasks() to authenticated;
