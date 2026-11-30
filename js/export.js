/* NP.export — экспорт: DXF (для лазера), SVG (вектор для CorelDRAW), PNG (для согласования),
   сохранение файлов (File System Access API с фолбэком на скачивание), ZIP для пакетного режима. */
(function (global) {
  'use strict';

  var CUT_COLOR = '#0000ff';
  var ENGRAVE_COLOR = '#ff0000';

  function geom() { return global.NP.geom; }
  function fnum(v, d) { return global.NP.geom.fmtNum(v, d == null ? 3 : d); }

  function safeFileName(name, ext) {
    var n = String(name || 'shildik').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!n) n = 'shildik';
    if (n.length > 120) n = n.slice(0, 120).trim();
    if (ext && n.toLowerCase().slice(-ext.length - 1) !== '.' + ext.toLowerCase()) n += '.' + ext;
    return n;
  }

  /* Нейтральная геометрия для DXF: СК DXF, начало в левом нижнем углу плиты, Y вверх. */
  function buildDrawing(doc, resolved, opts) {
    opts = opts || {};
    var G = geom();
    var p = resolved.plate;
    var H = p.height;
    var entities = [];
    var includeCut = opts.includeCut !== false;
    var includeEngrave = opts.includeEngrave !== false;
    var toDxfY = function (y) { return H - y; };

    /* контур плиты */
    if (includeCut && opts.plateOutline !== false) {
      var out = G.roundRectDxf(p.width, p.height, p.radius);
      entities.push({ layer: 'CUT', kind: 'polyline', pts: out.pts, closed: true });
    }

    for (var i = 0; i < resolved.objects.length; i++) {
      var geo = resolved.objects[i];
      if (!geo.visible) continue;
      if (geo.color === 'cut' && !includeCut) continue;
      if (geo.color === 'engrave' && !includeEngrave) continue;
      var layer = geo.color === 'cut' ? 'CUT' : 'ENGRAVE';
      var paths = geo.paths || [];
      for (var j = 0; j < paths.length; j++) {
        var path = paths[j];
        if (path.fromPrim) continue;   /* окружности выгружаются как CIRCLE ниже */
        if (!path.pts || path.pts.length < 2) continue;
        var pts = new Array(path.pts.length);
        for (var k = 0; k < path.pts.length; k++) {
          pts[k] = { x: path.pts[k].x, y: toDxfY(path.pts[k].y) };
        }
        /* схлопнуть дубли подряд */
        var clean = [pts[0]];
        for (var m = 1; m < pts.length; m++) {
          if (Math.abs(pts[m].x - clean[clean.length - 1].x) > 1e-6 ||
              Math.abs(pts[m].y - clean[clean.length - 1].y) > 1e-6) clean.push(pts[m]);
        }
        if (clean.length < 2) continue;
        var closed = !!path.closed;
        if (closed) {
          var first = clean[0], last = clean[clean.length - 1];
          if (Math.abs(first.x - last.x) < 1e-6 && Math.abs(first.y - last.y) < 1e-6 && clean.length > 2) clean.pop();
        }
        if (clean.length < 2) continue;
        if (!closed && clean.length === 2) {
          entities.push({ layer: layer, kind: 'line', x1: clean[0].x, y1: clean[0].y, x2: clean[1].x, y2: clean[1].y });
        } else {
          entities.push({ layer: layer, kind: 'polyline', pts: clean, closed: closed });
        }
      }
      for (var q = 0; q < (geo.prims || []).length; q++) {
        var pr = geo.prims[q];
        if (pr.kind === 'circle') {
          entities.push({ layer: layer, kind: 'circle', x: pr.cx, y: toDxfY(pr.cy), r: pr.r });
        }
      }
    }
    return { units: 'mm', entities: entities };
  }

  function toDXF(doc, resolved, opts) {
    opts = opts || {};
    var writer = global.NP && global.NP.dxf && (global.NP.dxf.writer || global.NP.dxf);
    if (!writer || !writer.write) throw new Error('Модуль записи DXF не подключён');
    var version = opts.version || (doc.settings && doc.settings.dxfVersion) || 'R2000';
    var drawing = buildDrawing(doc, resolved, opts);
    if (!drawing.entities.length) throw new Error('Нечего экспортировать: нет ни одного объекта');
    return writer.write(drawing, {
      version: version,
      title: (doc.name || '') + ' | ' + fnum(resolved.plate.width, 1) + 'x' + fnum(resolved.plate.height, 1) + ' мм'
    });
  }

  function toSVG(doc, resolved, opts) {
    opts = opts || {};
    var G = geom();
    var p = resolved.plate;
    var out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="' + fnum(p.width) + 'mm" height="' + fnum(p.height) +
      'mm" viewBox="0 0 ' + fnum(p.width) + ' ' + fnum(p.height) + '">');
    out.push('<title>' + escapeXml(doc.name || 'Шильдик') + '</title>');
    if (opts.background) {
      out.push('<rect x="0" y="0" width="' + fnum(p.width) + '" height="' + fnum(p.height) + '" fill="#ffffff"/>');
    }
    /* рез — отдельная группа, чтобы CorelDRAW/лазер видели слои */
    var groups = [
      { id: 'ENGRAVE', color: ENGRAVE_COLOR, label: 'Гравировка' },
      { id: 'CUT', color: CUT_COLOR, label: 'Рез' }
    ];
    var byColor = { cut: [], engrave: [] };
    for (var i = 0; i < resolved.objects.length; i++) {
      var geo = resolved.objects[i];
      if (!geo.visible) continue;
      var G2 = byColor[geo.color === 'cut' ? 'cut' : 'engrave'];
      var d = pathsToD(geo);
      if (d) G2.push(d);
    }
    if (opts.plateOutline !== false) byColor.cut.unshift(geom().roundRectSvgPath(p.width, p.height, p.radius));
    for (var gi = 0; gi < groups.length; gi++) {
      var gr = groups[gi];
      var arr = byColor[gr.id === 'CUT' ? 'cut' : 'engrave'];
      if (!arr.length) continue;
      out.push('<g id="' + gr.id + '" data-name="' + escapeXml(gr.label) + '" fill="none" stroke="' + gr.color + '" stroke-width="0.1" stroke-linejoin="round" stroke-linecap="round">');
      for (var k = 0; k < arr.length; k++) out.push('<path d="' + arr[k] + '"/>');
      out.push('</g>');
    }
    out.push('</svg>');
    return out.join('\n');
  }

  function pathsToD(geo) {
    var parts = [];
    for (var i = 0; i < (geo.paths || []).length; i++) {
      var path = geo.paths[i];
      if (path.fromPrim) continue;   /* окружности выгружаются как <circle> ниже */
      if (!path.pts || path.pts.length < 2) continue;
      var s = 'M' + fnum(path.pts[0].x, 4) + ' ' + fnum(path.pts[0].y, 4);
      for (var j = 1; j < path.pts.length; j++) s += 'L' + fnum(path.pts[j].x, 4) + ' ' + fnum(path.pts[j].y, 4);
      if (path.closed) s += 'Z';
      parts.push(s);
    }
    for (var k = 0; k < (geo.prims || []).length; k++) {
      var p = geo.prims[k];
      if (p.kind === 'circle') {
        parts.push('M' + fnum(p.cx - p.r, 4) + ' ' + fnum(p.cy, 4) +
          'a' + fnum(p.r, 4) + ' ' + fnum(p.r, 4) + ' 0 1 0 ' + fnum(2 * p.r, 4) + ' 0' +
          'a' + fnum(p.r, 4) + ' ' + fnum(p.r, 4) + ' 0 1 0 ' + fnum(-2 * p.r, 4) + ' 0');
      }
    }
    return parts.join('');
  }

  function escapeXml(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* Растровый предпросмотр/PNG: рисуем теми же путями через Path2D. */
  function renderToCanvas(doc, resolved, opts) {
    opts = opts || {};
    var scale = opts.pxPerMM || 12;
    var pad = opts.padding == null ? 0 : opts.padding;
    var p = resolved.plate;
    var wpx = Math.max(1, Math.round((p.width + pad * 2) * scale));
    var hpx = Math.max(1, Math.round((p.height + pad * 2) * scale));
    var cv = global.document.createElement('canvas');
    cv.width = wpx; cv.height = hpx;
    var ctx = cv.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, pad * scale, pad * scale);
    if (opts.background !== false) {
      ctx.fillStyle = '#ffffff';
      fillRoundRect(ctx, 0, 0, p.width, p.height, p.radius);
      ctx.fill();
    }
    var lineW = 1 / scale;
    drawGroup('engrave', ENGRAVE_COLOR);
    drawGroup('cut', CUT_COLOR);
    /* контур плиты */
    ctx.strokeStyle = CUT_COLOR;
    ctx.lineWidth = opts.outlineWidthMM || 0.15;
    ctx.beginPath();
    roundRectPath(ctx, 0, 0, p.width, p.height, p.radius);
    ctx.stroke();
    return cv;

    function drawGroup(colorName, color) {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineW;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (var i = 0; i < resolved.objects.length; i++) {
        var geo = resolved.objects[i];
        if (!geo.visible || geo.color !== colorName) continue;
        for (var j = 0; j < (geo.paths || []).length; j++) {
          var path = geo.paths[j];
          if (path.fromPrim) continue;   /* окружности рисуются ниже через arc() */
          if (!path.pts || path.pts.length < 2) continue;
          ctx.beginPath();
          ctx.moveTo(path.pts[0].x, path.pts[0].y);
          for (var k = 1; k < path.pts.length; k++) ctx.lineTo(path.pts[k].x, path.pts[k].y);
          if (path.closed) ctx.closePath();
          ctx.stroke();
        }
        for (var q = 0; q < (geo.prims || []).length; q++) {
          var pr = geo.prims[q];
          if (pr.kind !== 'circle') continue;
          ctx.beginPath();
          ctx.arc(pr.cx, pr.cy, pr.r, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r || 0, Math.min(w, h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }

  function fillRoundRect(ctx, x, y, w, h, r) { roundRectPath(ctx, x, y, w, h, r); }

  function canvasToBlob(cv) {
    return new Promise(function (resolve, reject) {
      if (cv.toBlob) cv.toBlob(function (b) { b ? resolve(b) : reject(new Error('Не удалось создать PNG')); }, 'image/png');
      else reject(new Error('Браузер не поддерживает экспорт PNG'));
    });
  }

  /* Синхронный вариант: важно сохранить «жест пользователя» до вызова диалога сохранения. */
  function canvasToBlobSync(cv) {
    try {
      var url = cv.toDataURL('image/png');
      var b64 = url.slice(url.indexOf(',') + 1);
      var bin = global.atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: 'image/png' });
    } catch (e) {
      return null;
    }
  }

  function toPNG(doc, resolved, opts) {
    var cv = renderToCanvas(doc, resolved, opts);
    var sync = canvasToBlobSync(cv);
    return sync ? Promise.resolve(sync) : canvasToBlob(cv);
  }

  /* Сохранение файла: диалог выбора пути (Chromium), иначе — скачивание. */
  function saveBlob(name, blob, acceptExtensions) {
    return new Promise(function (resolve) {
      var picker = global.showSaveFilePicker;
      if (typeof picker === 'function') {
        try {
          var opts = { suggestedName: name };
          if (acceptExtensions) {
            opts.types = [{ description: 'Файл', accept: acceptExtensions }];
          }
          picker.call(global, opts).then(function (handle) {
            return handle.createWritable().then(function (w) {
              return w.write(blob).then(function () { return w.close(); });
            }).then(function () { resolve({ ok: true, method: 'picker', name: handle.name || name }); });
          }).catch(function (err) {
            if (err && err.name === 'AbortError') { resolve({ ok: false, aborted: true }); return; }
            downloadFallback(name, blob, resolve);
          });
          return;
        } catch (e) { /* падаем в скачивание */ }
      }
      downloadFallback(name, blob, resolve);
    });
  }

  function downloadFallback(name, blob, resolve) {
    try {
      var url = URL.createObjectURL(blob);
      var a = global.document.createElement('a');
      a.href = url; a.download = name; a.rel = 'noopener';
      global.document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 2000);
      resolve({ ok: true, method: 'download', name: name });
    } catch (e) {
      resolve({ ok: false, error: e && e.message ? e.message : String(e) });
    }
  }

  function saveText(name, text, mime, extensions) {
    var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    return saveBlob(name, blob, extensions);
  }

  function saveBytes(name, bytes, mime, extensions) {
    var blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
    return saveBlob(name, blob, extensions);
  }

  /* Пакетный экспорт: набор DXF в один ZIP. */
  function buildBatchZip(doc, resolvedList, opts) {
    opts = opts || {};
    var zip = global.NP && global.NP.zip;
    if (!zip || !zip.create) throw new Error('Модуль ZIP не подключён');
    var files = [];
    for (var i = 0; i < resolvedList.length; i++) {
      var item = resolvedList[i];
      var dxf = toDXF(item.doc, item.resolved, { version: opts.version || (doc.settings && doc.settings.dxfVersion), plateOutline: true });
      files.push({
        name: safeFileName(item.name, 'dxf'),
        data: dxf
      });
    }
    return zip.create(files);
  }

  var API = {
    safeFileName: safeFileName, buildDrawing: buildDrawing, toDXF: toDXF, toSVG: toSVG,
    toPNG: toPNG, renderToCanvas: renderToCanvas, saveText: saveText, saveBytes: saveBytes,
    saveBlob: saveBlob, buildBatchZip: buildBatchZip, CUT_COLOR: CUT_COLOR, ENGRAVE_COLOR: ENGRAVE_COLOR,
    escapeXml: escapeXml, canvasToBlobSync: canvasToBlobSync
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else { global.NP = global.NP || {}; global.NP.export = API; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
