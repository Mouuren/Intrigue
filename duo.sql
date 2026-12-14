-- Liste "à deux" d'Intrigue. À exécuter une fois dans Supabase > SQL Editor.
create table public.intrigue_duo (
  id uuid primary key default gen_random_uuid(),
  code text unique not null default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  a uuid not null default auth.uid() references auth.users on delete cascade,
  b uuid references auth.users on delete cascade
);
alter table public.intrigue_duo enable row level security;
create policy "voir son duo" on public.intrigue_duo for select to authenticated using (auth.uid() in (a, b));
create policy "créer une invitation" on public.intrigue_duo for insert to authenticated with check (a = auth.uid() and b is null);
create policy "quitter son duo" on public.intrigue_duo for delete to authenticated using (auth.uid() in (a, b));
revoke all on public.intrigue_duo from anon, authenticated;
grant select, delete on public.intrigue_duo to authenticated;
grant insert (id) on public.intrigue_duo to authenticated;

-- rejoindre avec un code : une seule personne, jamais soi-même
create function public.intrigue_rejoindre(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare found_id uuid;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  update public.intrigue_duo set b = auth.uid()
    where code = upper(trim(p_code)) and b is null and a <> auth.uid()
    returning id into found_id;
  if found_id is null then raise exception 'Code invalide'; end if;
  return found_id;
end $$;
revoke execute on function public.intrigue_rejoindre(text) from public, anon;
grant execute on function public.intrigue_rejoindre(text) to authenticated;

create table public.intrigue_duo_titres (
  duo uuid not null references public.intrigue_duo on delete cascade,
  type text not null check (type in ('tv', 'movie')),
  ref integer not null,
  title text not null check (length(title) <= 300),
  poster text check (length(poster) <= 100),
  veut_a boolean not null default false,
  veut_b boolean not null default false,
  vu boolean not null default false,
  primary key (duo, type, ref)
);
alter table public.intrigue_duo_titres enable row level security;
create policy "titres de mon duo" on public.intrigue_duo_titres for all to authenticated
  using (exists (select 1 from public.intrigue_duo d where d.id = duo and auth.uid() in (d.a, d.b)))
  with check (exists (select 1 from public.intrigue_duo d where d.id = duo and auth.uid() in (d.a, d.b)));
revoke all on public.intrigue_duo_titres from anon, authenticated;
grant select, insert, update, delete on public.intrigue_duo_titres to authenticated;
