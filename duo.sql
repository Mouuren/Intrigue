-- Liste "à deux" d'Intrigue : un lien secret, sans compte pour la personne invitée.
-- À exécuter dans Supabase > SQL Editor. Remplace l'ancienne version
-- (réexécuter ce fichier vide la liste à deux).
drop function if exists public.intrigue_rejoindre(text);
drop function if exists public.intrigue_duo_liste(uuid, text, text, integer, boolean, text, text);
drop table if exists public.intrigue_duo_titres;
drop table if exists public.intrigue_duo;

create table public.intrigue_duo (
  token uuid primary key default gen_random_uuid(),
  owner uuid not null unique references auth.users on delete cascade,
  themes_a jsonb not null default '[]',
  themes_b jsonb not null default '[]'
);
create table public.intrigue_duo_titres (
  duo uuid not null references public.intrigue_duo on delete cascade,
  type text not null check (type in ('tv', 'movie')),
  ref integer not null,
  title text not null check (length(title) <= 300),
  poster text check (length(poster) <= 100),
  info text check (length(info) <= 120),
  resume text check (length(resume) <= 500),
  -- vide : pas encore choisi ; vrai : envie ; faux : passé
  veut_a boolean,
  veut_b boolean,
  vu boolean not null default false,
  primary key (duo, type, ref)
);

-- aucun accès direct aux tables : tout passe par les fonctions ci-dessous
alter table public.intrigue_duo enable row level security;
alter table public.intrigue_duo_titres enable row level security;
revoke all on public.intrigue_duo, public.intrigue_duo_titres from anon, authenticated;

-- mon lien (créé à la demande), réservé à un compte connecté
create or replace function public.intrigue_duo_lien(p_creer boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return null; end if;
  if p_creer then
    insert into public.intrigue_duo (owner) values (auth.uid()) on conflict (owner) do nothing;
  end if;
  return (select token from public.intrigue_duo where owner = auth.uid());
end $$;

-- couper le lien et vider la liste
create or replace function public.intrigue_duo_fermer() returns void
language sql security definer set search_path = '' as $$
  delete from public.intrigue_duo where owner = auth.uid();
$$;

-- lire et modifier la liste : il faut connaître le code du lien
create or replace function public.intrigue_duo_liste(
  p_token uuid, p_action text default '', p_type text default null, p_ref integer default null,
  p_oui boolean default true, p_titre text default null, p_affiche text default null,
  p_cartes jsonb default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare moi boolean; -- vrai pour la personne qui a créé le lien
begin
  select coalesce(owner = auth.uid(), false) into moi from public.intrigue_duo where token = p_token;
  if not found then raise exception 'Lien invalide'; end if;

  if p_action = 'ajouter' then
    if (select count(*) from public.intrigue_duo_titres where duo = p_token) >= 500 then
      raise exception 'Liste pleine';
    end if;
    insert into public.intrigue_duo_titres as t (duo, type, ref, title, poster, veut_a, veut_b)
      values (p_token, p_type, p_ref, p_titre, p_affiche,
        case when moi then true end, case when not moi then true end)
      on conflict (duo, type, ref) do update set
        veut_a = case when moi then true else t.veut_a end, veut_b = case when moi then t.veut_b else true end;
  elsif p_action = 'themes' then
    if jsonb_array_length(p_cartes) > 12 or length(p_cartes::text) > 500 then raise exception 'Trop de thèmes'; end if;
    update public.intrigue_duo set
      themes_a = case when moi then p_cartes else themes_a end,
      themes_b = case when moi then themes_b else p_cartes end
      where token = p_token;
  elsif p_action = 'paquet' then
    -- les titres que vous avez passés tous les deux laissent la place
    delete from public.intrigue_duo_titres where duo = p_token and veut_a is false and veut_b is false;
    if jsonb_array_length(p_cartes) > 40
      or (select count(*) from public.intrigue_duo_titres where duo = p_token) >= 500 then
      raise exception 'Liste pleine';
    end if;
    insert into public.intrigue_duo_titres (duo, type, ref, title, poster, info, resume)
      select p_token, c.type, c.ref, c.title, c.poster, c.info, c.resume
      from jsonb_to_recordset(p_cartes) as c(type text, ref integer, title text, poster text, info text, resume text)
      on conflict (duo, type, ref) do nothing;
  elsif p_action = 'envie' then
    update public.intrigue_duo_titres set
      veut_a = case when moi then p_oui else veut_a end,
      veut_b = case when moi then veut_b else p_oui end
      where duo = p_token and type = p_type and ref = p_ref;
  elsif p_action = 'vu' then
    update public.intrigue_duo_titres set vu = p_oui where duo = p_token and type = p_type and ref = p_ref;
  elsif p_action = 'retirer' then
    delete from public.intrigue_duo_titres where duo = p_token and type = p_type and ref = p_ref;
  end if;

  return jsonb_build_object('moi', moi, 'titres', coalesce(
    (select jsonb_agg(to_jsonb(t) - 'duo') from public.intrigue_duo_titres t where duo = p_token), '[]'::jsonb),
    'themes_a', (select themes_a from public.intrigue_duo where token = p_token),
    'themes_b', (select themes_b from public.intrigue_duo where token = p_token));
end $$;

revoke execute on function public.intrigue_duo_lien(boolean), public.intrigue_duo_fermer() from public, anon;
grant execute on function public.intrigue_duo_lien(boolean), public.intrigue_duo_fermer() to authenticated;
revoke execute on function public.intrigue_duo_liste(uuid, text, text, integer, boolean, text, text, jsonb) from public;
grant execute on function public.intrigue_duo_liste(uuid, text, text, integer, boolean, text, text, jsonb) to anon, authenticated;
