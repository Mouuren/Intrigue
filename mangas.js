// mangas et scans : suivi des chapitres ; infos prises sur MangaDex via la fonction Supabase "mangas"
const PROXY = 'https://ioqsilclgezhabnxehkv.supabase.co/functions/v1/mangas';
const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
let mangaFilter = 'À lire';

const mangas = () => Object.values(extra.mangas).filter(m => !m.deleted);
// dernier chapitre connu : MangaDex ou ma saisie, le plus grand des deux
const latest = m => Math.max(m.latest || 0, m.manual || 0);
const toRead = m => Math.max(0, Math.floor(latest(m) - m.read));
const coverUrl = m => m.cover ? `${PROXY}?cover=${m.id}/${encodeURIComponent(m.cover)}.256.jpg` : '';

function touch(m) {
  m.updated = Date.now();
  save();
}

async function callProxy(body) {
  if (!db || !user) throw new Error('Connecte-toi dans Réglages pour chercher sur MangaDex.');
  const { data, error } = await db.functions.invoke('mangas', { body });
  if (error) throw new Error('MangaDex indisponible (la fonction « mangas » est-elle déployée ?).');
  return data;
}

function cover(m) {
  const frame = el('div', { className: 'poster' });
  if (m.cover) frame.append(el('img', { src: coverUrl(m), alt: '', loading: 'lazy' }));
  else frame.append(el('span', { className: 'sans-image', textContent: m.title }));
  return frame;
}

const progressText = m => !latest(m) ? `Chapitre ${m.read} · total inconnu`
  : toRead(m) ? `${m.read} / ${latest(m)} · ${toRead(m)} à lire` : `À jour · chapitre ${m.read}`;

function mangaCard(m) {
  const frame = cover(m);
  const plus = button('+', () => {
    m.read = Math.floor(m.read) + 1;
    touch(m);
    renderMangas();
    toast(`${m.title} · chapitre ${m.read} lu`, () => { m.read--; touch(m); renderMangas(); });
  }, 'plus');
  plus.ariaLabel = 'Chapitre suivant lu';
  if (!latest(m) || toRead(m)) frame.append(plus);
  if (latest(m)) {
    const bar = el('i');
    bar.style.width = Math.min(100, m.read / latest(m) * 100) + '%';
    frame.append(el('div', { className: 'barre' }, bar));
  }
  return el('div', { className: 'card', onclick: () => openManga(m.id) },
    frame, el('b', { textContent: m.title }), el('small', { textContent: progressText(m) }));
}

function renderMangas() {
  const views = { 'À lire': m => !latest(m) || toRead(m), 'À jour': m => latest(m) && !toRead(m), 'Tous': () => true };
  chips($('#manga-filters'), Object.keys(views), mangaFilter, n => { mangaFilter = n; renderMangas(); });
  const found = mangas().filter(views[mangaFilter]).sort((a, b) => a.title.localeCompare(b.title));
  $('#manga-list').replaceChildren(...found.map(mangaCard));
  $('#manga-empty').hidden = !!found.length;
}

// une fois par demi-journée, les derniers chapitres
async function refreshMangas() {
  const old = mangas().filter(m => m.source === 'mdx' && Date.now() - (m.checked || 0) > 12 * 3600e3).slice(0, 20);
  if (!old.length || !user || !navigator.onLine) return;
  const { chapters } = await callProxy({ ids: old.map(m => m.id) });
  for (const m of old) {
    const c = chapters[m.id];
    if (c) Object.assign(m, { latest: c.number, date: c.date, group: c.group });
    m.checked = Date.now();
  }
  touchAll(old);
}

function touchAll(list) {
  for (const m of list) m.updated = Date.now();
  save();
}

async function showMangas() {
  renderMangas();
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
  renderMangas();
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
      id: r.id, source: 'mdx', title: r.title, cover: r.cover, finished: r.status === 'completed', latest: r.lastChapter || 0 }) },
      r.cover ? el('img', { src: coverUrl(r), alt: '' }) : el('span', { className: 'mini' }),
      el('div', {}, el('b', { textContent: r.title }),
        el('small', { textContent: [r.year, r.status === 'completed' ? 'terminé' : 'en cours'].filter(Boolean).join(' · ') })))));
    if (!results.length) box.append(el('p', { textContent: 'Rien trouvé : ajoute-le à la main.' }));
  } catch (e) {
    box.replaceChildren(el('p', { textContent: e.message }));
  }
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
    number('Dernier chapitre lu', m.read, v => m.read = v),
    number(m.latest ? `Dernier chapitre sorti (MangaDex : ${m.latest})` : 'Dernier chapitre sorti', latest(m), v => { m.manual = v; if (v < m.latest) m.latest = v; }),
    el('label', {}, 'Jour de sortie (pour le calendrier)', select),
    ...(m.group ? [el('p', { textContent: 'Dernier chapitre traduit par ' + m.group })] : []),
    button('Retirer ce manga', async () => {
      if (!await ask(`Retirer « ${m.title} » ?`, 'Retirer', 'Garder')) return;
      m.deleted = true;
      touch(m);
      box.close();
    }, 'lien'));
  if (!box.open) box.showModal();
}

// pour le calendrier : chapitres sortis (MangaDex) et attendus (jour de sortie choisi)
function mangaWeek(days) {
  const out = [];
  for (const m of mangas()) {
    const real = m.date && days.includes(m.date);
    if (real) out.push({ manga: m, date: m.date, label: `Chapitre ${m.latest} sorti` });
    if (m.weekday === null || m.weekday === undefined || m.finished) continue;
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
