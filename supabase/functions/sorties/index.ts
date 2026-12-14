// @ts-nocheck
// Edge Function "sorties" : notifications d'Intrigue (nouvelle saison, nouveau film d'une saga).
// Appelée une fois par jour par pg_cron (en-tête x-cron-secret), ou par "Envoyer un test" (jeton de l'utilisateur).
// Utilise les mêmes secrets qu'Allure : VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, CRON_SECRET.

// ---------- quoi annoncer (testable à part) ----------
//BEGIN-PLAN
const seen = (item, season) => Object.keys(item.watched).filter((c) => c.startsWith(season + 'x')).length;

// lib : la liste de l'utilisateur ; recent(date) : sortie ces derniers jours ; api(chemin) : TMDB
async function dues(lib, recent, api) {
  const out = [];
  const items = Object.values(lib);

  // séries commencées, ni abandonnées, ni en pause, ni masquées
  for (const i of items.filter((i) => i.type === 'tv' && !i.status && !i.muted && !i.ended && Object.keys(i.watched).length)) {
    const d = await api(`/tv/${i.id}`);
    const seasons = (d?.seasons || []).filter((s) => s.season_number > 0);
    const fresh = seasons.find((s) => s.season_number > 1 && recent(s.air_date));
    // à jour = toutes les saisons précédentes vues en entier
    if (fresh && seasons.every((s) => s.season_number >= fresh.season_number || seen(i, s.season_number) >= s.episode_count))
      out.push({ cle: `tv-${i.id}-s${fresh.season_number}`, titre: d.name, texte: `La saison ${fresh.season_number} est sortie.` });
  }

  // sagas dont au moins un film est vu
  const sagas = new Set(items.filter((i) => i.type === 'movie' && i.watched.film && i.collection).map((i) => i.collection));
  for (const id of sagas) {
    const c = await api(`/collection/${id}`);
    const parts = (c?.parts || []).filter((p) => p.release_date);
    for (const film of parts.filter((p) => recent(p.release_date))) {
      const before = parts.filter((p) => p.release_date < film.release_date);
      if (before.length && !lib['movie:' + film.id]?.watched.film && before.every((p) => lib['movie:' + p.id]?.watched.film))
        out.push({ cle: `movie-${film.id}`, titre: film.title, texte: `Nouveau film : ${c.name}.` });
    }
  }
  return out;
}
//END-PLAN

// ---------- envoi ----------
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT')!, Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function send(userId, notif) {
  const { data: subs } = await admin.from('intrigue_push').select('endpoint, p256dh, auth').eq('user_id', userId);
  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(notif), { TTL: 86400 });
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await admin.from('intrigue_push').delete().eq('endpoint', s.endpoint);
      console.error('Envoi impossible', e.statusCode, e.body ?? e.message);
    }
  }
  return sent;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  const secret = req.headers.get('x-cron-secret');
  if (!secret || secret !== Deno.env.get('CRON_SECRET')) {
    const { data } = await admin.auth.getUser((req.headers.get('Authorization') ?? '').replace(/^Bearer /i, ''));
    if (!data?.user) return json({ erreur: 'Non autorisé' }, 401);
    return json({ envoyees: await send(data.user.id, { titre: 'Intrigue', texte: 'Les notifications fonctionnent !' }) });
  }

  // sorties d'aujourd'hui et des 2 jours précédents (au cas où un passage aurait échoué)
  const day = (ago) => new Intl.DateTimeFormat('sv', { timeZone: 'Europe/Paris' }).format(Date.now() - ago * 864e5);
  const [from, to] = [day(2), day(0)];
  const recent = (date) => !!date && date >= from && date <= to;

  const { data: rows } = await admin.from('intrigue').select('user_id, data');
  let total = 0;
  for (const row of rows ?? []) {
    const { lib, key } = row.data;
    const { count } = await admin.from('intrigue_push').select('endpoint', { count: 'exact', head: true }).eq('user_id', row.user_id);
    if (!count || !key) continue;
    const api = async (path) => {
      const res = await fetch(`https://api.themoviedb.org/3${path}?api_key=${key}&language=fr-FR`);
      return res.ok ? res.json() : null;
    };
    for (const n of await dues(lib, recent, api)) {
      const { error } = await admin.from('intrigue_envoyes').insert({ user_id: row.user_id, cle: n.cle });
      if (!error) total += await send(row.user_id, n);
    }
  }
  return json({ envoyees: total });
});
