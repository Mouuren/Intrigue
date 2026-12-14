// casting, notes perso, menu rapide (appui long) et bilan de l'année

// ---------- casting ----------
const face = p => p.profile_path
  ? el('img', { src: IMG + 'w185' + p.profile_path, alt: '', loading: 'lazy' })
  : el('span', { className: 'sans-image', textContent: p.name });

function castRow(type, d) {
  const cast = (d.aggregate_credits?.cast || d.credits?.cast || []).slice(0, 15);
  if (!cast.length) return '';
  return el('div', { className: 'casting' }, el('h3', { textContent: 'Casting' }),
    el('div', { className: 'rail' }, ...cast.map(p => el('div', { className: 'acteur', onclick: () => showPerson(p.id, type, d) },
      el('div', { className: 'poster' }, face(p)), el('b', { textContent: p.name }),
      el('small', { textContent: p.roles?.[0]?.character || p.character || '' })))));
}

async function showPerson(id, type, from) {
  try {
    const p = await tmdb('/person/' + id, { append_to_response: 'combined_credits' });
    // sans les émissions (actualité, plateaux), chaque titre une seule fois
    const titles = [...new Map(p.combined_credits.cast
      .filter(c => !c.genre_ids?.some(g => g === 10763 || g === 10767))
      .map(c => [c.media_type + ':' + c.id, c])).values()].sort((a, b) => b.popularity - a.popularity);
    const seenIt = c => Object.keys(lib[c.media_type + ':' + c.id]?.watched || {}).length;
    const block = (title, list) => list.length
      ? [el('h3', { textContent: title }), el('div', { className: 'grid' }, ...list.map(c => fromTmdb(c)))] : [];
    const box = $('#detail');
    box.replaceChildren(
      button('✕', () => box.close(), 'fermer'),
      button('‹ Retour à la fiche', () => { drawDetail(type, from); box.scrollTop = 0; }, 'lien'),
      el('div', { className: 'personne' }, el('div', { className: 'poster' }, face(p)), el('h3', { textContent: p.name })),
      ...block('Tu l\'as vu dans', titles.filter(seenIt)),
      ...block('Ses autres titres', titles.filter(c => !seenIt(c)).slice(0, 18)));
    box.scrollTop = 0;
  } catch (e) {
    toast('Fiche de l\'acteur indisponible.');
  }
}

// ---------- notes perso ----------
let noteTimer;
const saveSoon = () => { clearTimeout(noteTimer); noteTimer = setTimeout(save, 600); };

function noteField(item, follow) {
  const field = el('textarea', { placeholder: 'Ma note perso', value: item?.note || '', rows: 2, maxLength: 1000,
    oninput: () => { follow().note = field.value; saveSoon(); } });
  return el('div', { className: 'note' }, field);
}

function editEpisodeNote(follow, code, label, after) {
  const box = $('#ask');
  const field = el('textarea', { rows: 4, maxLength: 1000, value: lib[follow.key]?.notes?.[code] || '' });
  box.replaceChildren(el('p', { textContent: label }), field, button('Enregistrer', () => {
    const i = follow();
    i.notes = { ...i.notes };
    if (field.value.trim()) i.notes[code] = field.value.trim();
    else delete i.notes[code];
    save();
    box.close();
    after();
  }, 'primaire'), button('Annuler', () => box.close()));
  box.onclose = null;
  box.showModal();
}

// ---------- menu rapide : appui long sur une affiche, clic droit sur PC ----------
async function quickMenu(k) {
  const [type, id] = k.split(':');
  const item = lib[k];
  let d;
  try {
    d = item ? { id: item.id, name: item.title, poster_path: item.poster } : await tmdb(`/${type}/${id}`);
  } catch (e) {
    return toast('Indisponible pour le moment.');
  }
  const box = $('#ask');
  const act = (label, run, className) => button(label, async () => { box.close(); await run(); }, className);
  const done_ = () => { save(); refreshView(); };
  const follow = async () => {
    const i = entry(type, d.id, d.name || d.title);
    fill(i, item ? await tmdb(`/${type}/${id}`) : d);
    return i;
  };
  const status_ = value => () => { item.status = item.status === value ? undefined : value; done_(); };

  box.replaceChildren(...[
    el('p', { textContent: d.name || d.title }),
    !item && act('+ Suivre', async () => { await follow(); done_(); toast('Ajouté à ta liste'); }, 'primaire'),
    type === 'movie' && act('✓ Marquer comme vu', async () => { await mark(item || await follow(), 'film'); refreshView(); }),
    item && type === 'tv' && act(item.status === 'En pause' ? '▶ Reprendre' : '⏸ Mettre en pause', status_('En pause')),
    item && type === 'tv' && act(item.status === 'Abandonnée' ? '▶ Je m\'y remets' : '✕ Abandonner', status_('Abandonnée')),
    act('☰ Ajouter à une liste', () => pickLists(type, d)),
    typeof duo !== 'undefined' && duo && act('👥 Proposer à deux', () => duoAdd(type, d)),
    item && act('🗑 Retirer de ma liste', async () => {
      if (!await ask('Retirer ce titre et son historique ?', 'Retirer', 'Garder')) return;
      delete lib[k];
      done_();
    }),
    button('Fermer', () => box.close())
  ].filter(Boolean));
  box.onclose = null;
  box.showModal();
}

let press, pressed = false;
const release = () => clearTimeout(press);
document.addEventListener('pointerdown', e => {
  pressed = false;
  const target = e.target.closest('.card[data-k]');
  if (!target || e.target.closest('button') || e.button) return;
  const { clientX: x, clientY: y } = e;
  press = setTimeout(() => { pressed = true; quickMenu(target.dataset.k); }, 500);
  target.onpointermove = m => Math.hypot(m.clientX - x, m.clientY - y) > 10 && release();
});
for (const type of ['pointerup', 'pointercancel', 'scroll']) document.addEventListener(type, release, true);
// le relâchement ne doit pas ouvrir la fiche
document.addEventListener('click', e => { if (pressed) { e.stopPropagation(); e.preventDefault(); pressed = false; } }, true);
document.addEventListener('contextmenu', e => {
  const target = e.target.closest('.card[data-k]');
  if (!target) return;
  e.preventDefault();
  release();
  if (!$('#ask').open) quickMenu(target.dataset.k);
});

// ---------- bilan de l'année ----------
// en janvier, on regarde l'année qui vient de finir
const recapYear = () => new Date().getFullYear() - (new Date().getMonth() === 0 ? 1 : 0);

function yearStats(year) {
  const months = Array(12).fill(0), shows = {}, genres = {}, days = new Set();
  let episodes = 0, films = 0, minutes = 0;
  const loved = [];
  for (const i of Object.values(lib)) {
    let count = 0;
    for (const plays of Object.values(i.watched))
      for (const t of plays) {
        const date = new Date(t);
        if (!t || date.getFullYear() !== year) continue;
        count++;
        months[date.getMonth()]++;
        days.add(day(t));
        minutes += i.runtime || (i.type === 'tv' ? 40 : 110);
      }
    if (!count) continue;
    if (i.type === 'tv') { episodes += count; shows[i.title] = count; }
    else films += count;
    for (const g of i.genres || []) genres[g] = (genres[g] || 0) + count;
    if (i.rating >= 8) loved.push(i);
  }
  let best = 0, run = 0, previous = 0;
  for (const d of [...days].sort()) {
    const t = Date.parse(d);
    run = t - previous === 864e5 ? run + 1 : 1;
    previous = t;
    best = Math.max(best, run);
  }
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);
  return { episodes, films, minutes, months, shows: top(shows, 5), genres: top(genres, 3), best, loved: loved.slice(0, 20) };
}

async function renderBilan() {
  const year = recapYear(), s = yearStats(year), box = $('#bilan-body');
  $('#bilan h2').textContent = 'Mon année ' + year;
  const read = Object.values(extra.mangas).filter(m => !m.deleted).map(m => ({ m, n: Object.entries(m.log || {})
    .filter(([date]) => date.startsWith(year + '-')).reduce((sum, [, n]) => sum + n, 0) }));
  const chapters = read.reduce((sum, r) => sum + r.n, 0);
  const topMangas = read.filter(r => r.n).sort((a, b) => b.n - a.n).slice(0, 5);
  const lovedMangas = read.filter(r => r.m.rating >= 8).map(r => r.m);
  if (!s.episodes && !s.films && !chapters) return box.replaceChildren(el('p', { className: 'vide', textContent: 'Rien de daté cette année pour le moment.' }));

  const names = {};
  for (const type of ['tv', 'movie'])
    for (const g of (await tmdb(`/genre/${type}/list`).catch(() => null))?.genres || []) names[g.id] = g.name;

  const tile = (value, label) => el('div', { className: 'tuile' }, el('strong', { textContent: value }), el('small', { textContent: label }));
  const max = Math.max(...s.months);
  const genres = s.genres.map(([id]) => names[id]).filter(Boolean);
  box.replaceChildren(
    el('div', { className: 'tuiles' },
      tile(Math.round(s.minutes / 60) + ' h', 'devant l\'écran'), tile(s.episodes, 'épisodes'),
      tile(s.films, 'films'), tile(s.best + ' j', 'meilleure série de jours'), tile(chapters, 'chapitres de manga')),
    el('h3', { textContent: 'Mois par mois' }),
    el('div', { className: 'mois' }, ...s.months.map((n, m) => {
      const bar = el('i');
      bar.style.height = (max ? n / max * 100 : 0) + '%';
      return el('div', { title: n + ' visionnages' }, el('span', {}, bar), el('small', { textContent: 'JFMAMJJASOND'[m] }));
    })),
    ...(s.shows.length ? [el('h3', { textContent: 'Tes séries de l\'année' }),
      el('ol', {}, ...s.shows.map(([name, n]) => el('li', { textContent: `${name} · ${n} épisode${n > 1 ? 's' : ''}` })))] : []),
    ...(topMangas.length ? [el('h3', { textContent: 'Tes mangas de l\'année' }),
      el('ol', {}, ...topMangas.map(({ m, n }) => el('li', { textContent: `${m.title} · ${n} chapitre${n > 1 ? 's' : ''}` })))] : []),
    ...(lovedMangas.length ? [rail('Tes mangas préférés', lovedMangas.map(mangaCard))] : []),
    ...(genres.length ? [el('h3', { textContent: 'Tes genres' }), el('p', { textContent: genres.join(' · ') })] : []),
    ...(s.loved.length ? [rail('Tes coups de cœur', s.loved.map(i => mine(i, '★'.repeat(Math.round(i.rating / 2)))))] : []));
}

$('#go-bilan').hidden = ![11, 0].includes(new Date().getMonth());
$('#go-bilan').textContent = `📊 Mon bilan ${recapYear()}`;

// sur PC, « Je regarde quoi ce soir ? » se ferme en cliquant à côté, ou avec Échap
const leaveTonight = () => { if (location.hash === '#tonight') { go('home'); scrollTo(0, 0); } };
document.addEventListener('mousedown', e => {
  if (innerWidth >= 700 && [document.documentElement, document.body, $('main')].includes(e.target)) leaveTonight();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#ask').open && !$('#detail').open) leaveTonight(); });
