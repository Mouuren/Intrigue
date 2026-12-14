-- Thèmes préférés de la liste à deux. À exécuter après duo.sql : n'efface rien.
alter table public.intrigue_duo add column if not exists themes_a jsonb not null default '[]';
alter table public.intrigue_duo add column if not exists themes_b jsonb not null default '[]';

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
