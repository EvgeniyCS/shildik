/* NP.preview — окно предпросмотра: SVG-сцена в мм, сетка, линейки, зум/панорама, выделение,
   перетаскивание объектов мышью. Геометрия берётся из NP.resolve (та же, что уходит в DXF). */
(function (global) {
  'use strict';

  var CUT = '#0000ff';
  var ENGRAVE = '#e00000';
  var ACCENT = '#1f6feb';
  var PLATE_FILL = '#ffffff';

  function geom() { return global.NP.geom; }
  function fnum(v, d) { return global.NP.geom.fmtNum(v, d == null ? 3 : d); }

  function create(refs, handlers) {
    var host = refs.host, sheet = refs.sheet;
    var rulerH = refs.rulerH, rulerV = refs.rulerV;
    var H = handlers || {};

    var state = {
      doc: null, resolved: null, selection: null, hover: null,
      view: { x: -5, y: -5, w: 120, h: 60 },
      autoFit: true,
      cursor: null,
      showGrid: true,
      dragging: null,
      panning: null,
      spaceDown: false,
      dirty: true
    };

    /* ---------- размеры ---------- */
    function hostSize() {
      var w = host ? host.clientWidth : 800;
      var h = host ? host.clientHeight : 600;
      return { w: Math.max(80, w), h: Math.max(80, h) };
    }
    function pxPerMM() {
      var hs = hostSize();
      return hs.w / Math.max(1e-6, state.view.w);
    }
    function mmPerPx() { return 1 / pxPerMM(); }

    /* ---------- вид ---------- */
    function applyViewBox() {
      var v = state.view;
      sheet.setAttribute('viewBox', fnum(v.x, 3) + ' ' + fnum(v.y, 3) + ' ' + fnum(v.w, 3) + ' ' + fnum(v.h, 3));
      sheet.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    }

    function fit() {
      var p = state.resolved ? state.resolved.plate : { width: 100, height: 43 };
      var hs = hostSize();
      var padPx = 56;
      var scale = Math.min((hs.w - padPx * 2) / p.width, (hs.h - padPx * 2) / p.height);
      if (!(scale > 0)) scale = 1;
      var viewW = hs.w / scale, viewH = hs.h / scale;
      state.view = {
        x: p.width / 2 - viewW / 2,
        y: p.height / 2 - viewH / 2,
        w: viewW, h: viewH
      };
      state.autoFit = true;
      applyViewBox();
      emitView();
      render();          /* сетка/плита должны перерисоваться под новый viewBox */
    }

    function zoomAt(factor, px, py) {
      var hs = hostSize();
      if (px == null) px = hs.w / 2;
      if (py == null) py = hs.h / 2;
      var ctm = screenToMM({ x: px, y: py });
      var v = state.view;
      var newW = v.w / factor, newH = v.h / factor;
      /* ограничения: от 1 мм до 5000 мм по ширине */
      if (newW < 0.5 || newW > 20000) return;
      var ratioX = (ctm.x - v.x) / v.w, ratioY = (ctm.y - v.y) / v.h;
      state.view = { x: ctm.x - newW * ratioX, y: ctm.y - newH * ratioY, w: newW, h: newH };
      state.autoFit = false;
      applyViewBox();
      emitView();
      render();
    }

    function zoomBy(factor) { zoomAt(factor, null, null); }

    function setZoomPercent(pct) {
      var targetPxPerMM = (pct / 100) * (96 / 25.4);
      if (!(targetPxPerMM > 0)) return;
      var hs = hostSize();
      var ctm = screenToMM({ x: hs.w / 2, y: hs.h / 2 });
      var newW = hs.w / targetPxPerMM;
      var ratioX = (ctm.x - state.view.x) / state.view.w;
      var ratioY = (ctm.y - state.view.y) / state.view.h;
      var newH = newW * (hs.h / hs.w);
      state.view = { x: ctm.x - newW * ratioX, y: ctm.y - newH * ratioY, w: newW, h: newH };
      state.autoFit = false;
      applyViewBox(); emitView(); render();
    }

    function zoomPercent() {
      var target = 96 / 25.4;
      return Math.round((pxPerMM() / target) * 100);
    }

    function panByPx(dxPx, dyPx) {
      var v = state.view;
      state.view = {
        x: v.x - dxPx * (v.w / hostSize().w),
        y: v.y - dyPx * (v.h / hostSize().h),
        w: v.w, h: v.h
      };
      state.autoFit = false;
      applyViewBox(); render();
    }

    function screenToMM(pt) {
      var rect = sheet.getBoundingClientRect();
      var relX = pt.x - rect.left, relY = pt.y - rect.top;
      var v = state.view;
      /* preserveAspectRatio meet: масштабируем по минимуму */
      var sx = rect.width / v.w, sy = rect.height / v.h;
      var s = Math.min(sx, sy);
      var offX = (rect.width - v.w * s) / 2;
      var offY = (rect.height - v.h * s) / 2;
      return { x: v.x + (relX - offX) / s, y: v.y + (relY - offY) / s };
    }

    function mmToScreen(pt) {
      var rect = sheet.getBoundingClientRect();
      var v = state.view;
      var s = Math.min(rect.width / v.w, rect.height / v.h);
      var offX = (rect.width - v.w * s) / 2;
      var offY = (rect.height - v.h * s) / 2;
      return { x: rect.left + (pt.x - v.x) * s + offX, y: rect.top + (pt.y - v.y) * s + offY };
    }

    function emitView() {
      if (H.onViewChange) H.onViewChange({ zoomPercent: zoomPercent(), view: state.view });
      drawRulers();
    }

    /* ---------- сетка ---------- */
    function gridSteps() {
      var pmm = pxPerMM();
      var candidates = [0.1, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 500];
      var minor = candidates[0];
      for (var i = 0; i < candidates.length; i++) { minor = candidates[i]; if (candidates[i] * pmm >= 7) break; }
      var major = minor * 10;
      var docStep = state.doc && state.doc.settings ? +state.doc.settings.gridStep : 1;
      if (docStep > 0 && docStep * pmm >= 7) minor = docStep;
      return { minor: minor, major: major, w: mmPerPx() };
    }

    /* ---------- рендер ---------- */
    function objectPathsHTML(geo) {
      if (!geo || !geo.paths || !geo.paths.length) return '';
      var parts = [];
      for (var i = 0; i < geo.paths.length; i++) {
        var path = geo.paths[i];
        var pts = path.pts;
        if (!pts || pts.length < 2) continue;
        var s = 'M' + fnum(pts[0].x) + ' ' + fnum(pts[0].y);
        for (var j = 1; j < pts.length; j++) s += 'L' + fnum(pts[j].x) + ' ' + fnum(pts[j].y);
        if (path.closed) s += 'Z';
        parts.push(s);
      }
      return parts.join('');
    }

    function render() {
      if (!state.doc || !state.resolved) return;
      var r = state.resolved;
      var p = r.plate;
      var g = gridSteps();
      var hs = hostSize();
      var v = state.view;
      var svg = [];
      var gridColor = 'rgba(120,135,160,.20)';
      var gridColorMajor = 'rgba(120,135,160,.36)';

      svg.push('<defs>');
      svg.push('<pattern id="pt-minor" patternUnits="userSpaceOnUse" width="' + fnum(g.minor) + '" height="' + fnum(g.minor) + '">' +
        '<path d="M' + fnum(g.minor) + ' 0H0V' + fnum(g.minor) + '" fill="none" stroke="' + gridColor + '" stroke-width="' + fnum(g.w) + '"/></pattern>');
      svg.push('<pattern id="pt-major" patternUnits="userSpaceOnUse" width="' + fnum(g.major) + '" height="' + fnum(g.major) + '">' +
        '<path d="M' + fnum(g.major) + ' 0H0V' + fnum(g.major) + '" fill="none" stroke="' + gridColorMajor + '" stroke-width="' + fnum(g.w) + '"/></pattern>');
      svg.push('<filter id="plateShadow" x="-30%" y="-30%" width="160%" height="160%">' +
        '<feDropShadow dx="0" dy="1.5" stdDeviation="1.6" flood-color="#1b2433" flood-opacity="0.22"/></filter>');
      svg.push('</defs>');

      /* сетка на всю сцену */
      if (state.showGrid) {
        svg.push('<rect x="' + fnum(v.x) + '" y="' + fnum(v.y) + '" width="' + fnum(v.w) + '" height="' + fnum(v.h) + '" fill="url(#pt-minor)"/>');
        svg.push('<rect x="' + fnum(v.x) + '" y="' + fnum(v.y) + '" width="' + fnum(v.w) + '" height="' + fnum(v.h) + '" fill="url(#pt-major)"/>');
      }

      /* плита */
      svg.push('<rect x="0" y="0" width="' + fnum(p.width) + '" height="' + fnum(p.height) + '" rx="' + fnum(p.radius) + '" fill="' + PLATE_FILL + '" filter="url(#plateShadow)" stroke="none"/>');

      /* объекты: гравировка (под низом), затем рез */
      var order = ['engrave', 'cut'];
      var strokeMM = mmPerPx() * 1.35;
      for (var oi = 0; oi < order.length; oi++) {
        var color = order[oi];
        var stroke = color === 'cut' ? CUT : ENGRAVE;
        var cls = color === 'cut' ? 'cut' : 'engrave';
        var fillAttr = color === 'engrave' ? ' fill="rgba(224,0,0,0.17)" fill-rule="evenodd"' : ' fill="none"';
        svg.push('<g class="layer-' + cls + '"' + fillAttr + ' stroke="' + stroke + '" stroke-width="' + fnum(strokeMM, 4) +
          '" stroke-linejoin="round" stroke-linecap="round">');
        for (var i = 0; i < r.objects.length; i++) {
          var geo = r.objects[i];
          if (!geo.visible || geo.color !== color) continue;
          var d = objectPathsHTML(geo);
          if (!d) continue;
          svg.push('<path d="' + d + '"/>');
        }
        svg.push('</g>');
      }

      /* контур плиты = рез */
      if (p.radius >= 0) {
        svg.push('<path class="plate-outline" d="' + geom().roundRectSvgPath(p.width, p.height, p.radius) +
          '" fill="none" stroke="' + CUT + '" stroke-width="1.6" vector-effect="non-scaling-stroke" pointer-events="none"/>');
      }

      /* размеры плиты */
      var labelSize = mmPerPx() * 11;
      if (labelSize < p.height / 3) {
        svg.push('<g fill="#8a95a8" font-family="system-ui, sans-serif" font-size="' + fnum(labelSize) + '" text-anchor="middle">' +
          '<text x="' + fnum(p.width / 2) + '" y="' + fnum(p.height + labelSize * 2.0) + '">' + fnum(p.width, 1) + ' мм</text>' +
          '<text transform="rotate(-90 ' + fnum(-labelSize * 2.2) + ' ' + fnum(p.height / 2) + ')" x="' + fnum(-labelSize * 2.2) + '" y="' + fnum(p.height / 2 + labelSize * 0.36) + '">' + fnum(p.height, 1) + ' мм</text>' +
          '</g>');
      }

      /* выделение */
      var sel = state.selection ? r.byId[state.selection] : null;
      var selObj = null;
      if (state.selection) {
        for (var si = 0; si < (state.doc.objects || []).length; si++) {
          if (state.doc.objects[si].id === state.selection) { selObj = state.doc.objects[si]; break; }
        }
      }
      var canResize = selObj && !selObj.locked && !(+selObj.rotation) &&
        (selObj.type === 'rect' || selObj.type === 'path' || selObj.type === 'text' || selObj.type === 'circle');

      if (selObj && selObj.type === 'line') {
        /* линия: подсветка + маркеры на концах (тянуть = менять длину/направление) */
        var lp1 = { x: +selObj.x1 || 0, y: +selObj.y1 || 0 };
        var lp2 = { x: +selObj.x2 || 0, y: +selObj.y2 || 0 };
        var hm = mmPerPx() * 4.5;
        svg.push('<g class="sel">');
        svg.push('<line x1="' + fnum(lp1.x) + '" y1="' + fnum(lp1.y) + '" x2="' + fnum(lp2.x) + '" y2="' + fnum(lp2.y) +
          '" stroke="' + ACCENT + '" stroke-opacity="0.45" stroke-width="6" stroke-linecap="round" vector-effect="non-scaling-stroke" pointer-events="none"/>');
        if (!selObj.locked) {
          var ends = [lp1, lp2];
          for (var ei = 0; ei < 2; ei++) {
            svg.push('<rect x="' + fnum(ends[ei].x - hm) + '" y="' + fnum(ends[ei].y - hm) + '" width="' + fnum(hm * 2) +
              '" height="' + fnum(hm * 2) + '" fill="#fff" stroke="' + ACCENT + '" stroke-width="1.6" data-line-end="' + ei +
              '" style="cursor:crosshair"/>');
          }
          /* середина — подсказка, что линию можно двигать целиком */
          var mxs = (lp1.x + lp2.x) / 2, mys = (lp1.y + lp2.y) / 2;
          svg.push('<circle cx="' + fnum(mxs) + '" cy="' + fnum(mys) + '" r="' + fnum(hm * 0.62) +
            '" fill="#fff" stroke="' + ACCENT + '" stroke-width="1.4" stroke-opacity="0.8" pointer-events="none"/>');
        }
        svg.push('</g>');
      } else if (sel && sel.bbox) {
        var b = sel.bbox, pad = mmPerPx() * 3;
        svg.push('<g class="sel">');
        svg.push('<rect x="' + fnum(b.minX - pad) + '" y="' + fnum(b.minY - pad) + '" width="' + fnum(b.width + pad * 2) +
          '" height="' + fnum(b.height + pad * 2) + '" fill="none" stroke="' + ACCENT + '" stroke-width="1.6" stroke-dasharray="5 3" vector-effect="non-scaling-stroke" pointer-events="none"/>');
        if (canResize) {
          var hs2 = mmPerPx() * 4.5;
          var corners = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]];
          for (var ci = 0; ci < corners.length; ci++) {
            svg.push('<rect x="' + fnum(corners[ci][0] - hs2) + '" y="' + fnum(corners[ci][1] - hs2) + '" width="' + fnum(hs2 * 2) +
              '" height="' + fnum(hs2 * 2) + '" fill="#fff" stroke="' + ACCENT + '" stroke-width="1.4" data-handle="' + ci + '" style="cursor:' +
              (ci === 0 || ci === 2 ? 'nwse-resize' : 'nesw-resize') + '"/>');
          }
        }
        svg.push('</g>');
      }

      sheet.innerHTML = svg.join('');
      drawRulers();
    }

    /* ---------- линейки ---------- */
    function setupCanvas(cv) {
      if (!cv) return null;
      var dpr = global.devicePixelRatio || 1;
      var w = cv.clientWidth || cv.parentNode.clientWidth || 300;
      var h = cv.clientHeight || cv.parentNode.clientHeight || 24;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      }
      return { ctx: cv.getContext('2d'), w: w, h: h, dpr: dpr };
    }

    function tickStep(pmm, minPx) {
      var candidates = [0.1, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 500, 1000];
      for (var i = 0; i < candidates.length; i++) if (candidates[i] * pmm >= minPx) return candidates[i];
      return 1000;
    }

    function drawRulers() {
      if (!rulerH || !rulerV) return;
      var pmm = pxPerMM();
      var v = state.view;
      var step = tickStep(pmm, 46);
      var minorStep = step / 5;
      var font = '10px system-ui, "Segoe UI", sans-serif';
      var C = {
        bg: '#f4f6fa', line: '#d7dde7', tick: '#8b96a8', text: '#5b6779', cursor: ACCENT
      };

      var rh = setupCanvas(rulerH);
      if (rh) {
        var ctx = rh.ctx;
        ctx.setTransform(rh.dpr, 0, 0, rh.dpr, 0, 0);
        ctx.clearRect(0, 0, rh.w, rh.h);
        ctx.fillStyle = C.bg; ctx.fillRect(0, 0, rh.w, rh.h);
        ctx.strokeStyle = C.line; ctx.beginPath(); ctx.moveTo(0, rh.h - 0.5); ctx.lineTo(rh.w, rh.h - 0.5); ctx.stroke();
        ctx.font = font; ctx.fillStyle = C.text; ctx.strokeStyle = C.tick;
        var mm0 = v.x, mm1 = v.x + v.w;
        var start = Math.ceil(mm0 / minorStep) * minorStep;
        ctx.beginPath();
        for (var m = start; m <= mm1; m += minorStep) {
          var px = (m - mm0) * pmm;
          var isMajor = Math.abs(m / step - Math.round(m / step)) < 1e-6;
          ctx.moveTo(px + 0.5, rh.h);
          ctx.lineTo(px + 0.5, rh.h - (isMajor ? 9 : 4));
          if (isMajor) {
            ctx.fillText(String(Math.round(m * 100) / 100), px + 3, 10);
          }
        }
        ctx.stroke();
        if (state.cursor) {
          var cx = (state.cursor.x - mm0) * pmm;
          ctx.strokeStyle = C.cursor; ctx.beginPath(); ctx.moveTo(cx + 0.5, 0); ctx.lineTo(cx + 0.5, rh.h); ctx.stroke();
        }
      }

      var rv = setupCanvas(rulerV);
      if (rv) {
        var ctx2 = rv.ctx;
        ctx2.setTransform(rv.dpr, 0, 0, rv.dpr, 0, 0);
        ctx2.clearRect(0, 0, rv.w, rv.h);
        ctx2.fillStyle = C.bg; ctx2.fillRect(0, 0, rv.w, rv.h);
        ctx2.strokeStyle = C.line; ctx2.beginPath(); ctx2.moveTo(rv.w - 0.5, 0); ctx2.lineTo(rv.w - 0.5, rv.h); ctx2.stroke();
        ctx2.font = font; ctx2.fillStyle = C.text; ctx2.strokeStyle = C.tick;
        var mv0 = v.y, mv1 = v.y + v.h;
        var startV = Math.ceil(mv0 / minorStep) * minorStep;
        ctx2.beginPath();
        for (var m2 = startV; m2 <= mv1; m2 += minorStep) {
          var py = (m2 - mv0) * pmm;
          var isMajor2 = Math.abs(m2 / step - Math.round(m2 / step)) < 1e-6;
          ctx2.moveTo(rv.w, py + 0.5);
          ctx2.lineTo(rv.w - (isMajor2 ? 9 : 4), py + 0.5);
          if (isMajor2) {
            ctx2.save();
            ctx2.translate(10, py + 3);
            ctx2.rotate(-Math.PI / 2);
            ctx2.fillText(String(Math.round(m2 * 100) / 100), 0, 0);
            ctx2.restore();
          }
        }
        ctx2.stroke();
        if (state.cursor) {
          var cy = (state.cursor.y - mv0) * pmm;
          ctx2.strokeStyle = C.cursor; ctx2.beginPath(); ctx2.moveTo(0, cy + 0.5); ctx2.lineTo(rv.w, cy + 0.5); ctx2.stroke();
        }
      }
    }

    /* ---------- события мыши ---------- */
    function onWheel(e) {
      e.preventDefault();
      var rect = sheet.getBoundingClientRect();
      var px = e.clientX - rect.left, py = e.clientY - rect.top;
      var factor = Math.exp(-e.deltaY * 0.0016);
      zoomAt(factor, px, py);
    }

    function localPt(e) {
      return { x: e.clientX, y: e.clientY };
    }

    function startPan(e) {
      state.panning = { x: e.clientX, y: e.clientY };
      if (host) host.classList.add('is-panning');
    }

    function onPointerDown(e) {
      if (e.button === 1 || (e.button === 0 && (e.altKey || state.spaceDown))) {
        startPan(e); e.preventDefault(); return;
      }
      if (e.button !== 0) return;
      var pt = screenToMM(localPt(e));

      /* тянем конец линии */
      var lineEnd = (e.target && e.target.getAttribute) ? e.target.getAttribute('data-line-end') : null;
      if (lineEnd != null && state.selection) {
        state.lineDrag = { id: state.selection, end: +lineEnd };
        try { sheet.setPointerCapture(e.pointerId); } catch (err) { }
        e.preventDefault();
        return;
      }

      /* изменение размера за маркер */
      var handle = (e.target && e.target.getAttribute) ? e.target.getAttribute('data-handle') : null;
      if (handle != null && state.selection && state.resolved) {
        var selGeo = state.resolved.byId[state.selection];
        if (selGeo && selGeo.bbox) {
          state.resizing = { id: state.selection, corner: +handle, start: pt, bbox: selGeo.bbox };
          try { sheet.setPointerCapture(e.pointerId); } catch (err) { }
          e.preventDefault();
          return;
        }
      }

      var id = null;
      if (H.hitTest) id = H.hitTest(pt, Math.max(0.4, 0.8 * mmPerPx() * 4));
      state.dragging = { id: id, start: pt, moved: false };
      if (H.onPointerScene) H.onPointerScene(pt, e);
      if (id && H.onDragStart) H.onDragStart(id, pt);
      try { sheet.setPointerCapture(e.pointerId); } catch (err) { }
      e.preventDefault();
    }

    function onPointerMove(e) {
      var pt = screenToMM(localPt(e));
      state.cursor = pt;
      if (state.panning) {
        var dx = e.clientX - state.panning.x, dy = e.clientY - state.panning.y;
        state.panning = { x: e.clientX, y: e.clientY };
        panByPx(dx, dy);
        drawRulers();
        return;
      }
      if (state.lineDrag) {
        var ld = state.lineDrag;
        if (H.onLineEnd) H.onLineEnd(ld.id, ld.end, pt, e.shiftKey);
        drawRulers();
        return;
      }
      if (state.resizing) {
        var r = state.resizing;
        var ddx = pt.x - r.start.x, ddy = pt.y - r.start.y;
        var b = {
          minX: r.bbox.minX, minY: r.bbox.minY,
          maxX: r.bbox.maxX, maxY: r.bbox.maxY
        };
        if (r.corner === 0) { b.minX += ddx; b.minY += ddy; }
        else if (r.corner === 1) { b.maxX += ddx; b.minY += ddy; }
        else if (r.corner === 2) { b.maxX += ddx; b.maxY += ddy; }
        else { b.minX += ddx; b.maxY += ddy; }
        if (b.maxX - b.minX < 0.2) { if (r.corner === 0 || r.corner === 3) b.minX = b.maxX - 0.2; else b.maxX = b.minX + 0.2; }
        if (b.maxY - b.minY < 0.2) { if (r.corner === 0 || r.corner === 1) b.minY = b.maxY - 0.2; else b.maxY = b.minY + 0.2; }
        if (H.onResize) H.onResize(r.id, b, e.shiftKey);
        drawRulers();
        return;
      }
      if (state.dragging) {
        var total = { dx: pt.x - state.dragging.start.x, dy: pt.y - state.dragging.start.y };
        if (!state.dragging.moved && Math.hypot(total.dx, total.dy) * pxPerMM() > 2) state.dragging.moved = true;
        if (state.dragging.id && state.dragging.moved && H.onDragMove) {
          H.onDragMove(state.dragging.id, total.dx, total.dy, e.shiftKey, e.ctrlKey);
        }
      }
      drawRulers();
      if (H.onCursor) H.onCursor(pt);
    }

    function onPointerUp(e) {
      if (state.panning) {
        state.panning = null;
        if (host) host.classList.remove('is-panning');
      }
      if (state.lineDrag) {
        var ld = state.lineDrag;
        state.lineDrag = null;
        if (H.onLineEndEnd) H.onLineEndEnd(ld.id);
        try { sheet.releasePointerCapture(e.pointerId); } catch (err) { }
        return;
      }
      if (state.resizing) {
        var rr = state.resizing;
        state.resizing = null;
        if (H.onResizeEnd) H.onResizeEnd(rr.id);
        try { sheet.releasePointerCapture(e.pointerId); } catch (err) { }
        return;
      }
      if (state.dragging) {
        var d = state.dragging;
        state.dragging = null;
        if (d.id && d.moved && H.onDragEnd) H.onDragEnd(d.id);
        else if (!d.moved) {
          if (d.id && H.onClickObject) H.onClickObject(d.id);
          else if (H.onClickEmpty) H.onClickEmpty();
        }
      }
      try { sheet.releasePointerCapture(e.pointerId); } catch (err) { }
    }

    function onDblClick(e) {
      var pt = screenToMM(localPt(e));
      var id = H.hitTest ? H.hitTest(pt, 1.5) : null;
      if (id && H.onDoubleClick) H.onDoubleClick(id);
    }

    /* ---------- публичное API ---------- */
    function setModel(model) {
      state.doc = model.doc;
      state.resolved = model.resolved;
      state.selection = model.selection || null;
      state.showGrid = model.showGrid !== false;
    }

    function init() {
      applyViewBox();
      sheet.addEventListener('wheel', onWheel, { passive: false });
      sheet.addEventListener('pointerdown', onPointerDown);
      sheet.addEventListener('pointermove', onPointerMove);
      sheet.addEventListener('pointerup', onPointerUp);
      sheet.addEventListener('pointercancel', onPointerUp);
      sheet.addEventListener('mouseleave', function () { state.cursor = null; drawRulers(); });
      sheet.addEventListener('dblclick', onDblClick);
      sheet.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      global.addEventListener('keydown', function (e) { if (e.code === 'Space') state.spaceDown = true; });
      global.addEventListener('keyup', function (e) { if (e.code === 'Space') state.spaceDown = false; });
      if (global.ResizeObserver) {
        var ro = new ResizeObserver(function () {
          if (state.autoFit) fit();
          else { render(); drawRulers(); }
        });
        ro.observe(host);
      } else {
        global.addEventListener('resize', function () { if (state.autoFit) fit(); else { render(); drawRulers(); } });
      }
    }

    function refreshCursor() { drawRulers(); }

    return {
      init: init, setModel: setModel, render: render, fit: fit, zoomBy: zoomBy,
      zoomAt: zoomAt, setZoomPercent: setZoomPercent, zoomPercent: zoomPercent,
      screenToMM: screenToMM, mmToScreen: mmToScreen, pxPerMM: pxPerMM,
      getView: function () { return state.view; }, drawRulers: drawRulers,
      setCursor: function (pt) { state.cursor = pt; drawRulers(); },
      refreshCursor: refreshCursor, hostSize: hostSize
    };
  }

  var API = { create: create, CUT: CUT, ENGRAVE: ENGRAVE };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else { global.NP = global.NP || {}; global.NP.preview = API; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
