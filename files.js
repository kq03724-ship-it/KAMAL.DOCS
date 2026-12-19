/* KAMAL Documents: downloads that cannot run twice, whole-folder downloads, and duplicate notes.
   - dlSel(): downloads the ticked current documents once; the ticks are always cleared when it ends.
   - dlFolder(path, ref): downloads a whole folder as one .zip, keeping its subfolders.
     In Current documents it takes the folder's current files and every subfolder.
     In Reference documents it takes that folder's reference files and old versions.
   - dupB(doc): the "Duplicate · original in «folder»" note shown next to a copy of a file kept in another folder.
   - share(): the page's share, made safe to press once only, and the ticks are cleared even if it fails.
   Loaded after bulk.js and before busy.js, which locks the buttons (grey, "جارٍ التحميل…") until these finish. */
(function () {
  'use strict';

  var en = function () { return typeof L !== 'undefined' && L === 'en'; };
  var z = function (a, e) { return en() ? e : a; };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var esc2 = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var homeName = function () { return z('الصفحة الرئيسية', 'Home page'); };
  var leaf = function (p) { return p ? p.slice(p.lastIndexOf('/') + 1) : homeName(); };
  var inFolder = function (f, p) { f = f || ''; return !p || f === p || f.indexOf(p + '/') === 0; };
  // Letters, digits, spaces and . _ - only, so the saved name works on every computer.
  var safe = function (n) { return String(n || '').replace(/[\\/:*?"<>|#&'%]+/g, '-').replace(/\s+/g, ' ').trim() || 'file'; };

  var running = {}; // one job of each kind at a time: a second press while it works does nothing

  function once(key, fn) {
    return async function () {
      if (running[key]) return;
      running[key] = true;
      try { return await fn.apply(this, arguments); } finally { running[key] = false; }
    };
  }

  // ---------- Ticked current documents ----------
  window.dlSel = once('sel', async function () {
    var ids = Array.from(sel), ok = 0, bad = 0;
    if (!ids.length) return;
    try {
      for (var i = 0; i < ids.length; i++) {
        var d = docs.get(ids[i]);
        if (!d) continue;
        try { await save(d.current.name, await blobOf(d.current)); ok++; } catch (e) { console.error('download', e); bad++; }
        if (i < ids.length - 1) await sleep(400);
      }
    } finally {
      sel.clear();
      render();
    }
    toast(z('تم تنزيل ' + ok + (ok === 1 ? ' ملف' : ' ملفات'), ok + (ok === 1 ? ' file' : ' files') + ' downloaded') +
      (bad ? z(' · تعذّر ' + bad + '، حاول مرة أخرى', ' · ' + bad + ' failed, try again') : ''));
  });

  // ---------- Whole folder as one .zip ----------
  function uniq(used, path) {
    if (!used.has(path)) { used.add(path); return path; }
    var m = /^(.*?)(\.[^./]+)?$/.exec(path), k = 2, p;
    do { p = m[1] + ' (' + k++ + ')' + (m[2] || ''); } while (used.has(p));
    used.add(p);
    return p;
  }

  window.dlFolder = once('folder', async function (path, ref) {
    if (typeof JSZip === 'undefined') return bn(z('تعذّر تجهيز الملف المضغوط', 'Could not prepare the zip file'));
    path = path || '';
    var items = [], used = new Set();
    docs.forEach(function (d) {
      var f = d.folder || '';
      if (ref) {
        if (f !== path) return;
        if (d.ref) items.push({ v: d.current, p: d.current.name });
        d.versions.forEach(function (v) { items.push({ v: v, p: z('نسخ قديمة', 'Old versions') + '/' + v.name }); });
      } else {
        if (d.ref || !inFolder(f, path)) return;
        var sub = path ? f.slice(path.length).replace(/^\//, '') : f;
        items.push({ v: d.current, p: (sub ? sub.split('/').map(safe).join('/') + '/' : '') + d.current.name });
      }
    });
    if (!items.length) return toast(z('لا توجد ملفات في هذا المجلد', 'This folder has no files'));
    var zip = new JSZip(), ok = 0, bad = 0, next = 0;
    async function worker() {
      while (next < items.length) {
        var it = items[next++];
        try { zip.file(uniq(used, it.p), await blobOf(it.v)); ok++; } catch (e) { console.error('folder', e); bad++; }
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (!ok) return bn(z('تعذّر تنزيل ملفات المجلد، حاول مرة أخرى', 'Could not download the folder, try again'));
    var name = safe(leaf(path)) + (ref ? z(' - المرجعية', ' - Reference') : '') + '.zip';
    await save(name, await zip.generateAsync({ type: 'blob' }));
    try { addLog('Downloaded', name); } catch (e) {}
    toast(z('تم تنزيل المجلد «' + leaf(path) + '» (' + ok + ' ملف)', 'Folder “' + leaf(path) + '” downloaded (' + ok + ' files)') +
      (bad ? z(' · تعذّر ' + bad, ' · ' + bad + ' failed') : ''));
  });

  // Folder buttons sit inside rows that open the folder, so the click is handled here and stopped.
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('button[data-fdl]');
    if (!b) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    window.dlFolder(b.getAttribute('data-fdl'), b.hasAttribute('data-fdl-ref')).catch(function (err) { console.error('folder', err); });
  }, true);

  // ---------- Duplicate note ----------
  window.dupB = function (d) {
    if (!d || !d.dup) return '';
    var o = docs.get(d.dup.of);
    if (!o) return '';
    var where = o.folder ? o.folder.split('/').join(' › ') : homeName();
    var txt = z('مكرر · الأصلي في «' + where + '»', 'Duplicate · original in “' + where + '”') + (o.ref ? z(' (المرجعية)', ' (Reference)') : '');
    return ' <span class="dupb" title="' + esc2(txt) + '">' + esc2(txt) + '</span>';
  };

  // ---------- Share: press once, ticks always cleared ----------
  var _share = window.share;
  if (typeof _share === 'function') {
    window.share = once('share', async function (k) {
      if (k === 'x') return _share.call(this, k);
      try { return await _share.call(this, k); } finally {
        if (sel.size) { sel.clear(); render(); }
        var mo = document.getElementById('mo'); if (mo) mo.classList.remove('on');
      }
    });
  }

  var css = document.createElement('style');
  css.textContent = [
    '.dupb{display:inline-block;margin-inline-start:8px;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600;',
    'background:#fff4e0;color:#8a5300;border:1px solid #f0c98a;white-space:nowrap}',
    '.gh .fdl{margin-inline-start:10px;font-size:13px;font-weight:600}',
    '.fi-dir .fdl{white-space:nowrap}'
  ].join('');
  document.head.appendChild(css);
})();
