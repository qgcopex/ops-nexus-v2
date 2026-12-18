-- Client profiles: managers read only the clients of campaigns they cover (support, executive, admin read all).
drop policy if exists cp2_read on client_profiles;
create policy cp2_read on client_profiles for select using (my_access('clients') is not null and account_in_scope(account_id));
drop policy if exists cc_read on client_contacts;
create policy cc_read on client_contacts for select using (my_access('clients') is not null and account_in_scope(account_id));
