// mangas et scans : suivi des chapitres ; infos prises sur MangaUpdates via la fonction Supabase "mangas"
const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
let mangaFilter = 'À lire';

const mangas = () => Object.values(extra.mangas).filter(m => !m.deleted);
// dernier chapitre connu : MangaUpdates ou ma saisie, le plus grand des deux
const latest = m => Math.max(m.latest || 0, m.manual || 0);
const toRead = m => Math.max(0, Math.floor(latest(m) - m.read));
const STATUSES = ['En pause', 'Abandonné', 'Terminé'];

// compte les chapitres lus par jour pour le bilan ; un grand saut est un rattrapage, pas une lecture
function setRead(m, value) {
  const diff = Math.floor(value) - Math.floor(m.read);
  if (m.read > 0 && Math.abs(diff) <= 30) {
    m.log ||= {};
    m.log[today()] = Math.max(0, (m.log[today()] || 0) + diff);
  }
  m.read = value;
}
const coverUrl = m => m.cover?.startsWith('https://') ? m.cover : '';

function touch(m) {
  m.updated = Date.now();
  save();
}

async function callProxy(body) {
  if (!db || !user) throw new Error('Connecte-toi dans Réglages pour chercher un manga.');
  const { data, error } = await db.functions.invoke('mangas', { body });
  if (error) throw new Error(await proxyProblem(error));
  return data;
}

// la cause réelle, pour savoir quoi corriger
async function proxyProblem(error) {
  const res = error.context;
  if (!res?.status) return 'Aucune réponse de la fonction « mangas » : vérifie son nom exact et qu\'elle est déployée.';
  const body = await res.json().catch(() => ({}));
  if (res.status === 404) return 'Fonction « mangas » introuvable : vérifie son nom exact dans Supabase.';
  if (res.status === 401) return body.erreur ? 'Session expirée : déconnecte-toi puis reconnecte-toi dans Réglages.'
    : 'Accès refusé : désactive « Verify JWT » sur la fonction « mangas ».';
  return `Erreur ${res.status} : ${body.detail || body.erreur || body.message || 'voir les logs de la fonction « mangas »'}`;
}

// l'image en grand ; la miniature si elle n'existe pas, puis le titre
function coverImg(m, fallback) {
  const small = coverUrl(m);
  const img = el('img', { alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' });
  img.onerror = () => {
    if (img.src !== small) img.src = small;
    else if (fallback) img.replaceWith(fallback);
  };
  img.src = small.replace('/image/thumb/', '/image/');
  return img;
}

function cover(m) {
  const frame = el('div', { className: 'poster' });
  const name = el('span', { className: 'sans-image', textContent: m.title });
  // image refusée : on affiche le titre
  if (coverUrl(m)) frame.append(coverImg(m, name));
  else frame.append(name);
  return frame;
}

const progressText = m => (m.status ? m.status + ' · ' : '') + (!latest(m) ? `Chapitre ${m.read} · total inconnu`
  : toRead(m) ? `${m.read} / ${latest(m)} · ${toRead(m)} à lire` : `À jour · chapitre ${m.read}`);

function mangaCard(m) {
  const frame = cover(m);
  const plus = button('+', () => {
    setRead(m, Math.floor(m.read) + 1);
    touch(m);
    renderMangas();
    toast(`${m.title} · chapitre ${m.read} lu`, () => { setRead(m, m.read - 1); touch(m); renderMangas(); });
  }, 'plus');
  plus.ariaLabel = 'Chapitre suivant lu';
  if (m.status !== 'Abandonné' && m.status !== 'Terminé' && (!latest(m) || toRead(m))) frame.append(plus);
  if (latest(m)) {
    const bar = el('i');
    bar.style.width = Math.min(100, m.read / latest(m) * 100) + '%';
    frame.append(el('div', { className: 'barre' }, bar));
  }
  return el('div', { className: 'card', onclick: () => openManga(m.id) },
    frame, el('b', { textContent: m.title }), el('small', { textContent: progressText(m) }));
}

function renderMangas() {
  const views = { 'À lire': m => !m.status && toRead(m) > 0, 'À jour': m => !m.status && latest(m) && !toRead(m),
    'En pause': m => m.status === 'En pause', 'Abandonnés': m => m.status === 'Abandonné', 'Terminés': m => m.status === 'Terminé', 'Tous': () => true };
  chips($('#manga-filters'), Object.keys(views), mangaFilter, n => { mangaFilter = n; renderMangas(); });
  const found = mangas().filter(views[mangaFilter]).sort((a, b) => a.title.localeCompare(b.title));
  $('#manga-list').replaceChildren(...found.map(mangaCard));
  $('#manga-empty').hidden = !!found.length;
}

// une fois par demi-journée, les derniers chapitres
async function refreshMangas() {
  const old = mangas().filter(m => m.source === 'mu' && Date.now() - (m.checked || 0) > 12 * 3600e3).slice(0, 20);
  if (!old.length || !user || !navigator.onLine) return;
  const { chapters } = await callProxy({ ids: old.map(m => m.id) });
  for (const m of old) {
    const c = chapters[m.id];
    if (c) Object.assign(m, { latest: c.number, date: c.date, group: c.group, finished: c.finished });
    m.checked = Date.now();
  }
  save();
}

async function showMangas() {
  renderCatalogue();
  try {
    await refreshMangas();
    renderMangas();
  } catch (e) {
    status(e.message);
  }
}

function addManga(info) {
  const old = extra.mangas[info.id];
  const m = extra.mangas[info.id] = old && !old.deleted ? old : { read: 0, manual: 0, latest: 0, weekday: null, ...info };
  touch(m);
  $('#manga-results').replaceChildren();
  $('#manga-search input').value = '';
  mangaFilter = 'Tous';
  catalogue.shelf = 'Ma lecture';
  renderCatalogue();
  openManga(m.id);
  // la fiche se complète quand MangaDex a répondu
  refreshMangas().catch(() => {}).then(() => {
    renderMangas();
    if ($('#detail').open && $('#detail h3')?.textContent === m.title) openManga(m.id);
  });
}

async function searchMangas(query) {
  const box = $('#manga-results');
  box.replaceChildren(el('p', { textContent: 'Je cherche…' }));
  try {
    const { results } = await callProxy({ search: query });
    box.replaceChildren(...results.map(r => el('div', { className: 'sortie', onclick: () => addManga({
      id: r.id, source: 'mu', title: r.title, cover: r.cover }) },
      coverUrl(r) ? coverImg(r) : el('span', { className: 'mini' }),
      el('div', {}, el('b', { textContent: r.title }),
        el('small', { textContent: [r.type, r.year].filter(Boolean).join(' · ') })))));
    if (!results.length) box.append(el('p', { textContent: 'Rien trouvé : ajoute-le à la main.' }));
  } catch (e) {
    box.replaceChildren(el('p', { textContent: e.message }));
  }
}

function mangaNote(m) {
  const field = el('textarea', { placeholder: 'Ma note perso', value: m.note || '', rows: 2, maxLength: 1000,
    oninput: () => { m.note = field.value; m.updated = Date.now(); saveSoon(); } });
  return el('div', { className: 'note' }, field);
}

function openManga(id) {
  const m = extra.mangas[id], box = $('#detail');
  const number = (label, value, set) => {
    const input = el('input', { type: 'number', min: 0, step: 'any', inputMode: 'decimal', value: value || '' });
    input.onchange = () => { set(Math.max(0, Number(input.value) || 0)); touch(m); openManga(id); };
    return el('label', {}, label, input);
  };
  const select = el('select', {}, el('option', { value: '', textContent: 'Pas de jour fixe' }),
    ...WEEKDAYS.map((name, n) => el('option', { value: n, textContent: 'Chaque ' + name })));
  select.value = m.weekday ?? '';
  select.onchange = () => { m.weekday = select.value === '' ? null : Number(select.value); touch(m); };

  box.replaceChildren(
    button('✕', () => box.close(), 'fermer'),
    el('div', { className: 'personne' }, cover(m), el('h3', { textContent: m.title })),
    el('p', { className: 'reste', textContent: progressText(m) }),
    stars(m.rating, value => { m.rating = value; touch(m); openManga(id); }),
    el('div', { className: 'options' }, ...STATUSES.map(s => button(s, () => {
      m.status = m.status === s ? '' : s;
      touch(m);
      openManga(id);
    }, m.status === s ? 'option actif' : 'option'))),
    mangaNote(m),
    number('Dernier chapitre lu', m.read, v => setRead(m, v)),
    number(m.latest ? `Dernier chapitre sorti (MangaUpdates : ${m.latest})` : 'Dernier chapitre sorti', latest(m), v => { m.manual = v; if (v < m.latest) m.latest = v; }),
    el('label', {}, 'Jour de sortie (pour le calendrier)', select),
    ...(m.group ? [el('p', { textContent: 'Dernière sortie par ' + m.group })] : []),
    button('Retirer ce manga', async () => {
      if (!await ask(`Retirer « ${m.title} » ?`, 'Retirer', 'Garder')) return;
      m.deleted = true;
      touch(m);
      box.close();
    }, 'lien'));
  if (!box.open) box.showModal();
}

// pour le calendrier : chapitres sortis (MangaUpdates) et attendus (jour de sortie choisi)
function mangaWeek(days) {
  const out = [];
  for (const m of mangas().filter(m => m.status !== 'Abandonné' && m.status !== 'En pause')) {
    const real = m.date && days.includes(m.date);
    if (real) out.push({ manga: m, date: m.date, label: `Chapitre ${m.latest} sorti` });
    if (m.weekday === null || m.weekday === undefined || m.finished || m.status) continue;
    const date = days[m.weekday];
    if (date >= today() && !(real && m.date === date)) out.push({ manga: m, date, label: 'Chapitre attendu' });
  }
  return out;
}

$('#manga-search').onsubmit = e => {
  e.preventDefault();
  const query = $('#manga-search input').value.trim();
  if (query) searchMangas(query);
};
$('#manga-manual').onclick = () => {
  const title = $('#manga-search input').value.trim();
  if (!title) return toast('Écris d\'abord le titre dans la recherche.');
  addManga({ id: crypto.randomUUID(), source: 'perso', title, cover: '' });
};

// ---------- catalogue : tous les mangas, terminés compris ----------
const SHELVES = { 'Du moment': 'month1_pos', 'Les plus populaires': 'list_reading', 'Mieux notés': 'rating' };
const GENRES = {
  'Tous les genres': '', Action: 'Action', Aventure: 'Adventure', Comédie: 'Comedy', Drame: 'Drama', Fantasy: 'Fantasy',
  Horreur: 'Horror', Mystère: 'Mystery', Romance: 'Romance', 'Science-fiction': 'Sci-fi', 'Tranche de vie': 'Slice of Life', Sport: 'Sports'
};
// les « scans » coréens (webtoons) et chinois ont leur propre type
const TYPES = { Tout: '', Manga: 'Manga', 'Manhwa / webtoon': 'Manhwa', Manhua: 'Manhua' };
const catalogue = { shelf: 'Ma lecture', cat: 'Du moment', genre: 'Tous les genres', type: 'Tout', page: 1, items: [], loaded: '' };

function catalogueCard(r) {
  const mine_ = extra.mangas[r.id] && !extra.mangas[r.id].deleted;
  const frame = cover(r);
  if (mine_) frame.append(el('span', { className: 'badge', textContent: '✓ Suivi' }));
  return el('div', {
    className: 'card', onclick: async () => {
      if (mine_) return openManga(r.id);
      if (await ask(`Suivre « ${r.title} » ?`, '+ Suivre', 'Non')) addManga({ id: r.id, source: 'mu', title: r.title, cover: r.cover });
    }
  }, frame, el('b', { textContent: r.title }), el('small', { textContent: [r.type, r.year].filter(Boolean).join(' · ') }));
}

async function renderCatalogue(more) {
  chips($('#manga-shelves'), ['Ma lecture', 'Catalogue'], catalogue.shelf, n => { catalogue.shelf = n; renderCatalogue(); });
  $('#manga-mine').hidden = catalogue.shelf !== 'Ma lecture';
  $('#manga-catalogue').hidden = catalogue.shelf !== 'Catalogue';
  if (catalogue.shelf !== 'Catalogue') return renderMangas();

  for (const [id, names, field] of [['#manga-cats', SHELVES, 'cat'], ['#manga-genres', GENRES, 'genre'], ['#manga-types', TYPES, 'type']]) {
    const select = $(id);
    select.replaceChildren(...Object.keys(names).map(n => el('option', { value: n, textContent: field === 'type' && n === 'Tout' ? 'Tous les types' : n })));
    select.value = catalogue[field];
    select.onchange = () => { catalogue[field] = select.value; catalogue.page = 1; catalogue.loaded = ''; renderCatalogue(); };
  }
  const key = () => [catalogue.type, catalogue.cat, catalogue.genre, catalogue.page].join('|');
  const wanted = key();
  if (catalogue.loaded !== wanted) {
    if (!more) $('#manga-grid').replaceChildren(el('p', { textContent: 'Chargement…' }));
    $('#manga-more').hidden = true;
    try {
      const { results } = await callProxy({ browse: { orderby: SHELVES[catalogue.cat], genre: GENRES[catalogue.genre], type: TYPES[catalogue.type] }, page: catalogue.page });
      if (wanted !== key()) return;
      catalogue.items = more ? catalogue.items.concat(results) : results;
      catalogue.loaded = wanted;
    } catch (e) {
      return $('#manga-grid').replaceChildren(el('p', { textContent: e.message }));
    }
  }
  $('#manga-grid').replaceChildren(...catalogue.items.map(catalogueCard));
  $('#manga-more').hidden = !catalogue.items.length;
}

$('#manga-more').onclick = () => { catalogue.page++; renderCatalogue(true); };
