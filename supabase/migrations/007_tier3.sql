-- OPS Nexus v2, Tier 3: executive dashboard, client profiles, SOP / knowledge base,
-- access requests, action items.

insert into tools (key, label, tier, sort) values
  ('exec','Executive dashboard',3,120), ('clients','Client profiles',3,130), ('kb','SOP / Knowledge base',3,140),
  ('requests','Access requests',3,150), ('actions','Action items',3,160)
on conflict (key) do nothing;

insert into role_tools (role, support_team, tool_key, access) values
  ('agent','*','kb','view'), ('agent','*','requests','own'), ('agent','*','actions','own'),
  ('campaign_manager','*','exec','view'), ('campaign_manager','*','clients','view'), ('campaign_manager','*','kb','edit'), ('campaign_manager','*','requests','edit'), ('campaign_manager','*','actions','edit'),
  ('ops_manager','*','exec','view'), ('ops_manager','*','clients','edit'), ('ops_manager','*','kb','edit'), ('ops_manager','*','requests','edit'), ('ops_manager','*','actions','edit'),
  ('support','*','clients','view'), ('support','*','kb','view'), ('support','*','requests','own'), ('support','*','actions','own'),
  ('support','qa','kb','edit'), ('support','training','kb','edit'), ('support','it','requests','edit'),
  ('executive','*','exec','view'), ('executive','*','clients','view'), ('executive','*','kb','view'), ('executive','*','requests','own'), ('executive','*','actions','edit')
on conflict do nothing;

-- Is this client (account) in my scope? Managers: one of its campaigns is assigned to me.
create or replace function account_in_scope(aid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case when (me()).role in ('admin','executive','support') then true
    else exists (select 1 from campaigns c where c.account_id = aid and in_scope(c.id)) end
$$;

-- Client profiles ----------------------------------------------------------------
create table client_profiles (
  account_id uuid primary key references org_accounts(id) on delete cascade,
  industry text, services text,
  contract_start date, contract_end date,
  billing_model text, billing_rate text,
  sla_summary text, systems text, escalation_path text, notes text,
  updated_by uuid references employees(id),
  updated_at timestamptz not null default now()
);
create table client_contacts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references org_accounts(id) on delete cascade,
  name text not null, title text, email text, phone text,
  is_primary boolean not null default false, notes text,
  created_at timestamptz not null default now()
);

-- SOP / knowledge base -----------------------------------------------------------
create table kb_articles (
  id bigint generated always as identity primary key,
  title text not null,
  category text not null default 'sop' check (category in ('sop','process','client_rules','policy','faq','training','other')),
  campaign_id uuid references campaigns(id) on delete cascade,     -- null = everyone
  body text,
  tags text,
  status text not null default 'draft' check (status in ('draft','published','archived')),
  version int not null default 1,
  needs_ack boolean not null default true,                          -- ask readers to confirm they've read it
  created_by uuid not null references employees(id),
  updated_by uuid references employees(id),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table kb_reads (
  article_id bigint not null references kb_articles(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  version int not null,
  read_at timestamptz not null default now(),
  primary key (article_id, employee_id, version)
);

-- Access requests -----------------------------------------------------------------
create table access_requests (
  id bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,   -- who needs the access
  campaign_id uuid references campaigns(id),
  requested_by uuid not null references employees(id),
  system text not null,                         -- e.g. payer portal, CRM, VPN, email
  access_type text not null default 'new' check (access_type in ('new','change','remove','reset')),
  details text,
  needed_by date,
  status text not null default 'pending_manager' check (status in ('pending_manager','pending_it','done','rejected','cancelled')),
  manager_id uuid references employees(id), manager_note text, manager_at timestamptz,
  it_id uuid references employees(id), it_note text, done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Action items ----------------------------------------------------------------------
create table action_items (
  id bigint generated always as identity primary key,
  title text not null,
  details text,
  campaign_id uuid references campaigns(id) on delete set null,
  owner_id uuid not null references employees(id),
  created_by uuid not null references employees(id),
  source text not null default 'other' check (source in ('meeting','qbr','escalation','coaching','audit','client','other')),
  priority text not null default 'medium' check (priority in ('low','medium','high')),
  due_date date,
  status text not null default 'open' check (status in ('open','in_progress','done','cancelled')),
  update_note text,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index on client_contacts (account_id);
create index on kb_articles (campaign_id);
create index on access_requests (employee_id);
create index on access_requests (status);
create index on action_items (owner_id);
create index on action_items (campaign_id);

create trigger t_kb before update on kb_articles for each row execute function touch_updated_at();
create trigger t_ar before update on access_requests for each row execute function touch_updated_at();
create trigger t_ai before update on action_items for each row execute function touch_updated_at();

-- Row level security ------------------------------------------------------------------
alter table client_profiles enable row level security;
alter table client_contacts enable row level security;
alter table kb_articles enable row level security;
alter table kb_reads enable row level security;
alter table access_requests enable row level security;
alter table action_items enable row level security;

create policy cp2_read on client_profiles for select using (my_access('clients') is not null);
create policy cp2_write on client_profiles for all using (my_access('clients') = 'edit' and account_in_scope(account_id))
  with check (my_access('clients') = 'edit' and account_in_scope(account_id));
create policy cc_read on client_contacts for select using (my_access('clients') is not null);
create policy cc_write on client_contacts for all using (my_access('clients') = 'edit' and account_in_scope(account_id))
  with check (my_access('clients') = 'edit' and account_in_scope(account_id));

-- Articles: published ones for my campaign (or everyone); drafts only for people who can edit them.
create or replace function kb_can_edit(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select my_access('kb') = 'edit' and (
    (me()).role in ('admin','support') or (cid is not null and in_scope(cid)))
$$;
create policy kb_read on kb_articles for select using (
  my_access('kb') is not null and (
    kb_can_edit(campaign_id)
    or (status = 'published' and (campaign_id is null or campaign_id = (me()).campaign_id or in_scope(campaign_id)))));
create policy kb_insert on kb_articles for insert with check (created_by = my_emp_id() and kb_can_edit(campaign_id));
create policy kb_update on kb_articles for update using (kb_can_edit(campaign_id)) with check (kb_can_edit(campaign_id));
create policy kb_delete on kb_articles for delete using (kb_can_edit(campaign_id) and status = 'draft');

create policy kr_read on kb_reads for select using (
  employee_id = my_emp_id() or exists (select 1 from kb_articles a where a.id = article_id and kb_can_edit(a.campaign_id)));
create policy kr_insert on kb_reads for insert with check (
  employee_id = my_emp_id() and exists (select 1 from kb_articles a where a.id = article_id and a.status = 'published' and a.version = kb_reads.version));

-- Access requests: requester and the person see their own; managers in scope and IT see the rest.
create policy ar_read on access_requests for select using (
  requested_by = my_emp_id() or can_read('requests', campaign_id, employee_id));
create policy ar_insert on access_requests for insert with check (
  requested_by = my_emp_id() and status in ('pending_manager','pending_it')
  and (employee_id = my_emp_id() or can_write('requests', campaign_id)));
-- Status changes go through access_request_step(); no direct updates.

-- Action items: owner and creator always; editors for their campaigns; leaders for items with no campaign.
create policy ai_read on action_items for select using (
  owner_id = my_emp_id() or created_by = my_emp_id()
  or (my_access('actions') in ('view','edit') and (
        (campaign_id is not null and in_scope(campaign_id))
        or (campaign_id is null and (me()).role in ('admin','executive','ops_manager')))));
create policy ai_insert on action_items for insert with check (
  created_by = my_emp_id() and (
    (owner_id = my_emp_id())
    or (my_access('actions') = 'edit' and (campaign_id is null or in_scope(campaign_id)))));
create policy ai_update on action_items for update using (
  owner_id = my_emp_id() or created_by = my_emp_id() or (my_access('actions') = 'edit' and campaign_id is not null and in_scope(campaign_id)))
  with check (owner_id is not null);
create policy ai_delete on action_items for delete using (created_by = my_emp_id());

grant select, insert, update, delete on client_profiles, client_contacts, kb_articles, kb_reads, action_items to authenticated;
grant select, insert on access_requests to authenticated;

-- New requests: the person's campaign is filled in; a manager raising one for their own
-- agent skips the manager step and goes straight to IT.
create or replace function access_request_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.campaign_id := coalesce(new.campaign_id, emp_campaign(new.employee_id));
  if new.employee_id <> new.requested_by and can_write('requests', new.campaign_id) and (me()).role in ('campaign_manager','ops_manager','admin') then
    new.status := 'pending_it'; new.manager_id := new.requested_by; new.manager_at := now(); new.manager_note := 'Raised by manager';
  else
    new.status := 'pending_manager';
  end if;
  return new;
end $$;
revoke execute on function access_request_defaults() from public, anon, authenticated;
create trigger ar_defaults before insert on access_requests for each row execute function access_request_defaults();

-- Move a request along: approve / reject (manager), done / reject (IT or Admin), cancel (requester).
create or replace function access_request_step(req_id bigint, step text, note text) returns void
language plpgsql security definer set search_path = public as $$
declare r access_requests; me_id uuid := my_emp_id(); role text := (me()).role; team text := (me()).support_team;
  is_it boolean; is_mgr boolean;
begin
  select * into r from access_requests where id = req_id for update;
  if r.id is null then raise exception 'Request not found'; end if;
  is_it := role = 'admin' or (role = 'support' and team = 'it' and my_access('requests') = 'edit');
  is_mgr := role = 'admin' or (role in ('campaign_manager','ops_manager') and can_write('requests', r.campaign_id));
  if step = 'cancel' then
    if r.requested_by <> me_id or r.status not in ('pending_manager','pending_it') then raise exception 'Only the requester can cancel an open request'; end if;
    update access_requests set status = 'cancelled' where id = req_id;
  elsif step in ('approve','reject') and r.status = 'pending_manager' then
    if not is_mgr or r.employee_id = me_id then raise exception 'Only a manager of this campaign can approve this request'; end if;
    update access_requests set status = case step when 'approve' then 'pending_it' else 'rejected' end,
      manager_id = me_id, manager_note = nullif(trim(note), ''), manager_at = now() where id = req_id;
  elsif step in ('done','reject') and r.status = 'pending_it' then
    if not is_it then raise exception 'Only IT or an Admin can complete this request'; end if;
    update access_requests set status = case step when 'done' then 'done' else 'rejected' end,
      it_id = me_id, it_note = nullif(trim(note), ''), done_at = now() where id = req_id;
  else
    raise exception 'This step is not available for the request right now';
  end if;
  insert into audit_events (actor_id, action, entity, entity_id) values (me_id, 'access_request_' || step, 'access_requests', req_id::text);
end $$;

-- Executive summary per campaign for a date range. Security invoker: each person only
-- gets the campaigns and rows their access allows.
create or replace function exec_summary(d1 date, d2 date) returns table (
  campaign_id uuid, headcount bigint, att_days bigint, att_present bigint, att_absent bigint, att_ncns bigint, att_late bigint, att_leave bigint,
  perf_pct numeric, util_pct numeric, qa_audits bigint, qa_avg numeric, qa_crit bigint, ztp_count bigint, ztp_critical bigint,
  esc_open bigint, coaching bigint, warnings bigint, pips bigint)
language sql stable security invoker set search_path = public as $$
  with c as (select id from campaigns where active),
  hc as (select e.campaign_id, count(*) n from employees e where e.role = 'agent' and e.status in ('active','training','on_leave','suspended') group by 1),
  att as (select e.campaign_id, count(*) filter (where a.status <> 'rest_day') days,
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

-- Work waiting on the signed-in person (menu badges): access requests to approve or fulfil, overdue action items.
create or replace function my_tier3_tasks() returns table (step text, n bigint)
language sql stable security definer set search_path = public as $$
  select 'approve_request', count(*) from access_requests r
    where r.status = 'pending_manager' and r.employee_id <> my_emp_id()
      and ((me()).role = 'admin' or ((me()).role in ('campaign_manager','ops_manager') and can_write('requests', r.campaign_id)))
  union all select 'fulfil_request', count(*) from access_requests r
    where r.status = 'pending_it' and ((me()).role = 'admin' or ((me()).role = 'support' and (me()).support_team = 'it'))
  union all select 'my_actions_due', count(*) from action_items a
    where a.owner_id = my_emp_id() and a.status in ('open','in_progress') and a.due_date <= current_date
$$;

revoke execute on function account_in_scope(uuid), kb_can_edit(uuid), access_request_step(bigint,text,text), exec_summary(date,date), my_tier3_tasks() from public, anon;
grant execute on function account_in_scope(uuid), kb_can_edit(uuid), access_request_step(bigint,text,text), exec_summary(date,date), my_tier3_tasks() to authenticated;
