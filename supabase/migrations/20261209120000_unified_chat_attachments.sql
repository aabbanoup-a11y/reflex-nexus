-- Private per-user attachment storage for the unified chat.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-uploads',
  'chat-uploads',
  false,
  12582912,
  array['image/jpeg','image/png','image/webp','image/gif','text/plain','text/markdown','text/csv','application/json']::text[]
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "chat attachments select own" on storage.objects;
drop policy if exists "chat attachments insert own" on storage.objects;
drop policy if exists "chat attachments update own" on storage.objects;
drop policy if exists "chat attachments delete own" on storage.objects;

create policy "chat attachments select own" on storage.objects
for select to authenticated
using (bucket_id = 'chat-uploads' and (storage.foldername(name))[1] = 'u' and (storage.foldername(name))[2] = auth.uid()::text);

create policy "chat attachments insert own" on storage.objects
for insert to authenticated
with check (bucket_id = 'chat-uploads' and (storage.foldername(name))[1] = 'u' and (storage.foldername(name))[2] = auth.uid()::text);

create policy "chat attachments update own" on storage.objects
for update to authenticated
using (bucket_id = 'chat-uploads' and (storage.foldername(name))[1] = 'u' and (storage.foldername(name))[2] = auth.uid()::text)
with check (bucket_id = 'chat-uploads' and (storage.foldername(name))[1] = 'u' and (storage.foldername(name))[2] = auth.uid()::text);

create policy "chat attachments delete own" on storage.objects
for delete to authenticated
using (bucket_id = 'chat-uploads' and (storage.foldername(name))[1] = 'u' and (storage.foldername(name))[2] = auth.uid()::text);
