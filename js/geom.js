/* NP.geom — геометрия: допуски, упрощение, трансформации, мини-формат d, скруглённый прямоугольник.
   Модуль без зависимостей; работает в браузере (global.NP.geom) и в node (module.exports). */
(function (global) {
  'use strict';

  var DEG = Math.PI / 180;
  var EPS = 1e-9;

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function round(v, d) {
    if (!isFinite(v)) return 0;
    var k = Math.pow(10, d == null ? 4 : d);
    return Math.round(v * k) / k;
  }

  /* Компактная запись числа: без хвостовых нулей, без -0. */
  function fmtNum(v, d) {
    if (!isFinite(v)) v = 0;
    var s = v.toFixed(d == null ? 3 : d);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0' || s === '') s = '0';
    return s;
  }

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  function distToSegment(p, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y;
    var len2 = dx * dx + dy * dy;
    if (len2 < EPS) return dist(p, a);
    var t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
    t = clamp(t, 0, 1);
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  /* Кратчайшее расстояние от точки до ломаной (замкнутой или нет). */
  function distToPolyline(p, pts, closed) {
    var best = Infinity, n = pts.length;
    if (n === 0) return best;
    if (n === 1) return dist(p, pts[0]);
    for (var i = 0; i < n - 1; i++) {
      var d = distToSegment(p, pts[i], pts[i + 1]);
      if (d < best) best = d;
    }
    if (closed) {
      var d2 = distToSegment(p, pts[n - 1], pts[0]);
      if (d2 < best) best = d2;
    }
    return best;
  }

  function bboxPoints(pts) {
    var b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (p.x < b.minX) b.minX = p.x;
      if (p.y < b.minY) b.minY = p.y;
      if (p.x > b.maxX) b.maxX = p.x;
      if (p.y > b.maxY) b.maxY = p.y;
    }
    if (!isFinite(b.minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0, cx: 0, cy: 0 };
    b.width = b.maxX - b.minX; b.height = b.maxY - b.minY;
    b.cx = (b.minX + b.maxX) / 2; b.cy = (b.minY + b.maxY) / 2;
    return b;
  }

  function bboxMerge(a, b) {
    if (!a) return b; if (!b) return a;
    return {
      minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY),
      maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY),
      width: 0, height: 0, cx: 0, cy: 0
    };
  }

  function bboxContours(contours) {
    var acc = null;
    for (var i = 0; i < contours.length; i++) acc = bboxMerge(acc, bboxPoints(contours[i].pts || contours[i]));
    if (!acc) return bboxPoints([]);
    acc.width = acc.maxX - acc.minX; acc.height = acc.maxY - acc.minY;
    acc.cx = (acc.minX + acc.maxX) / 2; acc.cy = (acc.minY + acc.maxY) / 2;
    return acc;
  }

  /* Упрощение Дугласа–Пекера. */
  function simplifyDP(pts, tol, closed) {
    if (!pts || pts.length < 3 || !(tol > 0)) return pts;
    var src = pts.slice();
    if (closed) {
      if (dist(src[0], src[src.length - 1]) < 1e-9) src.pop();
      if (src.length < 4) return src;
    }
    var keep = new Array(src.length);
    for (var k = 0; k < keep.length; k++) keep[k] = false;
    keep[0] = true; keep[src.length - 1] = true;

    var stack = [[0, src.length - 1]];
    while (stack.length) {
      var seg = stack.pop(), i0 = seg[0], i1 = seg[1];
      var maxD = -1, idx = -1;
      for (var i = i0 + 1; i < i1; i++) {
        var d = distToSegment(src[i], src[i0], src[i1]);
        if (d > maxD) { maxD = d; idx = i; }
      }
      if (maxD > tol && idx > 0) {
        keep[idx] = true;
        stack.push([i0, idx]); stack.push([idx, i1]);
      }
    }
    var out = [];
    for (var j = 0; j < src.length; j++) if (keep[j]) out.push(src[j]);
    if (closed) out.push(out[0]);
    return out;
  }

  /* ---------- мини-формат d: "M x y L x y ... Z" (Y вниз, исходные единицы) ---------- */

  function contoursToD(contours, decimals) {
    var d = decimals == null ? 2 : decimals;
    var parts = [];
    for (var i = 0; i < contours.length; i++) {
      var c = contours[i], pts = c.pts || c, closed = c.closed !== false;
      if (!pts || pts.length < 2) continue;
      var s = 'M ' + fmtNum(pts[0].x, d) + ' ' + fmtNum(pts[0].y, d);
      for (var j = 1; j < pts.length; j++) {
        s += ' L ' + fmtNum(pts[j].x, d) + ' ' + fmtNum(pts[j].y, d);
      }
      if (closed) s += ' Z';
      parts.push(s);
    }
    return parts.join(' ');
  }

  function parseD(str) {
    var out = [];
    if (!str) return out;
    var re = /([MLZmlzHhVv])|(-?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
    var toks = [], m;
    while ((m = re.exec(str)) !== null) toks.push(m[1] || parseFloat(m[2]));
    var i = 0, cur = null, cmd = null, closedFlag = false;
    function finish() {
      if (cur && cur.length >= 2) {
        if (closedFlag) { cur.closed = true; }
        out.push({ pts: cur, closed: !!closedFlag });
      }
      cur = null; closedFlag = false;
    }
    while (i < toks.length) {
      var t = toks[i];
      if (typeof t === 'string') {
        var c = t.toUpperCase();
        if (c === 'Z') { closedFlag = true; finish(); cmd = null; i++; continue; }
        cmd = c; i++;
        if (c === 'M') { finish(); cur = []; }
        continue;
      }
      if (cmd === 'M') {
        if (!cur) cur = [];
        cur.push({ x: toks[i], y: toks[i + 1] }); i += 2;
        cmd = 'L'; /* неявный lineto */
      } else if (cmd === 'L') {
        if (!cur) cur = [];
        cur.push({ x: toks[i], y: toks[i + 1] }); i += 2;
      } else {
        i++; /* мусор — пропускаем */
      }
    }
    finish();
    return out;
  }

  /* ---------- трансформации ---------- */

  function rotatePoint(p, ox, oy, deg) {
    if (!deg) return { x: p.x, y: p.y };
    var a = deg * DEG, cs = Math.cos(a), sn = Math.sin(a);
    var dx = p.x - ox, dy = p.y - oy;
    return { x: ox + dx * cs - dy * sn, y: oy + dx * sn + dy * cs };
  }

  function translatePts(pts, dx, dy) {
    var out = new Array(pts.length);
    for (var i = 0; i < pts.length; i++) out[i] = { x: pts[i].x + dx, y: pts[i].y + dy };
    return out;
  }

  function mapPts(pts, fn) {
    var out = new Array(pts.length);
    for (var i = 0; i < pts.length; i++) out[i] = fn(pts[i]);
    return out;
  }

  /* ---------- сглаживание кривых ---------- */

  function flattenQuad(p0, p1, p2, tol, out) {
    /* tol — допуск в тех же единицах, что координаты */
    out = out || [];
    var d = Math.abs((p0.x - 2 * p1.x + p2.x)) + Math.abs((p0.y - 2 * p1.y + p2.y));
    var n = Math.max(1, Math.ceil(Math.sqrt(d / (4 * Math.max(tol, 1e-9)))));
    n = Math.min(n, 64);
    for (var i = 1; i <= n; i++) {
      var t = i / n, u = 1 - t;
      out.push({
        x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
        y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y
      });
    }
    return out;
  }

  function flattenCubic(p0, p1, p2, p3, tol, out) {
    out = out || [];
    var d = Math.abs(p0.x - 2 * p1.x + p2.x) + Math.abs(p0.y - 2 * p1.y + p2.y) +
            Math.abs(p1.x - 2 * p2.x + p3.x) + Math.abs(p1.y - 2 * p2.y + p3.y);
    var n = Math.max(1, Math.ceil(Math.sqrt((0.75 * d) / Math.max(tol, 1e-9))));
    n = Math.min(n, 128);
    for (var i = 1; i <= n; i++) {
      var t = i / n, u = 1 - t;
      var a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
      out.push({
        x: a * p0.x + b * p1.x + c * p2.x + e * p3.x,
        y: a * p0.y + b * p1.y + c * p2.y + e * p3.y
      });
    }
    return out;
  }

  /* Дуга (в градусах, против часовой в обычной математической СК, Y вверх). */
  function flattenArc(cx, cy, r, a0, a1, tol) {
    var sweep = a1 - a0;
    var maxStep = Math.acos(clamp(1 - Math.max(tol, 1e-6) / Math.max(r, 1e-6), -1, 1)) * 2;
    if (!isFinite(maxStep) || maxStep <= 0) maxStep = Math.PI / 8;
    maxStep = Math.min(Math.PI / 2, Math.max(maxStep, Math.PI / 180));
    var n = Math.max(2, Math.ceil(Math.abs(sweep) / maxStep) + 1);
    n = Math.min(n, 512);
    var out = [];
    for (var i = 0; i <= n; i++) {
      var a = a0 + sweep * (i / n);
      out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
    return out;
  }

  /* ---------- скруглённый прямоугольник ---------- */

  /* SVG path плиты в модельной СК (мм, Y вниз), начало — левый верхний угол. */
  function roundRectSvgPath(w, h, r) {
    r = Math.max(0, Math.min(r || 0, Math.min(w, h) / 2));
    if (!(r > 0)) return 'M 0 0 H ' + fmtNum(w) + ' V ' + fmtNum(h) + ' H 0 Z';
    var f = function (v) { return fmtNum(v); };
    var rr = f(r);
    return 'M ' + f(r) + ' 0 H ' + f(w - r) + ' A ' + rr + ' ' + rr + ' 0 0 1 ' + f(w) + ' ' + f(r) +
      ' V ' + f(h - r) + ' A ' + rr + ' ' + rr + ' 0 0 1 ' + f(w - r) + ' ' + f(h) +
      ' H ' + f(r) + ' A ' + rr + ' ' + rr + ' 0 0 1 0 ' + f(h - r) +
      ' V ' + f(r) + ' A ' + rr + ' ' + rr + ' 0 0 1 ' + f(r) + ' 0 Z';
  }

  /* Контур плиты для DXF: СК DXF (Y вверх, начало в левом нижнем углу), обход против часовой.
     Возвращает {pts:[{x,y,bulge}], closed:true}. r>0 — дуги через bulge = tan(90°/4). */
  function roundRectDxf(w, h, r) {
    r = Math.max(0, Math.min(r || 0, Math.min(w, h) / 2));
    var B = Math.tan(Math.PI / 8); /* 0.41421356 — четверть окружности */
    if (!(r > 0)) {
      return { pts: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }], closed: true };
    }
    return {
      pts: [
        { x: r, y: 0, bulge: 0 },
        { x: w - r, y: 0, bulge: B },
        { x: w, y: r, bulge: 0 },
        { x: w, y: h - r, bulge: B },
        { x: w - r, y: h, bulge: 0 },
        { x: r, y: h, bulge: B },
        { x: 0, y: h - r, bulge: 0 },
        { x: 0, y: r, bulge: B }
      ],
      closed: true
    };
  }

  /* Контур плиты ломаной (модельная СК, Y вниз) — для расчёта габаритов/хит-теста. */
  function roundRectPoints(w, h, r) {
    r = Math.max(0, Math.min(r || 0, Math.min(w, h) / 2));
    var pts = [];
    var steps = r > 0 ? 8 : 1;
    var corners = [
      { cx: w - r, cy: r, a0: -Math.PI / 2, a1: 0 },
      { cx: w - r, cy: h - r, a0: 0, a1: Math.PI / 2 },
      { cx: r, cy: h - r, a0: Math.PI / 2, a1: Math.PI },
      { cx: r, cy: r, a0: Math.PI, a1: 1.5 * Math.PI }
    ];
    if (!(r > 0)) {
      return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }, { x: 0, y: 0 }];
    }
    for (var i = 0; i < corners.length; i++) {
      var c = corners[i];
      for (var s = 0; s <= steps; s++) {
        var a = c.a0 + (c.a1 - c.a0) * (s / steps);
        pts.push({ x: c.cx + r * Math.cos(a), y: c.cy + r * Math.sin(a) });
      }
    }
    pts.push(pts[0]);
    return pts;
  }

  /* SVG path из списка контуров/полилиний (модельная СК). */
  function polylinesToSvgPath(contours) {
    var parts = [];
    for (var i = 0; i < contours.length; i++) {
      var c = contours[i], pts = c.pts || c;
      if (!pts || pts.length < 2) continue;
      var closed = c.closed !== false;
      var s = 'M' + fmtNum(pts[0].x) + ' ' + fmtNum(pts[0].y);
      for (var j = 1; j < pts.length; j++) s += 'L' + fmtNum(pts[j].x) + ' ' + fmtNum(pts[j].y);
      if (closed && dist(pts[0], pts[pts.length - 1]) > 1e-6) s += 'Z';
      parts.push(s);
    }
    return parts.join('');
  }

  /* Прямая линия/рамка в виде замкнутого контура точки—точки (модельная СК). */
  function rectPoints(x, y, w, h, r, rotDeg) {
    var pts;
    r = Math.max(0, Math.min(r || 0, Math.min(Math.abs(w), Math.abs(h)) / 2));
    if (!(r > 0)) {
      pts = [{ x: x, y: y }, { x: x + w, y: y }, { x: x + w, y: y + h }, { x: x, y: y + h }, { x: x, y: y }];
    } else {
      var out = [];
      var steps = 8;
      var corners = [
        { cx: x + w - r, cy: y + r, a0: -Math.PI / 2, a1: 0 },
        { cx: x + w - r, cy: y + h - r, a0: 0, a1: Math.PI / 2 },
        { cx: x + r, cy: y + h - r, a0: Math.PI / 2, a1: Math.PI },
        { cx: x + r, cy: y + r, a0: Math.PI, a1: 1.5 * Math.PI }
      ];
      for (var i = 0; i < corners.length; i++) {
        var c = corners[i];
        for (var s = 0; s <= steps; s++) {
          var a = c.a0 + (c.a1 - c.a0) * (s / steps);
          out.push({ x: c.cx + r * Math.cos(a), y: c.cy + r * Math.sin(a) });
        }
      }
      out.push(out[0]);
      pts = out;
    }
    if (rotDeg) {
      var ox = x + w / 2, oy = y + h / 2;
      pts = mapPts(pts, function (p) { return rotatePoint(p, ox, oy, rotDeg); });
    }
    return pts;
  }

  /* Полоса-«толстая линия»: замкнутый контур вокруг отрезка a—b шириной thickness (плоские торцы). */
  function bandPoints(a, b, thickness) {
    var dx = b.x - a.x, dy = b.y - a.y;
    var len = Math.hypot(dx, dy);
    if (!(len > 1e-9) || !(thickness > 0)) return null;
    var nx = -dy / len * (thickness / 2);
    var ny = dx / len * (thickness / 2);
    return [
      { x: a.x + nx, y: a.y + ny },
      { x: b.x + nx, y: b.y + ny },
      { x: b.x - nx, y: b.y - ny },
      { x: a.x - nx, y: a.y - ny },
      { x: a.x + nx, y: a.y + ny }
    ];
  }

  function circlePoints(cx, cy, r, steps) {    steps = steps || Math.max(16, Math.min(96, Math.ceil(r * 12)));
    var out = [];
    for (var i = 0; i < steps; i++) {
      var a = (i / steps) * Math.PI * 2;
      out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
    out.push(out[0]);
    return out;
  }

  /* Площадь контура (для отбраковки мусора). */
  function polygonArea(pts) {
    var a = 0;
    for (var i = 0, n = pts.length; i < n; i++) {
      var p = pts[i], q = pts[(i + 1) % n];
      a += p.x * q.y - q.x * p.y;
    }
    return Math.abs(a) / 2;
  }

  /* Штриховка замкнутых контуров (правило чётности) — сплошная гравировка любой лазерной программой.
     contours: [{pts:[{x,y}], closed}]  step: шаг штриховки в мм, angleDeg: наклон штрихов. */
  function hatchContours(contours, step, angleDeg, maxSegments) {
    var out = [];
    if (!(step > 0)) return out;
    var closed = [];
    for (var i = 0; i < contours.length; i++) {
      var c = contours[i], pts = c.pts || c;
      if (!pts || pts.length < 3) continue;
      closed.push({ pts: pts, isClosed: c.closed !== false });
    }
    if (!closed.length) return out;
    var ang = (angleDeg || 0) * DEG;
    var cs = Math.cos(-ang), sn = Math.sin(-ang);
    /* поворачиваем всё в «горизонтальную» систему */
    var rot = closed.map(function (c) {
      return {
        pts: c.pts.map(function (p) { return { x: p.x * cs - p.y * sn, y: p.x * sn + p.y * cs }; }),
        isClosed: c.isClosed
      };
    });
    var minY = Infinity, maxY = -Infinity;
    for (var r = 0; r < rot.length; r++) {
      for (var k = 0; k < rot[r].pts.length; k++) {
        var y = rot[r].pts[k].y;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (!isFinite(minY)) return out;
    var maxSeg = maxSegments || 60000;
    var count = 0;
    var inv = 0, invcs = 1;
    var back = function (x, y) { return { x: x * Math.cos(ang) - y * Math.sin(ang), y: x * Math.sin(ang) + y * Math.cos(ang) }; };
    for (var yy = minY + step * 0.5; yy < maxY; yy += step) {
      var xs = [];
      for (var ci = 0; ci < rot.length; ci++) {
        var pts = rot[ci].pts, n = pts.length;
        if (n < 3) continue;
        var m = rot[ci].isClosed ? n : n;
        for (var e = 0; e < m; e++) {
          var a = pts[e], b = pts[(e + 1) % n];
          if (!rot[ci].isClosed && e === n - 1) break;
          if ((a.y <= yy && b.y > yy) || (b.y <= yy && a.y > yy)) {
            var t = (yy - a.y) / (b.y - a.y);
            xs.push(a.x + t * (b.x - a.x));
          }
        }
      }
      if (xs.length < 2) continue;
      xs.sort(function (p, q) { return p - q; });
      for (var s = 0; s + 1 < xs.length; s += 2) {
        if (xs[s + 1] - xs[s] < 1e-4) continue;
        out.push([back(xs[s], yy), back(xs[s + 1], yy)]);
        if (++count >= maxSeg) return out;
      }
    }
    return out;
  }

  var API = {
    DEG: DEG, EPS: EPS,
    clamp: clamp, round: round, fmtNum: fmtNum, dist: dist, distToSegment: distToSegment,
    distToPolyline: distToPolyline, bboxPoints: bboxPoints, bboxContours: bboxContours,
    bboxMerge: bboxMerge, simplifyDP: simplifyDP,
    contoursToD: contoursToD, parseD: parseD,
    rotatePoint: rotatePoint, translatePts: translatePts, mapPts: mapPts,
    flattenQuad: flattenQuad, flattenCubic: flattenCubic, flattenArc: flattenArc,
    roundRectSvgPath: roundRectSvgPath, roundRectDxf: roundRectDxf,
    roundRectPoints: roundRectPoints, polylinesToSvgPath: polylinesToSvgPath,
    rectPoints: rectPoints, circlePoints: circlePoints, polygonArea: polygonArea,
    hatchContours: hatchContours, bandPoints: bandPoints
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else { global.NP = global.NP || {}; global.NP.geom = API; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
