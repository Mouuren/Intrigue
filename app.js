const $ = s => document.querySelector(s);
const IMG = 'https://image.tmdb.org/t/p/';
const today = () => new Date().toLocaleDateString('sv');
const day = ms => new Date(ms).toLocaleDateString('sv');
const frDate = d => new Date(d + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

// clé "tv:123" ou "movie:456"
// watched : { "1x2": [dates] } pour une série, { film: [dates] } pour un film (0 = date inconnue)
let lib = migrate(JSON.parse(localStorage.getItem('lib') || '{}'));
// gone : titres retirés ; hidden : recommandations refusées ; lists : listes perso
const extra = { gone: {}, hidden: {}, lists: {}, ...JSON.parse(localStorage.getItem('extra') || '{}') };
const signatures = () => Object.fromEntries(Object.entries(lib)
  .map(([k, i]) => [k, JSON.stringify([i.watched, i.rating, i.status, i.muted, i.rewatch, i.favs])]));
let known = signatures();

function store() {
  known = signatures();
  localStorage.setItem('lib', JSON.stringify(lib));
  localStorage.setItem('extra', JSON.stringify(extra));
}

// date ce qui a changé, enregistre puis synchronise
function save() {
  const now = Date.now();
  for (const [k, sig] of Object.entries(signatures())) if (known[k] !== sig) lib[k].updated = now;
  for (const k in known) if (!lib[k]) extra.gone[k] = now;
  store();
  if (typeof syncSoon === 'function') syncSoon();
}

const status = msg => $('#status').textContent = msg;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const button = (text, onclick, className = '') =>
  el('button', { type: 'button', textContent: text, className, onclick: e => { e.stopPropagation(); onclick(e); } });

// message en bas d'écran, avec annulation possible
// gardé en variable : la fiche, en se redessinant, le retire de la page
const toastBox = $('#toast');
let toastTimer;
function toast(message, undo) {
  const box = toastBox;
  box.replaceChildren(message);
  if (undo) box.append(button('Annuler', () => { box.hidden = true; undo(); }));
  // à l'intérieur de la fiche ouverte, sinon il passe dessous
  ($('#detail').open ? $('#detail') : document.body).append(box);
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.hidden = true, 4000);
}

function ask(question, yes, no) {
  const box = $('#ask');
  return new Promise(resolve => {
    const answer = value => { box.close(); resolve(value); };
    box.replaceChildren(el('p', { textContent: question }),
      button(yes, () => answer(true), 'primaire'), button(no, () => answer(false)));
    box.oncancel = () => resolve(false);
    box.showModal();
  });
}

// anciennes données : épisodes à 1 et films avec "seen"
function migrate(data) {
  for (const i of Object.values(data)) {
    for (const code in i.watched) if (!Array.isArray(i.watched[code])) i.watched[code] = [0];
    if (i.seen) i.watched.film = [0];
    delete i.seen;
  }
  return data;
}

function watch(i, code, date) {
  const plays = (i.watched[code] ||= []).filter(d => d || !date);
  if (date ? !plays.includes(date) : !plays.length) plays.push(date);
  i.watched[code] = plays;
  i.last = Math.max(i.last || 0, date);
}

// épisodes déjà diffusés dans une saison
function airedIn(i, season, count) {
  if (!i.aired || season > i.aired[0]) return 0;
  return season < i.aired[0] ? count : Math.min(i.aired[1], count);
}

// pendant un revisionnage, seuls les visionnages depuis son début comptent
const done = (i, code) => i.rewatch ? !!i.watched[code]?.some(d => d >= i.rewatch) : !!i.watched[code];
const seenIn = (i, season) => Object.keys(i.watched).filter(c => c.startsWith(season + 'x') && done(i, c)).length;
const behind = i => (i.seasons || []).some(([n, count]) => seenIn(i, n) < airedIn(i, n, count));

function state(i) {
  if (i.type === 'movie') return i.watched.film ? 'Film vu' : 'Film à voir';
  if (i.status) return i.status;
  if (!Object.keys(i.watched).length) return 'À commencer';
  if (behind(i)) return 'En cours';
  return i.ended ? 'Terminée' : 'À jour';
}

// jours d'affilée avec au moins un visionnage (la série tient jusqu'à ce soir)
function streak() {
  const days = new Set(Object.values(lib).flatMap(i => Object.values(i.watched).flat()).filter(Boolean).map(day));
  const date = new Date();
  if (!days.has(day(date))) date.setDate(date.getDate() - 1);
  let n = 0;
  for (; days.has(day(date)); n++) date.setDate(date.getDate() - 1);
  return n;
}

async function tmdb(path, params = {}) {
  const key = localStorage.getItem('key');
  if (!key) throw new Error('Ajoute ta clé TMDB dans Réglages.');
  const url = new URL('https://api.themoviedb.org/3' + path);
  url.search = new URLSearchParams({ api_key: key, language: 'fr-FR', ...params });
  const res = await fetch(url);
  if (res.status === 429) {
    await new Promise(r => setTimeout(r, 2000));
    return tmdb(path, params);
  }
  if (!res.ok) throw new Error(res.status === 401 ? 'Clé TMDB refusée.' : 'Erreur TMDB ' + res.status);
  return res.json();
}

// exécute fn sur la liste, 6 à la fois
async function each(list, fn) {
  const queue = [...list];
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}

function entry(type, id, title) {
  return lib[type + ':' + id] ||= { type, id, title, watched: {} };
}

function fill(item, d) {
  item.title = d.name || d.title;
  item.poster = d.poster_path;
  item.backdrop = d.backdrop_path || null;
  item.genres = (d.genres || []).map(g => g.id);
  item.lang = d.original_language || '';
  item.runtime = d.runtime || d.episode_run_time?.[0] || d.last_episode_to_air?.runtime || (item.type === 'tv' ? 40 : 110);
  if (item.type === 'tv') {
    const n = d.next_episode_to_air;
    const l = d.last_episode_to_air;
    item.aired = l ? [l.season_number, l.episode_number] : null;
    item.seasons = (d.seasons || []).filter(s => s.season_number > 0).map(s => [s.season_number, s.episode_count]);
    item.ended = ['Ended', 'Canceled'].includes(d.status);
    item.next = n ? { date: n.air_date, label: `S${n.season_number} E${n.episode_number}` } : null;
  } else {
    item.next = d.release_date ? { date: d.release_date, label: 'Film' } : null;
  }
  item.checked = Date.now();
}

async function refresh() {
  const old = Object.values(lib).filter(i => !i.checked || i.lang === undefined || (i.type === 'tv' && !i.seasons) || Date.now() - i.checked > 12 * 3600e3);
  let done = 0;
  await each(old, async item => {
    try {
      fill(item, await tmdb(`/${item.type}/${item.id}`));
    } catch (e) {
      if (!e.message.includes('404')) throw e;
      item.checked = Date.now();
    }
    status(`Mise à jour ${++done}/${old.length}`);
  });
  if (old.length) save();
  status('');
}

// ---------- cartes ----------
function card(type, id, title, poster, info = '', badge) {
  const frame = el('div', { className: 'poster' });
  if (poster) frame.append(el('img', { src: IMG + 'w342' + poster, alt: '', loading: 'lazy' }));
  else frame.append(el('span', { className: 'sans-image', textContent: title }));
  if (badge) frame.append(el('span', { className: 'badge', textContent: badge }));
  return el('div', { className: 'card', onclick: () => openSheet(type, id) },
    frame, el('b', { textContent: title }), el('small', { textContent: info }));
}

const mine = (i, info = state(i), badge) => card(i.type, i.id, i.title, i.poster, info, badge);
const fromTmdb = (r, type = r.media_type) => card(type, r.id, r.name || r.title, r.poster_path,
  (r.first_air_date || r.release_date || '').slice(0, 4));

// rangée horizontale avec flèches (PC) et "Tout voir"
function rail(title, cards) {
  const row = el('div', { className: 'rail' }, ...cards.slice(0, 20));
  const slide = way => row.scrollBy({ left: way * row.clientWidth * .8, behavior: 'smooth' });
  return el('div', {},
    el('div', { className: 'titre' }, el('h2', { textContent: title }),
      button('‹', () => slide(-1), 'fleche'), button('›', () => slide(1), 'fleche'),
      button('Tout voir', () => seeAll(title, cards), 'lien')),
    row);
}

let all = { title: '', nodes: [] };
function seeAll(title, nodes) {
  all = { title, nodes, from: location.hash.slice(1) };
  go('all');
  scrollTo(0, 0);
}

// "Aujourd'hui", "Demain", "J-12"
function countdown(date) {
  const days = Math.round((new Date(date) - new Date(today())) / 864e5);
  return days === 0 ? "Aujourd'hui" : days === 1 ? 'Demain' : 'J-' + days;
}

function progress(i) {
  let seen = 0, total = 0;
  for (const [n, count] of i.seasons || []) {
    const aired = airedIn(i, n, count);
    total += aired;
    seen += Math.min(seenIn(i, n), aired);
  }
  return el('div', { className: 'barre', title: `${seen} / ${total} épisodes` },
    el('i', { style: `width:${total ? 100 * seen / total : 0}%` }));
}

// ---------- marquer un épisode ----------
// gardée en mémoire 1 h pour ne pas la redemander à chaque retour à l'accueil
const seasonCache = {};
function season(id, n) {
  const k = id + '/' + n;
  if (!(Date.now() - seasonCache[k]?.time < 3600e3))
    seasonCache[k] = { time: Date.now(), data: tmdb(`/tv/${id}/season/${n}`).catch(e => { delete seasonCache[k]; throw e; }) };
  return seasonCache[k].data;
}

async function nextEpisode(i) {
  for (const [n, count] of i.seasons || []) {
    if (seenIn(i, n) >= airedIn(i, n, count)) continue;
    const { episodes } = await season(i.id, n);
    const e = episodes.find(e => e.air_date && e.air_date <= today() && !done(i, `${n}x${e.episode_number}`));
    if (e) return { item: i, code: `${n}x${e.episode_number}`, label: `S${n} E${e.episode_number} · ${e.name}` };
  }
}

// enregistre un visionnage, propose le revisionnage sur l'épisode 1, permet d'annuler
async function mark(i, code) {
  const before = JSON.stringify([i.watched, i.rewatch, i.status, i.last]);
  const again = code === '1x1' && !i.rewatch && Object.keys(i.watched).some(c => c !== '1x1')
    && await ask('Tu comptes revoir la série depuis le début ?', 'Oui, je la revois', 'Non, juste cet épisode');
  const now = Date.now();
  if (again) { i.rewatch = now; delete i.status; }
  watch(i, code, now);
  save();
  toast(again ? `${i.title} est de retour dans « À voir »` : `${i.title} · ${code === 'film' ? 'vu' : 'S' + code.replace('x', ' E') + ' vu'}`, () => {
    const [watched, rewatch, status, last] = JSON.parse(before);
    Object.assign(i, { watched, rewatch: rewatch ?? undefined, status: status ?? undefined, last: last ?? undefined });
    save();
    refreshView();
  });
}

function plusButton(item, code) {
  const node = button('+', async () => {
    await mark(item, code);
    if (location.hash !== '#all') return refreshView();
    // dans "Tout voir", la carte passe à l'épisode suivant
    const next = await nextEpisode(item);
    const tile = node.closest('.card');
    if (!next) return tile.remove();
    code = next.code;
    tile.querySelector('small').textContent = next.label;
  }, 'plus');
  node.ariaLabel = 'Marquer l\'épisode suivant comme vu';
  return node;
}

// ---------- accueil ----------
function hero({ item, code, label }) {
  const picture = el('picture');
  if (item.backdrop) picture.append(el('source', { media: '(min-width: 700px)', srcset: IMG + 'w1280' + item.backdrop }));
  if (item.poster) picture.append(el('img', { src: IMG + 'w780' + item.poster, alt: '' }));
  return el('div', { className: 'hero', onclick: () => openSheet('tv', item.id) }, picture,
    el('div', {},
      el('strong', { textContent: item.title }),
      el('p', { textContent: (item.rewatch ? '↻ ' : '') + label }),
      el('div', { className: 'actions' },
        button('✓ Vu', async () => { await mark(item, code); refreshView(); }, 'primaire'),
        button('Détails', () => openSheet('tv', item.id)))));
}

const upcoming = () => Object.values(lib)
  .filter(i => i.next && !i.muted && i.next.date >= today() && !['Film vu', 'Abandonnée'].includes(state(i)))
  .sort((a, b) => a.next.date.localeCompare(b.next.date));
const soonCard = i => mine(i, `${i.next.label} · ${frDate(i.next.date)}`, countdown(i.next.date));

let trending;
async function renderHome() {
  const items = Object.values(lib);
  // les 30 séries regardées le plus récemment
  const current = items.filter(i => i.type === 'tv' && state(i) === 'En cours')
    .sort((a, b) => (b.last || 0) - (a.last || 0)).slice(0, 30);
  const found = [];
  await each(current, async i => {
    const next = await nextEpisode(i);
    if (next) found.push(next);
  });
  found.sort((a, b) => (b.item.last || 0) - (a.item.last || 0));

  const rows = [
    ['À continuer', found.slice(1).map(({ item, code, label }) => {
      const node = mine(item, label, item.rewatch ? 'Revisionnage' : '');
      node.querySelector('.poster').append(progress(item), plusButton(item, code));
      return node;
    })],
    ['Bientôt', upcoming().map(soonCard)],
    ['Pas encore commencées', items.filter(i => state(i) === 'À commencer').map(i => mine(i, ''))],
    ['Films à voir', items.filter(i => state(i) === 'Film à voir').map(i => mine(i, ''))]
  ];
  if (localStorage.getItem('key')) {
    trending ||= (await tmdb('/trending/all/week')).results.filter(r => r.media_type !== 'person');
    rows.push(['Tendances de la semaine', trending.map(r => fromTmdb(r))]);
  }

  $('#hero').replaceChildren(found[0] ? hero(found[0]) : el('div', { className: 'vide' },
    el('h2', { textContent: 'Rien à rattraper' }),
    button('Chercher une série', () => go('explore'), 'primaire')));
  $('#rails').replaceChildren(...rows.filter(([, cards]) => cards.length).map(([title, cards]) => rail(title, cards)));
}

// ---------- explorer ----------
// [nom, genres TMDB des séries, des films] ; vide = n'existe pas pour ce type
const CATEGORIES = [
  ['Animés', '16', '16'], ['Drame', '18', '18'], ['Comédie', '35', '35'], ['Action et aventure', '10759', '28|12'],
  ['Science-fiction et fantastique', '10765', '878|14'], ['Policier et mystère', '80|9648', '80|9648'],
  ['Romance', '', '10749'], ['Horreur', '', '27'], ['Documentaire', '99', '99'], ['Téléréalité', '10764', '']
];
const view = { type: 'tv', pick: 'Tendances', query: '', page: 1, nodes: [] };

function chips(box, names, current, choose) {
  box.replaceChildren(...names.map(n => button(n, () => choose(n), n === current ? 'chip actif' : 'chip')));
}

async function fetchPage() {
  const { type, pick, page, query } = view;
  if (query) return (await tmdb('/search/multi', { query, page })).results
    .filter(r => r.media_type !== 'person').map(r => fromTmdb(r));
  if (pick === 'Pour toi') return recommendations();
  const special = { Tendances: `/trending/${type}/week`, Populaires: `/${type}/popular`, 'Mieux notés': `/${type}/top_rated` }[pick];
  if (special) return (await tmdb(special, { page })).results.map(r => fromTmdb(r, type));
  const [, tv, movie] = CATEGORIES.find(c => c[0] === pick);
  const params = { page, sort_by: 'popularity.desc', with_genres: type === 'tv' ? tv : movie };
  if (pick === 'Animés') params.with_original_language = 'ja';
  return (await tmdb('/discover/' + type, params)).results.map(r => fromTmdb(r, type));
}

async function renderExplore(more) {
  const categories = CATEGORIES.filter(c => c[view.type === 'tv' ? 1 : 2]).map(c => c[0]);
  if (!['Pour toi', 'Tendances', 'Populaires', 'Mieux notés', ...categories].includes(view.pick)) view.pick = 'Tendances';
  chips($('#types'), ['Séries', 'Films'], view.type === 'tv' ? 'Séries' : 'Films',
    n => { view.type = n === 'Séries' ? 'tv' : 'movie'; restart(); });
  chips($('#cats'), ['Tendances', 'Pour toi', 'Populaires', 'Mieux notés', ...categories], view.pick,
    n => { view.pick = n; view.query = ''; $('#search input').value = ''; restart(); });
  $('#types').hidden = !!view.query;
  if (!more && view.nodes.length) return;

  const asked = JSON.stringify([view.type, view.pick, view.query, view.page]);
  const nodes = await fetchPage();
  if (asked !== JSON.stringify([view.type, view.pick, view.query, view.page])) return;
  view.nodes.push(...nodes);
  $('#catalog').replaceChildren(...view.nodes);
  $('#more').hidden = !nodes.length || view.pick === 'Pour toi' && !view.query;
  if (!view.nodes.length) status('Aucun résultat.');
}

function restart() {
  Object.assign(view, { page: 1, nodes: [] });
  $('#catalog').replaceChildren();
  go('explore');
}

async function recommendations() {
  const weight = i => (i.rating || 7) - 4;
  const liked = Object.values(lib).filter(i => i.type === view.type && weight(i) > 0 && i.status !== 'Abandonnée');
  if (!liked.length) return [];
  const taste = {};
  for (const i of liked)
    for (const g of i.genres || []) taste[g] = (taste[g] || 0) + weight(i);
  const max = Math.max(1, ...Object.values(taste));

  const found = {};
  const seeds = liked.sort((a, b) => weight(b) - weight(a) || (b.last || 0) - (a.last || 0)).slice(0, 20);
  await each(seeds, async seed => {
    const { results } = await tmdb(`/${seed.type}/${seed.id}/recommendations`);
    for (const r of results) {
      const k = seed.type + ':' + r.id;
      if (lib[k] || extra.hidden[k]) continue;
      found[k] ||= { ...r, score: 0, because: seed.title };
      found[k].score += weight(seed);
    }
  });
  // bonus : genres les plus regardés, puis note publique
  const total = r => r.score + 3 * Math.max(0, ...r.genre_ids.map(g => (taste[g] || 0) / max)) + r.vote_average / 5;
  return Object.values(found).sort((a, b) => total(b) - total(a)).slice(0, 30).map(r => {
    const node = card(view.type, r.id, r.name || r.title, r.poster_path, 'Parce que : ' + r.because);
    const no = button('✕', () => {
      extra.hidden[view.type + ':' + r.id] = Date.now();
      save();
      view.nodes.splice(view.nodes.indexOf(node), 1);
      node.remove();
    }, 'plus');
    no.title = no.ariaLabel = 'Pas intéressée';
    node.querySelector('.poster').append(no);
    return node;
  });
}

// ---------- ma liste et mes listes ----------
let shelf = 'Mes titres', filter = 'Tout';
const FILTERS = {
  Tout: () => true, Séries: i => i.type === 'tv', Films: i => i.type === 'movie',
  ...Object.fromEntries(['En cours', 'À commencer', 'À jour', 'Terminée', 'En pause', 'Abandonnée', 'Film à voir', 'Film vu']
    .map(name => [name, i => state(i) === name]))
};

const lists = () => Object.entries(extra.lists).filter(([, l]) => !l.deleted);

function newList(name) {
  const id = 'l' + Date.now();
  extra.lists[id] = { name, items: {}, updated: Date.now() };
  save();
  return id;
}

function listCards(list) {
  return Object.values(list.items).map(t => card(t.type, t.id, t.title, t.poster));
}

function autoLists() {
  const items = Object.values(lib);
  return CATEGORIES.map(([name, tv, movie]) => {
    const match = i => {
      const ids = (i.type === 'tv' ? tv : movie).split('|').map(Number);
      const anime = i.lang === 'ja' && i.genres?.includes(16);
      if (name === 'Animés') return anime;
      return !anime && i.genres?.some(g => ids.includes(g));
    };
    return [name, items.filter(match).sort((a, b) => (b.last || 0) - (a.last || 0))];
  }).filter(([, found]) => found.length);
}

function renderLibrary() {
  chips($('#shelves'), ['Mes titres', 'Mes listes'], shelf, n => { shelf = n; renderLibrary(); });
  $('#titles').hidden = shelf !== 'Mes titres';
  $('#mylists').hidden = shelf !== 'Mes listes';

  if (shelf === 'Mes titres') {
    chips($('#filters'), Object.keys(FILTERS), filter, n => { filter = n; renderLibrary(); });
    $('#library-items').replaceChildren(...Object.values(lib).filter(FILTERS[filter])
      .sort((a, b) => a.title.localeCompare(b.title)).map(i => mine(i)));
    return;
  }
  const custom = lists().map(([id, l]) => {
    const cards = listCards(l);
    const row = cards.length ? rail(l.name, cards)
      : el('div', {}, el('h2', { textContent: l.name }), el('p', { textContent: 'Liste vide : ajoute des titres depuis leur fiche.' }));
    row.append(button('Supprimer « ' + l.name + ' »', async () => {
      if (!await ask(`Supprimer la liste « ${l.name} » ?`, 'Supprimer', 'Garder')) return;
      Object.assign(extra.lists[id], { deleted: true, items: {}, updated: Date.now() });
      save();
      renderLibrary();
    }, 'lien'));
    return row;
  });
  $('#custom').replaceChildren(...custom);
  $('#auto').replaceChildren(...autoLists().map(([name, found]) => rail(name, found.map(i => mine(i)))));
}

// choisir les listes d'un titre
function pickLists(type, d) {
  const box = $('#ask');
  const k = type + ':' + d.id;
  const input = el('input', { placeholder: 'Nouvelle liste', maxLength: 40 });
  const draw = () => box.replaceChildren(
    el('p', { textContent: 'Ajouter à une liste' }),
    ...lists().map(([id, l]) => {
      const check = el('input', {
        type: 'checkbox', checked: !!l.items[k],
        onchange: () => {
          if (check.checked) l.items[k] = { type, id: d.id, title: d.name || d.title, poster: d.poster_path };
          else delete l.items[k];
          l.updated = Date.now();
          save();
        }
      });
      return el('label', { className: 'choix' }, check, l.name);
    }),
    el('form', {
      onsubmit: e => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) return;
        const l = extra.lists[newList(name)];
        l.items[k] = { type, id: d.id, title: d.name || d.title, poster: d.poster_path };
        save();
        input.value = '';
        draw();
      }
    }, input, el('button', { textContent: 'Créer' })),
    button('Terminé', () => box.close(), 'primaire'));
  draw();
  box.showModal();
}

// ---------- fiche ----------
async function openSheet(type, id) {
  try {
    const d = await tmdb(`/${type}/${id}`, { append_to_response: 'watch/providers' });
    const k = type + ':' + id;
    if (lib[k]) { fill(lib[k], d); save(); }
    drawDetail(type, d);
    if (!$('#detail').open) $('#detail').showModal();
    $('#detail').scrollTop = 0;
  } catch (e) {
    status(e.message);
  }
}

// abonnements en France
function providers(d) {
  const fr = d['watch/providers']?.results?.FR || {};
  const all = [...(fr.flatrate || []), ...(fr.free || [])];
  return el('div', { className: 'plateformes' },
    ...all.map(p => el('img', { src: 'https://image.tmdb.org/t/p/w92' + p.logo_path, alt: p.provider_name, title: p.provider_name })),
    el('small', { textContent: all.length ? 'Disponibilité : JustWatch' : 'Pas trouvé en streaming par abonnement en France.' }));
}

// "vu le 3 mai 2026 (2 fois)"
function seenText(plays) {
  const last = Math.max(...plays);
  const date = last ? 'le ' + frDate(new Date(last).toLocaleDateString('sv')) : '(date inconnue)';
  return `vu ${date}${plays.length > 1 ? ` (${plays.length} fois)` : ''}`;
}

function stars(value, choose) {
  const filled = Math.round((value || 0) / 2);
  return el('div', { className: 'etoiles' }, ...[1, 2, 3, 4, 5].map(n => {
    const star = button('★', () => choose(n === filled ? undefined : n * 2), n <= filled ? 'pleine' : '');
    star.ariaLabel = `${n} étoile${n > 1 ? 's' : ''} sur 5`;
    return star;
  }));
}

function drawDetail(type, d) {
  const k = type + ':' + d.id;
  const item = lib[k];
  const follow = () => {
    const i = entry(type, d.id);
    fill(i, d);
    return i;
  };
  const update = () => { save(); drawDetail(type, d); };
  const chip = (text, on, onclick) => button(text, onclick, on ? 'option actif' : 'option');

  const main = el('div', { className: 'principal' },
    button(item ? '✓ Dans ma liste' : '+ Suivre', async () => {
      if (item && !await ask('Retirer ce titre et son historique ?', 'Retirer', 'Garder')) return;
      item ? delete lib[k] : follow();
      update();
    }, item ? '' : 'primaire'),
    button('☰ Ajouter à une liste', () => pickLists(type, d)));

  const options = el('div', { className: 'options' });
  const plays = item?.watched.film;
  if (type === 'movie') {
    options.append(chip(plays ? '↻ Revu aujourd\'hui' : '✓ Marquer comme vu', false, async () => { await mark(follow(), 'film'); drawDetail(type, d); }));
    if (plays) options.append(chip('Annuler le dernier visionnage', false, () => {
      plays.pop();
      if (!plays.length) delete item.watched.film;
      update();
    }));
  } else if (item) {
    const toggle = status => () => { item.status = item.status === status ? undefined : status; update(); };
    options.append(
      chip(item.status === 'En pause' ? '▶ Reprendre' : '⏸ Mettre en pause', item.status === 'En pause', toggle('En pause')),
      chip(item.status === 'Abandonnée' ? '▶ Je m\'y remets' : '✕ Abandonner', item.status === 'Abandonnée', toggle('Abandonnée')),
      chip(item.muted ? '🔕 Sorties masquées' : '🔔 Sorties annoncées', !item.muted, () => { item.muted = !item.muted; update(); }));
    if (item.rewatch) options.append(chip('⏹ Arrêter le revisionnage', true, () => { delete item.rewatch; update(); }));
    else if (Object.keys(item.watched).length) options.append(chip('↻ Revoir la série', false, () => {
      item.rewatch = Date.now();
      delete item.status;
      update();
      toast(`${item.title} est de retour dans « À voir »`);
    }));
  }

  const box = $('#detail');
  box.replaceChildren(
    button('✕', () => box.close(), 'fermer'),
    ...(d.backdrop_path ? [el('img', { className: 'banniere', src: IMG + 'w780' + d.backdrop_path, alt: '' })] : []),
    el('h2', { textContent: d.name || d.title }),
    stars(item?.rating, value => { follow().rating = value; update(); }),
    el('p', { textContent: d.overview || 'Pas de résumé.' }),
    providers(d),
    main, options);
  if (plays) box.append(el('p', { textContent: seenText(plays) }));
  if (type === 'tv') drawSeasons(box, d, follow);
}

function drawSeasons(box, d, follow) {
  const seasons = d.seasons.filter(s => s.season_number > 0);
  if (!seasons.length) return;
  const select = el('select', {}, ...seasons.map(s => el('option', { value: s.season_number, textContent: s.name })));
  const list = el('div');
  const all = button('✓ Toute la saison', () => {});
  select.value = box.dataset.show == d.id ? box.dataset.season : seasons[0].season_number;

  async function show() {
    const n = +select.value;
    box.dataset.show = d.id;
    box.dataset.season = n;
    const { episodes } = await season(d.id, n);
    if (+select.value !== n) return;
    const aired = episodes.filter(e => e.air_date && e.air_date <= today());
    const redraw = () => show();

    all.onclick = () => {
      const i = follow();
      // sans date, pour ne pas dater d'aujourd'hui d'anciens visionnages (sauf revisionnage)
      aired.forEach(e => done(i, `${n}x${e.episode_number}`) || watch(i, `${n}x${e.episode_number}`, i.rewatch ? Date.now() : 0));
      save();
      drawDetail('tv', d);
    };
    list.replaceChildren(...episodes.map(e => {
      const code = `${n}x${e.episode_number}`;
      const item = lib['tv:' + d.id];
      const plays = item?.watched[code];
      const check = el('input', {
        type: 'checkbox',
        checked: !!item && done(item, code),
        disabled: !plays && !aired.includes(e),
        onchange: async () => {
          if (check.checked) await mark(follow(), code);
          else {
            const keep = item.rewatch ? plays.filter(t => t < item.rewatch) : [];
            if (!item.rewatch && plays.length > 1 && !await ask('Effacer tous les visionnages de cet épisode ?', 'Effacer', 'Garder')) return redraw();
            if (keep.length) item.watched[code] = keep;
            else delete item.watched[code];
            save();
          }
          drawDetail('tv', d);
        }
      });
      const info = [e.air_date && frDate(e.air_date), plays && seenText(plays)].filter(Boolean).join(' · ');
      const fav = !!item?.favs?.[code];
      const heart = button(fav ? '♥' : '♡', () => {
        const i = follow();
        i.favs = { ...i.favs };
        if (fav) delete i.favs[code];
        else i.favs[code] = e.name;
        save();
        redraw();
      }, fav ? 'icone coeur' : 'icone');
      heart.ariaLabel = 'Épisode favori';
      const line = el('div', { className: 'line' },
        el('label', { className: 'ep' }, check,
          el('div', {}, `${e.episode_number}. ${e.name}`, el('small', { textContent: info }))),
        heart);
      if (plays) {
        const again = button('↻', async () => { await mark(follow(), code); drawDetail('tv', d); }, 'icone');
        again.ariaLabel = again.title = 'Revu aujourd\'hui';
        line.append(again);
      }
      return line;
    }));
  }

  select.onchange = show;
  box.append(el('div', { className: 'saisons' }, select, all), list);
  show();
}

function renderFavorites() {
  const favorites = Object.values(lib).flatMap(i => Object.entries(i.favs || {}).map(([code, name]) => [i, code, name]));
  $('#favorites').replaceChildren(...favorites.map(([i, code, name]) =>
    button(`♥ ${i.title} · S${code.replace('x', ' E')} · ${name}`, () => openSheet('tv', i.id), 'favori')));
  if (!favorites.length) $('#favorites').append(el('p', { textContent: 'Touche ♡ sur un épisode pour le retrouver ici.' }));
}

// export Trakt : archive ZIP de fichiers JSON au format de leur API
async function importTrakt(file) {
  const zip = await JSZip.loadAsync(file);
  const ids = new Set();
  let skipped = 0;

  // l'historique d'abord (il contient toutes les dates), les séries masquées à la fin
  const rank = n => n.includes('history') ? 0 : n.startsWith('hidden') ? 2 : 1;
  const files = Object.values(zip.files)
    .map(f => ({ f, name: f.name.split('/').pop().toLowerCase() }))
    .filter(({ name }) => /^(watched|ratings|watchlist|lists-watchlist|history|hidden-calendar).*\.json$/.test(name))
    .sort((a, b) => rank(a.name) - rank(b.name));

  for (const { f, name } of files) {
    const rows = JSON.parse(await f.async('string'));
    if (!Array.isArray(rows)) continue;

    for (const row of rows) {
      const type = row.movie ? 'movie' : 'tv';
      const media = row.movie || row.show;
      if (!media?.ids?.tmdb) { skipped++; continue; }
      if (name.startsWith('hidden')) {
        const known = lib[type + ':' + media.ids.tmdb];
        if (known) known.muted = true;
        continue;
      }

      const i = entry(type, media.ids.tmdb, media.title);
      ids.add(type + ':' + i.id);
      const time = d => Date.parse(d) || 0;
      // les fichiers "watched" résument l'historique : on n'ajoute que ce qui manque
      const add = (code, d) => (name.includes('history') || !i.watched[code]) && watch(i, code, time(d));

      if (name.startsWith('ratings')) {
        // les notes d'épisodes ou de saisons sont ignorées
        if (!row.episode && !row.season) i.rating = row.rating;
      } else if (!name.includes('watchlist')) {
        const date = row.watched_at || row.last_watched_at;
        if (type === 'movie') add('film', date);
        if (row.episode) add(`${row.episode.season}x${row.episode.number}`, date);
        for (const s of row.seasons || [])
          for (const ep of s.episodes) add(`${s.number}x${ep.number}`, ep.last_watched_at);
      }
    }
  }
  return { count: ids.size, skipped };
}

$('#trakt').onchange = async e => {
  try {
    status('Import…');
    const { count, skipped } = await importTrakt(e.target.files[0]);
    save();
    await refresh();
    status(count ? `${count} titres importés, ${skipped} lignes sans identifiant TMDB.` : 'Aucun titre trouvé dans ce fichier.');
  } catch (err) {
    save();
    status('Import incomplet : ' + err.message);
  }
  e.target.value = '';
};

$('#backup').onclick = () => {
  const blob = new Blob([JSON.stringify(lib)], { type: 'application/json' });
  el('a', { href: URL.createObjectURL(blob), download: `intrigue-${today()}.json` }).click();
};

$('#restore').onchange = async e => {
  try {
    lib = migrate(JSON.parse(await e.target.files[0].text()));
    save();
    status('Sauvegarde restaurée.');
  } catch {
    status('Fichier illisible.');
  }
};

$('#key').value = localStorage.getItem('key') || '';
$('#key').onchange = e => { localStorage.setItem('key', e.target.value.trim()); save(); };

async function go(tab) {
  if (!['home', 'explore', 'library', 'soon', 'settings', 'all'].includes(tab))
    tab = localStorage.getItem('key') ? 'home' : 'settings';
  history.replaceState(null, '', '#' + tab);
  document.querySelectorAll('section').forEach(s => s.classList.toggle('active', s.id === tab));
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  status('');
  $('#streak').textContent = '🔥 ' + streak();
  try {
    if (tab === 'home') { await refresh(); await renderHome(); }
    if (tab === 'explore') await renderExplore();
    if (tab === 'library') renderLibrary();
    if (tab === 'soon') {
      await refresh();
      $('#soon .grid').replaceChildren(...upcoming().map(soonCard));
      if (!upcoming().length) status('Aucune sortie annoncée dans ta liste.');
    }
    if (tab === 'settings') renderFavorites();
    if (tab === 'all') {
      $('#all h2').textContent = all.title;
      $('#all .grid').replaceChildren(...all.nodes);
    }
  } catch (e) {
    status(e.message);
  }
}

// après une modification : on redessine la page sans perdre la position
function refreshView() {
  if ($('#detail').open) return;
  go(location.hash.slice(1));
}

$('#detail').onclose = () => { document.body.append(toastBox); go(location.hash.slice(1)); };
$('#search').onsubmit = e => {
  e.preventDefault();
  view.query = $('#search input').value.trim();
  restart();
};
$('#search input').oninput = e => { if (!e.target.value && view.query) { view.query = ''; restart(); } };
$('#more').onclick = () => { view.page++; renderExplore(true).catch(e => status(e.message)); };
$('#newlist').onsubmit = e => {
  e.preventDefault();
  const input = $('#newlist input');
  if (input.value.trim()) newList(input.value.trim());
  input.value = '';
  renderLibrary();
};
$('#back').onclick = () => go(all.from);
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { go(b.dataset.tab); scrollTo(0, 0); });
go(location.hash.slice(1));
