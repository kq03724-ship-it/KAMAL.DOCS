/* Replaces Claude's runtime (claude.use) with Supabase. The app code stays unchanged. */
(function () {
  var cfg = window.AMRAN_CONFIG;
  if (!cfg || /PASTE/.test(cfg.url || '')) {
    document.addEventListener('DOMContentLoaded', function () { document.body.insertAdjacentHTML('afterbegin', '<div style="position:fixed;inset:0;z-index:99999;background:#fff;color:#000;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font:16px system-ui">ضع رابط Supabase والمفتاح في ملف config.js</div>'); });
    return;
  }
  var sb = supabase.createClient(cfg.url, cfg.anon, { auth: { persistSession: true, autoRefreshToken: true } });
  var BUCKET = 'files';
  var PART = 18 * 1048576;
  var sha = async function (s) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(function (x) { return x.toString(16).padStart(2, '0'); }).join(''); };
  var mail = async function (n) { return 'u' + (await sha(n.toLowerCase().trim())).slice(0, 32) + '@amran.app'; };
  var meta = function (u) { var m = (u && u.app_metadata) || {}; return { id: u && u.id, name: m.name || '', role: m.role || 'user' }; };
  var cur = null, ch = null, listeners = new Set();

  // Download a whole collection once. Each listener then keeps its own cache and
  // updates it from realtime events, instead of re-downloading the collection after every change.
  async function fetchRows(c) {
    var res = await sb.from('kv').select('id,data,updated_at').eq('coll', c).order('updated_at', { ascending: false }).limit(3000);
    if (res.error) throw res.error;
    return res.data || [];
  }
  // Apply a listener's sort order and limit to its cached rows.
  function shape(rows, q) {
    rows = rows.slice().sort(function (x, y) { return x.updated_at < y.updated_at ? 1 : x.updated_at > y.updated_at ? -1 : 0; });
    if (q.o) { var f = q.o[0], d = q.o[1] === 'desc' ? -1 : 1; rows.sort(function (a, b) { var x = a.data[f], y = b.data[f]; return (x > y ? 1 : x < y ? -1 : 0) * d; }); }
    if (q.l) rows = rows.slice(0, q.l);
    return rows;
  }
  function snap(rows, prev) {
    var docs = rows.map(function (r) { return { id: r.id, exists: true, data: function () { return r.data; } }; });
    return {
      docs: docs, size: docs.length, empty: !docs.length, forEach: function (f) { docs.forEach(f); },
      docChanges: function () {
        var ch = [], seen = new Set();
        docs.forEach(function (d) { seen.add(d.id); var p = prev.get(d.id); if (p === undefined) ch.push({ type: 'added', doc: d }); else if (p !== JSON.stringify(d.data())) ch.push({ type: 'modified', doc: d }); });
        prev.forEach(function (v, k) { if (!seen.has(k)) ch.push({ type: 'removed', doc: { id: k, data: function () { return JSON.parse(v); } } }); });
        return ch;
      }
    };
  }
  function entry(r) { return { id: r.id, data: r.data, updated_at: r.updated_at, s: JSON.stringify(r.data) }; }
  function emit(L) {
    var rows = shape(Array.from(L.cache.values()), L.q);
    L.cb(snap(rows, L.prev));
    L.prev = new Map(rows.map(function (r) { return [r.id, r.s]; }));
  }
  async function run(L) {
    try {
      var rows = await fetchRows(L.q.c);
      L.cache = new Map(rows.map(function (r) { return [r.id, entry(r)]; }));
      emit(L);
    } catch (e) { if (L.err) L.err(e); }
  }
  // Apply one realtime change to a listener's cache. Returns false when the payload
  // lacks the needed fields, in which case the caller re-downloads the collection.
  function applyChange(L, p) {
    if (!L.cache) return false;
    var n = p.new, o = p.old;
    if (n && n.id != null && n.coll === L.q.c && n.data && typeof n.data === 'object') {
      L.cache.set(n.id, entry({ id: n.id, data: n.data, updated_at: n.updated_at }));
      return true;
    }
    if (o && o.id != null && o.coll != null) {
      if (o.coll === L.q.c) L.cache.delete(o.id);
      return true;
    }
    return false;
  }
  // Coalesce bursts of changes into one UI update (30 ms), or one download (150 ms) when needed.
  function scheduleEmit(L) {
    clearTimeout(L.t);
    if (L.refetch) { L.t = setTimeout(function () { L.refetch = false; run(L); }, 150); return; }
    L.t = setTimeout(function () { if (L.cache) emit(L); }, 30);
  }
  function Q(c) { this.c = c; this.o = null; this.l = null; }
  Q.prototype.orderBy = function (f, d) { this.o = [f, d || 'asc']; return this; };
  Q.prototype.limit = function (n) { this.l = n; return this; };
  Q.prototype.get = async function () { return snap(shape(await fetchRows(this.c), this), new Map()); };
  Q.prototype.onSnapshot = function (cb, err) { var L = { q: this, cb: cb, err: err, prev: new Map() }; listeners.add(L); run(L); return function () { listeners.delete(L); }; };

  function D(p) { var i = p.indexOf('/'); this.c = p.slice(0, i); this.id = p.slice(i + 1); }
  D.prototype.get = async function () {
    var r = await sb.from('kv').select('data').eq('coll', this.c).eq('id', this.id).maybeSingle();
    if (r.error) throw r.error;
    var d = r.data && r.data.data;
    return { exists: !!r.data, id: this.id, data: function () { return d; } };
  };
  D.prototype.set = async function (v) {
    if (this.c === 'users') throw new Error('use admin function');
    var r = await sb.from('kv').upsert({ coll: this.c, id: this.id, data: v, updated_at: new Date().toISOString() });
    if (r.error) throw r.error;
  };
  D.prototype.update = async function (p) { var g = await this.get(); return this.set(Object.assign({}, g.exists ? g.data() : {}, p)); };
  D.prototype.delete = async function () {
    if (this.c === 'users') return window.__admin('delete', { id: this.id });
    var r = await sb.from('kv').delete().eq('coll', this.c).eq('id', this.id); if (r.error) throw r.error;
  };

  // Count requests in progress (window.__amranPending) so buttons stay locked until the server answers.
  window.__amranPending = 0;
  function track(obj, k) {
    var f = obj[k];
    obj[k] = function () {
      window.__amranPending++;
      var p;
      try { p = Promise.resolve(f.apply(this, arguments)); } catch (e) { p = Promise.reject(e); }
      return p.finally(function () { window.__amranPending--; });
    };
  }
  ['get', 'set', 'update', 'delete'].forEach(function (k) { track(D.prototype, k); });
  track(Q.prototype, 'get');

  function start() {
    if (ch) sb.removeChannel(ch);
    ch = sb.channel('kv-' + Date.now()).on('postgres_changes', { event: '*', schema: 'public', table: 'kv' }, function (p) {
      var c = (p.new && p.new.coll) || (p.old && p.old.coll);
      listeners.forEach(function (L) {
        if (c && L.q.c !== c) return;
        if (!applyChange(L, p)) L.refetch = true;
        scheduleEmit(L);
      });
    }).subscribe();
    listeners.forEach(run);
  }

  var assets = {
    // The bucket takes up to 20 MB per object, so bigger files are stored as parts (id.p0, id.p1…) plus a small "PARTS:n" record under id.
    upload: async function (blob) {
      var id = crypto.randomUUID(), st = sb.storage.from(BUCKET), put = async function (k, b) { var r = await st.upload(k, b, { contentType: 'text/plain' }); if (r.error) throw r.error; };
      if (blob.size <= PART) { await put(id, blob); return { id: id }; }
      var n = Math.ceil(blob.size / PART), done = [];
      try { for (var i = 0; i < n; i++) { await put(id + '.p' + i, blob.slice(i * PART, (i + 1) * PART, 'text/plain')); done.push(id + '.p' + i); } await put(id, new Blob(['PARTS:' + n], { type: 'text/plain' })); }
      catch (e) { if (done.length) st.remove(done).catch(function () {}); throw e; }
      return { id: id };
    },
    delete: async function (id) { var ks = [id]; try { var l = await sb.storage.from(BUCKET).list('', { search: id + '.p', limit: 1000 }); (l.data || []).forEach(function (o) { if (o.name.indexOf(id + '.p') === 0) ks.push(o.name); }); } catch (e) {} await sb.storage.from(BUCKET).remove(ks); }
  };
  track(assets, 'upload'); track(assets, 'delete');
  var user = { id: async function () { return cur && cur.id; }, isOwner: function () { return false; }, profiles: function () { return {}; } };
  // Real file type for each download, so a .docx opens as a Word file (not a generic "document").
  var MIME = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ppt: 'application/vnd.ms-powerpoint',
    pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain', csv: 'text/csv',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp'
  };
  var mimeOf = function (n) { var m = /\.([^.]+)$/.exec(n || ''); return (m && MIME[m[1].toLowerCase()]) || 'application/octet-stream'; };
  var downloads = { save: async function (o) { var type = mimeOf(o.filename); var b = o.data instanceof Blob ? (o.data.type ? o.data : new Blob([o.data], { type: type })) : new Blob([o.data], { type: type }); var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = o.filename; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500); } };
  var db = { collection: function (c) { return new Q(c); }, doc: function (p) { return new D(p); } };

  window.claude = { use: async function (n) { return { db: db, assets: assets, user: user, downloads: downloads }[n] || null; } };
  window.__assetText = async function (id) {
    var get = async function (k) { var r = await sb.storage.from(BUCKET).download(k); if (r.error) throw r.error; return r.data.text(); };
    var t = await get(id), m = /^PARTS:(\d+)$/.exec(t.trim());
    if (!m) return t;
    var ps = []; for (var i = 0; i < +m[1]; i++) ps.push(get(id + '.p' + i));
    return (await Promise.all(ps)).join('');
  };
  window.__login = async function (n, c) { var r = await sb.auth.signInWithPassword({ email: await mail(n), password: c }); if (r.error) throw r.error; cur = meta(r.data.user); start(); return cur; };
  window.__session = async function () { var r = await sb.auth.getSession(); if (!r.data.session) return null; cur = meta(r.data.session.user); start(); return cur; };
  window.__logout = function () { try { sb.auth.signOut(); } catch (e) {} Object.keys(localStorage).filter(function (k) { return k.indexOf('sb-') === 0; }).forEach(function (k) { localStorage.removeItem(k); }); };
  window.__admin = async function (action, body) { var r = await sb.functions.invoke('admin-users', { body: Object.assign({ action: action }, body) }); if (r.error) throw r.error; if (r.data && r.data.error) throw new Error(r.data.error); return r.data; };
  track(window, '__assetText'); track(window, '__login'); track(window, '__admin');
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('#lo')) window.__logout(); }, true);
})();

/* Icon only: link icon (no installable app) */
;(function(){try{
var h=document.head;
function L(r,a){var e=document.createElement('link');e.rel=r;for(var k in a)e.setAttribute(k,a[k]);h.appendChild(e);return e}
L('icon',{href:'icon.svg',type:'image/svg+xml'});
var ai=L('apple-touch-icon',{href:'icon.svg'});
var im=new Image();im.onload=function(){try{var c=document.createElement('canvas');c.width=c.height=180;c.getContext('2d').drawImage(im,0,0,180,180);ai.setAttribute('href',c.toDataURL('image/png'))}catch(e){}};im.src='icon.svg';
if('serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(function(r){r.forEach(function(x){x.unregister()})}).catch(function(){});if(window.caches)caches.keys().then(function(k){k.forEach(function(n){if(n.indexOf('amran-docs')===0)caches.delete(n)})}).catch(function(){})}
}catch(e){}})();
