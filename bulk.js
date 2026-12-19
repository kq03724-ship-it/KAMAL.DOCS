/* KAMAL Documents: choose several files at once, everywhere in the program.
   Adds a tick box to every row that has actions, a "Select all" box (also one per folder in Reference Documents),
   and a bar of actions that work on everything chosen at once:
   - Current documents: move to reference documents, delete (download and share already exist).
   - Reference documents (old versions, and the "Reference documents" card): restore, download, delete.
   - Trash: restore, delete forever.
   - Records: download, delete.  - Requests: mark as completed, download.
   Loaded before busy.js, which locks the bar's buttons while window.__bulkRun is working. */
(function () {
  'use strict';

  var en = function () { return typeof L !== 'undefined' && L === 'en'; };
  var z = function (a, e) { return en() ? e : a; };
  var adm = function () { return typeof role !== 'undefined' && role === 'admin'; };
  var esc2 = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  // One set of chosen rows for the page list (#view) and one for the card panel (#pn).
  var S = { view: new Set(), pn: new Set() };
  var lastTab = null, lastPn = null;

  // Key of a row: type letter + id. v = old version "docId:index", f = reference document, d = current document,
  // t = item in the trash, r = record, q = request.
  function keyOf(row, scope) {
    var x;
    if ((x = row.querySelector('[data-rs]'))) return 'v|' + x.getAttribute('data-rs');
    if ((x = row.querySelector('[data-trs]'))) return 't|' + x.getAttribute('data-trs');
    if ((x = row.querySelector('[data-delr]'))) return 'r|' + x.getAttribute('data-delr');
    if ((x = row.querySelector('[data-rdone],[data-rdl]'))) return 'q|' + (x.getAttribute('data-rdone') || x.getAttribute('data-rdl'));
    if ((scope === 'pn' || (typeof tab !== 'undefined' && tab === 'arch')) && (x = row.querySelector('[data-ref]'))) return 'f|' + x.getAttribute('data-ref');
    if (scope === 'pn' && (x = row.querySelector('[data-del]'))) return 'd|' + x.getAttribute('data-del');
    return null;
  }

  // The rows that can be chosen in a container.
  function rowsOf(box, scope) {
    var t = typeof tab !== 'undefined' ? tab : '';
    var out = [];
    if (scope === 'view' && (t === 'rec' || t === 'req')) {
      Array.prototype.forEach.call(box.children, function (r) { if (r.classList.contains('rc')) out.push(r); });
    } else if (scope === 'view' && (t === 'arch' || t === 'trash')) {
      out = Array.prototype.slice.call(box.querySelectorAll('.fi'));
    } else if (scope === 'pn') {
      out = Array.prototype.slice.call(box.querySelectorAll('.fi'));
    }
    return out.map(function (r) { return { row: r, key: keyOf(r, scope) }; }).filter(function (x) { return x.key; });
  }

  // Which bulk actions a set of keys allows.
  function actionsFor(keys) {
    var types = {};
    keys.forEach(function (k) { types[k[0]] = 1; });
    var a = [];
    var has = function () { for (var i = 0; i < arguments.length; i++) if (types[arguments[i]]) return true; return false; };
    if (adm() && has('v', 'f', 't')) a.push(['rs', z('استعادة المحدد', 'Restore selected'), '']);
    if (adm() && has('q')) a.push(['done', z('تعليم كمكتمل', 'Mark completed'), '']);
    if (has('v', 'f', 'd', 'r', 'q')) a.push(['dl', z('تنزيل المحدد', 'Download selected'), '']);
    if (adm() && has('v', 'f', 'd', 'r')) a.push(['del', z('حذف المحدد', 'Delete selected'), 'bk-red']);
    if (adm() && has('t')) a.push(['forever', z('حذف نهائي للمحدد', 'Delete selected forever'), 'bk-red']);
    return a;
  }

  function countText(n) { return en() ? n + ' selected' : (n === 1 ? 'ملف واحد محدد' : n === 2 ? 'ملفان محددان' : n + (n <= 10 ? ' ملفات محددة' : ' ملفًا محددًا')); }

  function barHTML(scope, all, chosen) {
    var n = chosen.length;
    var allOn = all.length && n === all.length;
    var acts = n ? actionsFor(chosen) : [];
    return '<div class="bk-bar" data-bk-scope="' + scope + '">' +
      '<label class="bk-all"><input type="checkbox" class="fi-sel" data-bk-all="' + scope + '"' + (allOn ? ' checked' : '') + '> ' + z('تحديد الكل', 'Select all') + '</label>' +
      '<span class="bk-n">' + (n ? countText(n) : z('حدّد الملفات بالمربعات', 'Tick files to select them')) + '</span>' +
      acts.map(function (a) { return '<button type="button" class="lk bk-btn ' + a[2] + '" id="bka-' + a[0] + '-' + scope + '" data-bka="' + a[0] + '" data-bk-scope="' + scope + '">' + a[1] + '</button>'; }).join('') +
      (n ? '<button type="button" class="lk bk-x" data-bk-clear="' + scope + '">' + z('إلغاء التحديد', 'Clear') + '</button>' : '') +
      '</div>';
  }

  // Bar for the current-documents tab: it works on the page's own selection (sel), which already drives Download and Share.
  function curBar(box) {
    var ids = Array.prototype.map.call(box.querySelectorAll('[data-sel]'), function (x) { return x.getAttribute('data-sel'); });
    if (!ids.length || !adm()) return;
    var n = ids.filter(function (i) { return sel.has(i); }).length;
    var on = n === ids.length;
    var acts = n ? [['ref', z('نقل المحدد إلى المرجعية', 'Move selected to reference'), ''], ['cdel', z('حذف المحدد', 'Delete selected'), 'bk-red']] : [];
    var h = '<div class="bk-bar" data-bk-scope="cur">' +
      '<label class="bk-all"><input type="checkbox" class="fi-sel" data-bk-all="cur"' + (on ? ' checked' : '') + '> ' + z('تحديد الكل', 'Select all') + '</label>' +
      '<span class="bk-n">' + (sel.size ? countText(sel.size) : z('حدّد الملفات بالمربعات', 'Tick files to select them')) + '</span>' +
      acts.map(function (a) { return '<button type="button" class="lk bk-btn ' + a[2] + '" id="bka-' + a[0] + '-cur" data-bka="' + a[0] + '" data-bk-scope="cur">' + a[1] + '</button>'; }).join('') +
      (sel.size ? '<button type="button" class="lk bk-x" data-bk-clear="cur">' + z('إلغاء التحديد', 'Clear') + '</button>' : '') +
      '</div>';
    box.insertAdjacentHTML('afterbegin', h);
  }

  // Put tick boxes and the bar into a container after the page has drawn it.
  function decorate(box, scope) {
    if (!box) return;
    var old = box.querySelector(':scope > .bk-bar');
    if (old) old.remove();
    var items = rowsOf(box, scope);
    var set = S[scope];
    var present = new Set(items.map(function (x) { return x.key; }));
    Array.from(set).forEach(function (k) { if (!present.has(k)) set.delete(k); });
    if (!items.length) return;
    items.forEach(function (x) {
      if (x.row.querySelector(':scope > .bk-cb, :scope > .rc-h > .bk-cb')) return;
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'fi-sel bk-cb';
      cb.setAttribute('data-bk', x.key);
      cb.setAttribute('data-bk-scope', scope);
      cb.setAttribute('aria-label', z('تحديد', 'Select'));
      cb.checked = set.has(x.key);
      var head = x.row.querySelector(':scope > .rc-h');
      if (head) head.insertBefore(cb, head.firstChild); else x.row.insertBefore(cb, x.row.firstChild);
      x.row.classList.toggle('bk-on', cb.checked);
    });
    // One box per folder in Reference Documents, to choose everything in that folder.
    if (scope === 'view' && tab === 'arch') {
      box.querySelectorAll('.grp').forEach(function (g) {
        var gh = g.querySelector('.gh');
        var ks = rowsOf(g, 'view').map(function (x) { return x.key; });
        if (!gh || !ks.length) return;
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'fi-sel bk-cb bk-grp';
        cb.setAttribute('data-bk-grp', ks.join('\n'));
        cb.setAttribute('aria-label', z('تحديد كل ملفات المجلد', 'Select the whole folder'));
        cb.checked = ks.every(function (k) { return set.has(k); });
        gh.insertBefore(cb, gh.firstChild);
      });
    }
    var all = items.map(function (x) { return x.key; });
    box.insertAdjacentHTML('afterbegin', barHTML(scope, all, all.filter(function (k) { return set.has(k); })));
  }

  // Refresh only the bar and the boxes, without redrawing the list (keeps folders open and the scroll position).
  function refresh(scope) {
    var box = scope === 'pn' ? document.getElementById('pn') : document.getElementById('view');
    if (!box) return;
    box.querySelectorAll('[data-bk]').forEach(function (cb) {
      cb.checked = S[scope].has(cb.getAttribute('data-bk'));
      var row = cb.closest('.fi,.rc');
      if (row) row.classList.toggle('bk-on', cb.checked);
    });
    box.querySelectorAll('[data-bk-grp]').forEach(function (cb) {
      cb.checked = cb.getAttribute('data-bk-grp').split('\n').every(function (k) { return S[scope].has(k); });
    });
    var all = rowsOf(box, scope).map(function (x) { return x.key; });
    var old = box.querySelector(':scope > .bk-bar');
    var tmp = document.createElement('div');
    tmp.innerHTML = barHTML(scope, all, all.filter(function (k) { return S[scope].has(k); }));
    if (old) old.replaceWith(tmp.firstChild); else box.insertBefore(tmp.firstChild, box.firstChild);
  }

  function after() {
    var t = typeof tab !== 'undefined' ? tab : '';
    var p = typeof pn !== 'undefined' ? pn : '';
    if (t !== lastTab) { S.view.clear(); lastTab = t; }
    if (p !== lastPn) { S.pn.clear(); lastPn = p; }
    var view = document.getElementById('view');
    if (view) {
      if (t === 'cur') curBar(view);
      else if (t === 'arch' || t === 'trash' || t === 'rec' || t === 'req') decorate(view, 'view');
    }
    var pnl = document.getElementById('pn');
    if (pnl && pnl.style.display !== 'none') decorate(pnl, 'pn');
  }

  var _r = window.render;
  window.render = function () { var o = _r.apply(this, arguments); try { after(); } catch (e) { console.error('bulk', e); } return o; };

  // ---------- The work ----------

  // Run groups at the same time, but the jobs of one group one after another (several versions of one document).
  async function byGroup(keys, groupOf, job) {
    var groups = {};
    keys.forEach(function (k) { var g = groupOf(k); (groups[g] = groups[g] || []).push(k); });
    var names = Object.keys(groups), ok = 0, bad = 0;
    for (var i = 0; i < names.length; i += 6) {
      await Promise.all(names.slice(i, i + 6).map(async function (g) {
        for (var j = 0; j < groups[g].length; j++) {
          try { await job(groups[g][j], groups[g]); ok++; } catch (e) { console.error('bulk', e); bad++; }
        }
      }));
    }
    return { ok: ok, bad: bad };
  }

  // Restore old versions as current. Only one version of a document can be current: the newest chosen one wins.
  async function restoreVersions(vkeys) {
    var by = {};
    vkeys.forEach(function (k) { var p = k.split(':'); (by[p[0]] = by[p[0]] || []).push(+p[1]); });
    var ok = 0, skipped = 0, bad = 0;
    await Promise.all(Object.keys(by).map(async function (id) {
      var d = docs.get(id); if (!d) { bad++; return; }
      var idx = by[id].sort(function (a, b) { return a - b; }), n = idx[0], v = d.versions[n];
      skipped += idx.length - 1;
      if (!v) { bad++; return; }
      var now = Date.now();
      var nd = Object.assign({}, d, {
        current: Object.assign({}, v, { at: now }),
        versions: [Object.assign({}, d.current, { archivedAt: now })].concat(d.versions.filter(function (_, k) { return k !== n; }))
      });
      delete nd.current.archivedAt;
      try { await db.doc('docs/' + id).set(nd); docs.set(id, nd); addLog('Restored', v.name); ok++; } catch (e) { console.error('bulk', e); bad++; }
    }));
    return { ok: ok, bad: bad, skipped: skipped };
  }

  // Move old versions to the trash, one write per document (indexes stay right).
  async function deleteVersions(vkeys) {
    var by = {};
    vkeys.forEach(function (k) { var p = k.split(':'); (by[p[0]] = by[p[0]] || []).push(+p[1]); });
    var ok = 0, bad = 0;
    await Promise.all(Object.keys(by).map(async function (id) {
      var d = docs.get(id); if (!d) { bad++; return; }
      var drop = new Set(by[id]), now = Date.now();
      var gone = d.versions.filter(function (_, j) { return drop.has(j); });
      var nd = Object.assign({}, d, { versions: d.versions.filter(function (_, j) { return !drop.has(j); }) });
      try {
        await Promise.all(gone.map(function (v, j) {
          return db.doc('trash/v~' + id + '~' + now + '-' + j).set({ coll: 'ver', oid: id, data: v, at: now, by: me, name: v.name });
        }).concat([db.doc('docs/' + id).set(nd)]));
        docs.set(id, nd);
        gone.forEach(function (v) { addLog('Deleted', v.name); });
        ok += gone.length;
      } catch (e) { console.error('bulk', e); bad += gone.length; }
    }));
    return { ok: ok, bad: bad };
  }

  async function setRef(ids, on) {
    return byGroup(ids, function (k) { return k; }, async function (id) {
      var d = docs.get(id); if (!d) throw new Error('missing');
      var nd = Object.assign({}, d, { ref: on });
      await db.doc('docs/' + id).set(nd); docs.set(id, nd);
      addLog(on ? 'Reference' : 'Restored', d.current.name);
    });
  }

  function fileOf(k) {
    var id = k.slice(2);
    switch (k[0]) {
      case 'v': case 'f': case 'd': return pick(id);
      case 'r': { var x = recs.get(id); return x && x.file; }
      case 'q': { var y = reqs.get(id); return y && y.file; }
    }
    return null;
  }

  async function download(keys) {
    var ok = 0, none = 0;
    for (var i = 0; i < keys.length; i++) {
      var f = fileOf(keys[i]);
      if (!f || !f.aid) { none++; continue; }
      try { await save(f.name, await blobOf(f)); ok++; } catch (e) { console.error('bulk', e); }
      if (i < keys.length - 1) await sleep(500);
    }
    return { ok: ok, none: none };
  }

  function plural(n) { return en() ? n + (n === 1 ? ' file' : ' files') : (n === 1 ? 'ملف واحد' : n === 2 ? 'ملفان' : n + (n <= 10 ? ' ملفات' : ' ملفًا')); }
  function report(verbAr, verbEn, res, extra) {
    var m = en() ? verbEn + ': ' + plural(res.ok) : verbAr + ': ' + plural(res.ok);
    if (res.bad) m += en() ? ' · ' + res.bad + ' failed, try again' : ' · تعذّر ' + res.bad + '، حاول مرة أخرى';
    if (extra) m += ' · ' + extra;
    toast(m);
  }

  // Everything a bar button does. busy.js wraps this so the button stays locked until it has finished.
  window.__bulkRun = async function (act, scope) {
    var keys = scope === 'cur' ? Array.from(sel) : Array.from(S[scope]);
    if (!keys.length) return;
    var of = function (c) { return keys.filter(function (k) { return k[0] === c; }).map(function (k) { return k.slice(2); }); };
    var n = keys.length, res;

    if (act === 'dl') {
      try { res = await download(keys); } finally { S[scope].clear(); render(); }
      return report('تم التنزيل', 'Downloaded', { ok: res.ok, bad: 0 }, res.none ? (en() ? res.none + ' without a file' : res.none + ' بدون ملف') : '');
    }
    if (!adm()) return toast(z('هذا الإجراء للمسؤول فقط', 'Admin only'));

    if (act === 'rs') {
      if (!await ask(z('استعادة ' + plural(n) + '؟ النسخ القديمة تصبح حالية، والنسخ الحالية تنتقل إلى المرجعية.', 'Restore ' + plural(n) + '? Old versions become current and the current ones move to reference.'))) return;
      var r1 = { ok: 0, bad: 0, skipped: 0 };
      var v = of('v'), f = of('f'), t = of('t');
      if (v.length) r1 = await restoreVersions(v);
      if (f.length) { var r2 = await setRef(f, false); r1.ok += r2.ok; r1.bad += r2.bad; }
      if (t.length) {
        var r3 = await byGroup(t, function (id) { var x = trash.get(id); return x ? x.coll + ':' + x.oid : id; }, function (id) { return trashRestore(id); });
        r1.ok += r3.ok; r1.bad += r3.bad;
      }
      S[scope].clear(); render();
      return report('تمت الاستعادة', 'Restored', r1, r1.skipped ? z('تُركت ' + r1.skipped + ' نسخة لأن الملف نفسه له نسخة أحدث مختارة', r1.skipped + ' skipped: a newer chosen version of the same file was restored') : '');
    }
    if (act === 'del') {
      if (!await ask(z('نقل ' + plural(n) + ' إلى سلة المهملات؟', 'Move ' + plural(n) + ' to the Trash?'))) return;
      var d1 = { ok: 0, bad: 0 };
      var vv = of('v'), ff = of('f').concat(of('d')), rr = of('r');
      if (vv.length) d1 = await deleteVersions(vv);
      if (ff.length) { var d2 = await byGroup(ff, function (k) { return k; }, function (id) { return trashItem('docs', id); }); d1.ok += d2.ok; d1.bad += d2.bad; }
      if (rr.length) { var d3 = await byGroup(rr, function (k) { return k; }, function (id) { return trashItem('rec', id); }); d1.ok += d3.ok; d1.bad += d3.bad; }
      S[scope].clear(); render();
      return report('نُقل إلى المهملات', 'Moved to Trash', d1);
    }
    if (act === 'forever') {
      if (!await ask(z('حذف ' + plural(n) + ' نهائيًا؟ لا يمكن التراجع عن ذلك.', 'Delete ' + plural(n) + ' forever? This cannot be undone.'))) return;
      var f1 = await byGroup(of('t'), function (k) { return k; }, function (id) { return trashForever(id, true); });
      S[scope].clear(); render();
      return report('حُذف نهائيًا', 'Deleted forever', f1);
    }
    if (act === 'done') {
      var q1 = await byGroup(of('q'), function (k) { return k; }, function (id) { return db.doc('req/' + id).update({ done: true, doneBy: me }); });
      S[scope].clear(); render();
      return report('تم التعليم كمكتمل', 'Marked completed', q1);
    }
    if (act === 'ref') {
      var c1 = await setRef(keys, true);
      sel.clear(); render();
      return report('نُقل إلى المرجعية', 'Moved to reference', c1);
    }
    if (act === 'cdel') {
      if (!await ask(z('نقل ' + plural(n) + ' إلى سلة المهملات؟', 'Move ' + plural(n) + ' to the Trash?'))) return;
      var c2 = await byGroup(keys, function (k) { return k; }, function (id) { return trashItem('docs', id); });
      sel.clear(); render();
      return report('نُقل إلى المهملات', 'Moved to Trash', c2);
    }
  };

  // ---------- Clicks ----------
  // Handled here and stopped, so the page's own click handler (which opens and closes folders) does not also react.
  function onClick(e) {
    var el = e.target;
    if (!el || !el.closest) return;
    var cb = el.closest('[data-bk],[data-bk-all],[data-bk-grp],[data-bk-clear],[data-bka],.bk-all');
    if (!cb) return;
    e.stopPropagation();
    if (cb.classList.contains('bk-all') && cb.tagName === 'LABEL') return; // the click reaches the box inside it next
    var scope = cb.getAttribute('data-bk-scope') || cb.getAttribute('data-bk-all') || cb.getAttribute('data-bk-clear') ||
      (cb.closest('#pn') ? 'pn' : 'view');

    if (cb.hasAttribute('data-bk')) {
      var k = cb.getAttribute('data-bk');
      if (cb.checked) S[scope].add(k); else S[scope].delete(k);
      return refresh(scope);
    }
    if (cb.hasAttribute('data-bk-grp')) {
      var ks = cb.getAttribute('data-bk-grp').split('\n');
      ks.forEach(function (k) { if (cb.checked) S.view.add(k); else S.view.delete(k); });
      return refresh('view');
    }
    if (cb.hasAttribute('data-bk-all')) {
      if (scope === 'cur') {
        var ids = Array.prototype.map.call(document.querySelectorAll('#view [data-sel]'), function (x) { return x.getAttribute('data-sel'); });
        ids.forEach(function (i) { if (cb.checked) sel.add(i); else sel.delete(i); });
        return render();
      }
      var box = scope === 'pn' ? document.getElementById('pn') : document.getElementById('view');
      rowsOf(box, scope).forEach(function (x) { if (cb.checked) S[scope].add(x.key); else S[scope].delete(x.key); });
      return refresh(scope);
    }
    if (cb.hasAttribute('data-bk-clear')) {
      if (scope === 'cur') { sel.clear(); return render(); }
      S[scope].clear();
      return refresh(scope);
    }
    if (cb.hasAttribute('data-bka')) {
      window.__bulkRun(cb.getAttribute('data-bka'), scope).catch(function (err) { console.error('bulk', err); try { bn(String(err && err.message || err)); } catch (x) {} });
    }
  }
  ['view', 'pn'].forEach(function (id) { var b = document.getElementById(id); if (b) b.addEventListener('click', onClick); });

  var css = document.createElement('style');
  css.textContent = [
    '.bk-bar{position:sticky;top:8px;z-index:6;display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px;margin:0 0 12px;',
    'background:var(--card,#fff);border:1px solid var(--ln,#e2e9f0);border-radius:12px;box-shadow:0 6px 18px rgba(16,40,70,.08)}',
    '.bk-all{display:inline-flex;align-items:center;gap:8px;font-weight:600;cursor:pointer;color:var(--tx,#1b2b3a);margin-inline-end:4px}',
    '.bk-n{color:var(--mut,#6b7c8c);font-size:13px;margin-inline-end:auto}',
    '.bk-bar .bk-btn{font-weight:600}',
    '.bk-bar .bk-red{color:#d64545;border-color:#d6454566}',
    '.bk-bar .bk-x{color:var(--mut,#6b7c8c)}',
    '.fi>.bk-cb,.rc>.bk-cb,.rc-h>.bk-cb{margin-inline-end:10px;align-self:center}',
    '.gh>.bk-grp{margin-inline-end:8px;vertical-align:-3px}',
    '.fi.bk-on,.rc.bk-on{background:rgba(46,155,214,.08)}',
    '@media (max-width:600px){.bk-bar{top:4px;padding:8px}.bk-n{flex-basis:100%;order:5}}'
  ].join('');
  document.head.appendChild(css);
})();
