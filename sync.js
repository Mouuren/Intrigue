// Synchro PC / téléphone avec Supabase (même projet et même compte qu'Allure).
// La clé "publishable" est publique : les données sont protégées par les règles de schema.sql.
const db = window.supabase?.createClient(
  'https://ioqsilclgezhabnxehkv.supabase.co',
  'sb_publishable_FhOxLNq9Xd1PnvTRbB3qGA_RXOK39Ip',
  { auth: { storageKey: 'intrigue-auth' } });
let user = null, timer, chain = Promise.resolve();

const newest = (a = {}, b = {}) => {
  const out = { ...a };
  for (const k in b) out[k] = Math.max(out[k] || 0, b[k]);
  return out;
};

// version la plus récente de chaque titre ; à égalité, on réunit les visionnages
// ce qui vient de TMDB (le reste, ce sont mes choix)
const INFOS = ['title', 'poster', 'backdrop', 'genres', 'lang', 'collection', 'overview', 'keywords', 'runtime', 'aired', 'seasons', 'ended', 'next', 'checked'];
function merge(remote) {
  extra.gone = newest(extra.gone, remote.extra?.gone);
  extra.hidden = newest(extra.hidden, remote.extra?.hidden);
  if ((remote.extra?.home?.updated || 0) > (extra.home?.updated || 0)) extra.home = remote.extra.home;
  for (const [k, theirs] of Object.entries(remote.lib || {})) {
    const mine = lib[k];
    if (mine && (theirs.checked || 0) > (mine.checked || 0))
      for (const f of INFOS) if (theirs[f] !== undefined) mine[f] = theirs[f];
    else if (mine && (mine.checked || 0) > (theirs.checked || 0))
      for (const f of INFOS) if (mine[f] !== undefined) theirs[f] = mine[f];
    if (!mine) lib[k] = theirs;
    else if ((theirs.updated || 0) > (mine.updated || 0)) {
      delete mine.rating; delete mine.status; delete mine.muted; delete mine.rewatch; delete mine.favs; delete mine.spoil; delete mine.note; delete mine.notes; delete mine.resumed; delete mine.myPoster; delete mine.myBackdrop;
      Object.assign(mine, theirs);
    } else if ((theirs.updated || 0) === (mine.updated || 0)) {
      for (const [code, plays] of Object.entries(theirs.watched))
        mine.watched[code] = [...new Set([...(mine.watched[code] || []), ...plays])];
      mine.rating ??= theirs.rating;
      mine.status ??= theirs.status;
      mine.muted ??= theirs.muted;
      mine.rewatch ??= theirs.rewatch;
      mine.favs ??= theirs.favs;
      mine.spoil ??= theirs.spoil; mine.resumed ??= theirs.resumed; mine.myPoster ??= theirs.myPoster; mine.myBackdrop ??= theirs.myBackdrop;
      mine.note ??= theirs.note;
      mine.notes ??= theirs.notes;
    }
  }
  for (const [id, theirs] of Object.entries(remote.extra?.lists || {}))
    if (!extra.lists[id] || theirs.updated > extra.lists[id].updated) extra.lists[id] = theirs;
  for (const [id, theirs] of Object.entries(remote.extra?.mangas || {}))
  {
    const mine = extra.mangas[id];
    if (!mine) { extra.mangas[id] = theirs; continue; }
    // mes choix : le plus récent ; les infos de MangaUpdates : la vérification la plus récente
    const [kept, other] = theirs.updated > mine.updated ? [{ ...theirs }, mine] : [mine, theirs];
    if ((other.checked || 0) > (kept.checked || 0))
      for (const k of ['latest', 'date', 'group', 'finished', 'checked']) if (other[k] !== undefined) kept[k] = other[k];
    extra.mangas[id] = kept;
  }
  for (const k in lib) if (extra.gone[k] >= (lib[k].updated || 0)) delete lib[k];
}

async function pushPull() {
  if (!user || !navigator.onLine) return;
  const { data: row, error } = await db.from('intrigue').select('data').maybeSingle();
  if (error) throw error;

  const snapshot = () => JSON.stringify([signatures(), extra.hidden, extra.lists, extra.mangas, extra.home, localStorage.getItem('key')]);
  const before = snapshot();
  if (row) {
    merge(row.data);
    if (row.data.key && !localStorage.getItem('key')) {
      localStorage.setItem('key', row.data.key);
      $('#key').value = row.data.key;
    }
  }
  store();

  const data = { lib, extra, key: localStorage.getItem('key') };
  const res = await db.from('intrigue').upsert({ user_id: user.id, data, updated_at: new Date().toISOString() });
  if (res.error) throw res.error;
  $('#last').textContent = 'Dernière synchro à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (snapshot() !== before) refreshView();
}

// les synchros se suivent, jamais deux en même temps
const sync = () => chain = chain.then(pushPull).catch(e => status('Synchro impossible : ' + e.message));
const syncSoon = () => { clearTimeout(timer); timer = setTimeout(sync, 1500); };

function account(session) {
  user = session?.user || null;
  $('#login').hidden = !!user;
  $('#account').hidden = !user;
  $('#who').textContent = user ? 'Connectée : ' + user.email : '';
}

if (db) {
  db.auth.getSession().then(({ data }) => { account(data.session); sync(); });
  $('#login').onsubmit = async e => {
    e.preventDefault();
    const { data, error } = await db.auth.signInWithPassword({ email: $('#email').value, password: $('#password').value });
    if (error) return status('Connexion refusée : ' + error.message);
    account(data.session);
    sync();
  };
  $('#signup').onclick = async () => {
    if (!$('#login').reportValidity()) return;
    const { data, error } = await db.auth.signUp({ email: $('#email').value, password: $('#password').value,
      options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) return status('Inscription refusée : ' + error.message);
    if (!data.session) return status('Regarde tes mails pour confirmer le compte, puis connecte-toi.');
    account(data.session);
    sync();
  };
  $('#syncnow').onclick = sync;
  $('#logout').onclick = async () => { await db.auth.signOut(); account(null); };
  document.addEventListener('visibilitychange', () => sync());
}
