-- Drafts are visible only to the coach until they sign and send.
drop policy if exists cl_read on coaching_logs;
create policy cl_read on coaching_logs for select using (
  coach_id = my_emp_id()
  or (status <> 'draft' and (
    employee_id = my_emp_id()
    or (can_read('coaching', coalesce(campaign_id, emp_campaign(employee_id)), employee_id)
        and (emp_role(employee_id) = 'agent'
             or (me()).role in ('ops_manager','executive','admin')
             or ((me()).role = 'support' and (me()).support_team = 'hr'))))));
