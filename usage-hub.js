/* usage-hub.js : stats d'usage pour le Hub, à copier dans Allure et dans Intrigue (même fichier pour les deux).
   Compte, par jour : les ouvertures de l'appli et le temps passé au premier plan. Envoie tout dans la table commune
   commun_usage (via commun_usage_ajouter), comme les applis faites avec modele-appli. Ne touche à rien d'autre.
   Fonctionne hors ligne : les compteurs attendent sur l'appareil et partent au retour du réseau.

   Utilisation, à la fin de index.html (voir le README du Hub) :
     Allure   : <script src="usage-hub.js"></script>
                <script type="module">import { sb } from './js/supabase.js'; compterUsage(sb, 'allure');</script>
     Intrigue : <script src="usage-hub.js"></script>
                <script>compterUsage(db, 'intrigue');</script>      (après sync.js) */
(function () {
  'use strict';
  var CLE = 'usage-hub:';

  function jour(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  window.compterUsage = function (client, appli) {
    if (!client || !appli || window.__usageHub) return;
    window.__usageHub = true;
    var cle = CLE + appli, debut = null, envoiEnCours = false;
    var lire = function () { try { return JSON.parse(localStorage.getItem(cle)) || {}; } catch (e) { return {}; } };
    var ecrire = function (u) { try { localStorage.setItem(cle, JSON.stringify(u)); } catch (e) { /* stockage plein */ } };
    function ajouter(champ, n) {
      var u = lire(), j = jour();
      u[j] = u[j] || { ouvertures: 0, secondes: 0 };
      u[j][champ] += n;
      ecrire(u);
    }
    function arreter() {
      if (debut === null) return;
      ajouter('secondes', Math.min(86400, Math.round((Date.now() - debut) / 1000)));
      debut = null;
    }
    async function envoyer() {
      if (envoiEnCours || !navigator.onLine) return;
      var u = lire(), jours = Object.keys(u);
      if (!jours.length) return;
      envoiEnCours = true;
      try {
        var s = await client.auth.getSession();
        if (!s.data || !s.data.session) return;            // pas connectée : on garde pour plus tard
        for (var i = 0; i < jours.length; i++) {
          var j = jours[i], c = u[j];
          var r = await client.rpc('commun_usage_ajouter', { p_appli: appli, p_jour: j, p_ouvertures: c.ouvertures, p_secondes: c.secondes, p_actions: 0 });
          if (r.error) break;
          var reste = lire();
          if (reste[j]) {
            reste[j].ouvertures -= c.ouvertures; reste[j].secondes -= c.secondes;
            if (reste[j].ouvertures <= 0 && reste[j].secondes <= 0) delete reste[j];
            ecrire(reste);
          }
        }
      } catch (e) { /* réseau : nouvel essai plus tard */ }
      finally { envoiEnCours = false; }
    }
    ajouter('ouvertures', 1);
    debut = Date.now();
    setTimeout(envoyer, 3000);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { arreter(); envoyer(); }
      else { ajouter('ouvertures', 1); debut = Date.now(); envoyer(); }
    });
    addEventListener('pagehide', arreter);
    addEventListener('online', envoyer);
  };
})();
