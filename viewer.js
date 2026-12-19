/* AMRAN Documents: معاينة كـ PDF + اختيار صيغة التنزيل.
   يعتمد على الدوال العامة في الصفحة: pick() و blobOf() و save().
   ملف الأصل المرفوع لا يُعدَّل أبداً؛ التحويل يحدث داخل المتصفح فقط، ولا يُرسل أي ملف إلى خادم خارجي.
   المكتبات مفتوحة المصدر ومجانية: pdf-lib (MIT) و html2canvas (MIT) و jsPDF (MIT) و docx-preview (MIT) و SheetJS (Apache-2.0). */
(function () {
  'use strict';

  var CDN = 'https://cdn.jsdelivr.net/npm/';
  var LIBS = {
    pdflib: [CDN + 'pdf-lib@1.17.1/dist/pdf-lib.min.js', function () { return window.PDFLib; }],
    html2canvas: [CDN + 'html2canvas@1.4.1/dist/html2canvas.min.js', function () { return window.html2canvas; }],
    jspdf: [CDN + 'jspdf@2.5.1/dist/jspdf.umd.min.js', function () { return window.jspdf && window.jspdf.jsPDF; }],
    // docx-preview 0.4.1: right-to-left paragraphs, vertical table text, headers and footers drawn like Word.
    docx: [CDN + 'docx-preview@0.4.1/dist/docx-preview.min.js', function () { return window.docx; }],
    // html-to-image draws a page with the browser's own engine (an SVG snapshot), so the PDF looks exactly like the preview:
    // Arabic stays joined and right-to-left, and vertical or rotated text keeps its direction (html2canvas turned it round).
    h2i: [CDN + 'html-to-image@1.11.13/dist/html-to-image.js', function () { return window.htmlToImage; }],
    xlsx: [CDN + 'xlsx@0.18.5/dist/xlsx.full.min.js', function () { return window.XLSX; }]
  };
  var MIME = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp'
  };
  var loads = {};
  var pdfCache = new Map(); // مفتاح المستند/النسخة -> Promise<Blob> لملف PDF

  function extOf(name) { var m = /\.([^.]+)$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; }
  function baseOf(name) { return (name || 'document').replace(/\.[^.]+$/, ''); }
  function kindOf(ext) {
    if (ext === 'pdf') return 'pdf';
    if (ext === 'docx') return 'docx';
    if (ext === 'xlsx' || ext === 'xls') return 'xlsx';
    if (MIME[ext]) return 'image';
    return 'other';
  }
  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function btn(text, cls, fn) {
    var b = h('button', 'vw-btn' + (cls ? ' ' + cls : ''), text);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  }
  function errText(e) { return (e && e.message) || String(e); }
  // اللغة الحالية للصفحة (lang="en" للإنجليزية). النص العربي يبقى كما هو في النسخة العربية.
  function en() { return document.documentElement.lang === 'en'; }
  function tx(ar, english) { return en() ? english : ar; }

  function loadLib(key) {
    if (!loads[key]) {
      loads[key] = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = LIBS[key][0];
        s.onload = function () {
          var lib = LIBS[key][1]();
          if (lib) resolve(lib); else reject(new Error(tx('تعذّر تهيئة مكتبة المعاينة', 'Could not initialise the preview library')));
        };
        s.onerror = function () { delete loads[key]; reject(new Error(tx('تعذّر تحميل مكتبة المعاينة', 'Could not load the preview library'))); };
        document.head.appendChild(s);
      });
    }
    return loads[key];
  }

  /* ---------- التحويل إلى PDF ---------- */
  function imageToPdf(name, bytes) {
    return loadLib('pdflib').then(function (L) {
      return createImageBitmap(new Blob([bytes], { type: MIME[extOf(name)] })).then(function (bmp) {
        var c = h('canvas');
        c.width = bmp.width; c.height = bmp.height;
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(bmp, 0, 0);
        return new Promise(function (res) { c.toBlob(res, 'image/jpeg', 0.92); });
      }).then(function (jpg) {
        return jpg.arrayBuffer();
      }).then(function (buf) {
        return L.PDFDocument.create().then(function (doc) {
          return doc.embedJpg(new Uint8Array(buf)).then(function (img) {
            var page = doc.addPage([img.width, img.height]);
            page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
            return doc.save();
          });
        });
      }).then(function (out) {
        return new Blob([out], { type: MIME.pdf });
      });
    });
  }

  // أعلى دقة آمنة للرسم: حتى 3 أضعاف، مع حدّ لمساحة اللوحة حتى لا تفشل على الجوال.
  var MAX_PX = 16e6;
  function scaleFor(w, h) { return Math.max(1, Math.min(3, Math.sqrt(MAX_PX / Math.max(1, w * h)))); }
  var PX2MM = 25.4 / 96;

  // يرسم المحتوى إلى صورة عالية الدقة داخل PDF.
  // إذا كان للمحتوى صفحات (صفحات Word) تُرسم كل صفحة وحدها بمقاسها الحقيقي، فيبقى النص واضحاً ولا ينقطع سطر بين صفحتين.
  // Picture of one element, drawn by the browser itself. html2canvas is only a fallback if that fails.
  function snap(el, scale, extra) {
    return loadLib('h2i').then(function (H) {
      return H.toCanvas(el, Object.assign({ pixelRatio: scale, backgroundColor: '#ffffff', cacheBust: false }, extra || {}))
        .catch(function () { return H.toCanvas(el, Object.assign({ pixelRatio: scale, backgroundColor: '#ffffff', cacheBust: false, skipFonts: true }, extra || {})); });
    }).then(function (c) {
      if (!c || !c.width || !c.height) throw new Error('empty');
      return c;
    }).catch(function () {
      return loadLib('html2canvas').then(function (h2c) { return h2c(el, { scale: scale, useCORS: true, backgroundColor: '#ffffff' }); });
    });
  }

  function htmlToPdf(fill, pageSel) {
    return loadLib('jspdf').then(function (JsPDF) {
      var host = h('div', 'vw-host');
      if (pageSel) { host.style.padding = '0'; host.style.width = 'auto'; host.style.background = 'transparent'; }
      document.body.appendChild(host);
      return Promise.resolve(fill(host)).then(function () {
        return document.fonts && document.fonts.ready ? document.fonts.ready.catch(function () {}) : null;
      }).then(function () {
        var pages = pageSel ? Array.prototype.slice.call(host.querySelectorAll(pageSel)) : [];
        if (pages.length) {
          var pdf = null;
          return pages.reduce(function (chain, pg) {
            return chain.then(function () {
              var w = pg.offsetWidth, ht = pg.offsetHeight;
              var cs = getComputedStyle(pg);
              var pageH = parseFloat(cs.minHeight) || Math.round(w * 1.4142);
              var padT = parseFloat(cs.paddingTop) || 0, padB = parseFloat(cs.paddingBottom) || 0;
              return snap(pg, scaleFor(w, ht)).then(function (canvas) {
                var k = canvas.width / w; // canvas pixels per CSS pixel
                var wmm = w * PX2MM, hmm = pageH * PX2MM, fmt = [wmm, hmm], o = wmm > hmm ? 'landscape' : 'portrait';
                var ctx = canvas.getContext('2d');
                // Move a cut up to the nearest blank row, so a line of text is never split between two pages.
                function cleanCut(y, minY) {
                  var band = Math.min(Math.round(pageH * 0.15 * k), y - minY);
                  if (band <= 0) return y;
                  var data = ctx.getImageData(0, y - band, canvas.width, band).data, rowLen = canvas.width * 4;
                  for (var r = band - 1; r >= 0; r--) {
                    var white = true;
                    for (var x = 0; x < rowLen; x += 16) { if (data[r * rowLen + x] < 235 || data[r * rowLen + x + 1] < 235 || data[r * rowLen + x + 2] < 235) { white = false; break; } }
                    if (white) return y - band + r;
                  }
                  return y;
                }
                // The page fits on one sheet (the usual case): put it on the sheet whole, header and footer included.
                if (ht <= pageH + 2) {
                  if (!pdf) pdf = new JsPDF({ unit: 'mm', format: fmt, orientation: o, compress: true });
                  else pdf.addPage(fmt, o);
                  pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, wmm, ht * PX2MM, undefined, 'FAST');
                  return;
                }
                var y = 0, first = true;
                while (y < canvas.height - 2) {
                  var top = first ? 0 : padT * k;               // where the slice sits on the page
                  var room = (pageH - padB) * k - top;           // space for content on this page
                  var end = y + room >= canvas.height ? canvas.height : cleanCut(Math.round(y + room), y + room * 0.5);
                  var part = document.createElement('canvas');
                  part.width = canvas.width; part.height = Math.round(pageH * k);
                  var pc = part.getContext('2d');
                  pc.fillStyle = '#fff'; pc.fillRect(0, 0, part.width, part.height);
                  pc.drawImage(canvas, 0, y, canvas.width, end - y, 0, top, canvas.width, end - y);
                  if (!pdf) pdf = new JsPDF({ unit: 'mm', format: fmt, orientation: o, compress: true });
                  else pdf.addPage(fmt, o);
                  pdf.addImage(part.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, wmm, hmm, undefined, 'FAST');
                  y = end; first = false;
                }
              });
            });
          }, Promise.resolve()).then(function () { return pdf.output('blob'); });
        }
        var sc = scaleFor(host.scrollWidth, host.scrollHeight);
        return snap(host, sc, { width: host.scrollWidth, height: host.scrollHeight }).then(function (canvas) {
          var pdf = new JsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
          var margin = 8;
          var imgW = 210 - margin * 2;
          var pxPerMm = canvas.width / imgW;
          var sliceH = Math.floor((297 - margin * 2) * pxPerMm);
          for (var y = 0, first = true; y < canvas.height; y += sliceH, first = false) {
            var part = h('canvas');
            part.width = canvas.width;
            part.height = Math.min(sliceH, canvas.height - y);
            part.getContext('2d').drawImage(canvas, 0, y, canvas.width, part.height, 0, 0, canvas.width, part.height);
            if (!first) pdf.addPage();
            pdf.addImage(part.toDataURL('image/jpeg', 0.95), 'JPEG', margin, margin, imgW, part.height / pxPerMm, undefined, 'FAST');
          }
          return pdf.output('blob');
        });
      }).finally(function () { host.remove(); });
    });
  }

  // Same settings for the on-screen view and for the PDF, so both show the document the same way.
  var DOCX_OPT = {
    breakPages: true, ignoreLastRenderedPageBreak: false, ignoreWidth: false, ignoreHeight: false, ignoreFonts: false,
    renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true, renderComments: false,
    renderChanges: false, experimental: true, trimXmlDeclaration: true, useBase64URL: true
  };
  // A picture turned a quarter round in Word takes the space of its turned shape; give it that space here too.
  function fixDocx(root) {
    root.querySelectorAll('img[style*="rotate"]').forEach(function (im) {
      var m = /rotate\((-?[\d.]+)deg\)/.exec(im.style.transform || '');
      if (!m) return;
      var a = ((parseFloat(m[1]) % 360) + 360) % 360;
      if (a !== 90 && a !== 270) return;
      var w = parseFloat(im.style.width) || im.offsetWidth, ht = parseFloat(im.style.height) || im.offsetHeight;
      if (!w || !ht || im.style.position === 'absolute') return;
      var dv = (w - ht) / 2, dh = (ht - w) / 2;
      im.style.marginTop = dv + 'px'; im.style.marginBottom = dv + 'px';
      im.style.marginLeft = dh + 'px'; im.style.marginRight = dh + 'px';
    });
  }
  function renderDocx(bytes, host, wrap) {
    return loadLib('docx').then(function (docx) {
      return docx.renderAsync(new Blob([bytes], { type: MIME.docx }), host, null, Object.assign({ inWrapper: !!wrap }, DOCX_OPT));
    }).then(function () {
      var imgs = Array.prototype.slice.call(host.querySelectorAll('img'));
      return Promise.all(imgs.map(function (i) { return i.complete ? null : new Promise(function (r) { i.onload = i.onerror = r; setTimeout(r, 4000); }); }));
    }).then(function () { fixDocx(host); });
  }

  function docxToPdf(bytes) {
    return htmlToPdf(function (host) { return renderDocx(bytes, host, false); }, 'section.docx');
  }

  function xlsxToPdf(bytes) {
    return htmlToPdf(function (host) {
      return loadLib('xlsx').then(function (X) {
        var wb = X.read(bytes, { type: 'array' });
        wb.SheetNames.forEach(function (sn) {
          var sec = h('section');
          sec.appendChild(h('h3', '', sn));
          sec.insertAdjacentHTML('beforeend', X.utils.sheet_to_html(wb.Sheets[sn]));
          host.appendChild(sec);
        });
      });
    });
  }

  // يحوّل الملف إلى PDF للمعاينة. ملف PDF يُعاد كما هو.
  function toPdf(name, bytes) {
    var kind = kindOf(extOf(name));
    if (kind === 'pdf') return Promise.resolve(new Blob([bytes], { type: MIME.pdf }));
    if (kind === 'image') return imageToPdf(name, bytes);
    if (kind === 'docx') return docxToPdf(bytes);
    if (kind === 'xlsx') return xlsxToPdf(bytes);
    return Promise.reject(new Error(tx('لا توجد نسخة PDF لهذا النوع من الملفات', 'No PDF version is available for this file type')));
  }

  // نسخة PDF مخزّنة مؤقتاً لكل مستند/نسخة حتى لا يُعاد التحويل عند كل فتح.
  function pdfFor(key, v) {
    if (!pdfCache.has(key)) {
      var p = blobOf(v).then(function (bytes) { return toPdf(v.name, bytes); });
      pdfCache.set(key, p);
      p.catch(function () { pdfCache.delete(key); });
    }
    return pdfCache.get(key);
  }

  /* ---------- واجهة النافذة ---------- */
  function injectCss() {
    if (document.getElementById('vw-css')) return;
    var s = h('style');
    s.id = 'vw-css';
    s.textContent = [
      '.vw-ov{position:fixed;inset:0;z-index:100000;background:rgba(10,20,30,.55);display:flex;align-items:center;justify-content:center;padding:12px;direction:rtl;font:14px system-ui,-apple-system,"Segoe UI",sans-serif}',
      '.vw-box{background:#fff;color:#111;border-radius:12px;width:min(960px,100%);height:88vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,.3)}',
      '.vw-pick{height:auto;width:min(420px,100%);padding:18px}',
      '.vw-pick h4{margin:0 0 6px;font-size:16px}',
      '.vw-name{color:#556;word-break:break-all;margin-bottom:10px}',
      '.vw-bar{display:flex;gap:8px;align-items:center;padding:10px 14px;border-bottom:1px solid #e3e7ec;flex-wrap:wrap}',
      '.vw-title{flex:1;min-width:120px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.vw-btn{border:1px solid #c5ccd6;background:#fff;color:#0d3b66;border-radius:8px;padding:6px 12px;cursor:pointer;font:inherit;text-decoration:none;display:inline-block}',
      '.vw-btn.p{background:#0d3b66;color:#fff;border-color:#0d3b66}',
      '.vw-opt{display:block;width:100%;margin:8px 0;text-align:start}',
      '.vw-body{flex:1;position:relative;background:#f3f5f8;min-height:0}',
      '.vw-body iframe{width:100%;height:100%;border:0}',
      '.vw-doc{position:absolute;inset:0;overflow:auto;direction:ltr}',
      '.vw-img{position:absolute;inset:0;overflow:auto;background:#e9edf2;padding:12px;text-align:center}',
      '.vw-img img{max-width:100%;height:auto;box-shadow:0 2px 10px rgba(0,0,0,.18);background:#fff}',
      '.vw-doc .docx-wrapper{padding:16px 12px;background:#e9edf2}',
      '.vw-doc .docx-wrapper>section.docx{margin-bottom:16px;box-shadow:0 2px 10px rgba(0,0,0,.18)}',
      '.vw-msg{padding:24px;text-align:center}',
      '.vw-status{margin-top:8px;color:#556;min-height:1em}',
      // direction:ltr: the page is right-to-left in Arabic, and the document must not inherit that (it mirrored whole pages).
      '.vw-host{position:absolute;left:0;top:0;z-index:0;width:794px;background:#fff;color:#000;padding:24px;font-size:12px;direction:ltr;text-align:left}',
      '.vw-host table{border-collapse:collapse;margin-bottom:16px}',
      '.vw-host td,.vw-host th{border:1px solid #999;padding:3px 6px}',
      '.vw-host h3{font-size:15px;margin:14px 0 6px}',
      '@media (max-width:600px){.vw-box{height:92vh}.vw-box.vw-pick{height:auto}.vw-title{order:-1;flex-basis:100%}}'
    ].join('');
    document.head.appendChild(s);
  }

  // يعرض صندوقاً فوق الصفحة؛ يُغلق بزر الإغلاق أو بمفتاح Escape أو بالنقر خارج النافذة.
  function showBox(box) {
    injectCss();
    var ov = h('div', 'vw-ov');
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.style.direction = en() ? 'ltr' : 'rtl';
    ov.appendChild(box);
    document.body.appendChild(ov);
    var urls = [];
    function close() {
      document.removeEventListener('keydown', onKey);
      ov.remove();
      setTimeout(function () { urls.forEach(function (u) { URL.revokeObjectURL(u); }); }, 1000);
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    return { close: close, urls: urls };
  }

  // عرض الملف كـ PDF داخل الموقع، مع زر تنزيل.
  function openViewer(key) {
    var v = pick(key);
    if (!v) return;
    var bar = h('div', 'vw-bar');
    var body = h('div', 'vw-body');
    var box = h('div', 'vw-box');
    box.appendChild(bar);
    box.appendChild(body);
    var shown = showBox(box);
    bar.appendChild(h('div', 'vw-title', v.name));
    bar.appendChild(btn(tx('تنزيل', 'Download'), 'p', function () { openPicker(key); }));
    bar.appendChild(btn(tx('إغلاق', 'Close'), '', shown.close));
    body.appendChild(h('div', 'vw-msg', tx('جارٍ تحضير المعاينة…', 'Preparing preview…')));

    // Pictures (photos of invoices, receipts…) are shown as they are, sharp and full width.
    if (kindOf(extOf(v.name)) === 'image') {
      blobOf(v).then(function (bytes) {
        var url = URL.createObjectURL(new Blob([bytes], { type: MIME[extOf(v.name)] }));
        shown.urls.push(url);
        body.innerHTML = '';
        var wrap = h('div', 'vw-img');
        var im = h('img');
        im.src = url; im.alt = v.name;
        wrap.appendChild(im);
        body.appendChild(wrap);
      }).catch(function (e) {
        body.innerHTML = '';
        body.appendChild(h('div', 'vw-msg', tx('تعذّرت المعاينة: ' + errText(e), 'Preview failed: ' + errText(e))));
      });
      return;
    }

    // Word files are shown as their pages, drawn by the browser (sharp, selectable text). The PDF copy is made from these same pages.
    if (kindOf(extOf(v.name)) === 'docx') {
      var doc = h('div', 'vw-doc');
      blobOf(v).then(function (bytes) {
        body.innerHTML = '';
        body.appendChild(doc);
        return renderDocx(bytes, doc, true);
      }).then(function () {
        function fit() {
          var pg = doc.querySelector('section.docx');
          if (!pg) return;
          var wr = doc.querySelector('.docx-wrapper') || doc;
          wr.style.zoom = '';
          var k = Math.min(1, (body.clientWidth - 24) / pg.offsetWidth);
          wr.style.zoom = k < 1 ? String(k) : '';
        }
        fit();
        window.addEventListener('resize', fit);
        var pdfBtn = btn('PDF', '', function () { openPicker(key); });
        pdfBtn.title = tx('تنزيل نسخة PDF مطابقة لما تراه', 'Download a PDF that matches this view');
        bar.insertBefore(pdfBtn, bar.lastChild);
      }).catch(function (e) {
        body.innerHTML = '';
        body.appendChild(h('div', 'vw-msg', tx('تعذّرت المعاينة: ' + errText(e) + '. يمكنك تنزيل الملف من زر «تنزيل».', 'Preview failed: ' + errText(e) + '. You can download the file with the Download button.')));
      });
      return;
    }

    pdfFor(key, v).then(function (pdf) {
      var url = URL.createObjectURL(pdf);
      shown.urls.push(url);
      body.innerHTML = '';
      var fr = h('iframe');
      fr.src = url;
      fr.title = v.name;
      body.appendChild(fr);
      var open = h('a', 'vw-btn', tx('فتح في تبويب جديد', 'Open in new tab'));
      open.href = url;
      open.target = '_blank';
      open.rel = 'noopener';
      bar.appendChild(open);
    }).catch(function (e) {
      body.innerHTML = '';
      body.appendChild(h('div', 'vw-msg', tx('تعذّرت المعاينة: ' + errText(e) + '. يمكنك تنزيل الملف من زر «تنزيل».', 'Preview failed: ' + errText(e) + '. You can download the file with the Download button.')));
    });
  }

  // نافذة اختيار صيغة التنزيل حسب نوع الملف.
  function openPicker(key) {
    var v = pick(key);
    if (!v) return;
    var name = v.name;
    var ext = extOf(name);
    var kind = kindOf(ext);
    var box = h('div', 'vw-box vw-pick');
    var status = h('div', 'vw-status', '');
    var shown = showBox(box);

    box.appendChild(h('h4', '', tx('اختر صيغة التنزيل', 'Choose download format')));
    box.appendChild(h('div', 'vw-name', name));

    var options = [{
      label: tx('الملف الأصلي · ', 'Original file · ') + (ext.toUpperCase() || 'FILE'),
      run: function () { return blobOf(v).then(function (bytes) { return save(name, bytes); }); }
    }];
    if (kind === 'docx' || kind === 'xlsx' || kind === 'image') {
      options.push({
        label: 'PDF',
        run: function () {
          return pdfFor(key, v)
            .then(function (pdf) { return pdf.arrayBuffer(); })
            .then(function (buf) { return save(baseOf(name) + '.pdf', new Uint8Array(buf)); });
        }
      });
    }

    options.forEach(function (o) {
      box.appendChild(btn(o.label, 'vw-opt', function () {
        // One download at a time: every option stays grey and locked until this one has finished.
        if (box.getAttribute('data-run')) return;
        box.setAttribute('data-run', '1');
        var opts = box.querySelectorAll('.vw-opt');
        var me = this, was = me.innerHTML;
        opts.forEach(function (x) { x.disabled = true; if (x !== me) { x.style.opacity = '.55'; x.style.cursor = 'wait'; } });
        me.classList.add('amr-busy');
        me.innerHTML = '<span class="amr-sp" aria-hidden="true"></span>' + tx('جارٍ التحميل…', 'Loading…');
        status.textContent = tx('جارٍ التجهيز…', 'Preparing…');
        o.run().then(function () {
          shown.close();
        }).catch(function (e) {
          box.removeAttribute('data-run');
          opts.forEach(function (x) { x.disabled = false; x.style.opacity = ''; x.style.cursor = ''; });
          me.classList.remove('amr-busy'); me.innerHTML = was;
          status.textContent = tx('تعذّر التحويل: ' + errText(e) + '. الملف الأصلي متاح دائماً.', 'Conversion failed: ' + errText(e) + '. The original file is always available.');
        });
      }));
    });
    box.appendChild(status);
    box.appendChild(btn(tx('إلغاء', 'Cancel'), '', shown.close));
  }

  /* ---------- ربط الأزرار ---------- */
  // إضافة زر «عرض» بجانب كل زر «تنزيل» في الجدول، وتكرار ذلك عند كل إعادة رسم.
  function decorate(root) {
    var label = tx('عرض', 'View');
    root.querySelectorAll('button[data-view]').forEach(function (v) { if (v.textContent !== label) v.textContent = label; });
    root.querySelectorAll('button[data-dl]:not([data-vw])').forEach(function (b) {
      b.setAttribute('data-vw', '');
      var v = h('button', b.className, tx('عرض', 'View'));
      v.type = 'button';
      v.setAttribute('data-view', b.getAttribute('data-dl'));
      b.parentNode.insertBefore(v, b);
    });
  }

  // التقاط النقرات قبل تطبيق الصفحة: «عرض» تفتح المعاينة، و«تنزيل» تفتح اختيار الصيغة.
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('button[data-view],button[data-dl]');
    if (!b) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (b.hasAttribute('data-view')) openViewer(b.getAttribute('data-view'));
    else openPicker(b.getAttribute('data-dl'));
  }, true);

  decorate(document);
  new MutationObserver(function () { decorate(document); })
    .observe(document.body, { childList: true, subtree: true });
})();
