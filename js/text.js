/* NP.text — раскладка текста в контуры (мм).
   «Размер» = высота прописных букв (как «высота шрифта» в КОМПАС), а не кегль em.
   Результат — полилинии в локальной СК: (0,0) = левый верхний угол блока, Y вниз,
   верх прописных первой строки на y = 0. Повороты/смещения применяет resolve.js. */
(function (global) {
  'use strict';

  var seq = 0;
  var cache = [];
  var CACHE_MAX = 250;

  function capOf(font) {
    var c = font.capHeight;
    if (!(c > 0)) c = (font.unitsPerEm || 1000) * 0.7;
    return c;
  }

  function fontUid(font) {
    if (!font.__uid) font.__uid = 'f' + (++seq);
    return font.__uid;
  }

  function charKey(ch) { return ch; }

  /* Ищет шрифт для символа: основной, затем запасные. */
  function makePicker(primary, fallbacks) {
    var memo = {};
    var chain = [primary].concat(fallbacks || []).filter(Boolean);
    return function (ch) {
      var k = charKey(ch);
      if (memo[k] !== undefined) return memo[k];
      var res = null;
      for (var i = 0; i < chain.length; i++) {
        var f = chain[i];
        var gi = 0;
        try {
          gi = f.hasChar ? (f.hasChar(ch) ? f.glyphIndexForChar(ch) : 0) : f.glyphIndexForChar(ch);
        } catch (e) { gi = 0; }
        if (gi) { res = { font: f, gi: gi }; break; }
      }
      memo[k] = res;
      return res;
    };
  }

  function build(opts, withGeometry) {
    var primary = opts.font;
    if (!primary) throw new Error('Не выбран шрифт');
    var size = +opts.size > 0 ? +opts.size : 3.5;
    var text = String(opts.text == null ? '' : opts.text)
      .replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\t/g, '    ');
    var linesText = text.split('\n');
    var lineHeight = +opts.lineHeight > 0 ? +opts.lineHeight : 1.35;
    var letterSpacing0 = isFinite(+opts.letterSpacing) ? +opts.letterSpacing : 0;
    var align = opts.align === 'center' || opts.align === 'right' ? opts.align : 'left';
    var width = opts.width;
    width = (width === null || width === undefined || width === '' || !isFinite(+width) || +width <= 0) ? null : +width;
    var autoFit = opts.autoFit === 'shrink' || opts.autoFit === 'stretch' ? opts.autoFit : 'none';
    var tolMM = +opts.flattenTol > 0 ? +opts.flattenTol : 0.02;
    var pick = makePicker(primary, opts.fallbacks);

    var warnings = [];
    var warnedChars = {};

    function layoutAt(sizeMM, lsMM) {
      var rows = [];      /* {items:[{x,font,gi,scale}], width, chars} */
      var maxW = 0;
      for (var li = 0; li < linesText.length; li++) {
        var line = linesText[li];
        var pen = 0, items = [], prev = null, chars = 0;
        for (var ci = 0; ci < line.length; ci++) {
          var ch = line[ci];
          var hit = pick(ch);
          if (!hit) {
            if (!warnedChars[ch]) {
              warnedChars[ch] = true;
              warnings.push('Символ «' + ch + '» отсутствует в шрифте — пропущен');
            }
            continue;
          }
          var f = hit.font, gi = hit.gi;
          var scale = sizeMM / capOf(f);   /* мм на единицу шрифта */
          if (prev && prev.font === f && typeof f.kerning === 'function') {
            var kv = f.kerning(prev.gi, gi) || 0;
            if (kv) pen += kv * scale;
          }
          items.push({ x: pen, font: f, gi: gi, scale: scale });
          var adv = 0;
          try { adv = f.glyph(gi).advance || 0; } catch (e) { adv = 0; }
          pen += adv * scale;
          chars++;
          prev = { font: f, gi: gi };
          if (ci < line.length - 1) pen += lsMM;
        }
        var lw = items.length ? pen : 0;
        rows.push({ items: items, width: lw, chars: chars });
        if (lw > maxW) maxW = lw;
      }
      return { rows: rows, maxWidth: maxW };
    }

    /* --- подгонка по ширине --- */
    var sizeMM = size, lsMM = letterSpacing0;
    var pass = layoutAt(sizeMM, lsMM);
    if (width != null) {
      if (autoFit === 'shrink' && pass.maxWidth > width + 1e-6) {
        for (var it = 0; it < 3 && pass.maxWidth > width + 1e-6; it++) {
          sizeMM = sizeMM * (width / pass.maxWidth) * 0.999;
          pass = layoutAt(sizeMM, lsMM);
        }
        if (pass.maxWidth > width + 1e-6) warnings.push('Текст не помещается по ширине даже после уменьшения');
      } else if (autoFit === 'stretch' && pass.maxWidth > 1e-6) {
        var widest = pass.rows[0];
        for (var r = 1; r < pass.rows.length; r++) if (pass.rows[r].width > widest.width) widest = pass.rows[r];
        var nGaps = Math.max(1, widest.chars - 1);
        var extra = (width - pass.maxWidth) / nGaps;
        if (extra < -0.35 * sizeMM) { extra = -0.35 * sizeMM; warnings.push('Текст значительно шире поля — разрядка ограничена'); }
        lsMM = letterSpacing0 + extra;
        pass = layoutAt(sizeMM, lsMM);
        if (pass.maxWidth > width + 0.02) warnings.push('Текст не помещается точно по ширине поля');
      }
    }

    var blockW = width != null ? width : pass.maxWidth;
    var lineCount = linesText.length;
    var height = sizeMM * (1 + (lineCount - 1) * lineHeight);

    var polylines = [];
    if (withGeometry) {
      for (var i = 0; i < pass.rows.length; i++) {
        var row = pass.rows[i];
        var dx = align === 'center' ? (blockW - row.width) / 2 : (align === 'right' ? (blockW - row.width) : 0);
        var baseline = sizeMM * (1 + i * lineHeight);
        for (var k = 0; k < row.items.length; k++) {
          var it2 = row.items[k];
          var f2 = it2.font, gi2 = it2.gi, sc = it2.scale;
          var tolUnits = tolMM / (sc || 1);
          var contours;
          try {
            contours = typeof f2.glyphPolylines === 'function' ? f2.glyphPolylines(gi2, tolUnits) : [];
          } catch (e) { contours = []; }
          for (var c = 0; c < contours.length; c++) {
            var src = contours[c], out = new Array(src.length);
            for (var p = 0; p < src.length; p++) {
              out[p] = { x: dx + it2.x + src[p].x * sc, y: baseline - src[p].y * sc };
            }
            polylines.push(out);
          }
        }
      }
    }

    return {
      polylines: polylines,
      width: blockW,
      naturalWidth: pass.maxWidth,
      height: height,
      lines: lineCount,
      size: sizeMM,
      letterSpacing: lsMM,
      warnings: warnings
    };
  }

  function cacheKey(opts) {
    return [
      opts.font ? fontUid(opts.font) : '',
      opts.text, opts.size, opts.lineHeight, opts.letterSpacing, opts.align,
      opts.width, opts.autoFit, opts.flattenTol,
      (opts.fallbacks || []).map(function (f) { return fontUid(f); }).join(',')
    ].join('\u0001');
  }

  function layout(opts) {
    var key = cacheKey(opts);
    for (var i = 0; i < cache.length; i++) {
      if (cache[i].key === key) return cache[i].value;
    }
    var value = build(opts, true);
    cache.push({ key: key, value: value });
    if (cache.length > CACHE_MAX) cache.shift();
    return value;
  }

  function measure(opts) {
    return build(opts, false);
  }

  function clearCache() { cache.length = 0; }

  var API = { layout: layout, measure: measure, clearCache: clearCache, capOf: capOf };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else { global.NP = global.NP || {}; global.NP.text = API; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
