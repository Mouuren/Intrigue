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

const duoCall = (action = '', t = {}, yes = true) => db.rpc('intrigue_duo_liste',
  { p_token: duo.token, p_action: action, p_type: t.type ?? null, p_ref: t.ref ?? null, p_oui: yes,
    p_titre: t.title ?? null, p_affiche: t.poster ?? null });

async function duoAdd(type, d) {
  const { error } = await duoCall('ajouter', { type, ref: d.id, title: d.name || d.title, poster: d.poster_path });
  toast(error ? 'Ajout impossible.' : 'Ajouté à la liste à deux');
}

async function duoWrite(action, t, yes) {
  const { error } = await duoCall(action, t, yes);
  if (error) status('Modification impossible : ' + error.message);
  renderDuo();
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
  const both = t => t.veut_a && t.veut_b && !t.vu;
  const titles = data.titres.sort((a, b) => a.vu - b.vu || both(b) - both(a) || a.title.localeCompare(b.title));
  // sans clé TMDB, pas de fiche
  const open = t => localStorage.getItem('key') && openSheet(t.type, t.ref);
  const row = t => el('div', { className: both(t) ? 'sortie complete' : 'sortie', onclick: () => open(t) },
    t.poster ? el('img', { src: IMG + 'w154' + t.poster, alt: '' }) : el('span', { className: 'mini' }),
    el('div', {},
      el('b', { textContent: t.title }),
      el('small', { textContent: t.vu ? 'Vu ensemble' : both(t) ? 'Vous en avez envie tous les deux'
        : t[other] ? 'L\'autre en a envie' : t[mine] ? 'Tu en as envie' : 'En attente' }),
      el('div', { className: 'options' },
        button(t[mine] ? '♥ J\'ai envie' : '♡ J\'ai envie', () => duoWrite('envie', t, !t[mine]), t[mine] ? 'actif' : ''),
        button(t.vu ? 'Pas vu' : '✓ Vu ensemble', () => duoWrite('vu', t, !t.vu)),
        button('✕', () => duoWrite('retirer', t)))));
  const picks = titles.filter(both);
  box.replaceChildren(
    ...(data.moi ? [button('🔗 Envoyer le lien', sendLink, 'primaire')] : []),
    ...(picks.length > 1 && localStorage.getItem('key') ? [button('🎲 Choisir pour nous', () => open(picks[Math.floor(Math.random() * picks.length)]))] : []),
    ...(titles.length ? titles.map(row)
      : [el('p', { textContent: data.moi ? 'Liste vide. Ouvre une fiche, ou appuie longuement sur une affiche, puis « Proposer à deux ».'
        : 'La liste est encore vide : les titres proposés apparaîtront ici.' })]),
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
