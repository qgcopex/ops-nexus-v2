-- Exec summary: only people with the Executive dashboard tool, and managers only for their own campaigns.
create or replace function exec_summary(d1 date, d2 date) returns table (
  campaign_id uuid, headcount bigint, att_days bigint, att_present bigint, att_absent bigint, att_ncns bigint, att_late bigint, att_leave bigint,
  perf_pct numeric, util_pct numeric, qa_audits bigint, qa_avg numeric, qa_crit bigint, ztp_count bigint, ztp_critical bigint,
  esc_open bigint, coaching bigint, warnings bigint, pips bigint)
language sql stable security invoker set search_path = public as $$
  with c as (select id from campaigns where active and my_access('exec') is not null and in_scope(id)),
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
