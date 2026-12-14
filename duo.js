// à regarder à deux : un lien secret suffit, sans compte pour la personne invitée (voir duo.sql)
let duo = null;

// le code suit le # du lien : il n'est jamais envoyé au serveur du site
const linked = location.hash.match(/^#duo=([0-9a-f-]{36})$/i);
if (linked) localStorage.setItem('duo', linked[1]);
const guest = () => Boolean(localStorage.getItem('duo')) && !localStorage.getItem('key');
// une personne invitée, sans clé TMDB, ne voit que la liste à deux
if (linked || guest()) {
  shelf = 'À deux';
  history.replaceState(null, '', '#library');
  document.body.classList.toggle('invite', guest());
}

async function loadDuo() {
  let token = localStorage.getItem('duo');
  if (!token && db && user) {
    const { data, error } = await db.rpc('intrigue_duo_lien');
    if (error) throw error;
    token = data;
  }
  duo = token ? { token } : null;
}

const duoCall = (action = '', t = {}, yes = true, cards = null) => db.rpc('intrigue_duo_liste',
  { p_token: duo.token, p_action: action, p_type: t.type ?? null, p_ref: t.ref ?? null, p_oui: yes,
    p_titre: t.title ?? null, p_affiche: t.poster ?? null, p_cartes: cards });

async function duoAdd(type, d) {
  const { error } = await duoCall('ajouter', { type, ref: d.id, title: d.name || d.title, poster: d.poster_path });
  toast(error ? 'Ajout impossible.' : 'Ajouté à la liste à deux');
}

async function duoWrite(action, t, yes) {
  const { error } = await duoCall(action, t, yes);
  if (error) status('Modification impossible : ' + error.message);
  renderDuo();
}

const deck = { type: 'movie', open: false, themesOpen: false };
const themeNames = () => CATEGORIES.map(c => c[0]);

// les thèmes aimés par les deux comptent double, les autres sont partagés à parts égales
function themePlan(a, b) {
  const usable = name => CATEGORIES.find(c => c[0] === name)?.[deck.type === 'tv' ? 1 : 2];
  const mineA = a.filter(usable), mineB = b.filter(usable);
  const common = mineA.filter(n => mineB.includes(n));
  const rest = [mineA.filter(n => !common.includes(n)), mineB.filter(n => !common.includes(n))];
  const turns = Array.from({ length: Math.max(rest[0].length, rest[1].length) }, (_, n) => [rest[0][n], rest[1][n]]).flat().filter(Boolean);
  const list = [...common, ...common, ...turns];
  return list.length ? list : ['Au hasard'];
}

// titres d'un thème que je n'ai pas vus, pris au hasard parmi les plus populaires
async function themeCards(theme, known) {
  const { type } = deck;
  const [, tv, movie] = CATEGORIES.find(c => c[0] === theme) || [];
  const params = { sort_by: 'popularity.desc', 'vote_count.gte': 100 };
  if (tv !== undefined) params.with_genres = type === 'tv' ? tv : movie;
  if (theme === 'Animés') params.with_original_language = 'ja';
  const path = '/discover/' + type;
  const first = await tmdb(path, params);
  const pages = shuffle([...Array(Math.min(first.total_pages || 1, 8)).keys()].map(n => n + 1)).slice(0, 3);
  const results = (await Promise.all(pages.map(page => tmdb(path, { ...params, page })))).flatMap(r => r.results);
  const fresh = results.filter(r => {
    const i = lib[type + ':' + r.id];
    return r.poster_path && !known.has(type + ':' + r.id) && !extra.hidden[type + ':' + r.id] && !(i && Object.keys(i.watched).length);
  });
  return shuffle([...new Map(fresh.map(r => [r.id, r])).values()]);
}

// 20 cartes réparties selon les thèmes des deux personnes
async function deckCards(plan, known) {
  const themes = [...new Set(plan)];
  const pools = Object.fromEntries(await Promise.all(themes.map(async t => [t, await themeCards(t, known)])));
  const picked = new Map();
  for (let turn = 0; picked.size < 20 && themes.some(t => pools[t].length); turn++) {
    const pool = pools[plan[turn % plan.length]];
    let r = pool.shift();
    while (r && picked.has(r.id)) r = pool.shift();
    if (r) picked.set(r.id, r);
  }
  const { type } = deck;
  return shuffle([...picked.values()]).map(r => ({
    type, ref: r.id, title: (r.name || r.title).slice(0, 300), poster: r.poster_path,
    info: [(r.first_air_date || r.release_date || '').slice(0, 4), type === 'tv' ? 'Série' : 'Film',
      r.vote_average ? `★ ${frNumber(outOfFive(r.vote_average))}/5` : ''].filter(Boolean).join(' · '),
    resume: (r.overview || '').slice(0, 450) }));
}

// chacun coche ses thèmes préférés, visibles par l'autre
function themeChoice(data, mineKey, otherKey) {
  if (!data[mineKey]) return el('p', { textContent: 'Pour choisir vos thèmes, exécute duo-themes.sql dans Supabase.' });
  const mine = data[mineKey], other = data[otherKey];
  const box = el('details', { className: 'themes', open: deck.themesOpen || !mine.length });
  box.ontoggle = () => { deck.themesOpen = box.open; };
  box.append(el('summary', { textContent: `Mes thèmes préférés (${mine.length})` }),
    el('div', { className: 'chips' }, ...themeNames().map(name => button(name, async () => {
      deck.themesOpen = true;
      const next = mine.includes(name) ? mine.filter(n => n !== name) : [...mine, name];
      const { error } = await duoCall('themes', {}, true, next);
      if (error) return status('Thème non enregistré : ' + error.message);
      renderDuo();
    }, mine.includes(name) ? 'chip actif' : 'chip'))),
    el('p', { textContent: other.length ? `L'autre : ${other.join(', ')}` : 'L\'autre n\'a pas encore choisi.' }));
  return box;
}

function deckForm(titles, a, b) {
  const kinds = el('div', { className: 'chips' }), summary = el('p', {});
  const draw = () => {
    chips(kinds, ['Film', 'Série'], deck.type === 'tv' ? 'Série' : 'Film', n => { deck.type = n === 'Série' ? 'tv' : 'movie'; draw(); });
    const themes = [...new Set(themePlan(a, b))];
    summary.textContent = themes[0] === 'Au hasard' ? 'Sans thème choisi : des titres au hasard.' : 'Cartes tirées de : ' + themes.join(', ');
  };
  draw();
  const go_ = button('Préparer 20 cartes', async () => {
    go_.disabled = true;
    try {
      // l'autre a pu changer ses thèmes depuis l'affichage
      const { data } = await duoCall();
      const cards = await deckCards(themePlan(data?.themes_a || a, data?.themes_b || b), new Set(titles.map(t => t.type + ':' + t.ref)));
      if (!cards.length) return toast('Rien de nouveau dans ces thèmes.');
      const { error } = await duoCall('paquet', {}, true, cards);
      if (error) throw error;
      deck.open = false;
      renderDuo();
    } catch (e) {
      status('Paquet impossible : ' + e.message);
    } finally {
      go_.disabled = false;
    }
  }, 'primaire');
  return el('div', { className: 'paquet' }, kinds, summary, go_);
}

// une carte à la fois : glisser à droite (envie) ou à gauche (non)
function swipeStack(pending, mine, other) {
  const box = el('div', { className: 'swipe' });
  let last; // pour revenir sur la dernière carte
  const choose = async (t, yes) => {
    t[mine] = yes;
    last = t;
    pending.shift();
    draw();
    const { error } = await duoCall('envie', t, yes);
    if (error) return status('Choix non enregistré : ' + error.message);
    // la liste des accords se met à jour
    if (yes && t[other] || !pending.length) renderDuo();
  };
  const draw = () => {
    const t = pending[0];
    if (!t) return box.replaceChildren();
    const card = el('div', { className: 'carte-swipe' },
      t.poster ? el('img', { src: IMG + 'w500' + t.poster, alt: '', draggable: false }) : '',
      el('div', {}, el('b', { textContent: t.title }), el('small', { textContent: t.info || '' }),
        el('p', { textContent: t.resume || '' })));
    let start = null, dx = 0;
    const move = x => {
      card.style.transform = x ? `translateX(${x}px) rotate(${x / 20}deg)` : '';
      card.dataset.sens = x > 40 ? 'oui' : x < -40 ? 'non' : '';
    };
    card.onpointerdown = e => { start = e.clientX; card.setPointerCapture(e.pointerId); card.style.transition = 'none'; };
    card.onpointermove = e => { if (start !== null) move(dx = e.clientX - start); };
    card.onpointerup = card.onpointercancel = () => {
      if (start === null) return;
      start = null;
      card.style.transition = '';
      if (Math.abs(dx) > 90) choose(t, dx > 0);
      else move(0);
      dx = 0;
    };
    const previous = last;
    box.replaceChildren(
      el('p', { textContent: `${pending.length} carte${pending.length > 1 ? 's' : ''} à découvrir` }),
      card,
      el('div', { className: 'choix' },
        button('✕', () => choose(t, false), 'non'),
        ...(previous ? [button('↶', () => { previous[mine] = null; pending.unshift(previous); last = null; draw(); duoCall('envie', previous, null); })] : []),
        button('♥', () => choose(t, true), 'oui')),
      ...(localStorage.getItem('key') ? [button('Voir la fiche', () => openSheet(t.type, t.ref), 'lien')] : []));
    box.querySelector('.non').ariaLabel = 'Passer';
    box.querySelector('.oui').ariaLabel = 'J\'ai envie';
  };
  draw();
  return box;
}

async function sendLink() {
  const url = `${location.origin}${location.pathname}#duo=${duo.token}`;
  if (navigator.share) return navigator.share({ title: 'Notre liste Intrigue', url }).catch(() => {});
  await navigator.clipboard.writeText(url);
  toast('Lien copié');
}

// la personne invitée qui a en fait son propre compte retrouve l'appli complète
const ownAccount = () => button('J\'ai déjà un compte Intrigue', () => {
  document.body.classList.remove('invite');
  go('settings');
}, 'lien');

async function renderDuo() {
  const box = $('#duo');
  const say_ = (text, ...more) => box.replaceChildren(el('p', { textContent: text }), ...more);
  if (!db) return say_('Pas disponible hors ligne.');
  try {
    // laisser le temps à la session de se rouvrir
    await db.auth.getSession();
    await loadDuo();
  } catch {
    return say_('Liste à deux pas encore installée : exécute duo.sql dans Supabase.');
  }

  if (!duo) {
    if (!user) return say_('Connecte-toi dans Réglages pour créer le lien, ou ouvre celui qu\'on t\'a envoyé.');
    return say_('Crée un lien et envoie-le : l\'autre personne n\'a pas besoin de compte.',
      button('Créer le lien', async () => {
        const { error } = await db.rpc('intrigue_duo_lien', { p_creer: true });
        if (error) return status('Création impossible : ' + error.message);
        renderDuo();
      }, 'primaire'));
  }

  const { data, error } = await duoCall();
  if (error) {
    if (!error.message.includes('Lien invalide')) return say_('Liste indisponible pour le moment.');
    localStorage.removeItem('duo');
    duo = null;
    return say_('Ce lien n\'est plus valable.', ownAccount());
  }
  const mine = data.moi ? 'veut_a' : 'veut_b', other = data.moi ? 'veut_b' : 'veut_a';
  const titles = data.titres;
  // ordre mélangé mais stable : la carte du dessus ne change pas quand on revient sur l'appli
  const rank = t => (t.ref * 7919) % 10007;
  const pending = titles.filter(t => t[mine] === null && t[other] !== false && !t.vu).sort((a, b) => rank(a) - rank(b));
  const matches = titles.filter(t => t.veut_a && t.veut_b).sort((a, b) => a.vu - b.vu || a.title.localeCompare(b.title));
  const waiting = titles.filter(t => t[mine] && t[other] === null && !t.vu);
  // sans clé TMDB, pas de fiche
  const open = t => localStorage.getItem('key') && openSheet(t.type, t.ref);
  const row = t => el('div', { className: t.vu ? 'sortie' : 'sortie complete', onclick: () => open(t) },
    t.poster ? el('img', { src: IMG + 'w154' + t.poster, alt: '' }) : el('span', { className: 'mini' }),
    el('div', {},
      el('b', { textContent: t.title }),
      el('small', { textContent: t.vu ? 'Vu ensemble' : t.info || '' }),
      el('div', { className: 'options' },
        button(t.vu ? 'Pas vu' : '✓ Vu ensemble', () => duoWrite('vu', t, !t.vu)),
        button('✕', () => duoWrite('retirer', t)))));
  const picks = matches.filter(t => !t.vu);
  // le formulaire des thèmes, déplié tant qu'il n'y a rien à faire
  const form = !data.moi ? [] : deck.open || !titles.length ? [deckForm(titles, data.themes_a || [], data.themes_b || [])]
    : [button('🃏 Nouveau paquet', () => { deck.open = true; renderDuo(); })];
  box.replaceChildren(
    ...(data.moi ? [button('🔗 Envoyer le lien', sendLink, 'primaire')] : []),
    ...(matches.length ? [el('h3', { textContent: 'D\'accord tous les deux' })] : []),
    ...(picks.length > 1 && localStorage.getItem('key') ? [button('🎲 Choisir pour nous', () => open(picks[Math.floor(Math.random() * picks.length)]))] : []),
    ...matches.map(row),
    themeChoice(data, data.moi ? 'themes_a' : 'themes_b', data.moi ? 'themes_b' : 'themes_a'),
    ...form,
    ...(pending.length ? [swipeStack(pending, mine, other)]
      : [el('p', { textContent: !titles.length ? (data.moi ? 'Choisissez vos thèmes, puis prépare les premières cartes.' : 'Pas encore de cartes : elles apparaîtront ici.')
        : waiting.length ? 'Tu as tout vu. En attente des choix de l\'autre.' : 'Tu as tout vu. Place à un nouveau paquet.' })]),
    ...(waiting.length ? [el('p', { textContent: `${waiting.length} de tes envies attendent son choix.` })] : []),
    button(data.moi ? 'Couper le lien' : 'Quitter la liste à deux', async () => {
      if (!await ask(data.moi ? 'Couper le lien ? La liste sera supprimée.' : 'Quitter la liste ?', 'Oui', 'Non')) return;
      if (data.moi) await db.rpc('intrigue_duo_fermer');
      localStorage.removeItem('duo');
      duo = null;
      renderDuo();
    }, 'lien'),
    ...(guest() ? [ownAccount()] : []));
}

// pour que "Proposer à deux" apparaisse dès l'ouverture
db?.auth.onAuthStateChange(() => setTimeout(() => loadDuo().catch(() => {})));
// les choix de l'autre personne apparaissent quand on revient sur l'appli
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && location.hash === '#library' && shelf === 'À deux') renderDuo();
});
// un lien collé alors que l'appli est déjà ouverte
addEventListener('hashchange', () => { if (/^#duo=/.test(location.hash)) location.reload(); });
