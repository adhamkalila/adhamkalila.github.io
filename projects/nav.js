// Projects dropdown in the top bar. Opens on hover (desktop) and on click or tap.
document.querySelectorAll('.has-dd').forEach(function (dd) {
  var btn = dd.querySelector('.dd-btn');
  btn.addEventListener('click', function (e) {
    e.stopPropagation();
    var open = dd.classList.toggle('open');
    btn.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', function () {
    dd.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
  });
  dd.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { dd.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); btn.focus(); }
  });
});
