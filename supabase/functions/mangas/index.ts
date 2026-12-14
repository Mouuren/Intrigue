// @ts-nocheck
// Relais vers MangaUpdates (recherche et derniers chapitres), réservé aux comptes connectés.
import { createClient } from 'npm:@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const pause = () => new Promise((r) => setTimeout(r, 500)); // MangaUpdates demande d'espacer les requêtes

async function mu(path, body) {
  const res = await fetch('https://api.mangaupdates.com/v1' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'Intrigue/1.0 (suivi personnel)' },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`MangaUpdates ${res.status} sur ${path} : ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

// les titres arrivent parfois avec des entités HTML
const text = (s = '') => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const image = (r) => r.image?.url?.thumb || r.image?.url?.original || '';

const card = ({ record: r }) => ({ id: String(r.series_id), title: text(r.title), type: r.type || '', year: r.year || '', cover: image(r) });
const ADULT = ['Adult', 'Hentai', 'Smut'];

// catalogue : par popularité, note ou genre
async function browse({ orderby, genre, type }, page) {
  const { results } = await mu('/series/search', {
    perpage: 24,
    page: Math.min(Math.max(Number(page) || 1, 1), 50),
    orderby: ['month1_pos', 'list_reading', 'rating'].includes(orderby) ? orderby : 'month1_pos',
    genre: genre ? [String(genre).slice(0, 30)] : undefined,
    type: ['Manga', 'Manhwa', 'Manhua'].includes(type) ? [type] : undefined,
    exclude_genre: ADULT,
  });
  return results.map(card);
}

async function search(query) {
  const q = String(query).slice(0, 100);
  const { results } = await mu('/series/search', { search: q, perpage: 20 });
  const exact = (r) => text(r.record.title).toLowerCase() === q.toLowerCase();
  return results.sort((a, b) => exact(b) - exact(a)).map(card);
}

// dernier chapitre connu, avec la date et l'équipe de la dernière sortie
async function lastChapters(ids) {
  const out = {};
  for (const id of ids.filter((i) => /^\d{1,16}$/.test(i)).slice(0, 20)) {
    const series = await mu('/series/' + id);
    await pause();
    const chapter = { number: Number(series.latest_chapter) || 0, date: '', group: '', finished: !!series.completed };
    try {
      const { results } = await mu('/releases/search', { search: id, search_type: 'series', orderby: 'date', asc: 'desc', perpage: 10 });
      // "59", "58-59" ou "59v2" : on garde le plus grand numéro
      const found = results.map((x) => x.record)
        .map((r) => ({ r, n: Math.max(0, ...String(r.chapter || '').replace(/v\d+/gi, '').match(/\d+(\.\d+)?/g)?.map(Number) || []) }))
        .sort((a, b) => b.n - a.n)[0];
      if (found?.n) {
        chapter.number = Math.max(chapter.number, found.n);
        chapter.date = found.r.release_date || '';
        chapter.group = found.r.groups?.[0]?.name || '';
      }
    } catch (e) {
      console.error(e.message); // le dernier chapitre de la fiche suffit
    }
    out[id] = chapter;
    await pause();
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const { data } = await admin.auth.getUser((req.headers.get('Authorization') ?? '').replace(/^Bearer /i, ''));
    if (!data?.user) return json({ erreur: 'Non autorisé' }, 401);
    const body = await req.json();
    if (body.browse) return json({ results: await browse(body.browse, body.page) });
    if (body.search) return json({ results: await search(body.search) });
    if (Array.isArray(body.ids)) return json({ chapters: await lastChapters(body.ids) });
    return json({ erreur: 'Demande inconnue' }, 400);
  } catch (e) {
    console.error(e.message);
    return json({ erreur: 'MangaUpdates indisponible', detail: e.message }, 502);
  }
});
