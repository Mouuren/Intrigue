const $ = s => document.querySelector(s);
const IMG = 'https://image.tmdb.org/t/p/';
const today = () => new Date().toLocaleDateString('sv');
const day = ms => new Date(ms).toLocaleDateString('sv');
const frDate = d => new Date(d + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

// clé "tv:123" ou "movie:456"
// watched : { "1x2": [dates] } pour une série, { film: [dates] } pour un film (0 = date inconnue)
let lib = migrate(JSON.parse(localStorage.getItem('lib') || '{}'));
// gone : titres retirés ; hidden : recommandations refusées ; lists : listes perso
const extra = { gone: {}, hidden: {}, lists: {}, mangas: {}, ...JSON.parse(localStorage.getItem('extra') || '{}') };
const signatures = () => Object.fromEntries(Object.entries(lib)
  .map(([k, i]) => [k, JSON.stringify([i.watched, i.rating, i.status, i.muted, i.rewatch, i.favs, i.spoil, i.note, i.notes, i.resumed, i.myPoster, i.myBackdrop])]));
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

// "Failed to fetch" et ses variantes ne disent rien à personne
const status = msg => $('#status').textContent = /fetch|Load failed|NetworkError/i.test(msg) ? 'Pas disponible hors ligne.' : msg;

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
    // fermé par Échap ou à côté : c'est un refus
    box.onclose = () => box.open || resolve(false);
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
  if (item.type === 'movie') item.collection = d.belongs_to_collection?.id || null;
  item.overview = d.overview || '';
  item.keywords = (d.keywords?.results || d.keywords?.keywords || item.keywords?.map(name => ({ name })) || []).map(k => k.name);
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

const incomplete = i => !i.checked || i.overview === undefined || (i.type === 'movie' && i.collection === undefined) || (i.type === 'tv' && !i.seasons);
// série terminée ou film déjà sorti : une fois par mois suffit
const settled = i => i.type === 'tv' ? i.ended : Boolean(i.next) && i.next.date < today();
let refreshing;
const refresh = () => refreshing ||= updateTitles().finally(() => { refreshing = null; });

async function updateTitles() {
  const old = Object.values(lib).filter(i => incomplete(i) || Date.now() - i.checked > (settled(i) ? 30 * 864e5 : 12 * 3600e3));
  const firstLoad = old.filter(incomplete).length;
  let done = 0;
  await each(navigator.onLine ? old : [], async item => {
    const fresh = incomplete(item);
    try {
      fill(item, await tmdb(`/${item.type}/${item.id}`, { append_to_response: 'keywords' }));
    } catch (e) {
      // réseau coupé : on garde les anciennes infos
      if (e instanceof TypeError) return;
      if (!e.message.includes('404')) throw e;
      item.checked = Date.now();
    }
    if (fresh) status(`Premier chargement ${++done}/${firstLoad}`);
  });
  if (old.length && navigator.onLine) save();
  status('');
  return navigator.onLine ? old.length : 0;
}

// ---------- cartes ----------
function card(type, id, title, poster, info = '', badge) {
  const frame = el('div', { className: 'poster' });
  poster = lib[type + ':' + id]?.myPoster || poster;
  if (poster) frame.append(el('img', { src: IMG + 'w342' + poster, alt: '', loading: 'lazy' }));
  else frame.append(el('span', { className: 'sans-image', textContent: title }));
  if (badge) frame.append(el('span', { className: 'badge', textContent: badge }));
  const node = el('div', { className: 'card', title, onclick: () => openSheet(type, id) },
    frame, el('b', { textContent: title }), el('small', { textContent: info }));
  node.dataset.k = type + ':' + id;
  return node;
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

// épisodes diffusés pas encore vus, et le temps que ça représente
function left(i) {
  return (i.seasons || []).reduce((sum, [n, count]) => sum + Math.max(0, airedIn(i, n, count) - seenIn(i, n)), 0);
}

// ---------- à reprendre : des épisodes en attente, rien vu depuis 3 mois ----------
// une nouvelle saison jamais commencée reste dans « À continuer »
const freshSeason = i => i.aired && !seenIn(i, i.aired[0]) && left(i) === airedIn(i, i.aired[0], Infinity);
const dropped = i => i.type === 'tv' && state(i) === 'En cours' && !freshSeason(i) && !comeback(i)
  && Date.now() - Math.max(i.last || 0, i.resumed || 0) > 90 * 864e5;

// ---------- plan de rattrapage ----------
const comeback = i => i.next && i.next.date > today() && /E1$/.test(i.next.label);
const daysUntil = date => Math.round((new Date(date + 'T12:00') - new Date(today() + 'T12:00')) / 864e5);
const episodes = n => `${n} épisode${n > 1 ? 's' : ''}`;
// au rythme qui permet d'être à jour la veille de la reprise
function pace(i) {
  const rest = left(i), days = daysUntil(i.next.date);
  if (rest > days) return `${episodes(Math.ceil(rest / days))} par soir`;
  const gap = Math.floor(days / rest);
  return gap < 2 ? '1 épisode par soir' : `1 épisode tous les ${gap} jours`;
}
function planLines(i) {
  const rest = left(i);
  if (!rest || !['En cours', 'À commencer'].includes(state(i))) return [];
  const each_ = i.runtime || 40;
  if (comeback(i)) {
    const perDay = Math.max(1, Math.ceil(rest / daysUntil(i.next.date)));
    return [`${i.next.label.replace(/ E1$/, '').replace('S', 'Saison ')} le ${frDate(i.next.date)}`,
      `${episodes(rest)} à voir : ${pace(i)} (${duration(perDay * each_)} les soirs où tu regardes)`];
  }
  const end = perDay => frDate(day(Date.now() + (Math.ceil(rest / perDay) - 1) * 864e5));
  // le nombre d'épisodes et la durée totale sont déjà affichés sur la fiche
  return [...(rest > 1 ? [`1 par soir : fini le ${end(1)}`] : []), ...(rest > 3 ? [`2 par soir : fini le ${end(2)}`] : [])];
}

// carte « À reprendre ? » : reprendre ou abandonner en un geste
function droppedCard(i) {
  const months = i.last ? Math.floor((Date.now() - i.last) / 2.6e9) : 0;
  const node = mine(i, months ? `Laissée il y a ${months} mois` : 'Laissée de côté');
  const act = (change, message) => () => {
    const before = [i.status, i.resumed];
    change();
    save();
    refreshView();
    toast(message, () => { [i.status, i.resumed] = before; save(); refreshView(); });
  };
  node.append(el('div', { className: 'reprise' },
    button('▶ Reprendre', act(() => { i.resumed = Date.now(); }, `${i.title} revient dans « À continuer »`)),
    button('Abandonner', act(() => { i.status = 'Abandonnée'; }, `${i.title} abandonnée`))));
  return node;
}

function duration(minutes) {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h ? `${h} h${m ? ' ' + String(m).padStart(2, '0') : ''}` : `${m} min`;
}

const catchUp = i => {
  const n = left(i);
  return n ? `${n} épisode${n > 1 ? 's' : ''} à rattraper · environ ${duration(n * (i.runtime || 40))}` : '';
};

// ---------- marquer un épisode ----------
// réponses gardées sur l'appareil : redemandées à TMDB seulement quand elles sont trop vieilles
async function cached(path, params = {}, maxAge = 12 * 3600e3) {
  if (!window.caches) return tmdb(path, params);
  const k = 'https://intrigue.invalid' + path + '?' + new URLSearchParams(params);
  const box = await caches.open('intrigue-donnees');
  const hit = await box.match(k);
  if (hit && Date.now() - hit.headers.get('x-date') < maxAge) return hit.json();
  try {
    const data = await tmdb(path, params);
    box.put(k, new Response(JSON.stringify(data), { headers: { 'x-date': Date.now() } })).catch(() => {});
    return data;
  } catch (e) {
    if (hit) return hit.json(); // hors ligne : la dernière version connue
    throw e;
  }
}

const SHEET = { append_to_response: 'watch/providers,keywords,videos,credits,aggregate_credits', include_video_language: 'fr,en,null' };
// gardée en mémoire 1 h pour ne pas la redemander à chaque retour à l'accueil
const seasonCache = {};
function season(id, n) {
  const k = id + '/' + n;
  if (!(Date.now() - seasonCache[k]?.time < 3600e3))
    seasonCache[k] = { time: Date.now(), data: cached(`/tv/${id}/season/${n}`, {}, seasonAge(id, n)).catch(e => { delete seasonCache[k]; throw e; }) };
  return seasonCache[k].data;
}
// une saison finie ne bouge presque plus ; la saison en cours est revue deux fois par jour
function seasonAge(id, n) {
  const i = lib['tv:' + id];
  return i && (i.ended || n < i.aired?.[0]) ? 30 * 864e5 : 12 * 3600e3;
}

// titre masqué : final ou mi-saison pas encore vu, ou tout ce qui n'est pas vu si la série est protégée
const FINALES = { finale: 'Final de saison', mid_season: 'Final de mi-saison' };
function hiddenName(i, code, e) {
  if (i && done(i, code)) return '';
  return FINALES[e.episode_type] || (i?.spoil ? 'Titre masqué' : '');
}
const epName = (i, code, e) => hiddenName(i, code, e) || e.name;

async function nextEpisode(i) {
  for (const [n, count] of i.seasons || []) {
    if (seenIn(i, n) >= airedIn(i, n, count)) continue;
    const { episodes } = await season(i.id, n);
    const e = episodes.find(e => e.air_date && e.air_date <= today() && !done(i, `${n}x${e.episode_number}`));
    if (e) return { item: i, code: `${n}x${e.episode_number}`, label: `S${n} E${e.episode_number} · ${epName(i, `${n}x${e.episode_number}`, e)}` };
  }
}

// enregistre un visionnage, propose le revisionnage sur l'épisode 1, permet d'annuler
async function mark(i, code) {
  const before = JSON.stringify([i.watched, i.rewatch, i.status, i.last]);
  const again = code === '1x1' && !i.rewatch && Object.keys(i.watched).some(c => c !== '1x1')
    && await ask('Tu comptes revoir la série depuis le début ?', 'Oui, je la revois', 'Non, juste cet épisode');
  const now = Date.now();
  if (again) { i.rewatch = now; delete i.status; }
  // on saute des épisodes : les cocher aussi ? (sans date, on ne sait pas quand ils ont été vus)
  const missed = code === 'film' || again ? [] : await missedBefore(i, code);
  const catchAll = missed.length > 0 && await ask(
    missed.length > 1 ? `Marquer aussi les ${missed.length} épisodes précédents ?` : 'Marquer aussi l\'épisode précédent ?',
    'Oui, tout jusqu\'ici', 'Non, seulement celui-ci');
  if (catchAll) for (const c of missed) watch(i, c, i.rewatch ? now : 0);
  watch(i, code, now);
  save();
  await rateIfFinished(i, code);
  const label = code === 'film' ? 'vu' : 'S' + code.replace('x', ' E') + ' vu';
  toast(again ? `${i.title} est de retour dans « À voir »` : `${i.title} · ${label}${catchAll ? ` (et ${missed.length} avant)` : ''}`, () => {
    const [watched, rewatch, status, last] = JSON.parse(before);
    Object.assign(i, { watched, rewatch: rewatch ?? undefined, status: status ?? undefined, last: last ?? undefined });
    save();
    refreshView();
  });
}

// les étoiles sont proposées quand un film ou une saison vient d'être terminé, si le titre n'a pas de note
async function rateIfFinished(i, code) {
  const n = +code.split('x')[0];
  const count = i.seasons?.find(s => s[0] === n)?.[1];
  if (i.rating || code !== 'film' && !(count && seenIn(i, n) >= count)) return;
  const box = $('#ask');
  await new Promise(resolve => {
    box.replaceChildren(
      el('p', { textContent: code === 'film' ? `Tu as vu ${i.title}. Ta note ?` : `Saison ${n} de ${i.title} terminée. Ta note ?` }),
      stars(0, value => { i.rating = value; save(); box.close(); }),
      button('Plus tard', () => box.close()));
    box.onclose = () => box.open || resolve();
    box.showModal();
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
  const poster = item.myPoster || item.poster, backdrop = item.myBackdrop || item.backdrop;
  if (backdrop) picture.append(el('source', { media: '(min-width: 700px)', srcset: IMG + 'w1280' + backdrop }));
  if (poster) picture.append(el('img', { src: IMG + 'w780' + poster, alt: '' }));
  return el('div', { className: 'hero', onclick: () => openSheet('tv', item.id) }, picture,
    el('div', {},
      el('strong', { textContent: item.title }),
      el('p', { textContent: (item.rewatch ? '↻ ' : '') + label }),
      el('p', { className: 'reste', textContent: catchUp(item) }),
      el('div', { className: 'actions' },
        button('+ ' + code.replace(/(\d+)x(\d+)/, 'S$1 E$2') + ' vu', async () => { await mark(item, code); refreshView(); }, 'primaire'),
        button('Détails', () => openSheet('tv', item.id)))));
}

const upcoming = () => Object.values(lib)
  .filter(i => i.next && !i.muted && i.next.date >= today() && !['Film vu', 'Abandonnée'].includes(state(i)))
  .sort((a, b) => a.next.date.localeCompare(b.next.date));
const soonCard = i => mine(i, `${i.next.label} · ${frDate(i.next.date)}`, countdown(i.next.date));

let trending;
// garde les fiches des séries en cours pour pouvoir les ouvrir sans réseau
const kept = new Set();
function keepOffline(shows) {
  if (!navigator.onLine || !navigator.serviceWorker?.controller) return;
  each(shows.filter(i => !kept.has(i.id)), async i => {
    kept.add(i.id);
    await cached(`/tv/${i.id}`, SHEET, 864e5).catch(() => kept.delete(i.id));
  });
}

async function renderHome() {
  const items = Object.values(lib);
  // les 30 séries regardées le plus récemment
  const current = items.filter(i => i.type === 'tv' && state(i) === 'En cours' && !dropped(i))
    .sort((a, b) => (b.last || 0) - (a.last || 0)).slice(0, 30);
  const found = [];
  await each(current, async i => {
    const next = await nextEpisode(i).catch(() => null);
    if (next) found.push(next);
  });
  found.sort((a, b) => (b.item.last || 0) - (a.item.last || 0));

  const rows = [
    ['À continuer', found.slice(1).map(({ item, code, label }) => {
      const node = mine(item, label, item.rewatch ? 'Revisionnage' : '');
      node.querySelector('.poster').append(progress(item), plusButton(item, code));
      node.append(el('small', { className: 'reste', textContent: `${left(item)} restant${left(item) > 1 ? 's' : ''} · ${duration(left(item) * (item.runtime || 40))}` }));
      return node;
    })],
    ['À rattraper avant la suite', items.filter(i => i.type === 'tv' && comeback(i) && planLines(i).length)
      .sort((a, b) => a.next.date.localeCompare(b.next.date)).map(i => mine(i, `${pace(i)} · avant le ${frDate(i.next.date)}`, countdown(i.next.date)))],
    ['Bientôt', upcoming().map(soonCard)],
    ['À reprendre ?', items.filter(dropped).sort((a, b) => (b.last || 0) - (a.last || 0)).map(droppedCard)],
    ['Pas encore commencées', items.filter(i => state(i) === 'À commencer').map(i => mine(i, ''))],
    ['Films à voir', items.filter(i => state(i) === 'Film à voir').map(i => mine(i, ''))]
  ];
  if (localStorage.getItem('key')) {
    trending ||= (await cached('/trending/all/week').catch(() => null))?.results.filter(r => r.media_type !== 'person');
    if (trending) rows.push(['Tendances de la semaine', trending.map(r => fromTmdb(r))]);
  }

  $('#hero').replaceChildren(found[0] ? hero(found[0]) : el('div', { className: 'vide' },
    el('h2', { textContent: 'Rien à rattraper' }),
    button('Chercher une série', () => go('explore'), 'primaire')));
  $('#rails').replaceChildren(...rows.filter(([, cards]) => cards.length).map(([title, cards]) => rail(title, cards)));
  arrangeHome();
  keepOffline(current);
  discoveryRows().catch(() => {});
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
  renderBecause().catch(() => {});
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
    .map(name => [name, i => state(i) === name])),
  'À reprendre': i => dropped(i)
};

const lists = () => Object.entries(extra.lists).filter(([, l]) => !l.deleted);
function newList(name) {
  const id = 'l' + Date.now();
  extra.lists[id] = { name, items: {}, updated: Date.now() };
  save();
  return id;
}

const plain = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

// mes titres dont le titre, le résumé ou les mots-clés contiennent le mot
function matching(word) {
  const found = new RegExp('(^|[^a-z0-9])' + plain(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return Object.values(lib).filter(i => found.test(plain([i.title, i.overview, ...(i.keywords || [])].join(' | '))));
}

// titres du catalogue TMDB portant ce mot-clé (les mots-clés TMDB sont en anglais)
async function fromKeyword(word) {
  const { results } = await tmdb('/search/keyword', { query: word });
  const ids = results.slice(0, 5).map(k => k.id).join('|');
  return ids ? discover({ with_keywords: ids }, { with_keywords: ids }) : [];
}

// les plus populaires, séries et films ; null = ce type n'est pas demandé
async function discover(tv, movie) {
  const [series = [], films = []] = await Promise.all([['tv', tv], ['movie', movie]].map(async ([type, params]) => params
    ? (await tmdb('/discover/' + type, { sort_by: 'popularity.desc', ...params })).results.map(r => ({ ...r, media_type: type }))
    : []));
  // une série, un film, une série…
  return Array.from({ length: Math.max(series.length, films.length) }, (_, n) => [series[n], films[n]]).flat().filter(Boolean);
}

// gardé en mémoire le temps de la visite
const catalogCache = {};
function catalog(key, load) {
  return catalogCache[key] ||= load().catch(() => { delete catalogCache[key]; return []; });
}

let shown = 'Pas vus et en cours';
const fresh = i => !i || ['À commencer', 'En cours', 'Film à voir'].includes(state(i));
const visible = i => shown === 'Tout' || (shown === 'Déjà vus' ? !!i && !fresh(i) : fresh(i));

// mes titres d'abord, puis ceux du catalogue qui ne sont pas dans ma liste
function cardsFor(found, others = []) {
  const cards = found.filter(visible).sort((a, b) => (b.last || 0) - (a.last || 0)).map(i => mine(i));
  if (shown === 'Déjà vus') return cards;
  return cards.concat(others.filter(r => !lib[r.media_type + ':' + r.id]).map(r => fromTmdb(r)));
}

async function categoryCards([name, tv, movie]) {
  const anime = i => i.lang === 'ja' && i.genres?.includes(16);
  const match = i => {
    const ids = (i.type === 'tv' ? tv : movie).split('|').map(Number);
    return name === 'Animés' ? anime(i) : !anime(i) && i.genres?.some(g => ids.includes(g));
  };
  const params = genres => !genres ? null
    : { with_genres: genres, ...(name === 'Animés' && { with_original_language: 'ja' }) };
  const others = await catalog(name, async () => (await discover(params(tv), params(movie)))
    .filter(r => name === 'Animés' || !(r.original_language === 'ja' && r.genre_ids?.includes(16))));
  return cardsFor(Object.values(lib).filter(match), others);
}

function renderLibrary() {
  chips($('#shelves'), ['Mes titres', 'Mes listes', 'À deux'], shelf, n => { shelf = n; renderLibrary(); });
  $('#titles').hidden = shelf !== 'Mes titres';
  $('#mylists').hidden = shelf !== 'Mes listes';
  $('#duo').hidden = shelf !== 'À deux';
  if (shelf === 'À deux') return renderDuo();

  if (shelf === 'Mes titres') {
    $('#lib-filter').value = filter;
    const found = libShown();
    $('#library-items').replaceChildren(...found.map(i => mine(i)));
    $('#lib-count').textContent = `${found.length} titre${found.length > 1 ? 's' : ''}`;
    return;
  }
  chips($('#shown'), ['Pas vus et en cours', 'Déjà vus', 'Tout'], shown, n => { shown = n; renderLibrary(); });
  renderLists().catch(e => status(e.message));
}

let drawing = 0;
async function renderLists() {
  const turn = ++drawing;
  const custom = await Promise.all(lists().map(async ([id, l]) => {
    const cards = l.keyword
      ? cardsFor(matching(l.keyword), await catalog('mot:' + l.keyword, () => fromKeyword(l.keyword)))
      : Object.values(l.items).filter(t => visible(lib[t.type + ':' + t.id]))
        .map(t => card(t.type, t.id, t.title, t.poster));
    const row = cards.length ? rail(l.name, cards)
      : el('div', {}, el('h2', { textContent: l.name }), el('p', { textContent: l.keyword
        ? 'Aucun titre trouvé. Pour le catalogue, essaie le mot en anglais.' : 'Rien à afficher ici.' }));
    row.append(button('Supprimer « ' + l.name + ' »', async () => {
      if (!await ask(`Supprimer la liste « ${l.name} » ?`, 'Supprimer', 'Garder')) return;
      Object.assign(extra.lists[id], { deleted: true, items: {}, updated: Date.now() });
      save();
      renderLibrary();
    }, 'lien'));
    return row;
  }));
  const auto = await Promise.all(CATEGORIES.map(async c => [c[0], await categoryCards(c)]));
  if (turn !== drawing) return;
  $('#custom').replaceChildren(...custom);
  $('#auto').replaceChildren(...auto.filter(([, cards]) => cards.length).map(([name, cards]) => rail(name, cards)));
}

// choisir les listes d'un titre
function pickLists(type, d) {
  const box = $('#ask');
  const k = type + ':' + d.id;
  const input = el('input', { placeholder: 'Nouvelle liste', maxLength: 40 });
  const draw = () => box.replaceChildren(
    el('p', { textContent: 'Ajouter à une liste' }),
    ...lists().filter(([, l]) => !l.keyword).map(([id, l]) => {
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
    const d = await cached(`/${type}/${id}`, SHEET, 0); // à jour, ou la copie gardée hors ligne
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

// la note de TMDB, sur 10, ramenée à 5 étoiles au demi près
const outOfFive = score => Math.round(score) / 2;
const frNumber = n => n.toLocaleString('fr-FR');
function publicScore(d) {
  const note = outOfFive(d.vote_average);
  const row = el('span', { className: 'demi', textContent: '★★★★★' });
  row.style.setProperty('--plein', note * 20 + '%');
  row.ariaHidden = 'true';
  return el('p', { className: 'public' }, el('span', { textContent: 'Public' }), row,
    el('span', { textContent: `${frNumber(note)}/5 · ${frNumber(d.vote_count)} vote${d.vote_count > 1 ? 's' : ''} sur TMDB` }));
}

function stars(value, choose) {
  const filled = Math.round((value || 0) / 2);
  return el('div', { className: 'etoiles' }, ...[1, 2, 3, 4, 5].map(n => {
    const star = button('★', () => choose(n === filled ? undefined : n * 2), n <= filled ? 'pleine' : '');
    star.ariaLabel = `${n} étoile${n > 1 ? 's' : ''} sur 5`;
    return star;
  }));
}

// VF, VOSTFR, sinon VO avec les sous-titres français de YouTube
function trailers(d) {
  const videos = (d.videos?.results || []).filter(v => v.site === 'YouTube' && ['Trailer', 'Teaser'].includes(v.type));
  const best = test => videos.filter(test)
    .sort((a, b) => (b.type === 'Trailer') - (a.type === 'Trailer') || (b.published_at || '').localeCompare(a.published_at || ''))[0];
  const vost = v => /vost/i.test(v.name);
  const found = [['VF', best(v => v.iso_639_1 === 'fr' && !vost(v))], ['VOSTFR', best(vost)]];
  if (!found[1][1]) found.push(['VO sous-titrée', best(v => v.iso_639_1 === 'en' && !vost(v))]);
  return el('div', { className: 'annonces' }, ...found.filter(([, v]) => v).map(([label, v]) => el('a', {
    href: `https://www.youtube.com/watch?v=${v.key}${label === 'VF' ? '' : '&cc_load_policy=1&cc_lang_pref=fr&hl=fr'}`,
    target: '_blank', rel: 'noopener', textContent: '▶ Bande-annonce ' + label
  })));
}

// résumé des 3 derniers épisodes vus
async function lastSeen(i) {
  const codes = Object.keys(i.watched).filter(c => done(i, c)).map(c => c.split('x').map(Number))
    .filter(([n]) => n > 0).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(-3);
  const found = [];
  for (const [n, number] of codes) {
    const e = (await season(i.id, n)).episodes.find(e => e.episode_number === number);
    if (e) found.push({ n, e });
  }
  return found;
}

function recap(i, before) {
  const months = i.last ? Math.floor((Date.now() - i.last) / 2.6e9) : 0;
  const open = button(months ? `↩ Où j'en étais ? (pas regardée depuis ${months} mois)` : '↩ Où j\'en étais ?', async () => {
    try {
      const found = await lastSeen(i);
      open.replaceWith(el('div', { className: 'recap' }, el('h3', { textContent: 'Où j\'en étais' }),
        ...found.flatMap(({ n, e }) => [el('b', { textContent: `S${n} E${e.episode_number} · ${e.name}` }),
          el('p', { textContent: e.overview || 'Pas de résumé pour cet épisode.' })])));
    } catch (e) {
      status(e.message);
      toast('Résumé indisponible pour le moment.');
    }
  }, 'option');
  before.before(el('div', { className: 'options' }, open));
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
    options.append(chip(item.spoil ? '🙈 Titres masqués' : '🙈 Masquer les titres à venir', !!item.spoil,
      () => { item.spoil = !item.spoil; update(); }));
    if (item.rewatch) options.append(chip('⏹ Arrêter le revisionnage', true, () => { delete item.rewatch; update(); }));
    else if (Object.keys(item.watched).length) options.append(chip('↻ Revoir la série', false, () => {
      item.rewatch = Date.now();
      delete item.status;
      update();
      toast(`${item.title} est de retour dans « À voir »`);
    }));
  }

  const box = $('#detail');
  const plan = type === 'tv' && item ? planLines(item) : [];
  if (plan.length) main.append(el('div', { className: 'plan' }, el('b', { textContent: 'Plan de rattrapage' }),
    ...plan.map(line => el('p', { textContent: line }))));
  if (item) main.append(button('🖼 Changer l\'image', () => pickImages(type, d)));
  if (typeof duo !== 'undefined' && duo) main.append(button('👥 Proposer à deux', () => duoAdd(type, d)));
  box.replaceChildren(
    button('✕', () => box.close(), 'fermer'),
    ...(item?.myBackdrop || d.backdrop_path ? [el('img', { className: 'banniere', src: IMG + 'w780' + (item?.myBackdrop || d.backdrop_path), alt: '' })] : []),
    el('h2', { textContent: d.name || d.title }),
    ...(d.vote_count ? [publicScore(d)] : []),
    el('p', { className: 'ma-note-titre', textContent: 'Ma note' }),
    stars(item?.rating, value => { follow().rating = value; update(); }),
    el('p', { textContent: d.overview || 'Pas de résumé.' }),
    providers(d),
    trailers(d),
    main, options, noteField(item, follow), castRow(type, d));
  if (item && type === 'tv' && Object.keys(item.watched).length) recap(item, main);
  if (item && catchUp(item) && type === 'tv') main.before(el('p', { className: 'reste', textContent: catchUp(item) }));
  if (d.belongs_to_collection) saga(box, d);
  if (!toastBox.hidden) box.append(toastBox);
  if (type === 'tv' && item) quickButton(item, d, main);
  if (plays) box.append(el('p', { textContent: seenText(plays) }));
  if (type === 'tv') drawSeasons(box, d, follow);
}

// "marquer l'épisode suivant" sans chercher la bonne saison
async function quickButton(item, d, before) {
  const next = await nextEpisode(item);
  if (!next || !before.isConnected) return;
  const code = next.code.replace(/(\d+)x(\d+)/, 'S$1 E$2');
  before.before(button(`+ Marquer ${code} comme vu`, async () => { await mark(item, next.code); drawDetail('tv', d); }, 'primaire rapide'));
}

// les autres films de la saga, dans l'ordre de sortie
async function saga(box, d) {
  const place = el('div', { className: 'saga' });
  box.append(place);
  try {
    const { name, parts } = await tmdb('/collection/' + d.belongs_to_collection.id);
    const films = parts.sort((a, b) => (a.release_date || '9999').localeCompare(b.release_date || '9999'));
    const seen = r => !!lib['movie:' + r.id]?.watched.film;
    place.append(
      el('h3', { textContent: `${name} · ${films.filter(seen).length}/${films.length} vus` }),
      el('div', { className: 'rail' }, ...films.map((r, n) => card('movie', r.id, r.title, r.poster_path,
        `${n + 1}. ${r.release_date?.slice(0, 4) || 'à venir'}${r.id === d.id ? ' · ce film' : ''}`, seen(r) ? '✓ Vu' : ''))));
  } catch {
    place.append(el('p', { textContent: 'Saga indisponible pour le moment.' }));
  }
}

function drawSeasons(box, d, follow) {
  const seasons = d.seasons.filter(s => s.season_number > 0);
  if (!seasons.length) return;
  const select = el('select', {}, ...seasons.map(s => el('option', { value: s.season_number, textContent: s.name })));
  const list = el('div');
  const all = button('✓ Toute la saison', () => {});
  select.value = box.dataset.show == d.id ? box.dataset.season : seasons[0].season_number;

  const bars = el('div', { className: 'progressions' });
  function drawBars() {
    const item = lib['tv:' + d.id];
    bars.replaceChildren(...(item ? seasons : []).map(s => {
      const total = s.episode_count, seen = Math.min(seenIn(item, s.season_number), total);
      const track = el('span', { className: 'piste' }, el('i'));
      track.firstChild.style.width = (total ? seen / total * 100 : 0) + '%';
      const row = el('button', { type: 'button', className: s.season_number === +select.value ? 'choisie' : '',
        onclick: () => { select.value = s.season_number; show(); } },
        el('span', { textContent: s.name }), track, el('small', { textContent: seen === total && total ? '✓' : `${seen}/${total}` }));
      return row;
    }));
  }

  async function show() {
    drawBars();
    const n = +select.value;
    box.dataset.show = d.id;
    box.dataset.season = n;
    const { episodes } = await season(d.id, n);
    if (+select.value !== n) return;
    const aired = episodes.filter(e => e.air_date && e.air_date <= today());
    const redraw = () => show();

    all.onclick = async () => {
      const i = follow();
      // sans date, pour ne pas dater d'aujourd'hui d'anciens visionnages (sauf revisionnage)
      aired.forEach(e => done(i, `${n}x${e.episode_number}`) || watch(i, `${n}x${e.episode_number}`, i.rewatch ? Date.now() : 0));
      save();
      if (aired.length) await rateIfFinished(i, `${n}x${aired[0].episode_number}`);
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
      const mask = hiddenName(item, code, e);
      const title = el('span', { textContent: `${e.episode_number}. ${mask || e.name}`, className: mask ? 'masque' : '' });
      // toucher le titre masqué le révèle
      if (mask) title.onclick = event => { event.preventDefault(); title.textContent = `${e.episode_number}. ${e.name}`; title.className = ''; };
      const heart = button(fav ? '♥' : '♡', () => {
        const i = follow();
        i.favs = { ...i.favs };
        if (fav) delete i.favs[code];
        else i.favs[code] = e.name;
        save();
        redraw();
      }, fav ? 'icone coeur' : 'icone');
      heart.ariaLabel = 'Épisode favori';
      const note = item?.notes?.[code];
      const source = Object.assign(() => follow(), { key: 'tv:' + d.id });
      const pen = button('✎', () => editEpisodeNote(source, code, `S${n} E${e.episode_number} · ma note`, redraw), note ? 'icone notee' : 'icone');
      pen.ariaLabel = pen.title = 'Note sur l\'épisode';
      const line = el('div', { className: 'line' },
        el('label', { className: 'ep' }, check,
          el('div', {}, title, el('small', { textContent: info }), ...(note ? [el('small', { className: 'ma-note', textContent: '✎ ' + note })] : []))),
        pen, heart);
      if (plays) {
        const again = button('↻', async () => { await mark(follow(), code); drawDetail('tv', d); }, 'icone');
        again.ariaLabel = again.title = 'Revu aujourd\'hui';
        line.append(again);
      }
      return line;
    }));
  }

  select.onchange = show;
  box.append(bars, el('div', { className: 'saisons' }, select, all), list);
  show();
}

// choisir une autre affiche ou bannière parmi celles de TMDB
async function pickImages(type, d) {
  const item = lib[type + ':' + d.id], box = $('#images');
  let data;
  try {
    data = await cached(`/${type}/${d.id}/images`, { include_image_language: 'fr,en,null' }, 864e5);
  } catch {
    return toast('Images indisponibles pour le moment.');
  }
  const choose = (field, path) => {
    if (path) item[field] = path;
    else delete item[field];
    save();
    box.close();
    drawDetail(type, d);
    refreshView();
  };
  const grid = (title, images, field, size, current) => images.length ? [el('h3', { textContent: title }),
    el('div', { className: field === 'myPoster' ? 'affiches' : 'bannieres' }, ...images.map((image, n) => {
      const pick = el('button', { type: 'button', ariaLabel: `${title} ${n + 1}`, className: image.file_path === current ? 'actif' : '',
        onclick: () => choose(field, image.file_path) }, el('img', { src: IMG + size + image.file_path, alt: '', loading: 'lazy' }));
      return pick;
    }))] : [];
  box.replaceChildren(
    button('✕', () => box.close(), 'fermer'),
    el('p', { textContent: 'Choisir une image' }),
    ...(item.myPoster || item.myBackdrop ? [button('Remettre les images d\'origine', () => { delete item.myPoster; choose('myBackdrop'); }, 'lien')] : []),
    ...grid('Affiche', (data.posters || []).slice(0, 30), 'myPoster', 'w185', item.myPoster || item.poster),
    ...grid('Bannière', (data.backdrops || []).slice(0, 18), 'myBackdrop', 'w300', item.myBackdrop || item.backdrop));
  box.showModal();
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
  const blob = new Blob([JSON.stringify({ lib, extra })], { type: 'application/json' });
  el('a', { href: URL.createObjectURL(blob), download: `intrigue-${today()}.json` }).click();
};

$('#restore').onchange = async e => {
  try {
    const data = JSON.parse(await e.target.files[0].text());
    // les anciennes sauvegardes ne contenaient que la liste
    lib = migrate(data.lib || data);
    if (data.extra) Object.assign(extra, data.extra);
    save();
    status('Sauvegarde restaurée.');
  } catch {
    status('Fichier illisible.');
  }
};

$('#key').value = localStorage.getItem('key') || '';
$('#key').onchange = e => { localStorage.setItem('key', e.target.value.trim()); save(); };

let week = 0;
async function renderWeek() {
  const monday = new Date();
  monday.setHours(12, 0, 0, 0);
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7 + 7 * week);
  const days = Array.from({ length: 7 }, (_, n) => {
    const d = new Date(monday);
    d.setDate(d.getDate() + n);
    return day(d);
  });
  const [from, to] = [days[0], days[6]];
  const short = d => new Date(d + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  $('#week-label').textContent = week === 0 ? 'Cette semaine' : week === 1 ? 'La semaine prochaine' : `${short(from)} – ${short(to)}`;

  const asked = week;
  const out = [];
  const followed = Object.values(lib).filter(i => !i.muted && i.status !== 'Abandonnée');
  for (const i of followed)
    if (i.type === 'movie' && i.next?.date >= from && i.next.date <= to) out.push({ i, date: i.next.date, label: 'Film' });

  // séries qui diffusent : on regarde la saison en cours et la suivante annoncée
  const airing = followed.filter(i => i.type === 'tv' && (i.next || !i.ended && i.aired));
  await each(airing, async i => {
    const numbers = new Set([i.aired?.[0], Number(i.next?.label.match(/^S(\d+)/)?.[1])].filter(Boolean));
    if (i.next && i.next.date > to && week >= 0) return;
    for (const n of numbers) {
      const data = await season(i.id, n).catch(() => null);
      const episodes = data?.episodes || [];
      // saison sortie d'un coup : une seule ligne
      const date = episodes[0]?.air_date;
      if (episodes.length > 1 && episodes.every(e => e.air_date === date)) {
        if (date >= from && date <= to) out.push({ i, date, label: `Saison ${n} · ${episodes.length} épisodes`, complete: true });
        continue;
      }
      for (const e of episodes)
        if (e.air_date >= from && e.air_date <= to) out.push({ i, date: e.air_date, label: `S${n} E${e.episode_number} · ${epName(i, `${n}x${e.episode_number}`, e)}` });
    }
  });
  if (asked !== week) return;
  out.push(...mangaWeek(days).map(o => ({ ...o, i: o.manga })));

  $('#week').replaceChildren(...days.map(date => {
    const found = out.filter(o => o.date === date).sort((a, b) => a.i.title.localeCompare(b.i.title));
    if (!found.length) return '';
    const name = new Date(date + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    return el('div', { className: date === today() ? 'jour aujourdhui' : 'jour' }, el('h3', { textContent: name }),
      ...found.map(({ i, label, complete, manga }) => el('div', { className: complete ? 'sortie complete' : 'sortie', onclick: () => manga ? openManga(manga.id) : openSheet(i.type, i.id) },
        manga && coverUrl(manga) ? coverImg(manga) : i.poster ? el('img', { src: IMG + 'w154' + (i.myPoster || i.poster), alt: '' }) : el('span', { className: 'mini' }),
        el('div', {}, ...(complete ? [el('span', { className: 'entiere', textContent: 'Saison complète' })] : []),
          el('b', { textContent: i.title }), el('small', { textContent: label })))));
  }));
  if (!out.length) $('#week').replaceChildren(el('p', { id: 'week-empty', textContent: 'Aucune sortie de ta liste cette semaine-là.' }));
}

// ---------- je regarde quoi ce soir ? ----------
const TIMES = { '30 min': 35, '1 h': 70, '2 h': 135, 'Toute la soirée': 999 };
const tonight = { kind: '', time: '', moods: new Set(), pool: null, turn: 0 };

function renderTonight() {
  const reset = () => { Object.assign(tonight, { pool: null, turn: 0 }); $('#pick').replaceChildren(); renderTonight(); };
  chips($('#kind'), ['Série', 'Film'], tonight.kind, n => { tonight.kind = n; tonight.moods.clear(); reset(); });
  chips($('#time'), Object.keys(TIMES), tonight.time, n => { tonight.time = n; reset(); });
  const column = tonight.kind === 'Film' ? 2 : 1;
  $('#moods').replaceChildren(...CATEGORIES.filter(c => c[column]).map(([name]) => button(name, () => {
    tonight.moods.delete(name) || tonight.moods.add(name);
    reset();
  }, tonight.moods.has(name) ? 'chip actif' : 'chip')));
}

const shuffle = list => list.map(v => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v);

// deux réserves : des nouveautés pour moi, et ce que j'ai déjà dans ma liste
async function candidates() {
  const type = tonight.kind === 'Film' ? 'movie' : 'tv', max = TIMES[tonight.time];
  const wanted = CATEGORIES.filter(c => tonight.moods.has(c[0]));
  const anime = (lang, genres) => lang === 'ja' && genres?.includes(16);

  const fits = i => {
    if (i.type !== type || (i.runtime || 0) > max) return false;
    if (type === 'movie' ? state(i) !== 'Film à voir' : !['En cours', 'À commencer'].includes(state(i))) return false;
    return !wanted.length || wanted.some(([name, tv, movie]) => name === 'Animés' ? anime(i.lang, i.genres)
      : (type === 'tv' ? tv : movie).split('|').some(g => i.genres?.includes(+g)));
  };

  const queries = (wanted.length ? wanted : [null]).map(c => ({
    sort_by: 'popularity.desc', 'vote_count.gte': 100, 'vote_average.gte': 6,
    page: 1 + Math.floor(Math.random() * 3),
    ...(max < 999 && { 'with_runtime.lte': max }),
    ...(c && { with_genres: c[type === 'tv' ? 1 : 2] }),
    ...(c?.[0] === 'Animés' && { with_original_language: 'ja' })
  }));
  let results = (await Promise.all(queries.map(q => tmdb('/discover/' + type, q).catch(() => null))))
    .flatMap(r => r?.results || []);
  // une catégorie rare peut ne pas avoir 3 pages
  if (!results.length) results = (await Promise.all(queries.map(q => tmdb('/discover/' + type, { ...q, page: 1 }).catch(() => null))))
    .flatMap(r => r?.results || []);
  const fresh = [...new Map(results.filter(r => !lib[type + ':' + r.id] && !extra.hidden[type + ':' + r.id])
    .map(r => [r.id, { type, id: r.id }])).values()];
  return { fresh: shuffle(fresh), mine: shuffle(Object.values(lib).filter(fits).map(i => ({ type, id: i.id, known: true }))) };
}

async function propose() {
  if (!tonight.kind || !tonight.time) return toast('Choisis série ou film, puis ton temps.');
  const box = $('#pick');
  box.replaceChildren(el('p', { className: 'proposition', textContent: 'Je cherche…' }));
  try {
    tonight.pool ||= await candidates();
    const { fresh, mine: known } = tonight.pool;
    // trois nouveautés pour un titre de ma liste
    const source = (tonight.turn++ % 4 === 3 && known.length) || !fresh.length ? known : fresh;
    const chosen = source.shift();
    if (!chosen) {
      tonight.pool = null;
      return box.replaceChildren(el('p', { className: 'proposition', textContent: navigator.onLine
        ? 'Plus rien avec ces critères. Essaie avec plus de temps ou d\'autres catégories.' : 'Hors ligne : rien à proposer depuis ta liste.' }));
    }
    const d = await tmdb(`/${chosen.type}/${chosen.id}`, SHEET);
    const minutes = d.runtime || d.episode_run_time?.[0] || d.last_episode_to_air?.runtime;
    const facts = [chosen.known ? 'Dans ta liste' : 'Nouveau pour toi',
      minutes && (chosen.type === 'tv' ? `épisodes de ${duration(minutes)}` : duration(minutes)),
      d.genres?.slice(0, 2).map(g => g.name).join(', ')].filter(Boolean).join(' · ');
    box.replaceChildren(el('div', { className: 'proposition' },
      d.poster_path ? el('img', { src: IMG + 'w342' + d.poster_path, alt: '' }) : '',
      el('strong', { textContent: d.name || d.title }),
      el('p', { textContent: facts }),
      el('p', { className: 'synopsis', textContent: d.overview || '' }),
      providers(d),
      el('div', { className: 'actions' },
        button('Autre chose', propose),
        button('Ça me tente', () => openSheet(chosen.type, chosen.id), 'primaire'))));
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) {
    box.replaceChildren();
    status(e.message);
  }
}

// l'écran s'affiche avec ce qu'on a déjà, puis se redessine si des titres ont été mis à jour
async function showFresh(tab, render) {
  if (Object.values(lib).some(incomplete)) await refresh();
  await render();
  refresh().then(n => n && location.hash === '#' + tab && !$('#detail').open ? render() : null)
    .catch(e => status(e.message));
}

async function go(tab) {
  if (!['home', 'explore', 'library', 'soon', 'tonight', 'settings', 'all', 'mangas', 'bilan'].includes(tab))
    tab = localStorage.getItem('key') ? 'home' : 'settings';
  history.replaceState(null, '', '#' + tab);
  document.querySelectorAll('section').forEach(s => s.classList.toggle('active', s.id === tab));
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  status('');
  $('#streak').textContent = '🔥 ' + streak();
  try {
    if (tab === 'home') await showFresh(tab, renderHome);
    if (tab === 'explore') await renderExplore();
    if (tab === 'library') renderLibrary();
    if (tab === 'soon') await showFresh(tab, renderWeek);
    if (tab === 'tonight') renderTonight();
    if (tab === 'mangas') await showMangas();
    if (tab === 'bilan') await renderBilan();
    if (tab === 'settings') { renderFavorites(); if (typeof drawPush === 'function') drawPush(); }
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
$('#newsmart').onsubmit = e => {
  e.preventDefault();
  const input = $('#newsmart input');
  const word = input.value.trim();
  if (word) {
    extra.lists[newList(word[0].toUpperCase() + word.slice(1))].keyword = word;
    save();
  }
  input.value = '';
  renderLibrary();
};
$('#back').onclick = () => go(all.from);
$('#find').onclick = () => { tonight.pool = null; tonight.turn = 0; propose(); };
$('#prev').onclick = () => { week--; renderWeek(); };
$('#next-week').onclick = () => { week++; renderWeek(); };

const network = () => { $('#offline').hidden = navigator.onLine; };
addEventListener('offline', network);
addEventListener('online', () => { network(); refreshView(); if (typeof sync === 'function') sync(); });
network();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js');

// Échap ferme la fenêtre du dessus, sinon quitte "Tout voir" ; toucher à côté ferme aussi
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const open = [$('#ask'), $('#detail')].find(box => box.open);
  if (open) { e.preventDefault(); open.close(); }
  else if (location.hash === '#all') go(all.from);
});
for (const box of [$('#ask'), $('#detail')]) box.addEventListener('mousedown', e => {
  const r = box.getBoundingClientRect();
  if (e.target === box && (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right)) box.close();
});
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { go(b.dataset.tab); scrollTo(0, 0); });
addEventListener('DOMContentLoaded', () => go(location.hash.slice(1)));
