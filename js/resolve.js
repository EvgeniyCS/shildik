/* NP.resolve — превращает документ (модель) в геометрию в мм (модельная СК: Y вниз, начало = левый верхний угол плиты).
   Один источник правды и для предпросмотра, и для экспорта DXF/SVG/PNG. */
(function (global) {
  'use strict';

  function geom() { return global.NP.geom; }
  function fontsApi() { return global.NP.fonts; }

  function num(v, def) { var n = +v; return isFinite(n) ? n : def; }

  function plateOf(doc) {
    var p = (doc && doc.plate) || {};
    var w = Math.max(1, num(p.width, 100));
    var h = Math.max(1, num(p.height, 43));
    var r = Math.max(0, num(p.radius, 0));
    r = Math.min(r, Math.min(w, h) / 2);
    return { width: w, height: h, radius: r };
  }

  function fontFor(doc, obj) {
    var fapi = fontsApi();
    if (!fapi) return { font: null, fallbacks: [], error: 'Модуль шрифтов не подключён' };
    var id = obj.font || fapi.defaultId();
    var font = null;
    try { font = fapi.get(id); } catch (e) { font = null; }
    if (!font) return { font: null, fallbacks: [], error: 'Шрифт «' + id + '» не найден' };
    var fb = [];
    try { fb = fapi.fallbacksFor(id) || []; } catch (e) { fb = []; }
    return { font: font, fallbacks: fb, error: null };
  }

  function rotPts(pts, ox, oy, deg) {
    if (!deg) return pts;
    var g = geom();
    return g.mapPts(pts, function (p) { return g.rotatePoint(p, ox, oy, deg); });
  }

  /* Геометрия одного объекта в модельной СК. */
  function buildObject(doc, obj) {
    var G = geom();
    var out = { paths: [], prims: [], warnings: [], bbox: null };
    if (!obj || obj.visible === false) return out;
    var type = obj.type;
    var rot = num(obj.rotation, 0);

    if (type === 'text') {
      var fr = fontFor(doc, obj);
      if (fr.error) { out.warnings.push(fr.error); return out; }
      var res;
      try {
        res = global.NP.text.layout({
          font: fr.font, fallbacks: fr.fallbacks,
          text: obj.text, size: num(obj.size, 3.5), lineHeight: num(obj.lineHeight, 1.35),
          letterSpacing: num(obj.letterSpacing, 0), align: obj.align || 'left',
          width: obj.width, autoFit: obj.autoFit || 'none',
          flattenTol: num((doc.settings || {}).flattenTol, 0.02)
        });
      } catch (e) {
        out.warnings.push('Текст: ' + (e && e.message ? e.message : e));
        return out;
      }
      if (res.warnings && res.warnings.length) out.warnings.push.apply(out.warnings, res.warnings);
      var ox = num(obj.x, 0), oy = num(obj.y, 0);
      for (var i = 0; i < res.polylines.length; i++) {
        var pts = G.translatePts(res.polylines[i], ox, oy);
        out.paths.push({ pts: rotPts(pts, ox, oy, rot), closed: true });
      }
      out.layout = res;
      return out;
    }

    if (type === 'line') {
      var a = { x: num(obj.x1, 0), y: num(obj.y1, 0) };
      var b = { x: num(obj.x2, 0), y: num(obj.y2, 0) };
      var tLine = Math.max(0, num(obj.thickness, 0));
      if (tLine > 0.01) {
        /* толстая линия = замкнутая полоса: лазер может гравировать её как область */
        var band = G.bandPoints(a, b, tLine);
        if (band) {
          out.paths.push({ pts: band, closed: true });
          out.hatchSource = [band];
          return out;
        }
      }
      out.paths.push({ pts: [a, b], closed: false });
      return out;
    }

    if (type === 'rect') {
      var w = num(obj.w, 10), h = num(obj.h, 10);
      if (Math.abs(w) < 1e-6 && Math.abs(h) < 1e-6) return out;
      var rectX = num(obj.x, 0), rectY = num(obj.y, 0), rectR = Math.max(0, num(obj.radius, 0));
      var rectT = Math.max(0, num(obj.thickness, 0));
      var rectFill = obj.fillMode === 'fill';
      if (rectFill) {
        /* заливка внутренности: внешний контур (+половина толщины, чтобы полоса вошла в заливку) */
        var pad = rectT > 0.01 ? rectT / 2 : 0;
        var fillContour = G.rectPoints(rectX - pad, rectY - pad, w + pad * 2, h + pad * 2, rectR + pad, rot);
        out.paths.push({ pts: fillContour, closed: true });
        out.hatchSource = [fillContour];
        return out;
      }
      if (rectT > 0.01) {
        /* только линия, но толстая: кольцо из двух контуров (внешний/внутренний) */
        var outer = G.rectPoints(rectX - rectT / 2, rectY - rectT / 2, w + rectT, h + rectT,
          Math.max(0, rectR + rectT / 2), rot);
        out.paths.push({ pts: outer, closed: true });
        var iw = w - rectT, ih = h - rectT;
        if (iw > 0.05 && ih > 0.05) {
          var inner = G.rectPoints(rectX + rectT / 2, rectY + rectT / 2, iw, ih,
            Math.max(0, rectR - rectT / 2), rot);
          out.paths.push({ pts: inner, closed: true });
          out.hatchSource = [outer, inner];
        } else {
          out.hatchSource = [outer];
        }
        return out;
      }
      var pts2 = G.rectPoints(rectX, rectY, w, h, rectR, rot);
      out.paths.push({ pts: pts2, closed: true });
      return out;
    }

    if (type === 'circle') {
      var r = num(obj.r, 1.5);
      if (!(r > 0)) return out;
      var ccx = num(obj.x, 0), ccy = num(obj.y, 0);
      var cT = Math.max(0, num(obj.thickness, 0));
      var cFill = obj.fillMode === 'fill';
      if (cFill) {
        /* внутренность залита: один диск (+половина толщины контура) */
        var rof = r + (cT > 0.01 ? cT / 2 : 0);
        out.prims.push({ kind: 'circle', cx: ccx, cy: ccy, r: rof });
        var cpf = G.circlePoints(ccx, ccy, rof);
        out.paths.push({ pts: cpf, closed: true, fromPrim: true });
        out.hatchSource = [cpf];
        return out;
      }
      if (cT > 0.01) {
        /* контур заданной толщины: кольцо */
        var ro = r + cT / 2, ri = r - cT / 2;
        out.prims.push({ kind: 'circle', cx: ccx, cy: ccy, r: ro });
        var cpo = G.circlePoints(ccx, ccy, ro);
        out.paths.push({ pts: cpo, closed: true, fromPrim: true });
        if (ri > 0.02) {
          out.prims.push({ kind: 'circle', cx: ccx, cy: ccy, r: ri });
          var cpi = G.circlePoints(ccx, ccy, ri);
          out.paths.push({ pts: cpi, closed: true, fromPrim: true });
          out.hatchSource = [cpo, cpi];
        } else {
          out.hatchSource = [cpo];
        }
        return out;
      }
      out.prims.push({ kind: 'circle', cx: ccx, cy: ccy, r: r });
      /* ломаная нужна предпросмотру/хит-тесту, но в DXF выгружается как CIRCLE (fromPrim) */
      out.paths.push({ pts: G.circlePoints(ccx, ccy, r), closed: true, fromPrim: true });
      return out;
    }

    if (type === 'path') {
      var sw = Math.abs(num(obj.srcW, 0)), sh = Math.abs(num(obj.srcH, 0));
      var w2 = num(obj.w, 10), h2 = num(obj.h, 10);
      if (!(sw > 0) || !(sh > 0) || !obj.d) return out;
      var contours;
      try { contours = G.parseD(obj.d); } catch (e) { out.warnings.push('Контуры логотипа: ' + e.message); return out; }
      var ox2 = num(obj.x, 0), oy2 = num(obj.y, 0);
      var sx = w2 / sw;
      var sy = obj.keepAspect ? sx : h2 / sh;
      if (!isFinite(sy) || !isFinite(sx) || Math.abs(sx) < 1e-9 || Math.abs(sy) < 1e-9) return out;
      for (var c = 0; c < contours.length; c++) {
        var cont = contours[c];
        var arr = new Array(cont.pts.length);
        for (var p = 0; p < cont.pts.length; p++) {
          arr[p] = { x: ox2 + cont.pts[p].x * sx, y: oy2 + cont.pts[p].y * sy };
        }
        out.paths.push({ pts: rotPts(arr, ox2, oy2, rot), closed: cont.closed !== false });
      }
      return out;
    }

    out.warnings.push('Неизвестный тип объекта: ' + type);
    return out;
  }

  function bboxOfObject(geo) {
    var G = geom();
    var acc = null;
    for (var i = 0; i < geo.paths.length; i++) acc = G.bboxMerge(acc, G.bboxPoints(geo.paths[i].pts));
    for (var j = 0; j < geo.prims.length; j++) {
      var c = geo.prims[j];
      if (c.kind === 'circle') {
        acc = G.bboxMerge(acc, { minX: c.cx - c.r, minY: c.cy - c.r, maxX: c.cx + c.r, maxY: c.cy + c.r });
      }
    }
    if (acc) {
      acc.width = acc.maxX - acc.minX; acc.height = acc.maxY - acc.minY;
      acc.cx = (acc.minX + acc.maxX) / 2; acc.cy = (acc.minY + acc.maxY) / 2;
    }
    return acc;
  }

  /* Полная сборка. */
  function build(doc) {
    var G = geom();
    var plate = plateOf(doc);
    var objs = (doc && doc.objects) || [];
    var result = {
      plate: plate,
      platePoints: G.roundRectPoints(plate.width, plate.height, plate.radius),
      objects: [],
      warnings: [],
      stats: { objects: 0, cut: 0, engrave: 0, texts: 0, logos: 0, lines: 0, circles: 0 }
    };
    var byId = {};
    var st = (doc && doc.settings) || {};
    var hatchMode = st.engraveFill === 'hatch';
    var hatchStep = num(st.hatchStep, 0.12);
    if (!(hatchStep > 0.01)) hatchStep = 0.12;
    for (var i = 0; i < objs.length; i++) {
      var obj = objs[i];
      if (!obj || !obj.id) continue;
      var geo;
      try { geo = buildObject(doc, obj); }
      catch (e) { geo = { paths: [], prims: [], warnings: ['Ошибка построения: ' + (e && e.message ? e.message : e)] }; }

      /* сплошная гравировка: штриховка внутри областей, которые должны быть залиты
         (текст, логотипы, толстые линии, рамки/окружности с заливкой или толщиной) */
      if (hatchMode && obj.visible !== false && obj.color !== 'cut') {
        var hatchSrc = geo.hatchSource;
        if (!hatchSrc && (obj.type === 'text' || obj.type === 'path')) {
          hatchSrc = [];
          for (var pi = 0; pi < geo.paths.length; pi++) if (geo.paths[pi].closed) hatchSrc.push(geo.paths[pi]);
        }
        if (hatchSrc && hatchSrc.length) {
          try {
            var hatch = G.hatchContours(hatchSrc, hatchStep, 0);
            for (var hi = 0; hi < hatch.length; hi++) {
              geo.paths.push({ pts: hatch[hi], closed: false, hatch: true });
            }
          } catch (e2) { /* штриховка не критична */ }
        }
      }

      geo.bbox = bboxOfObject(geo);
      geo.id = obj.id;
      geo.type = obj.type;
      geo.color = obj.color === 'cut' ? 'cut' : 'engrave';
      geo.visible = obj.visible !== false;
      geo.locked = !!obj.locked;
      byId[obj.id] = geo;
      result.objects.push(geo);
      if (geo.warnings && geo.warnings.length) result.warnings.push.apply(result.warnings, geo.warnings);
      if (!geo.visible) continue;
      result.stats.objects++;
      if (geo.color === 'cut') result.stats.cut++; else result.stats.engrave++;
      if (obj.type === 'text') result.stats.texts++;
      else if (obj.type === 'path') result.stats.logos++;
      else if (obj.type === 'line') result.stats.lines++;
      else if (obj.type === 'circle') result.stats.circles++;
    }
    result.byId = byId;

    /* выход за плиту */
    for (var k = 0; k < result.objects.length; k++) {
      var o = result.objects[k];
      if (!o.visible || !o.bbox) continue;
      var b = o.bbox;
      var outside = b.minX < -0.001 || b.minY < -0.001 || b.maxX > plate.width + 0.001 || b.maxY > plate.height + 0.001;
      o.outside = outside;
    }
    return result;
  }

  /* Хит-тест: точка в мм → id объекта (сверху вниз по списку). tol — допуск в мм. */
  function hitTest(doc, resolved, pt, tol) {
    var G = geom();
    var tolMM = tol == null ? 0.8 : tol;
    var objs = (doc && doc.objects) || [];
    for (var i = objs.length - 1; i >= 0; i--) {
      var obj = objs[i];
      if (!obj || obj.visible === false || obj.locked) continue;
      var geo = resolved && resolved.byId ? resolved.byId[obj.id] : null;
      if (!geo) continue;
      if (obj.type === 'circle') {
        var cdist = Math.hypot(pt.x - num(obj.x, 0), pt.y - num(obj.y, 0));
        var cr = num(obj.r, 0), ct = Math.max(0, num(obj.thickness, 0));
        if (obj.fillMode === 'fill') {
          if (cdist <= cr + ct / 2 + tolMM) return obj.id;
        } else if (ct > 0.01) {
          var cRo = cr + ct / 2, cRi = cr - ct / 2;
          if (Math.abs(cdist - cRo) <= tolMM || (cRi > 0.02 && Math.abs(cdist - cRi) <= tolMM)) return obj.id;
        } else if (Math.abs(cdist - cr) <= tolMM) {
          return obj.id;
        }
        continue;
      }
      if (obj.type === 'rect' || obj.type === 'text' || obj.type === 'path') {
        if (geo.bbox && pt.x >= geo.bbox.minX - tolMM && pt.x <= geo.bbox.maxX + tolMM &&
            pt.y >= geo.bbox.minY - tolMM && pt.y <= geo.bbox.maxY + tolMM) {
          /* внутри габарита: для рамки (если это не заливка) — только по периметру */
          if (obj.type === 'rect' && obj.fillMode !== 'fill') {
            var per = false;
            for (var pi = 0; pi < geo.paths.length; pi++) {
              if (geo.paths[pi].hatch) continue;
              if (G.distToPolyline(pt, geo.paths[pi].pts, true) <= tolMM) { per = true; break; }
            }
            if (!per) continue;
          }
          return obj.id;
        }
        continue;
      }
      for (var pi2 = 0; pi2 < geo.paths.length; pi2++) {
        var path = geo.paths[pi2];
        if (G.distToPolyline(pt, path.pts, path.closed) <= tolMM) return obj.id;
      }
    }
    return null;
  }

  /* Габарит содержимого (все видимые объекты), без плиты. */
  function contentBBox(resolved) {
    var G = geom();
    var acc = null;
    for (var i = 0; i < resolved.objects.length; i++) {
      var o = resolved.objects[i];
      if (!o.visible || !o.bbox) continue;
      acc = G.bboxMerge(acc, o.bbox);
    }
    return acc;
  }

  var API = {
    build: build, buildObject: buildObject, plateOf: plateOf, hitTest: hitTest,
    contentBBox: contentBBox, bboxOfObject: bboxOfObject
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else { global.NP = global.NP || {}; global.NP.resolve = API; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
