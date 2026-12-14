// Apparence : sombre (par défaut), clair ou automatique, via le système de design commun
(function () {
  const zone = document.getElementById('apparence');
  if (!zone) return;
  const maj = () => zone.querySelectorAll('button').forEach(b => {
    const choisi = b.dataset.choix === ds.theme.get();
    b.classList.toggle('actif', choisi);
    b.setAttribute('aria-checked', choisi);
  });
  zone.addEventListener('click', e => {
    const b = e.target.closest('button[data-choix]');
    if (!b) return;
    ds.theme.set(b.dataset.choix);
    maj();
  });
  maj();
})();
