const $ = s => document.querySelector(s);
const IMG = 'https://image.tmdb.org/t/p/w342';
const today = () => new Date().toLocaleDateString('sv');
const frDate = d => new Date(d + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

// clé "tv:123" ou "movie:456"
// watched : { "1x2": [dates] } pour une série, { film: [dates] } pour un film (0 = date inconnue)
let lib = migrate(JSON.parse(localStorage.getItem('lib') || '{}'));
const save = () => localStorage.setItem('lib', JSON.stringify(lib));
const status = msg => $('#status').textContent = msg;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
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

const seenIn = (i, season) => Object.keys(i.watched).filter(c => c.startsWith(season + 'x')).length;
const behind = i => (i.seasons || []).some(([n, count]) => seenIn(i, n) < airedIn(i, n, count));

function state(i) {
  if (i.type === 'movie') return i.watched.film ? 'Film vu' : 'Film à voir';
  if (i.status) return i.status;
  if (!Object.keys(i.watched).length) return 'À commencer';
  if (behind(i)) return 'En cours';
  return i.ended ? 'Terminée' : 'À jour';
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
  const old = Object.values(lib).filter(i => !i.checked || i.backdrop === undefined || (i.type === 'tv' && !i.seasons) || Date.now() - i.checked > 12 * 3600e3);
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

function card(type, id, title, poster, info, badge) {
  const frame = el('div', { className: 'poster' });
  if (poster) frame.append(el('img', { src: IMG + poster, alt: '', loading: 'lazy' }));
  if (badge) frame.append(el('span', { className: 'badge', textContent: badge }));
  return el('div', { className: 'card', onclick: () => open(type, id) },
    frame, el('div', { className: 'infos' }, el('b', { textContent: title }), el('small', { textContent: info })));
}

const mine = (i, info, badge) => card(i.type, i.id, i.title, i.poster, info, badge);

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

async function nextEpisode(i) {
  for (const [n, count] of i.seasons || []) {
    if (seenIn(i, n) >= airedIn(i, n, count)) continue;
    const { episodes } = await tmdb(`/tv/${i.id}/season/${n}`);
    const e = episodes.find(e => e.air_date && e.air_date <= today() && !i.watched[`${n}x${e.episode_number}`]);
    if (e) return { item: i, code: `${n}x${e.episode_number}`, label: `S${n} E${e.episode_number} · ${e.name}${e.runtime ? ` · ${e.runtime} min` : ''}` };
  }
}

// grande image : l'affiche sur téléphone, l'image large sur PC
function hero({ item, code, label }) {
  const big = path => 'https://image.tmdb.org/t/p/w1280' + path;
  const picture = el('picture');
  if (item.backdrop) picture.append(el('source', { media: '(min-width: 700px)', srcset: big(item.backdrop) }));
  if (item.poster) picture.append(el('img', { src: 'https://image.tmdb.org/t/p/w780' + item.poster, alt: '' }));
  return el('div', { className: 'hero', onclick: () => open('tv', item.id) }, picture,
    el('div', {},
      el('strong', { textContent: item.title }),
      el('p', { textContent: label }),
      el('div', { className: 'actions' }, seenButton(item, code, '✓ Vu'), el('button', { textContent: 'Détails' }))));
}

function seenButton(item, code, text) {
  return el('button', {
    className: 'primaire',
    textContent: text,
    ariaLabel: 'Marquer comme vu',
    onclick: e => {
      e.stopPropagation();
      watch(item, code, Date.now());
      save();
      go('watch');
    }
  });
}

async function renderWatch() {
  const items = Object.values(lib).filter(i => i.type === 'tv' && state(i) === 'En cours');
  const found = [];
  await each(items, async i => {
    const next = await nextEpisode(i);
    if (next) found.push(next);
  });
  found.sort((a, b) => (b.item.last || 0) - (a.item.last || 0));
  const [first, ...others] = found;

  $('#hero').replaceChildren(...(first ? [hero(first)] : []));
  const cards = others.map(({ item, code, label }) => {
    const node = mine(item, label);
    const button = seenButton(item, code, '✓');
    button.className = '';
    node.querySelector('.poster').append(progress(item), button);
    return node;
  });
  $('#next').replaceChildren(...(cards.length
    ? [el('h2', { textContent: 'À continuer' }), el('div', { className: 'rail' }, ...cards)] : []));
  if (!first) status('Rien à rattraper. Coche un épisode d\'une série pour la voir ici.');
}

function renderSoon() {
  const items = Object.values(lib)
    .filter(i => i.next && i.next.date >= today() && !['Film vu', 'Abandonnée'].includes(state(i)))
    .sort((a, b) => a.next.date.localeCompare(b.next.date));
  $('#soon .grid').replaceChildren(...items.map(i => mine(i, `${i.next.label} · ${frDate(i.next.date)}`, countdown(i.next.date))));
  if (!items.length) status('Aucune sortie annoncée dans ta liste.');
}

function renderList() {
  const items = Object.values(lib).sort((a, b) => a.title.localeCompare(b.title));
  const wanted = $('#filter').value;
  $('#library').replaceChildren(...items
    .filter(i => !wanted || state(i) === wanted)
    .map(i => mine(i, state(i))));
}

async function renderReco() {
  const grid = $('#reco .grid');
  const weight = i => (i.rating || 7) - 4;
  const liked = Object.values(lib).filter(i => weight(i) > 0 && i.status !== 'Abandonnée');
  if (!liked.length) return status('Ajoute ou importe des titres pour avoir des recommandations.');

  const taste = {};
  for (const i of liked)
    for (const g of i.genres || []) taste[g] = (taste[g] || 0) + weight(i);
  const max = Math.max(1, ...Object.values(taste));

  const seeds = liked.sort((a, b) => weight(b) - weight(a) || (b.last || 0) - (a.last || 0)).slice(0, 20);
  const found = {};
  status('Calcul des recommandations…');
  await each(seeds, async seed => {
    const { results } = await tmdb(`/${seed.type}/${seed.id}/recommendations`);
    for (const r of results) {
      const k = seed.type + ':' + r.id;
      if (lib[k]) continue;
      found[k] ||= { ...r, type: seed.type, score: 0, because: seed.title };
      found[k].score += weight(seed);
    }
  });

  // bonus : genres que tu regardes le plus, puis note publique
  const total = r => r.score + 3 * Math.max(0, ...r.genre_ids.map(g => (taste[g] || 0) / max)) + r.vote_average / 5;
  const best = Object.values(found).sort((a, b) => total(b) - total(a)).slice(0, 30);
  grid.replaceChildren(...best.map(r =>
    card(r.type, r.id, r.name || r.title, r.poster_path, 'Parce que : ' + r.because)));
  status('');
}

async function open(type, id) {
  try {
    const d = await tmdb(`/${type}/${id}`);
    const k = type + ':' + id;
    if (lib[k]) { fill(lib[k], d); save(); }
    drawDetail(type, d);
    $('#detail').showModal();
  } catch (e) {
    status(e.message);
  }
}

// "vu le 3 mai 2026 (2 fois)"
function seenText(plays) {
  const last = Math.max(...plays);
  const date = last ? 'le ' + frDate(new Date(last).toLocaleDateString('sv')) : '(date inconnue)';
  return `vu ${date}${plays.length > 1 ? ` (${plays.length} fois)` : ''}`;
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

  const rating = el('select', { onchange: () => { follow().rating = +rating.value || undefined; update(); } },
    el('option', { value: '', textContent: 'Ma note' }),
    ...Array.from({ length: 10 }, (_, n) => el('option', { value: n + 1, textContent: `${n + 1}/10` })));
  rating.value = item?.rating || '';

  const actions = el('div', { className: 'row' },
    el('button', {
      className: item ? '' : 'primaire',
      textContent: item ? 'Retirer de ma liste' : 'Suivre',
      onclick: () => { item ? delete lib[k] : follow(); update(); }
    }),
    rating);

  const plays = item?.watched.film;
  if (type === 'movie') {
    actions.append(el('button', {
      className: 'primaire',
      textContent: plays ? 'Revu aujourd\'hui' : 'Marquer comme vu',
      onclick: () => { watch(follow(), 'film', Date.now()); update(); }
    }));
    if (plays) actions.append(el('button', {
      textContent: 'Annuler le dernier visionnage',
      onclick: () => { plays.pop(); if (!plays.length) delete item.watched.film; update(); }
    }));
  } else if (item) {
    const select = el('select', { onchange: () => { item.status = select.value || undefined; update(); } },
      el('option', { value: '', textContent: 'Suivi normal' }),
      el('option', { textContent: 'En pause' }),
      el('option', { textContent: 'Abandonnée' }));
    select.value = item.status || '';
    actions.append(select);
  }

  const box = $('#detail');
  box.replaceChildren(
    el('button', { textContent: '✕', ariaLabel: 'Fermer', onclick: () => box.close() }),
    ...(d.backdrop_path ? [el('img', { className: 'banniere', src: 'https://image.tmdb.org/t/p/w780' + d.backdrop_path, alt: '' })] : []),
    el('h2', { textContent: d.name || d.title }),
    el('p', { textContent: d.overview || 'Pas de résumé.' }),
    actions);
  if (plays) box.append(el('p', { textContent: seenText(plays) }));

  if (type === 'tv') drawSeasons(box, d, follow);
}

function drawSeasons(box, d, follow) {
  const seasons = d.seasons.filter(s => s.season_number > 0);
  if (!seasons.length) return;
  const select = el('select', {}, ...seasons.map(s => el('option', { value: s.season_number, textContent: s.name })));
  const list = el('div');
  const all = el('button', { textContent: 'Tout cocher' });
  select.value = box.dataset.show == d.id ? box.dataset.season : seasons[0].season_number;

  async function show() {
    const n = +select.value;
    box.dataset.show = d.id;
    box.dataset.season = n;
    const { episodes } = await tmdb(`/tv/${d.id}/season/${n}`);
    if (+select.value !== n) return;
    const aired = episodes.filter(e => e.air_date && e.air_date <= today());
    const change = fn => { fn(follow()); save(); show(); };

    all.onclick = () => change(i => aired.forEach(e => watch(i, `${n}x${e.episode_number}`, 0)));
    list.replaceChildren(
      ...episodes.map(e => {
        const code = `${n}x${e.episode_number}`;
        const plays = lib['tv:' + d.id]?.watched[code];
        const check = el('input', {
          type: 'checkbox',
          checked: !!plays,
          disabled: !plays && !aired.includes(e),
          onchange: () => {
            if (!check.checked && plays.length > 1 && !confirm('Effacer tous les visionnages ?')) return show();
            change(i => check.checked ? watch(i, code, Date.now()) : delete i.watched[code]);
          }
        });
        const info = [e.air_date && frDate(e.air_date), plays && seenText(plays)].filter(Boolean).join(' · ');
        const line = el('div', { className: 'line' },
          el('label', { className: 'ep' }, check,
            el('div', {}, `${e.episode_number}. ${e.name}`, el('small', { textContent: info }))));
        if (plays) line.append(el('button', {
          textContent: '+1',
          title: 'Revu aujourd\'hui',
          onclick: () => change(i => watch(i, code, Date.now()))
        }));
        return line;
      }));
  }

  select.onchange = show;
  box.append(el('div', { className: 'saisons' }, select, all), list);
  show();
}

$('#detail').onclose = () => go(location.hash.slice(1));

$('#search').onsubmit = async e => {
  e.preventDefault();
  try {
    const { results } = await tmdb('/search/multi', { query: $('#search input').value });
    $('#results').replaceChildren(...results
      .filter(r => r.media_type !== 'person')
      .map(r => card(r.media_type, r.id, r.name || r.title, r.poster_path,
        (r.first_air_date || r.release_date || '').slice(0, 4))));
  } catch (err) {
    status(err.message);
  }
};

// export Trakt : archive ZIP de fichiers JSON au format de leur API
async function importTrakt(file) {
  const zip = await JSZip.loadAsync(file);
  const ids = new Set();
  let skipped = 0;

  // l'historique d'abord : il contient toutes les dates
  const files = Object.values(zip.files)
    .map(f => ({ f, name: f.name.split('/').pop().toLowerCase() }))
    .filter(({ name }) => /^(watched|ratings|watchlist|lists-watchlist|history).*\.json$/.test(name))
    .sort((a, b) => b.name.includes('history') - a.name.includes('history'));

  for (const { f, name } of files) {
    const rows = JSON.parse(await f.async('string'));
    if (!Array.isArray(rows)) continue;

    for (const row of rows) {
      const type = row.movie ? 'movie' : 'tv';
      const media = row.movie || row.show;
      if (!media?.ids?.tmdb) { skipped++; continue; }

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
$('#key').onchange = e => localStorage.setItem('key', e.target.value.trim());

async function go(tab) {
  tab ||= localStorage.getItem('key') ? 'watch' : 'settings';
  history.replaceState(null, '', '#' + tab);
  document.querySelectorAll('section').forEach(s => s.classList.toggle('active', s.id === tab));
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  status('');
  try {
    if (tab === 'watch') { await refresh(); await renderWatch(); }
    if (tab === 'soon') { await refresh(); renderSoon(); }
    if (tab === 'list') renderList();
    if (tab === 'reco') await renderReco();
  } catch (e) {
    status(e.message);
  }
}

$('#filter').onchange = renderList;
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => go(b.dataset.tab));
go(location.hash.slice(1));
