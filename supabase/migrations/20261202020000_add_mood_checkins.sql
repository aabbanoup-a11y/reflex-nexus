-- Private per-user mood check-ins used by the dashboard.
create table if not exists public.mood_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mood smallint not null check (mood between 1 and 5),
  note text,
  created_at timestamptz not null default now()
);

create index if not exists mood_checkins_user_created_idx
  on public.mood_checkins (user_id, created_at desc);

alter table public.mood_checkins enable row level security;

drop policy if exists "Users can read their own mood check-ins" on public.mood_checkins;
create policy "Users can read their own mood check-ins"
  on public.mood_checkins for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can create their own mood check-ins" on public.mood_checkins;
create policy "Users can create their own mood check-ins"
  on public.mood_checkins for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own mood check-ins" on public.mood_checkins;
create policy "Users can delete their own mood check-ins"
  on public.mood_checkins for delete to authenticated
  using (auth.uid() = user_id);

grant select, insert, delete on public.mood_checkins to authenticated;
