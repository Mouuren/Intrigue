/* Système de design commun, version 1.0
   ds.js : thème clair/sombre/auto, fenêtres, toasts avec « Annuler », titre qui se réduit, « Quoi de neuf ».

   À charger dans le <head>, AVANT les feuilles de style, pour éviter un flash de mauvais thème :
     <html lang="fr" data-app="allure" data-theme-defaut="auto">
     <script src="ds/1.0/ds.js"></script>

   data-app           : identifiant de l'appli. Toutes les applis sont sur mouuren.github.io (même origine),
                        donc les réglages enregistrés sont préfixés par ce nom pour ne pas se mélanger.
   data-theme-defaut  : "auto" (suit le téléphone), "clair" ou "sombre". */
(function () {
  'use strict';
  var html = document.documentElement;
  var app = html.dataset.app || 'app';
  var cle = function (nom) { return app + ':' + nom; };
  var lire = function (nom) { try { return localStorage.getItem(cle(nom)); } catch (e) { return null; } };
  var ecrire = function (nom, v) { try { localStorage.setItem(cle(nom), v); } catch (e) { /* stockage indisponible */ } };
  var sombreSysteme = window.matchMedia('(prefers-color-scheme: dark)');

  /* ---------- Thème ---------- */
  function choixTheme() { return lire('theme') || html.dataset.themeDefaut || 'auto'; }
  function appliquerTheme() {
    var choix = choixTheme();
    var reel = choix === 'auto' ? (sombreSysteme.matches ? 'sombre' : 'clair') : choix;
    html.dataset.theme = reel;
    html.dataset.themeChoix = choix;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta && document.body) meta.content = getComputedStyle(document.body).backgroundColor;
  }
  appliquerTheme();
  if (sombreSysteme.addEventListener) sombreSysteme.addEventListener('change', appliquerTheme);

  var theme = {
    /** "auto" | "clair" | "sombre" */
    get: choixTheme,
    set: function (choix) { ecrire('theme', choix); appliquerTheme(); },
    reel: function () { return html.dataset.theme; }
  };

  /* ---------- Fenêtres ---------- */
  var fenetre = {
    ouvrir: function (el) {
      if (typeof el === 'string') el = document.querySelector(el);
      if (!el || el.open) return el;
      el.classList.remove('ferme');
      el.showModal();
      return el;
    },
    fermer: function (el, valeur) {
      if (typeof el === 'string') el = document.querySelector(el);
      if (!el || !el.open) return;
      var court = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (court) { el.close(valeur); return; }
      el.classList.add('ferme');
      setTimeout(function () { el.classList.remove('ferme'); el.close(valeur); }, 200);
    }
  };
  // Boutons [data-fermer], clic sur le fond, et glissement vers le bas sur téléphone
  document.addEventListener('click', function (e) {
    var bouton = e.target.closest('[data-fermer]');
    var d = e.target.closest('dialog.fenetre');
    if (bouton && d) { fenetre.fermer(d); return; }
    if (e.target.matches && e.target.matches('dialog.fenetre')) {
      var r = e.target.getBoundingClientRect();
      var dehors = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      if (dehors) fenetre.fermer(e.target);
    }
  });
  document.addEventListener('cancel', function (e) {
    if (e.target.matches && e.target.matches('dialog.fenetre')) { e.preventDefault(); fenetre.fermer(e.target); }
  }, true);
  var departY = null;
  document.addEventListener('touchstart', function (e) {
    var d = e.target.closest && e.target.closest('dialog.fenetre');
    departY = d && d.scrollTop === 0 ? e.touches[0].clientY : null;
  }, { passive: true });
  document.addEventListener('touchend', function (e) {
    if (departY === null) return;
    var d = e.target.closest && e.target.closest('dialog.fenetre');
    if (d && e.changedTouches[0].clientY - departY > 90 && innerWidth < 600) fenetre.fermer(d);
    departY = null;
  }, { passive: true });

  /* ---------- Toasts ---------- */
  function zoneToasts() {
    var z = document.querySelector('.toasts');
    if (!z) {
      z = document.createElement('div');
      z.className = 'toasts';
      z.setAttribute('role', 'status');
      z.setAttribute('aria-live', 'polite');
      document.body.appendChild(z);
    }
    return z;
  }
  /**
   * ds.toast("Séance enregistrée")
   * ds.toast("Entrée supprimée", { annuler: () => restaurer(), duree: 5000 })
   * ds.toast("Pas de connexion", { type: "ko" })
   */
  function toast(texte, options) {
    options = options || {};
    var t = document.createElement('div');
    t.className = 'toast' + (options.type ? ' ' + options.type : '');
    var s = document.createElement('span');
    s.textContent = texte;
    t.appendChild(s);
    var retirer = function () {
      if (!t.isConnected) return;
      t.classList.add('sortie');
      setTimeout(function () { t.remove(); }, 220);
    };
    if (options.annuler) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = options.libelle || 'Annuler';
      b.addEventListener('click', function () { options.annuler(); retirer(); });
      t.appendChild(b);
    }
    zoneToasts().appendChild(t);
    setTimeout(retirer, options.duree || (options.annuler ? 5000 : 3000));
    return retirer;
  }

  /* ---------- Titre de page (.titre-page) qui se réduit au défilement ---------- */
  function suivreEntetes() {
    var entetes = document.querySelectorAll('.titre-page');
    if (!entetes.length) return;
    var maj = function () { entetes.forEach(function (h) { h.classList.toggle('reduit', scrollY > 24); }); };
    addEventListener('scroll', maj, { passive: true });
    maj();
  }

  /* ---------- Quoi de neuf ----------
     ds.quoiDeNeuf("2.3.0", ["Nouveau tableau de bord", "Mode clair"], { titre: "Quoi de neuf ?" })
     S'affiche une seule fois par version, sauf à la toute première ouverture de l'appli. */
  function quoiDeNeuf(version, nouveautes, options) {
    options = options || {};
    var vue = lire('version-vue');
    ecrire('version-vue', version);
    if (!vue || vue === version || !nouveautes || !nouveautes.length) return false;
    var d = document.createElement('dialog');
    d.className = 'fenetre';
    d.setAttribute('aria-labelledby', 'ds-qdn-titre');
    var h = document.createElement('header');
    var h3 = document.createElement('h3');
    h3.id = 'ds-qdn-titre';
    h3.textContent = options.titre || 'Quoi de neuf ?';
    var v = document.createElement('small');
    v.textContent = 'Version ' + version;
    h.appendChild(h3); h.appendChild(v);
    var ul = document.createElement('ul');
    ul.className = 'nouveautes';
    nouveautes.forEach(function (n) {
      var li = document.createElement('li');
      li.innerHTML = '<svg class="icone petite" aria-hidden="true"><use href="' + (options.icones || 'ds/1.0/icones.svg') + '#sparkles"/></svg>';
      var span = document.createElement('span');
      span.textContent = n;
      li.appendChild(span);
      ul.appendChild(li);
    });
    var f = document.createElement('footer');
    var ok = document.createElement('button');
    ok.className = 'btn bloc';
    ok.type = 'button';
    ok.textContent = 'C\'est parti';
    ok.setAttribute('data-fermer', '');
    f.appendChild(ok);
    d.appendChild(h); d.appendChild(ul); d.appendChild(f);
    d.addEventListener('close', function () { d.remove(); });
    document.body.appendChild(d);
    fenetre.ouvrir(d);
    return true;
  }

  /* ---------- Icônes ----------
     ds.icone("house") renvoie le code SVG d'une icône du sprite. */
  function icone(nom, classe) {
    return '<svg class="icone' + (classe ? ' ' + classe : '') + '" aria-hidden="true"><use href="' + (window.DS_ICONES || 'ds/1.0/icones.svg') + '#' + nom + '"/></svg>';
  }

  document.addEventListener('DOMContentLoaded', function () { appliquerTheme(); suivreEntetes(); });

  window.ds = { version: '1.0.0', theme: theme, fenetre: fenetre, toast: toast, quoiDeNeuf: quoiDeNeuf, icone: icone };
})();
