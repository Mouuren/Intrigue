// Activation des notifications sur cet appareil
const VAPID_PUBLIC_KEY = 'BFz4YtOSvcJEEgqOuLftmGStWAFB7Mu3FZrqro4wlCwYLz4oEpjX5rBvvWUjAqdLF01yOEbkBoaFrdXNB20iFVw';
const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const say = text => $('#push-state').textContent = text;

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && location.protocol.startsWith('http');
const subscription = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription();

async function drawPush() {
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const active = supported() && Notification.permission === 'granted' && !!await subscription();
  $('#push-on').hidden = active || !supported() || (ios && !installed);
  $('#push-test').hidden = $('#push-off').hidden = !active;
  say(ios && !installed ? 'Sur iPhone, ajoute d\'abord Intrigue à l\'écran d\'accueil et ouvre-la depuis son icône.'
    : !supported() ? 'Ce navigateur ne gère pas les notifications.'
      : active ? 'Activées sur cet appareil : nouvelles saisons et nouveaux films de saga.'
        : 'Une notification quand une nouvelle saison ou un nouveau film d\'une saga sort, si tu es à jour.');
}

$('#push-on').onclick = async () => {
  if (!user) return say('Connecte-toi d\'abord à la synchro, juste en dessous.');
  try {
    if (await Notification.requestPermission() !== 'granted') return say('Notifications refusées dans les réglages de l\'appareil.');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription()
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(VAPID_PUBLIC_KEY) });
    const { endpoint, keys } = sub.toJSON();
    const { error } = await db.from('intrigue_push').upsert({ endpoint, user_id: user.id, ...keys });
    if (error) throw error;
    drawPush();
  } catch (e) {
    say('Activation impossible : ' + e.message);
  }
};

$('#push-off').onclick = async () => {
  const sub = await subscription();
  if (sub) {
    await db.from('intrigue_push').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe();
  }
  drawPush();
};

$('#push-test').onclick = async () => {
  say('Envoi…');
  const { data, error } = await db.functions.invoke('sorties', { body: {} });
  say(error ? 'La fonction « sorties » ne répond pas.' : data.envoyees ? 'Test envoyé.' : 'Aucun appareil abonné : désactive puis réactive.');
};

drawPush();
