-- OPS Nexus v2: coaching log with a signed coaching document.
-- Flow: draft (coach edits) -> coach signs and sends -> pending_employee
--       -> employee writes commitment and signs -> pending_validation
--       -> Operations Manager (or Admin) reviews, signs and closes -> closed.
-- Signed content is locked: only the RPCs below move a log between steps.

alter table coaching_logs drop constraint if exists coaching_logs_status_check;
update coaching_logs set status = 'pending_employee' where status <> 'closed';
alter table coaching_logs alter column status set default 'draft';
alter table coaching_logs add constraint coaching_logs_status_check
  check (status in ('draft','pending_employee','pending_validation','closed'));

alter table coaching_logs
  add column if not exists is_pip boolean not null default false,
  add column if not exists successes text,
  add column if not exists opportunities text,
  add column if not exists feedback_rca text,
  add column if not exists commitment text,
  add column if not exists employee_snapshot jsonb,        -- employee details frozen when the coach signs
  add column if not exists coach_name text,
  add column if not exists coach_signature text,           -- PNG data URL of the drawn signature
  add column if not exists coach_signed_at timestamptz,
  add column if not exists employee_name text,
  add column if not exists employee_signature text,
  add column if not exists employee_signed_at timestamptz,
  add column if not exists validator_id uuid references employees(id),
  add column if not exists validator_name text,
  add column if not exists validator_note text,
  add column if not exists validator_signature text,
  add column if not exists validated_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

update coaching_logs set related_metric = 'Performance' where related_metric = 'Productivity';
update coaching_logs set related_metric = 'ZTP' where related_metric = 'Errors';

create or replace function emp_role(emp uuid) returns text
language sql stable security definer set search_path = public as $$ select role from employees where id = emp $$;
revoke execute on function emp_role(uuid) from public, anon;
grant execute on function emp_role(uuid) to authenticated;

-- Who may validate (sign and close) a log: an Ops Manager assigned to the campaign, or an Admin,
-- never the coach or the employee themselves.
create or replace function can_validate_coaching(cid uuid, coach uuid, emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select my_emp_id() is not null and my_emp_id() <> coach and my_emp_id() <> emp and (
    (me()).role = 'admin'
    or ((me()).role = 'ops_manager' and exists (select 1 from campaign_staff s where s.campaign_id = cid and s.employee_id = my_emp_id())))
$$;
revoke execute on function can_validate_coaching(uuid,uuid,uuid) from public, anon;
grant execute on function can_validate_coaching(uuid,uuid,uuid) to authenticated;

-- Reading: the employee (not drafts), the coach, and people with coaching access in scope.
-- Logs about a manager (not an agent) are private to the employee, coach, Ops Managers, HR, Executives and Admins.
drop policy if exists cl_read on coaching_logs;
create policy cl_read on coaching_logs for select using (
  coach_id = my_emp_id()
  or (employee_id = my_emp_id() and status <> 'draft')
  or (employee_id <> my_emp_id() and can_read('coaching', coalesce(campaign_id, emp_campaign(employee_id)), employee_id)
      and (emp_role(employee_id) = 'agent'
           or (me()).role in ('ops_manager','executive','admin')
           or ((me()).role = 'support' and (me()).support_team = 'hr'))));

-- Creating: coaches log for agents; Ops Managers and Admins can also coach Campaign Managers.
drop policy if exists cl_insert on coaching_logs;
create policy cl_insert on coaching_logs for insert with check (
  coach_id = my_emp_id() and employee_id <> my_emp_id() and status = 'draft'
  and can_write('coaching', coalesce(campaign_id, emp_campaign(employee_id)))
  and (emp_role(employee_id) = 'agent'
       or ((me()).role in ('ops_manager','admin') and emp_role(employee_id) in ('campaign_manager','ops_manager'))));

-- Only the coach edits or deletes, and only while it is still a draft.
drop policy if exists cl_update on coaching_logs;
create policy cl_update on coaching_logs for update using (coach_id = my_emp_id() and status = 'draft')
  with check (coach_id = my_emp_id() and status = 'draft');
drop policy if exists cl_delete on coaching_logs;
create policy cl_delete on coaching_logs for delete using (coach_id = my_emp_id() and status = 'draft');
grant delete on coaching_logs to authenticated;

-- Direct edits can't touch the signature or workflow fields; the RPCs set opsnexus.coaching_step.
create or replace function guard_coaching() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if coalesce(current_setting('opsnexus.coaching_step', true), '') = 'on' then return new; end if;
  if new.status is distinct from old.status or new.employee_id is distinct from old.employee_id or new.coach_id is distinct from old.coach_id
     or new.commitment is distinct from old.commitment or new.employee_snapshot is distinct from old.employee_snapshot
     or new.coach_name is distinct from old.coach_name or new.coach_signature is distinct from old.coach_signature or new.coach_signed_at is distinct from old.coach_signed_at
     or new.employee_name is distinct from old.employee_name or new.employee_signature is distinct from old.employee_signature or new.employee_signed_at is distinct from old.employee_signed_at
     or new.validator_id is distinct from old.validator_id or new.validator_name is distinct from old.validator_name or new.validator_note is distinct from old.validator_note
     or new.validator_signature is distinct from old.validator_signature or new.validated_at is distinct from old.validated_at then
    raise exception 'Use the sign buttons to move a coaching log forward';
  end if;
  return new;
end $$;
revoke execute on function guard_coaching() from public, anon, authenticated;
drop trigger if exists coaching_guard on coaching_logs;
create trigger coaching_guard before update on coaching_logs for each row execute function guard_coaching();

create or replace function coaching_check_sig(sig text, nm text) returns void
language plpgsql immutable as $$
begin
  if sig is null or sig not like 'data:image/png;base64,%' or length(sig) > 400000 then raise exception 'Please draw your signature'; end if;
  if coalesce(trim(nm), '') = '' then raise exception 'Please type your full name'; end if;
end $$;
revoke execute on function coaching_check_sig(text,text) from public, anon;

-- Step 1: coach signs and sends to the employee.
create or replace function coaching_coach_sign(log_id bigint, sig text, signed_name text) returns void
language plpgsql security definer set search_path = public as $$
declare r coaching_logs; snap jsonb;
begin
  perform coaching_check_sig(sig, signed_name);
  select * into r from coaching_logs where id = log_id for update;
  if r.id is null or r.coach_id <> my_emp_id() then raise exception 'Only the coach can sign this log'; end if;
  if r.status <> 'draft' then raise exception 'This log was already signed and sent'; end if;
  if coalesce(trim(r.topic), '') = '' then raise exception 'Add a topic first'; end if;
  select jsonb_build_object('employee_id', e.employee_id, 'full_name', e.full_name, 'role', e.role, 'position', e.position,
           'campaign', c.name, 'account', a.name, 'team', t.name, 'hire_date', e.hire_date, 'status', e.status)
    into snap from employees e left join campaigns c on c.id = coalesce(r.campaign_id, e.campaign_id)
    left join org_accounts a on a.id = c.account_id left join teams t on t.id = e.team_id where e.id = r.employee_id;
  perform set_config('opsnexus.coaching_step', 'on', true);
  update coaching_logs set status = 'pending_employee', employee_snapshot = snap, coach_name = trim(signed_name),
    coach_signature = sig, coach_signed_at = now() where id = log_id;
  perform set_config('opsnexus.coaching_step', '', true);
  insert into audit_events (actor_id, action, entity, entity_id) values (my_emp_id(), 'coaching_signed_by_coach', 'coaching_logs', log_id::text);
end $$;

-- Step 2: employee writes a commitment, signs and submits.
create or replace function coaching_employee_sign(log_id bigint, commit_text text, sig text, signed_name text) returns void
language plpgsql security definer set search_path = public as $$
declare r coaching_logs;
begin
  perform coaching_check_sig(sig, signed_name);
  if coalesce(trim(commit_text), '') = '' then raise exception 'Please write your commitment'; end if;
  select * into r from coaching_logs where id = log_id for update;
  if r.id is null or r.employee_id <> my_emp_id() then raise exception 'Only the employee can sign here'; end if;
  if r.status <> 'pending_employee' then raise exception 'This log is not waiting for your signature'; end if;
  perform set_config('opsnexus.coaching_step', 'on', true);
  update coaching_logs set status = 'pending_validation', commitment = trim(commit_text), employee_name = trim(signed_name),
    employee_signature = sig, employee_signed_at = now() where id = log_id;
  perform set_config('opsnexus.coaching_step', '', true);
  insert into audit_events (actor_id, action, entity, entity_id) values (my_emp_id(), 'coaching_signed_by_employee', 'coaching_logs', log_id::text);
end $$;

-- Step 3: Operations Manager (or Admin) validates, signs and closes.
create or replace function coaching_validate(log_id bigint, note text, sig text, signed_name text) returns void
language plpgsql security definer set search_path = public as $$
declare r coaching_logs;
begin
  perform coaching_check_sig(sig, signed_name);
  select * into r from coaching_logs where id = log_id for update;
  if r.id is null or not can_validate_coaching(coalesce(r.campaign_id, emp_campaign(r.employee_id)), r.coach_id, r.employee_id) then
    raise exception 'Only an Operations Manager of this campaign (or an Admin) can validate this log';
  end if;
  if r.status <> 'pending_validation' then raise exception 'This log is not waiting for validation'; end if;
  perform set_config('opsnexus.coaching_step', 'on', true);
  update coaching_logs set status = 'closed', validator_id = my_emp_id(), validator_name = trim(signed_name),
    validator_note = nullif(trim(note), ''), validator_signature = sig, validated_at = now() where id = log_id;
  perform set_config('opsnexus.coaching_step', '', true);
  insert into audit_events (actor_id, action, entity, entity_id) values (my_emp_id(), 'coaching_validated', 'coaching_logs', log_id::text);
end $$;

-- What is waiting on the signed-in person (for menu badges and the home page).
create or replace function my_coaching_tasks() returns table (step text, n bigint)
language sql stable security definer set search_path = public as $$
  select 'draft', count(*) from coaching_logs where coach_id = my_emp_id() and status = 'draft'
  union all select 'sign', count(*) from coaching_logs where employee_id = my_emp_id() and status = 'pending_employee'
  union all select 'validate', count(*) from coaching_logs
    where status = 'pending_validation' and can_validate_coaching(coalesce(campaign_id, emp_campaign(employee_id)), coach_id, employee_id)
$$;

revoke execute on function coaching_coach_sign(bigint,text,text), coaching_employee_sign(bigint,text,text,text),
  coaching_validate(bigint,text,text,text), my_coaching_tasks() from public, anon;
grant execute on function coaching_coach_sign(bigint,text,text), coaching_employee_sign(bigint,text,text,text),
  coaching_validate(bigint,text,text,text), my_coaching_tasks() to authenticated;

-- Coaching no longer uses acknowledge/dispute; that is now the signing flow.
create or replace function respond_as_agent(kind text, rec_id bigint, answer text, note text) returns void
language plpgsql security definer set search_path = public as $$
declare st text := case answer when 'acknowledge' then 'acknowledged' when 'dispute' then 'disputed' end; n int;
begin
  if st is null then raise exception 'Answer must be acknowledge or dispute'; end if;
  if kind = 'qa' then
    update qa_audits set status = st, agent_comment = note, responded_at = now() where id = rec_id and employee_id = my_emp_id() and status = 'completed';
  elsif kind = 'error' then
    update error_logs set status = st, agent_comment = note, responded_at = now() where id = rec_id and employee_id = my_emp_id() and status = 'open';
  else raise exception 'Unknown record type'; end if;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Not found, not yours, or already answered'; end if;
end $$;
