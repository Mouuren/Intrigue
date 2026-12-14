// @ts-nocheck
// Relais vers MangaDex, qui refuse les requêtes directes d'un autre site.
// Recherche et derniers chapitres : réservés aux comptes connectés. Couvertures : images de MangaDex uniquement.
import { createClient } from 'npm:@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const UA = { 'User-Agent': 'Intrigue/1.0 (suivi personnel)' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RATINGS = 'contentRating[]=safe&contentRating[]=suggestive';

async function dex(path) {
  const res = await fetch('https://api.mangadex.org' + path, { headers: UA });
  if (!res.ok) throw new Error('MangaDex ' + res.status);
  return res.json();
}

const titleOf = (a) => a.altTitles?.find((t) => t.fr)?.fr || a.title.en || a.altTitles?.find((t) => t.en)?.en || Object.values(a.title)[0];

async function search(query) {
  const q = encodeURIComponent(String(query).slice(0, 100));
  const { data } = await dex(`/manga?title=${q}&limit=12&includes[]=cover_art&order[relevance]=desc&${RATINGS}`);
  return data.map((m) => ({
    id: m.id,
    title: titleOf(m.attributes),
    status: m.attributes.status,
    year: m.attributes.year,
    lastChapter: Number(m.attributes.lastChapter) || 0,
    cover: m.relationships.find((r) => r.type === 'cover_art')?.attributes?.fileName || '',
  }));
}

// dernier chapitre traduit en français ou en anglais
async function lastChapters(ids) {
  const out = {};
  for (const id of ids.filter((i) => UUID.test(i)).slice(0, 20)) {
    const { data } = await dex(`/manga/${id}/feed?limit=1&order[chapter]=desc&translatedLanguage[]=fr&translatedLanguage[]=en&includes[]=scanlation_group&${RATINGS}`);
    const c = data[0];
    if (c && Number(c.attributes.chapter)) {
      out[id] = {
        number: Number(c.attributes.chapter),
        date: c.attributes.publishAt.slice(0, 10),
        group: c.relationships.find((r) => r.type === 'scanlation_group')?.attributes?.name || '',
      };
    }
    await new Promise((r) => setTimeout(r, 250)); // limite de MangaDex : 5 requêtes par seconde
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const cover = new URL(req.url).searchParams.get('cover');
    if (req.method === 'GET') {
      const [id, file] = (cover || '').split('/');
      if (!UUID.test(id) || !/^[0-9a-f-]{36}\.(jpg|jpeg|png|gif)\.256\.jpg$/i.test(file || '')) return json({ erreur: 'Image refusée' }, 400);
      const res = await fetch(`https://uploads.mangadex.org/covers/${id}/${file}`, { headers: UA });
      return new Response(res.body, { status: res.status, headers: { ...CORS, 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=604800' } });
    }

    const { data } = await admin.auth.getUser((req.headers.get('Authorization') ?? '').replace(/^Bearer /i, ''));
    if (!data?.user) return json({ erreur: 'Non autorisé' }, 401);
    const body = await req.json();
    if (body.search) return json({ results: await search(body.search) });
    if (Array.isArray(body.ids)) return json({ chapters: await lastChapters(body.ids) });
    return json({ erreur: 'Demande inconnue' }, 400);
  } catch (e) {
    console.error(e.message);
    return json({ erreur: 'MangaDex indisponible' }, 502);
  }
});
