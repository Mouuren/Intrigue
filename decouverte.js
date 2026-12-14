// suggestions de l'accueil, recherche et tri de Ma liste, épisodes sautés

// ---------- parce que tu as aimé… ----------
let becauseCache;
async function becauseRows() {
  // deux titres notés 4 ou 5 étoiles, différents chaque jour
  const all = Object.values(lib).filter(i => i.rating >= 8);
  const start = Math.floor(Date.now() / 864e5);
  const liked = [...new Set([0, 1].map(n => all[(start * 2 + n) % all.length]))].filter(Boolean);
  const rows = await Promise.all(liked.map(async i => {
    const { results } = await cached(`/${i.type}/${i.id}/recommendations`, {}, 7 * 864e5).catch(() => ({ results: [] }));
    const found = results.filter(r => r.poster_path && !lib[i.type + ':' + r.id] && !extra.hidden[i.type + ':' + r.id]);
    return found.length >= 3 ? [`Parce que tu as aimé ${i.title}`, found.map(r => fromTmdb(r, i.type))] : null;
  }));
  return rows.filter(Boolean);
}

// ---------- nouveautés sur les plateformes où je regarde ----------
// déduites de mes 30 derniers titres vus, revues chaque semaine
async function myPlatforms() {
  const saved = JSON.parse(localStorage.getItem('plateformes') || 'null');
  if (saved && Date.now() - saved.at < 7 * 864e5) return saved.list;
  const recent = Object.values(lib).filter(i => i.last).sort((a, b) => b.last - a.last).slice(0, 30);
  const count = new Map();
  await each(recent, async i => {
    const data = await cached(`/${i.type}/${i.id}/watch/providers`, {}, 7 * 864e5).catch(() => null);
    for (const p of data?.results?.FR?.flatrate || []) {
      if (/with ads|channel/i.test(p.provider_name)) continue;
      const found = count.get(p.provider_id) || { id: p.provider_id, name: p.provider_name, n: 0 };
      found.n++;
      count.set(p.provider_id, found);
    }
  });
  const list = [...count.values()].filter(p => p.n >= 3).sort((a, b) => b.n - a.n).slice(0, 3);
  if (count.size) localStorage.setItem('plateformes', JSON.stringify({ at: Date.now(), list }));
  return list;
}

async function platformRows() {
  const platforms = await myPlatforms();
  if (!platforms.length) return [];
  const since = day(Date.now() - 90 * 864e5);
  const query = field => ({ watch_region: 'FR', with_watch_providers: platforms.map(p => p.id).join('|'),
    with_watch_monetization_types: 'flatrate', sort_by: 'popularity.desc', [field + '.gte']: since, [field + '.lte']: today() });
  const [tv, movie] = await Promise.all([['tv', 'first_air_date'], ['movie', 'primary_release_date']].map(async ([type, field]) =>
    ((await cached('/discover/' + type, query(field)).catch(() => null))?.results || [])
      .filter(r => r.poster_path && !lib[type + ':' + r.id] && !extra.hidden[type + ':' + r.id]).map(r => [r, type])));
  // une série, un film, une série…
  const mixed = Array.from({ length: Math.max(tv.length, movie.length) }, (_, n) => [tv[n], movie[n]]).flat().filter(Boolean);
  return mixed.length ? [['Nouveautés sur ' + platforms.map(p => p.name).join(', '), mixed.map(([r, type]) => fromTmdb(r, type))]] : [];
}

let homeTurn = 0;
async function discoveryRows() {
  if (!localStorage.getItem('key') || !navigator.onLine) return;
  const turn = ++homeTurn;
  // gardées une heure : l'accueil se redessine souvent
  if (!becauseCache || Date.now() - becauseCache.at > 3600e3)
    becauseCache = { at: Date.now(), rows: Promise.all([becauseRows(), platformRows()]).then(r => r.flat()) };
  const rows = await becauseCache.rows.catch(() => { becauseCache = null; return []; });
  if (turn !== homeTurn) return;
  $('#rails').querySelectorAll('.decouverte').forEach(n => n.remove());
  for (const [title, cards] of rows) {
    // les cartes sont recopiées : un titre ajouté entre-temps disparaît au prochain tour
    const node = rail(title, cards.filter(c => !lib[c.dataset.k]));
    node.classList.add('decouverte');
    $('#rails').append(node);
  }
}

// ---------- chercher et trier dans Ma liste ----------
const libSorts = {
  'De A à Z': (a, b) => a.title.localeCompare(b.title),
  'Vus récemment': (a, b) => (b.last || 0) - (a.last || 0),
  'Mieux notés': (a, b) => (b.rating || 0) - (a.rating || 0) || a.title.localeCompare(b.title),
  // les séries à jour ou les films vus n'ont rien à finir : en dernier
  'Presque finis': (a, b) => (state(a) === 'En cours' ? left(a) : 1e9) - (state(b) === 'En cours' ? left(b) : 1e9) || a.title.localeCompare(b.title)
};
$('#lib-sort').append(...Object.keys(libSorts).map(name => el('option', { textContent: name })));
const libShown = () => {
  const words = plain($('#lib-search').value.trim());
  return Object.values(lib).filter(FILTERS[filter]).filter(i => plain(i.title).includes(words))
    .sort(libSorts[$('#lib-sort').value]);
};
$('#lib-search').oninput = $('#lib-sort').onchange = () => renderLibrary();

// ---------- épisodes précédents non cochés ----------
async function missedBefore(i, code) {
  const [last, number] = code.split('x').map(Number);
  const missed = [];
  try {
    for (const [n, count] of i.seasons || []) {
      if (n > last || n < last && seenIn(i, n) >= airedIn(i, n, count)) continue;
      const { episodes } = await season(i.id, n);
      for (const e of episodes) {
        const c = `${n}x${e.episode_number}`;
        if (e.air_date && e.air_date <= today() && (n < last || e.episode_number < number) && !done(i, c)) missed.push(c);
      }
    }
  } catch {
    return []; // hors ligne : on ne propose rien
  }
  return missed;
}
