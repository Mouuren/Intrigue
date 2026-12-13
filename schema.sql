-- À exécuter une fois dans Supabase > SQL Editor
create table public.intrigue (
  user_id uuid primary key references auth.users on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.intrigue enable row level security;
create policy "chacun ses données" on public.intrigue for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update on public.intrigue to authenticated;
