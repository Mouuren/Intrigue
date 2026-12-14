-- Notifications d'Intrigue (à exécuter après schema.sql, dans Supabase > SQL Editor)
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table public.intrigue_push (
  endpoint text primary key,
  user_id uuid not null references auth.users on delete cascade,
  p256dh text not null,
  auth text not null
);
alter table public.intrigue_push enable row level security;
create policy "chacun ses appareils" on public.intrigue_push for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.intrigue_push to authenticated;

-- ce qui a déjà été annoncé (seule la fonction y accède)
create table public.intrigue_envoyes (
  user_id uuid not null references auth.users on delete cascade,
  cle text not null,
  primary key (user_id, cle)
);
alter table public.intrigue_envoyes enable row level security;

-- la fonction lit les listes
grant select on public.intrigue to service_role;
grant select, delete on public.intrigue_push to service_role;
grant insert on public.intrigue_envoyes to service_role;

-- une vérification par jour à 8 h UTC (9 h en hiver à Paris)
-- remplace TON_CRON_SECRET par celui d'Allure : "select command from cron.job;" le montre
select cron.schedule('intrigue-sorties', '0 8 * * *', $$
  select net.http_post(
    url := 'https://ioqsilclgezhabnxehkv.supabase.co/functions/v1/sorties',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'TON_CRON_SECRET'),
    timeout_milliseconds := 120000
  );
$$);
