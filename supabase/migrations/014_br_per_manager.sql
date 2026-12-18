-- OPS Nexus v2: a business review can be built for a client (account_id) or for a manager (manager_id = all their campaigns).
alter table qbr_reports alter column account_id drop not null;
alter table qbr_reports add column if not exists manager_id uuid references employees(id) on delete cascade;
alter table qbr_reports add constraint qbr_one_subject check ((account_id is null) <> (manager_id is null));

-- Editors can build a manager's review when that manager has at least one campaign in their scope (or it is themselves).
create or replace function br_manager_in_scope(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case when (me()).role in ('admin','executive','support') then true
    else mid = my_emp_id() or exists (select 1 from campaign_staff s where s.employee_id = mid and in_scope(s.campaign_id)) end
$$;
revoke execute on function br_manager_in_scope(uuid) from public, anon;
grant execute on function br_manager_in_scope(uuid) to authenticated;

-- Client reviews: as before. Manager reviews: editors in scope; a viewer (Campaign Manager) only reads final reviews about themselves.
alter policy qbr_read on qbr_reports using (my_access('qbr') is not null and (
  case when manager_id is null then account_in_scope(account_id) and (status = 'final' or my_access('qbr') = 'edit')
  else (my_access('qbr') = 'edit' and br_manager_in_scope(manager_id)) or (status = 'final' and manager_id = my_emp_id()) end));
alter policy qbr_write on qbr_reports
  using (my_access('qbr') = 'edit' and case when manager_id is null then account_in_scope(account_id) else br_manager_in_scope(manager_id) end)
  with check (my_access('qbr') = 'edit' and case when manager_id is null then account_in_scope(account_id) else br_manager_in_scope(manager_id) end);
