/* AMRAN Documents: lock action buttons while they work, on every page of the site.
   When a delete / download / upload / save button is pressed it turns dark grey, cannot be pressed again,
   and its text changes ("جارٍ الحذف…", "جارٍ التحميل…", "جارٍ الحفظ…") until the server has answered.
   It relies on window.__amranPending (requests in progress, counted in shim.js) and on wrapping the page's
   action functions, so a button is only released when its work has really finished. */
(function () {
  'use strict';

  var KINDS = [
    { kind: 'del',  sel: '[data-del],[data-delr],[data-vdel],[data-pdel],[data-tdel],[data-tempty],[data-udel],[data-fdel],[data-bka=del],[data-bka=forever],[data-bka=cdel]' },
    { kind: 'load', sel: '[data-rfdl],[data-rdl],[data-sh],#rcsend,#rsend,#dlb,[data-fdl],[data-bka=dl]' },
    { kind: 'save', sel: '[data-ref],[data-rs],[data-trs],[data-rdone],[data-fadd],#usend,#mms,[data-bka=rs],[data-bka=done],[data-bka=ref]' },
    { kind: 'in',   sel: '#lbtn' }
  ];
  var ALL = KINDS.map(function (k) { return k.sel; }).join(',');
  var TEXT = {
    del:  ['جارٍ الحذف…', 'Deleting…'],
    load: ['جارٍ التحميل…', 'Loading…'],
    save: ['جارٍ الحفظ…', 'Saving…'],
    in:   ['جارٍ الدخول…', 'Signing in…']
  };
  var MIN_MS = 500, QUIET_MS = 350, MAX_MS = 120000;

  function en() { return document.documentElement.lang === 'en' || (typeof L !== 'undefined' && L === 'en'); }
  function label(kind) { return TEXT[kind][en() ? 1 : 0]; }
  function kindOf(b) { for (var i = 0; i < KINDS.length; i++) if (b.matches(KINDS[i].sel)) return KINDS[i].kind; return 'save'; }
  // A key that still finds the same button after the list is redrawn.
  function keyOf(b) {
    if (b.id) return '#' + b.id;
    for (var i = 0; i < b.attributes.length; i++) {
      var a = b.attributes[i];
      if (/^data-(del|delr|vdel|pdel|tdel|tempty|udel|fdel|fdl|rfdl|rdl|sh|ref|rs|trs|rdone|fadd)$/.test(a.name)) {
        return '[' + a.name + '="' + String(a.value).replace(/["\\]/g, '\\$&') + '"]';
      }
    }
    return null;
  }

  var css = document.createElement('style');
  css.textContent = [
    '.amr-busy,.amr-busy:hover,.amr-busy:active{background:#4a4f57!important;color:#fff!important;border-color:#4a4f57!important;',
    'width:auto!important;min-width:max-content!important;max-width:none!important;white-space:nowrap!important;overflow:visible!important;padding-inline:10px!important;'+
    'cursor:wait!important;pointer-events:none!important;filter:none!important;transform:none!important;opacity:1!important;box-shadow:none!important}',
    '.amr-busy .amr-sp{display:inline-block;width:.9em;height:.9em;margin-inline-end:6px;vertical-align:-.12em;border:2px solid #ffffff66;border-top-color:#fff;border-radius:50%;animation:amr-spin .8s linear infinite}',
    '@keyframes amr-spin{to{transform:rotate(360deg)}}',
    '@media (prefers-reduced-motion:reduce){.amr-busy .amr-sp{animation:none}}',
    '#drop.amr-busy{position:relative;pointer-events:none!important;cursor:wait!important}',
    '#drop.amr-busy::after{content:attr(data-amr-text);position:absolute;inset:0;display:flex;align-items:center;justify-content:center;',
    'background:#4a4f57;color:#fff;font-weight:600;font-size:16px;border-radius:inherit;z-index:5}'
  ].join('');
  document.head.appendChild(css);

  var busy = []; // { el, key, kind, html, since, modals }
  var calls = 0; // wrapped page functions still running

  function paint(el, kind) {
    if (el.classList.contains('amr-busy')) return;
    if (!el.hasAttribute('data-amr-html')) el.setAttribute('data-amr-html', el.innerHTML);
    el.classList.add('amr-busy');
    el.setAttribute('aria-busy', 'true');
    el.setAttribute('aria-disabled', 'true');
    // Swap the text right after the click has been handled: the page's own handler may still read the icon inside.
    setTimeout(function () {
      if (!el.classList.contains('amr-busy')) return;
      el.innerHTML = '<span class="amr-sp" aria-hidden="true"></span>' + label(kind);
      el.disabled = true;
    }, 0);
  }
  function unpaint(el) {
    if (!el.classList.contains('amr-busy')) return;
    el.classList.remove('amr-busy');
    el.removeAttribute('aria-busy');
    el.removeAttribute('aria-disabled');
    if (el.hasAttribute('data-amr-html')) { el.innerHTML = el.getAttribute('data-amr-html'); el.removeAttribute('data-amr-html'); }
    el.disabled = false;
  }
  function openModals() { return Array.prototype.slice.call(document.querySelectorAll('.mo.on,.vw-ov')); }

  function start(el) {
    var kind = kindOf(el);
    var b = { el: el, key: keyOf(el), kind: kind, since: Date.now(), modals: openModals() };
    busy.push(b);
    paint(el, kind);
    tick();
  }
  function held(b) {
    // Keep it locked while a confirmation window it opened is still showing.
    if (b.el.closest && b.el.isConnected && b.el.closest('.mo,.vw-ov')) return false;
    return openModals().some(function (m) { return b.modals.indexOf(m) < 0; });
  }

  var quietSince = 0, timer = null;
  function pending() { return (window.__amranPending || 0) + calls; }
  function tick() {
    clearTimeout(timer);
    if (!busy.length) return;
    var now = Date.now();
    if (pending() > 0) quietSince = 0; else if (!quietSince) quietSince = now;
    busy = busy.filter(function (b) {
      var done = now - b.since > MAX_MS ||
        (now - b.since >= MIN_MS && quietSince && now - quietSince >= QUIET_MS && !held(b));
      if (done) {
        unpaint(b.el);
        if (b.key) document.querySelectorAll(b.key).forEach(unpaint);
      }
      return !done;
    });
    if (busy.length) timer = setTimeout(tick, 120);
  }

  // When a list is redrawn while work is running, the new copy of the same button stays locked too.
  new MutationObserver(function () {
    busy.forEach(function (b) {
      if (!b.key) return;
      document.querySelectorAll(b.key).forEach(function (el) { paint(el, b.kind); });
    });
  }).observe(document.body, { childList: true, subtree: true });

  // Runs after the page's admin-only check (registered earlier on window), so blocked clicks are not locked.
  window.addEventListener('click', function (e) {
    var el = e.target && e.target.closest && e.target.closest(ALL);
    if (!el || el.tagName !== 'BUTTON') return;
    if (el.classList.contains('amr-busy') || el.disabled) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    start(el);
  }, true);

  // Track the page's action functions until they finish (they are global function declarations).
  function wrap(name, onStart, onEnd) {
    var f = window[name];
    if (typeof f !== 'function' || f.__amr) return;
    var w = function () {
      calls++;
      if (onStart) onStart();
      var p;
      try { p = Promise.resolve(f.apply(this, arguments)); } catch (err) { p = Promise.reject(err); }
      return p.finally(function () { calls--; if (onEnd) onEnd(); tick(); });
    };
    w.__amr = true;
    window[name] = w;
  }
  ['trashItem', 'trashRestore', 'trashForever', 'trashEmpty', 'delForever', 'delVersion', 'delFolder', 'addFolder',
   'sendRec', 'sendReq', 'addUser', 'login', 'share', 'save', '__bulkRun', 'dlSel', 'dlFolder'].forEach(function (n) { wrap(n); });

  // Upload area: dark, locked, and showing "جارٍ التحميل…" while files are being uploaded.
  var ups = 0;
  function dropOn() {
    ups++;
    var d = document.getElementById('drop');
    if (d) { d.setAttribute('data-amr-text', label('load')); d.classList.add('amr-busy'); d.setAttribute('aria-busy', 'true'); }
  }
  function dropOff() {
    if (--ups > 0) return;
    var d = document.getElementById('drop');
    if (d) { d.classList.remove('amr-busy'); d.removeAttribute('aria-busy'); }
  }
  wrap('addFiles', dropOn, dropOff);
})();
