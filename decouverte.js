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

// ---------- accueil à ma façon ----------
const ROWS = ['À continuer', 'À rattraper avant la suite', 'Bientôt', 'À reprendre ?', 'Pas encore commencées', 'Films à voir',
  'Finir tes sagas', 'Tendances de la semaine', 'Nouveautés sur tes plateformes'];
const rowName = title => title.startsWith('Nouveautés') ? 'Nouveautés sur tes plateformes' : title;
const rowOrder = () => {
  const saved = (extra.home?.order || []).filter(n => ROWS.includes(n));
  return [...saved, ...ROWS.filter(n => !saved.includes(n))];
};

function arrangeHome() {
  const order = rowOrder(), hidden = extra.home?.hidden || [];
  const key = node => rowName(node.querySelector('h2').textContent);
  const nodes = [...$('#rails').children].sort((a, b) => order.indexOf(key(a)) - order.indexOf(key(b)));
  for (const node of nodes) node.hidden = hidden.includes(key(node));
  // on ne déplace que si l'ordre change, pour garder le défilement des rangées
  if (nodes.some((node, n) => $('#rails').children[n] !== node)) $('#rails').append(...nodes);
}

function drawRowSettings() {
  const box = $('#rows');
  const order = rowOrder(), hidden = extra.home?.hidden || [];
  const set = (newOrder, newHidden) => {
    const scroll = box.scrollTop;
    extra.home = { order: newOrder, hidden: newHidden, updated: Date.now() };
    save();
    arrangeHome();
    drawRowSettings();
    box.scrollTop = scroll;
  };
  const move = (n, way) => () => {
    const next = [...order];
    [next[n], next[n + way]] = [next[n + way], next[n]];
    set(next, hidden);
  };
  // les premières affiches de la rangée, pour la reconnaître d'un coup d'œil
  const preview = name => {
    const row = [...$('#rails').children].find(node => rowName(node.querySelector('h2').textContent) === name);
    const images = row ? [...row.querySelectorAll('.card .poster img')].slice(0, 6) : [];
    return el('div', { className: 'apercu' }, ...(images.length ? images.map(i => el('img', { src: i.src, alt: '' }))
      : [el('small', { textContent: 'Rien à afficher pour le moment' })]));
  };
  // glisser la poignée : les autres blocs se rangent autour de celui qu'on tient
  const drag = (handle, block) => {
    handle.onpointerdown = e => { handle.setPointerCapture(e.pointerId); block.classList.add('tenue'); };
    handle.onpointermove = e => {
      if (!block.classList.contains('tenue')) return;
      const area = box.getBoundingClientRect();
      if (e.clientY < area.top + 60) box.scrollTop -= 12;
      if (e.clientY > area.bottom - 60) box.scrollTop += 12;
      for (const other of box.querySelectorAll('.rangee')) {
        if (other === block) continue;
        const r = other.getBoundingClientRect(), middle = r.top + r.height / 2;
        const before = block.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING;
        if (before && e.clientY < middle) { for (let n = other; n !== block;) { const next = n.nextElementSibling; block.after(n); n = next; } break; }
        if (!before && e.clientY > middle) block.before(other);
      }
    };
    handle.onpointerup = handle.onpointercancel = () => {
      if (!block.classList.contains('tenue')) return;
      block.classList.remove('tenue');
      set([...box.querySelectorAll('.rangee')].map(n => n.dataset.name), hidden);
    };
  };
  box.replaceChildren(el('p', { textContent: 'Mon accueil' }), el('small', { textContent: 'Fais glisser ≡ pour changer l\'ordre.' }),
    ...order.map((name, n) => {
      const off = hidden.includes(name);
      const up = button('↑', move(n, -1), 'icone'), down = button('↓', move(n, 1), 'icone');
      up.disabled = n === 0;
      down.disabled = n === order.length - 1;
      up.ariaLabel = `Monter ${name}`;
      down.ariaLabel = `Descendre ${name}`;
      const toggle = button('', () => set(order, off ? hidden.filter(h => h !== name) : [...hidden, name]), off ? 'interrupteur' : 'interrupteur oui');
      toggle.ariaLabel = `Afficher ${name}`;
      toggle.ariaPressed = String(!off);
      const handle = el('span', { className: 'poignee', textContent: '≡' });
      const block = el('div', { className: off ? 'rangee masquee' : 'rangee' },
        el('div', { className: 'rangee-tete' }, handle, el('b', { textContent: name }), up, down, toggle), preview(name));
      block.dataset.name = name;
      drag(handle, block);
      return block;
    }), button('Terminé', () => box.close(), 'primaire'));
}
$('#arrange').onclick = () => { drawRowSettings(); $('#rows').showModal(); };
$('#rows').onclick = e => { if (e.target === $('#rows')) $('#rows').close(); };

// ---------- finir les sagas commencées ----------
async function sagaRows() {
  const seen = r => Boolean(lib['movie:' + r.id]?.watched.film);
  const ids = [...new Set(Object.values(lib).filter(i => i.type === 'movie' && i.collection && i.watched.film).map(i => i.collection))];
  const found = [];
  await each(ids, async id => {
    const data = await cached('/collection/' + id, {}, 7 * 864e5).catch(() => null);
    const released = (data?.parts || []).filter(r => r.release_date && r.release_date <= today())
      .sort((a, b) => a.release_date.localeCompare(b.release_date));
    const missing = released.filter(r => !seen(r) && !extra.hidden['movie:' + r.id]);
    if (!missing.length) return;
    const done_ = released.filter(seen).length;
    found.push({ ratio: done_ / released.length, name: data.name,
      node: card('movie', missing[0].id, missing[0].title, missing[0].poster_path, `${data.name.replace(/ *[-(]? *(Saga|Collection)\)?$/i, '')} · ${done_}/${released.length} vus`) });
  });
  // les sagas les plus avancées d'abord
  found.sort((a, b) => b.ratio - a.ratio || a.name.localeCompare(b.name));
  return found.length ? [['Finir tes sagas', found.map(f => f.node)]] : [];
}

// dans Explorer, au-dessus des tendances et de « Pour toi »
async function renderBecause() {
  const box = $('#because');
  box.hidden = Boolean(view.query) || !['Tendances', 'Pour toi'].includes(view.pick);
  if (box.hidden || !localStorage.getItem('key')) return;
  if (!becauseCache || Date.now() - becauseCache.at > 3600e3)
    becauseCache = { at: Date.now(), rows: becauseRows() };
  const rows = await becauseCache.rows.catch(() => { becauseCache = null; return []; });
  box.replaceChildren(...rows.map(([title, cards]) => rail(title, cards.filter(c => !lib[c.dataset.k]))));
}

let homeTurn = 0;
async function discoveryRows() {
  if (!localStorage.getItem('key') || !navigator.onLine) return;
  const turn = ++homeTurn;
  const [sagas, rows] = await Promise.all([sagaRows(), platformRows().catch(() => [])]);
  if (turn !== homeTurn) return;
  $('#rails').querySelectorAll('.decouverte').forEach(n => n.remove());
  const trend = [...$('#rails').children].find(n => n.querySelector('h2')?.textContent === 'Tendances de la semaine');
  for (const [title, cards] of sagas) {
    const node = rail(title, cards);
    node.classList.add('decouverte');
    $('#rails').insertBefore(node, trend || null);
  }
  for (const [title, cards] of rows) {
    // les cartes sont recopiées : un titre ajouté entre-temps disparaît au prochain tour
    const node = rail(title, cards.filter(c => !lib[c.dataset.k]));
    node.classList.add('decouverte');
    $('#rails').append(node);
  }
  arrangeHome();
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
$('#lib-filter').append(...Object.keys(FILTERS).map(name => el('option', { value: name, textContent: name === 'Tout' ? 'Tous les titres' : name })));
$('#lib-filter').onchange = () => { filter = $('#lib-filter').value; renderLibrary(); };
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
