-- Private, per-user memory storage. Content is encrypted by the application before persistence.
create table if not exists public.memory_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  consent boolean not null default false,
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint memory_settings_enabled_requires_consent check (enabled = false or consent = true)
);

create table if not exists public.user_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('preference', 'trait', 'goal', 'habit')),
  content_enc text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists user_memories_user_created_idx
  on public.user_memories (user_id, created_at desc);

alter table public.memory_settings enable row level security;
alter table public.user_memories enable row level security;

drop policy if exists "Users manage their own memory settings" on public.memory_settings;
create policy "Users manage their own memory settings"
  on public.memory_settings for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users manage their own memories" on public.user_memories;
create policy "Users manage their own memories"
  on public.user_memories for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete on public.memory_settings to authenticated;
grant select, insert, update, delete on public.user_memories to authenticated;
