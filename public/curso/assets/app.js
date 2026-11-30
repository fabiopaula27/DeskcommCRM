(function () {
  var sidebar = document.getElementById('menu');
  var btn = document.querySelector('.menu-btn');
  var scrim = document.querySelector('.scrim');
  var input = document.getElementById('busca');

  function setOpen(open) {
    if (!sidebar || !btn) return;
    sidebar.classList.toggle('open', open);
    scrim.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if (btn) {
    btn.addEventListener('click', function () {
      setOpen(!sidebar.classList.contains('open'));
    });
  }
  if (scrim) scrim.addEventListener('click', function () { setOpen(false); });
  function isOpen() { return sidebar && sidebar.classList.contains('open'); }
  // close the drawer when anything outside it is touched or focused
  document.addEventListener('pointerdown', function (e) {
    if (isOpen() && !sidebar.contains(e.target) && !btn.contains(e.target)) setOpen(false);
  }, true);
  document.addEventListener('click', function (e) {
    if (isOpen() && !sidebar.contains(e.target) && !btn.contains(e.target)) setOpen(false);
  });
  document.addEventListener('focusin', function (e) {
    if (isOpen() && !sidebar.contains(e.target) && e.target !== btn) setOpen(false);
  });
  window.addEventListener('resize', function () {
    if (isOpen() && window.matchMedia('(min-width: 1024px)').matches) setOpen(false);
  });
  if (sidebar) {
    sidebar.addEventListener('click', function (e) {
      if (e.target.closest('a')) setOpen(false);
    });
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      setOpen(false);
      if (document.activeElement === input) input.blur();
    }
    if (e.key === '/' && document.activeElement !== input && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '')) {
      e.preventDefault();
      input.focus();
    }
  });

  // Search: a list of matching modules opens under the box as you type.
  function norm(s) {
    return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }
  var box = document.getElementById('busca-resultados');
  var items = Array.prototype.slice.call(document.querySelectorAll('.mod')).map(function (c) {
    var cat = c.querySelector('.eyebrow').textContent;
    var title = c.querySelector('h3').textContent;
    return { el: c, cat: cat, title: title, href: c.getAttribute('href'), key: norm(cat + ' ' + title), body: norm(c.textContent) };
  });
  var active = -1;

  function close() {
    if (!box) return;
    box.hidden = true;
    box.innerHTML = '';
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }
  function render() {
    var q = norm(input.value.trim());
    if (!q) { close(); return; }
    var hits = items.filter(function (it) { return it.key.indexOf(q) !== -1; });
    var more = items.filter(function (it) { return it.key.indexOf(q) === -1 && it.body.indexOf(q) !== -1; });
    hits = hits.concat(more).slice(0, 8);
    box.innerHTML = '';
    if (!hits.length) {
      var p = document.createElement('div');
      p.className = 'r-empty';
      p.textContent = input.getAttribute('data-empty');
      box.appendChild(p);
    }
    hits.forEach(function (it, i) {
      var a = document.createElement('a');
      a.href = it.href;
      a.id = 'busca-op-' + i;
      a.setAttribute('role', 'option');
      a.innerHTML = '<span class="r-cat"></span><span class="r-title"></span>';
      a.firstChild.textContent = it.cat;
      a.lastChild.textContent = it.title;
      a.addEventListener('mousedown', function (e) { e.preventDefault(); });
      a.addEventListener('click', function (e) {
        e.preventDefault();
        close();
        it.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        it.el.focus();
      });
      box.appendChild(a);
    });
    box.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    active = -1;
  }
  function move(d) {
    var opts = box.querySelectorAll('[role="option"]');
    if (!opts.length) return;
    if (active >= 0) opts[active].setAttribute('aria-selected', 'false');
    active = (active + d + opts.length) % opts.length;
    opts[active].setAttribute('aria-selected', 'true');
    opts[active].scrollIntoView({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', opts[active].id);
  }
  if (input && box) {
    input.addEventListener('input', render);
    input.addEventListener('focus', function () { if (input.value.trim()) render(); });
    input.addEventListener('blur', function () { setTimeout(close, 120); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (box.hidden) render(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') {
        var opts = box.querySelectorAll('[role="option"]');
        var pick = opts[active >= 0 ? active : 0];
        if (pick) { e.preventDefault(); pick.click(); }
      }
    });
  }
})();
