// à regarder à deux : une liste partagée entre deux comptes (voir duo.sql)
let duo = null;

async function loadDuo() {
  duo = null;
  if (!db || !user) return;
  const { data, error } = await db.from('intrigue_duo').select('*');
  if (error) throw error;
  // le duo complet en priorité sur une invitation restée sans réponse
  duo = data.find(d => d.b) || data[0] || null;
}

const myWish = () => duo.a === user.id ? 'veut_a' : 'veut_b';
const theirWish = () => duo.a === user.id ? 'veut_b' : 'veut_a';

async function duoAdd(type, d) {
  const { error } = await db.from('intrigue_duo_titres').upsert({ duo: duo.id, type, ref: d.id,
    title: d.name || d.title, poster: d.poster_path, [myWish()]: true });
  toast(error ? 'Ajout impossible.' : 'Ajouté à la liste à deux');
}

async function duoWrite(query) {
  const { error } = await query;
  if (error) status('Modification impossible : ' + error.message);
  renderDuo();
}

async function renderDuo() {
  const box = $('#duo');
  const say_ = text => box.replaceChildren(el('p', { textContent: text }));
  if (!user) return say_('Connecte-toi dans Réglages pour utiliser la liste à deux.');
  try {
    await loadDuo();
  } catch (e) {
    return say_('Liste à deux pas encore installée : exécute duo.sql dans Supabase.');
  }

  if (!duo?.b) {
    const code = el('input', { placeholder: 'Code reçu', maxLength: 12, autocapitalize: 'characters' });
    box.replaceChildren(
      el('p', { textContent: 'Une personne crée une invitation et envoie le code à l\'autre.' }),
      duo ? el('p', { className: 'code', textContent: duo.code })
        : button('Créer une invitation', () => duoWrite(db.from('intrigue_duo').insert({})), 'primaire'),
      el('form', {
        onsubmit: async e => {
          e.preventDefault();
          const { error } = await db.rpc('intrigue_rejoindre', { p_code: code.value });
          if (error) return toast('Code invalide ou déjà utilisé.');
          renderDuo();
        }
      }, code, el('button', { className: 'primaire', textContent: 'Rejoindre' })));
    return;
  }

  const { data: titles, error } = await db.from('intrigue_duo_titres').select('*').eq('duo', duo.id);
  if (error) return say_('Liste indisponible pour le moment.');
  const both = t => t.veut_a && t.veut_b && !t.vu;
  titles.sort((a, b) => a.vu - b.vu || both(b) - both(a) || a.title.localeCompare(b.title));
  const row = t => {
    const match = db.from('intrigue_duo_titres');
    const at = q => q.eq('duo', duo.id).eq('type', t.type).eq('ref', t.ref);
    return el('div', { className: both(t) ? 'sortie complete' : 'sortie', onclick: () => openSheet(t.type, t.ref) },
      t.poster ? el('img', { src: IMG + 'w154' + t.poster, alt: '' }) : el('span', { className: 'mini' }),
      el('div', {},
        el('b', { textContent: t.title }),
        el('small', { textContent: t.vu ? 'Vu ensemble' : both(t) ? 'Vous en avez envie tous les deux'
          : t[theirWish()] ? 'L\'autre en a envie' : t[myWish()] ? 'Tu en as envie' : 'En attente' }),
        el('div', { className: 'options' },
          button(t[myWish()] ? '♥ J\'ai envie' : '♡ J\'ai envie', () => duoWrite(at(match.update({ [myWish()]: !t[myWish()] }))), t[myWish()] ? 'actif' : ''),
          button(t.vu ? 'Pas vu' : '✓ Vu ensemble', () => duoWrite(at(db.from('intrigue_duo_titres').update({ vu: !t.vu })))),
          button('✕', () => duoWrite(at(db.from('intrigue_duo_titres').delete()))))));
  };
  const picks = titles.filter(both);
  box.replaceChildren(
    ...(picks.length > 1 ? [button('🎲 Choisir pour nous', () => {
      const t = picks[Math.floor(Math.random() * picks.length)];
      openSheet(t.type, t.ref);
    }, 'primaire')] : []),
    ...(titles.length ? titles.map(row)
      : [el('p', { textContent: 'Liste vide. Ouvre une fiche, ou appuie longuement sur une affiche, puis « Proposer à deux ».' })]),
    button('Quitter la liste à deux', async () => {
      if (!await ask('Quitter ? La liste sera supprimée pour vous deux.', 'Supprimer', 'Garder')) return;
      duoWrite(db.from('intrigue_duo').delete().eq('id', duo.id));
    }, 'lien'));
}

// pour que "Proposer à deux" apparaisse dès l'ouverture
db?.auth.onAuthStateChange(() => setTimeout(() => loadDuo().catch(() => {})));
