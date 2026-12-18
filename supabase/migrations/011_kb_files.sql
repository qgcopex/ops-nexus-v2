-- SOP / KB: attach an uploaded document (e.g. a client script) to an article. Private bucket kb-files, path <article id>/<file>.
alter table kb_articles add column if not exists file_path text;
alter table kb_articles add column if not exists file_name text;
alter table kb_articles add column if not exists file_type text;
alter table kb_articles add column if not exists file_size bigint;

insert into storage.buckets (id, name, public, file_size_limit)
values ('kb-files', 'kb-files', false, 26214400)
on conflict (id) do nothing;

create policy kb_files_read on storage.objects for select to authenticated using (
  bucket_id = 'kb-files' and exists (select 1 from public.kb_articles a where a.id::text = (storage.foldername(name))[1]));
create policy kb_files_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'kb-files' and exists (select 1 from public.kb_articles a where a.id::text = (storage.foldername(name))[1] and public.kb_can_edit(a.campaign_id)));
create policy kb_files_update on storage.objects for update to authenticated using (
  bucket_id = 'kb-files' and exists (select 1 from public.kb_articles a where a.id::text = (storage.foldername(name))[1] and public.kb_can_edit(a.campaign_id)));
create policy kb_files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'kb-files' and exists (select 1 from public.kb_articles a where a.id::text = (storage.foldername(name))[1] and public.kb_can_edit(a.campaign_id)));
