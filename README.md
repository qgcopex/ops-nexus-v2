# OPS Nexus v2

Trualliant's operations tools, rebuilt. Tier 1: Roster, Scheduling, Attendance, Production, Productivity dashboard, Escalations. Tier 2: Quality audits, ZTP log, Scorecards, Leave, Coaching. Tier 3: Executive dashboard, Client profiles, SOP / Knowledge base, Access requests, Action items. Tier 4: QA calibration, BR generator (WBR, MBR, QBR), Pulse surveys. Plus an Admin console with bulk import.

## How it fits together
- **Website**: https://trualliant.opsnexus.workers.dev, React + Vite, hosted free on Cloudflare (build `npm run build`, output `dist`, settings in `wrangler.jsonc`).
- **Database and logins**: Supabase project `ops-nexus-v2` (Singapore). Access rules live in the database (row level security), so a page can never show data a person isn't allowed to see.
- **Login**: everyone signs in with their **Employee ID**. New people get a one-time PIN and set their own password at first sign-in. Behind the scenes the ID maps to `<id>@opsnexus.local`, an address that never receives mail.

## Access levels
Agent, Campaign Manager, Operations Manager, Support (team: QA, HR, Training, WF & Deployment, IT, Other), Executive, Admin.

Which tools each level sees, and whether it is *own only*, *view* or *edit*, is stored in the `role_tools` table and editable in **Admin console → Tool visibility**. Managers only see the campaigns ticked for them in **Admin console → Manager assignments**. Support, Executive and Admin see all campaigns.

Default matrix (Tier 1):

| Tool | Agent | Campaign Mgr | Ops Mgr | Support | Executive |
|---|---|---|---|---|---|
| Roster | own | edit | edit | view (HR, WFM: edit) | view |
| Scheduling | own | edit | edit | view (WFM: edit) | view |
| Attendance | own | edit | edit | view (HR, WFM: edit) | view |
| Production | own (logs own output) | edit | edit | view | view |
| Productivity dashboard | own | view | view | view | view |
| Escalations | own (raise + track) | edit | edit | edit | view |

Tier 2:

| Tool | Agent | Campaign Mgr / Ops Mgr | Support | Executive |
|---|---|---|---|---|
| Quality audits | own (acknowledge/dispute) | view | view (QA: edit) | view |
| Error log | own (acknowledge/dispute) | edit | view (QA: edit) | view |
| Scorecards | own | edit (weights) | view | view |
| Leave | own (file/cancel) | edit (approve) | own (HR, WFM: edit) | view |
| Coaching | own (acknowledge/dispute) | edit | hidden (QA, Training: edit; HR: view) | view |

Approved leave automatically marks those working days "On leave" in Attendance.

Tier 3:

| Tool | Agent | Campaign Mgr | Ops Mgr | Support | Executive |
|---|---|---|---|---|---|
| Executive dashboard | hidden | view (own campaigns) | view (own campaigns) | hidden | view |
| Client profiles | hidden | view (own clients) | edit (own clients) | view | view |
| SOP / Knowledge base | read + confirm | edit (own campaigns) | edit (own campaigns) | read (QA, Training: edit, incl. company-wide) | read |
| Access requests | own (raise) | approve for own campaigns | approve for own campaigns | own (IT: set up / reject) | own |
| Action items | own | edit (assign) | edit (assign) | own | edit (assign) |

Access request flow: requester raises it -> campaign manager approves (skipped when a manager raises it) -> IT marks it done. Admin can do every step.

Tier 4:

| Tool | Agent | Campaign Mgr | Ops Mgr | Support | Executive |
|---|---|---|---|---|---|
| QA calibration | hidden | host + score (own campaigns) | host + score (own campaigns) | QA, Training: host + score | view results |
| BR generator (WBR, MBR, QBR; per client or per manager) | hidden | read final reviews (own clients) | build (own clients) | hidden | build |
| Pulse surveys | answer | answer + results (own campaigns) | answer + results (own campaigns) | answer (HR: create + all results) | answer + all results |

Calibration is blind: scorers see others' answers only after submitting. Anonymous pulse surveys store no names, and a campaign's answers are shown only when 3 or more people there answered.

## Adding later tiers
1. Add a row to `tools` (key, label, tier) and rows to `role_tools`.
2. Add the tables with RLS using the helpers `my_access(tool)`, `in_scope(campaign)`, `can_read(tool, campaign, employee)` and `can_write(tool, campaign)`.
3. Add a page in `src/pages` and register it in `PAGES` in `src/App.jsx`.

## Setup from scratch
1. Run `supabase/migrations/*.sql` in order in the Supabase SQL Editor.
2. Deploy `supabase/functions/admin-users` as an Edge Function named `admin-users`.
3. Create the first Admin with `supabase/create_first_admin.sql`, then add everyone else in the app (Roster → Add people, one by one or by CSV).
