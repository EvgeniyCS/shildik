/* NP.dxf.reader — чтение ASCII DXF (R12/R2000 и прочие) в нейтральную геометрию.
 *
 * NP.dxf.reader.read(text) -> {
 *   entities: [
 *     { kind:'polyline', layer, pts:[{x,y}], closed, color? },   // bulge развёрнут в точки
 *     { kind:'line', layer, x1,y1,x2,y2, color? },
 *     { kind:'circle', layer, x,y,r, color? },
 *     { kind:'arc', layer, x,y,r,startAngle,endAngle, color? },
 *     { kind:'text', layer, x,y,height,rotation,text, color? }
 *   ],
 *   layers: [{ name, color }],
 *   bbox: { minX, minY, maxX, maxY },
 *   version: 'AC1009'|'AC1015'|'',
 *   warnings: [ 'русские строки' ]
 * }
 *
 * Допуск разворота дуг bulge — 0.01 мм. Координаты — мм, Y вверх (как в DXF).
 * Без зависимостей: браузер (global.NP.dxf.reader), node (module.exports).
 */
(function (global) {
  'use strict';

  var TOL = 0.01;          /* допуск сглаживания дуг, мм */
  var TWO_PI = Math.PI * 2;

  /* ------------------------------------------------------------------ */
  /*  Мелкие помощники                                                   */
  /* ------------------------------------------------------------------ */

  function num(v, def) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? n : def;
  }

  function normName(v) {
    return String(v == null ? '' : v).trim().toUpperCase();
  }

  function norm360(deg) {
    var d = num(deg, 0) % 360;
    if (d < 0) d += 360;
    return d;
  }

  function degToRad(d) { return d * Math.PI / 180; }

  function arcSweepDeg(startDeg, endDeg) {
    var s = norm360(startDeg);
    var e = norm360(endDeg);
    var sweep = e - s;
    if (sweep <= 0) sweep += 360;
    return sweep;
  }

  /* Служебные слова секций/таблиц — их не считаем «неизвестными сущностями». */
  var SKIP_NAMES = {
    SEQEND: 1, VERTEX: 1, ATTRIB: 1, ATTDEF: 1, ENDBLK: 1, VIEWPORT: 1,
    BLOCK: 1, ENDSEC: 1, TABLE: 1, ENDTAB: 1, SECTION: 1, EOF: 1
  };

  /* \U+0418 → «И», %%c → Ø и т.п. — для справочного текста. */
  function decodeDxfString(s) {
    if (s == null) return '';
    var out = String(s);
    out = out.replace(/\\U\+([0-9A-Fa-f]{4})/g, function (m, hex) {
      return String.fromCharCode(parseInt(hex, 16));
    });
    out = out.replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[cC]/g, 'Ø');
    return out;
  }

  /* ------------------------------------------------------------------ */
  /*  Пары групп (код/значение) и секции                                 */
  /* ------------------------------------------------------------------ */

  function parsePairs(text) {
    var lines = String(text).replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
    var pairs = [];
    var bad = 0;
    var i = 0;
    while (i + 1 < lines.length) {
      var codeLine = lines[i].trim();
      if (codeLine === '') { i++; continue; }
      if (!/^[-+]?\d+$/.test(codeLine)) { bad++; i++; continue; }
      pairs.push({ code: parseInt(codeLine, 10), value: lines[i + 1] });
      i += 2;
    }
    if (i < lines.length && lines[i].trim() !== '') bad++;
    return { pairs: pairs, bad: bad };
  }

  function splitSections(pairs) {
    var sections = [];
    var i = 0;
    while (i < pairs.length) {
      var p = pairs[i];
      if (p.code === 0 && normName(p.value) === 'SECTION') {
        var name = '';
        var body = [];
        i += 1;
        if (i < pairs.length && pairs[i].code === 2) {
          name = normName(pairs[i].value);
          i += 1;
        }
        while (i < pairs.length) {
          if (pairs[i].code === 0 && normName(pairs[i].value) === 'ENDSEC') { i += 1; break; }
          body.push(pairs[i]);
          i += 1;
        }
        sections.push({ name: name, pairs: body });
        continue;
      }
      i += 1;
    }
    return sections;
  }

  function readAcadVer(headerPairs) {
    for (var i = 0; i < headerPairs.length; i++) {
      if (headerPairs[i].code === 9 && normName(headerPairs[i].value) === '$ACADVER') {
        for (var j = i + 1; j < headerPairs.length && j < i + 5; j++) {
          if (headerPairs[j].code === 1) return String(headerPairs[j].value).trim();
        }
      }
    }
    return '';
  }

  /* ------------------------------------------------------------------ */
  /*  Доступ к группам сущности                                          */
  /* ------------------------------------------------------------------ */

  function gRaw(groups, code) {
    for (var i = 0; i < groups.length; i++) {
      if (groups[i].code === code) return groups[i].value;
    }
    return null;
  }

  function gStr(groups, code) {
    var v = gRaw(groups, code);
    return v == null ? null : String(v).trim();
  }

  function gNum(groups, code, def) {
    var v = gRaw(groups, code);
    if (v == null) return def;
    var n = parseFloat(v);
    return isFinite(n) ? n : def;
  }

  function gOptNum(groups, code) {
    var v = gRaw(groups, code);
    if (v == null) return null;
    var n = parseFloat(v);
    return isFinite(n) ? n : null;
  }

  /* ------------------------------------------------------------------ */
  /*  Предупреждения                                                     */
  /* ------------------------------------------------------------------ */

  function newCtx() {
    return {
      entities: [],
      blocks: Object.create(null),
      warnings: [],
      warnSeen: Object.create(null),
      bbox: newBBox(),
      version: ''
    };
  }

  function warn(ctx, msg) {
    if (ctx.warnSeen[msg]) return;
    ctx.warnSeen[msg] = true;
    ctx.warnings.push(msg);
  }

  /* ------------------------------------------------------------------ */
  /*  Габариты                                                           */
  /* ------------------------------------------------------------------ */

  function newBBox() {
    return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, empty: true };
  }

  function bboxAdd(bb, x, y) {
    if (!isFinite(x) || !isFinite(y)) return;
    if (x < bb.minX) bb.minX = x;
    if (y < bb.minY) bb.minY = y;
    if (x > bb.maxX) bb.maxX = x;
    if (y > bb.maxY) bb.maxY = y;
    bb.empty = false;
  }

  /* Дуга по хорде (x1,y1)-(x2,y2) с bulge: центр/радиус/начальный угол/разворот. */
  function segArcInfo(x1, y1, x2, y2, bulge) {
    var theta = 4 * Math.atan(bulge);
    if (!isFinite(theta) || Math.abs(theta) < 1e-12) return null;
    var dx = x2 - x1, dy = y2 - y1;
    var c = Math.hypot(dx, dy);
    if (!(c > 1e-12)) return null;
    var s = Math.sin(Math.abs(theta) / 2);
    if (Math.abs(s) < 1e-12) return null;
    var r = c / (2 * s);
    if (!isFinite(r) || r > 1e12) return null;
    var mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    var ux = dx / c, uy = dy / c;
    var nx = -uy, ny = ux;
    var h = (c / 2) / Math.tan(theta / 2);
    var cx = mx + nx * h, cy = my + ny * h;
    var a1 = Math.atan2(y1 - cy, x1 - cx);
    return { cx: cx, cy: cy, r: r, a1: a1, theta: theta };
  }

  function addArcBBoxRad(bb, cx, cy, r, a1, theta) {
    bboxAdd(bb, cx + r * Math.cos(a1), cy + r * Math.sin(a1));
    bboxAdd(bb, cx + r * Math.cos(a1 + theta), cy + r * Math.sin(a1 + theta));
    var lo = theta > 0 ? a1 : a1 + theta;
    var span = Math.abs(theta);
    for (var k = 0; k < 4; k++) {
      var ang = k * Math.PI / 2;
      var rel = ang - lo;
      rel -= Math.floor(rel / TWO_PI) * TWO_PI;
      if (rel <= span + 1e-12) bboxAdd(bb, cx + r * Math.cos(ang), cy + r * Math.sin(ang));
    }
  }

  function addArcBBoxDeg(bb, cx, cy, r, startDeg, endDeg) {
    addArcBBoxRad(bb, cx, cy, r, degToRad(norm360(startDeg)), degToRad(arcSweepDeg(startDeg, endDeg)));
  }

  function addPolylineBBox(bb, pts, closed) {
    var n = pts.length;
    if (!n) return;
    for (var i = 0; i < n; i++) bboxAdd(bb, pts[i].x, pts[i].y);
    var last = n - 1;
    for (var k = 0; k < n; k++) {
      var p1 = pts[k];
      var p2;
      if (k < last) p2 = pts[k + 1];
      else if (closed && n > 1) p2 = pts[0];
      else continue;
      if (!p1.bulge) continue;
      var info = segArcInfo(p1.x, p1.y, p2.x, p2.y, p1.bulge);
      if (info) addArcBBoxRad(bb, info.cx, info.cy, info.r, info.a1, info.theta);
    }
  }

  function addEntityBBox(bb, ent) {
    if (!ent) return;
    if (ent.kind === 'line') {
      bboxAdd(bb, ent.x1, ent.y1);
      bboxAdd(bb, ent.x2, ent.y2);
    } else if (ent.kind === 'circle') {
      bboxAdd(bb, ent.x - ent.r, ent.y);
      bboxAdd(bb, ent.x + ent.r, ent.y);
      bboxAdd(bb, ent.x, ent.y - ent.r);
      bboxAdd(bb, ent.x, ent.y + ent.r);
    } else if (ent.kind === 'arc') {
      addArcBBoxDeg(bb, ent.x, ent.y, ent.r, ent.startAngle, ent.endAngle);
    } else if (ent.kind === 'polyline') {
      addPolylineBBox(bb, ent.pts, ent.closed);
    } else if (ent.kind === 'text') {
      bboxAdd(bb, ent.x, ent.y);
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Разворот дуг bulge в точки                                         */
  /* ------------------------------------------------------------------ */

  function arcPoints(x1, y1, x2, y2, bulge, tol) {
    var info = segArcInfo(x1, y1, x2, y2, bulge);
    if (!info) return [{ x: x2, y: y2 }];
    var sweep = info.theta;
    var stepMax = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tol / info.r)));
    var n;
    if (!(stepMax > 1e-6)) n = Math.ceil(Math.abs(sweep) / degToRad(1));
    else n = Math.ceil(Math.abs(sweep) / stepMax);
    if (!isFinite(n) || n < 1) n = 1;
    if (n > 4096) n = 4096;
    var out = new Array(n + 1);
    for (var i = 0; i <= n; i++) {
      var a = info.a1 + sweep * (i / n);
      out[i] = { x: info.cx + info.r * Math.cos(a), y: info.cy + info.r * Math.sin(a) };
    }
    out[0] = { x: x1, y: y1 };       /* конечные точки — точные */
    out[n] = { x: x2, y: y2 };
    return out;
  }

  function appendSegment(out, p1, p2, tol, dropLast) {
    var b = p1.bulge || 0;
    if (Math.abs(b) < 1e-12) {
      out.push({ x: p2.x, y: p2.y });
      return;
    }
    var arr = arcPoints(p1.x, p1.y, p2.x, p2.y, b, tol);
    var end = arr.length - (dropLast ? 1 : 0);
    for (var i = 1; i < end; i++) out.push(arr[i]);
  }

  function flattenPolyline(pts, closed, tol) {
    var n = pts.length;
    var out = [];
    if (!n) return out;
    out.push({ x: pts[0].x, y: pts[0].y });
    for (var i = 0; i < n - 1; i++) appendSegment(out, pts[i], pts[i + 1], tol, false);
    if (closed && n > 1) appendSegment(out, pts[n - 1], pts[0], tol, true);
    return out;
  }

  function cleanupPts(pts, closed) {
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (out.length) {
        var prev = out[out.length - 1];
        if (Math.abs(p.x - prev.x) < 1e-7 && Math.abs(p.y - prev.y) < 1e-7) continue;
      }
      out.push(p);
    }
    if (closed && out.length > 2) {
      var f = out[0], l = out[out.length - 1];
      if (Math.abs(f.x - l.x) < 1e-7 && Math.abs(f.y - l.y) < 1e-7) out.pop();
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /*  Таблицы слоёв                                                      */
  /* ------------------------------------------------------------------ */

  function parseLayers(tablesPairs, ctx) {
    var layers = [];
    var inLayer = false;
    var i = 0;
    while (i < tablesPairs.length) {
      var p = tablesPairs[i];
      if (p.code === 0) {
        var name = normName(p.value);
        if (name === 'TABLE') {
          var tname = '';
          for (var j = i + 1; j < tablesPairs.length; j++) {
            if (tablesPairs[j].code === 0) break;
            if (tablesPairs[j].code === 2) { tname = normName(tablesPairs[j].value); break; }
          }
          inLayer = (tname === 'LAYER');
          i += 1;
          continue;
        }
        if (name === 'ENDTAB') { inLayer = false; i += 1; continue; }
        if (inLayer && name === 'LAYER') {
          var k = i + 1;
          while (k < tablesPairs.length && tablesPairs[k].code !== 0) k++;
          var g = tablesPairs.slice(i + 1, k);
          var lname = gStr(g, 2);
          if (lname != null && lname !== '') {
            layers.push({ name: decodeDxfString(lname), color: gNum(g, 62, 7) });
          }
          i = k;
          continue;
        }
      }
      i += 1;
    }
    return layers;
  }

  /* ------------------------------------------------------------------ */
  /*  Блоки                                                              */
  /* ------------------------------------------------------------------ */

  function parseBlocks(blockPairs, ctx) {
    var blocks = Object.create(null);
    var i = 0;
    while (i < blockPairs.length) {
      var p = blockPairs[i];
      if (p.code === 0 && normName(p.value) === 'BLOCK') {
        var j = i + 1;
        while (j < blockPairs.length && blockPairs[j].code !== 0) j++;
        var hg = blockPairs.slice(i + 1, j);
        var name = gStr(hg, 2) || '';
        var bx = gNum(hg, 10, 0);
        var by = gNum(hg, 20, 0);
        var start = j;
        var end = j;
        var after = blockPairs.length;
        while (end < blockPairs.length) {
          if (blockPairs[end].code === 0 && normName(blockPairs[end].value) === 'ENDBLK') {
            var e = end + 1;
            while (e < blockPairs.length && blockPairs[e].code !== 0) e++;
            after = e;
            break;
          }
          end++;
        }
        if (name) {
          blocks[name.toUpperCase()] = {
            name: name,
            baseX: bx,
            baseY: by,
            entities: parseEntityRecords(blockPairs.slice(start, end), ctx, 1)
          };
        }
        i = after;
        continue;
      }
      i += 1;
    }
    return blocks;
  }

  /* ------------------------------------------------------------------ */
  /*  Сущности                                                           */
  /* ------------------------------------------------------------------ */

  function entityBase(groups) {
    var layer = gStr(groups, 8);
    return layer && layer !== '' ? decodeDxfString(layer) : '0';
  }

  function colorOf(groups) {
    var c = gOptNum(groups, 62);
    return c == null || c === 256 ? null : c;   /* 256 = BYLAYER, слой важнее */
  }

  function makeLine(groups) {
    var x1 = gNum(groups, 10, NaN), y1 = gNum(groups, 20, NaN);
    var x2 = gNum(groups, 11, NaN), y2 = gNum(groups, 21, NaN);
    if (!isFinite(x1) || !isFinite(y1) || !isFinite(x2) || !isFinite(y2)) return null;
    var e = { kind: 'line', layer: entityBase(groups), x1: x1, y1: y1, x2: x2, y2: y2 };
    var c = colorOf(groups);
    if (c != null) e.color = c;
    return e;
  }

  function makeCircle(groups) {
    var x = gNum(groups, 10, NaN), y = gNum(groups, 20, NaN), r = gNum(groups, 40, NaN);
    if (!isFinite(x) || !isFinite(y) || !(r > 0)) return null;
    var e = { kind: 'circle', layer: entityBase(groups), x: x, y: y, r: r };
    var c = colorOf(groups);
    if (c != null) e.color = c;
    return e;
  }

  function makeArc(groups) {
    var x = gNum(groups, 10, NaN), y = gNum(groups, 20, NaN), r = gNum(groups, 40, NaN);
    if (!isFinite(x) || !isFinite(y) || !(r > 0)) return null;
    var start = gNum(groups, 50, 0);
    /* ARC в DXF идёт против часовой от 50 к 51; endAngle отдаём как start + разворот,
       чтобы потребителю хватило (endAngle - startAngle) — без отрицательных разворотов. */
    var sweep = arcSweepDeg(start, gNum(groups, 51, 360));
    var startN = norm360(start);
    var e = {
      kind: 'arc', layer: entityBase(groups), x: x, y: y, r: r,
      startAngle: startN, endAngle: startN + sweep
    };
    var c = colorOf(groups);
    if (c != null) e.color = c;
    return e;
  }

  function buildPolylineEntity(rawPts, closed, layer, color) {
    var pts = [];
    for (var i = 0; i < rawPts.length; i++) {
      var p = rawPts[i];
      if (!p || !isFinite(p.x) || !isFinite(p.y)) continue;
      if (pts.length) {
        var prev = pts[pts.length - 1];
        if (Math.abs(p.x - prev.x) < 1e-7 && Math.abs(p.y - prev.y) < 1e-7) {
          if (!prev.bulge && p.bulge) prev.bulge = p.bulge;
          continue;
        }
      }
      pts.push({ x: p.x, y: p.y, bulge: isFinite(p.bulge) ? p.bulge : 0 });
    }
    if (closed && pts.length > 2) {
      var f = pts[0], l = pts[pts.length - 1];
      if (Math.abs(f.x - l.x) < 1e-7 && Math.abs(f.y - l.y) < 1e-7) pts.pop();
    }
    if (pts.length < 2) return null;
    var e = { kind: 'polyline', layer: layer, pts: pts, closed: !!closed };
    if (color != null) e.color = color;
    return e;
  }

  function makeLwPolyline(groups) {
    var flags = gNum(groups, 70, 0);
    var closed = (flags & 1) === 1;
    var raw = [];
    var cur = null;
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      if (g.code === 10) {
        cur = { x: parseFloat(g.value), y: NaN, bulge: 0 };
        raw.push(cur);
      } else if (g.code === 20 && cur) {
        cur.y = parseFloat(g.value);
      } else if (g.code === 42 && cur) {
        var b = parseFloat(g.value);
        cur.bulge = isFinite(b) ? b : 0;
      }
    }
    return buildPolylineEntity(raw, closed, entityBase(groups), colorOf(groups));
  }

  function parsePolylineRecord(groups, vertexGroups, ctx) {
    var flags = gNum(groups, 70, 0);
    if ((flags & 16) || (flags & 64)) {
      warn(ctx, 'Полигональная сеть (POLYLINE) не поддерживается — сущность пропущена');
      return null;
    }
    if (flags & 8) warn(ctx, '3D-полилиния: координата Z игнорируется');
    var closed = (flags & 1) === 1;
    var raw = [];
    for (var i = 0; i < vertexGroups.length; i++) {
      var vg = vertexGroups[i];
      var x = gNum(vg, 10, NaN), y = gNum(vg, 20, NaN);
      if (!isFinite(x) || !isFinite(y)) continue;
      raw.push({ x: x, y: y, bulge: gNum(vg, 42, 0) });
    }
    return buildPolylineEntity(raw, closed, entityBase(groups), colorOf(groups));
  }

  function makeText(groups) {
    var x = gNum(groups, 10, NaN), y = gNum(groups, 20, NaN);
    var ha = gNum(groups, 72, 0), va = gNum(groups, 73, 0);
    if ((ha !== 0 || va !== 0) && gOptNum(groups, 11) != null && gOptNum(groups, 21) != null) {
      x = gNum(groups, 11, x);
      y = gNum(groups, 21, y);
    }
    if (!isFinite(x) || !isFinite(y)) return null;
    var e = {
      kind: 'text', layer: entityBase(groups), x: x, y: y,
      height: gNum(groups, 40, 2.5), rotation: gNum(groups, 50, 0),
      text: decodeDxfString(gRaw(groups, 1) == null ? '' : gRaw(groups, 1))
    };
    var c = colorOf(groups);
    if (c != null) e.color = c;
    return e;
  }

  function makeMText(groups) {
    var chunks = [];
    for (var i = 0; i < groups.length; i++) {
      if (groups[i].code === 3) chunks.push(String(groups[i].value));
    }
    var tail = gRaw(groups, 1);
    chunks.push(tail == null ? '' : String(tail));
    var text = decodeDxfString(chunks.join(''))
      .replace(/\\P/g, '\n')
      .replace(/\\~/g, ' ')
      .replace(/\\[A-Za-z][^;\\{}]*;/g, '');
    var x = gNum(groups, 10, NaN), y = gNum(groups, 20, NaN);
    if (!isFinite(x) || !isFinite(y)) return null;
    var rotation = gOptNum(groups, 50);
    if (rotation == null) {
      var dx = gOptNum(groups, 11), dy = gOptNum(groups, 21);
      rotation = (dx != null && dy != null && (dx || dy)) ? Math.atan2(dy, dx) * 180 / Math.PI : 0;
    }
    var e = {
      kind: 'text', layer: entityBase(groups), x: x, y: y,
      height: gNum(groups, 40, 2.5), rotation: rotation, text: text
    };
    var c = colorOf(groups);
    if (c != null) e.color = c;
    return e;
  }

  /* ------------------------------------------------------------------ */
  /*  INSERT: раскрытие блока на один уровень                            */
  /* ------------------------------------------------------------------ */

  function inheritLayer(entLayer, insLayer) {
    var l = normName(entLayer);
    if (!l || l === '0') return insLayer;
    return entLayer;
  }

  function transformEntity(ent, ins, block, ctx) {
    var sx = ins.sx, sy = ins.sy;
    var uniform = Math.abs(Math.abs(sx) - Math.abs(sy)) < 1e-9;
    var mirrored = sx * sy < 0;
    var layer = inheritLayer(ent.layer, ins.layer);

    function tp(x, y) {
      var dx = (x - block.baseX) * sx;
      var dy = (y - block.baseY) * sy;
      return {
        x: ins.x + dx * ins.cos - dy * ins.sin,
        y: ins.y + dx * ins.sin + dy * ins.cos
      };
    }

    if (ent.kind === 'line') {
      var a = tp(ent.x1, ent.y1);
      var b = tp(ent.x2, ent.y2);
      return { kind: 'line', layer: layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
    }

    if (ent.kind === 'circle') {
      var cc = tp(ent.x, ent.y);
      if (uniform) {
        return { kind: 'circle', layer: layer, x: cc.x, y: cc.y, r: ent.r * Math.abs(sx) };
      }
      warn(ctx, 'Вставка блока "' + block.name + '": неравномерный масштаб — окружность заменена полилинией');
      var cp = [];
      for (var i = 0; i < 64; i++) {
        var ang = TWO_PI * i / 64;
        cp.push(tp(ent.x + ent.r * Math.cos(ang), ent.y + ent.r * Math.sin(ang)));
      }
      return { kind: 'polyline', layer: layer, closed: true, pts: cp };
    }

    if (ent.kind === 'arc') {
      if (uniform && !mirrored) {
        var ac = tp(ent.x, ent.y);
        return {
          kind: 'arc', layer: layer, x: ac.x, y: ac.y,
          r: ent.r * Math.abs(sx),
          startAngle: ent.startAngle + ins.rotDeg,
          endAngle: ent.endAngle + ins.rotDeg
        };
      }
      warn(ctx, 'Вставка блока "' + block.name + '": зеркальный/неравномерный масштаб — дуга заменена полилинией');
      var start = norm360(ent.startAngle);
      var sweep = arcSweepDeg(ent.startAngle, ent.endAngle);
      var n = Math.max(2, Math.ceil(sweep / 2));
      var ap = [];
      for (var k = 0; k <= n; k++) {
        var aa = degToRad(start + sweep * (k / n));
        ap.push(tp(ent.x + ent.r * Math.cos(aa), ent.y + ent.r * Math.sin(aa)));
      }
      return { kind: 'polyline', layer: layer, closed: false, pts: ap };
    }

    if (ent.kind === 'polyline') {
      if (uniform && !mirrored) {
        var tpPts = [];
        for (var p = 0; p < ent.pts.length; p++) {
          var q = tp(ent.pts[p].x, ent.pts[p].y);
          tpPts.push({ x: q.x, y: q.y, bulge: ent.pts[p].bulge || 0 });
        }
        return { kind: 'polyline', layer: layer, closed: ent.closed, pts: tpPts };
      }
      var flat = flattenPolyline(ent.pts, ent.closed, TOL);
      var fPts = [];
      for (var m = 0; m < flat.length; m++) {
        var fq = tp(flat[m].x, flat[m].y);
        fPts.push({ x: fq.x, y: fq.y });
      }
      return { kind: 'polyline', layer: layer, closed: ent.closed, pts: fPts };
    }

    if (ent.kind === 'text') {
      var tc = tp(ent.x, ent.y);
      return {
        kind: 'text', layer: layer, x: tc.x, y: tc.y,
        height: ent.height * Math.abs(sx),
        rotation: (ent.rotation || 0) + ins.rotDeg,
        text: ent.text
      };
    }
    return null;
  }

  function makeInsert(groups, ctx, depth) {
    var name = gStr(groups, 2);
    if (!name) { warn(ctx, 'INSERT без имени блока — пропущен'); return null; }
    var sx = gNum(groups, 41, 1);
    var sy = gNum(groups, 42, 1);
    if (!isFinite(sx) || !isFinite(sy) || Math.abs(sx) < 1e-12 || Math.abs(sy) < 1e-12) {
      warn(ctx, 'INSERT с нулевым масштабом — пропущен');
      return null;
    }
    var block = ctx.blocks[name.toUpperCase()];
    if (!block) {
      warn(ctx, 'Блок "' + name + '" не найден — вставка пропущена');
      return null;
    }
    if (depth > 0) {
      warn(ctx, 'Вложенная вставка блока "' + name + '" не раскрыта (поддерживается один уровень)');
      return null;
    }
    var cols = gNum(groups, 70, 1), rows = gNum(groups, 71, 1);
    if (cols > 1 || rows > 1) warn(ctx, 'MINSERT: массив вставок раскрыт только один раз');
    var ins = {
      layer: entityBase(groups),
      x: gNum(groups, 10, 0), y: gNum(groups, 20, 0),
      sx: sx, sy: sy,
      rotDeg: gNum(groups, 50, 0)
    };
    ins.cos = Math.cos(degToRad(ins.rotDeg));
    ins.sin = Math.sin(degToRad(ins.rotDeg));
    var res = [];
    for (var i = 0; i < block.entities.length; i++) {
      var t = transformEntity(block.entities[i], ins, block, ctx);
      if (t) res.push(t);
    }
    return res;
  }

  /* ------------------------------------------------------------------ */
  /*  Разбор списка сущностей                                            */
  /* ------------------------------------------------------------------ */

  function makeSimpleEntity(name, groups, ctx, depth) {
    if (name === 'LINE') return makeLine(groups);
    if (name === 'CIRCLE') return makeCircle(groups);
    if (name === 'ARC') return makeArc(groups);
    if (name === 'LWPOLYLINE') return makeLwPolyline(groups);
    if (name === 'TEXT') return makeText(groups);
    if (name === 'MTEXT') return makeMText(groups);
    if (name === 'INSERT') return makeInsert(groups, ctx, depth);
    return undefined;   /* неизвестно */
  }

  function parseEntityRecords(pairs, ctx, depth) {
    var out = [];
    var i = 0;

    function emit(ent) {
      if (!ent) return;
      var arr = Array.isArray(ent) ? ent : [ent];
      for (var a = 0; a < arr.length; a++) {
        var e = arr[a];
        if (!e) continue;
        if (depth === 0) addEntityBBox(ctx.bbox, e);
        out.push(e);
      }
    }

    while (i < pairs.length) {
      var p = pairs[i];
      if (p.code !== 0) { i += 1; continue; }
      var name = normName(p.value);
      if (!name) { i += 1; continue; }

      /* группы текущей сущности: до следующего кода 0 */
      var j = i + 1;
      while (j < pairs.length && pairs[j].code !== 0) j++;
      var groups = pairs.slice(i + 1, j);

      if (SKIP_NAMES[name]) { i = j; continue; }

      if (name === 'POLYLINE') {
        var vertexGroups = [];
        var k = j;
        var after = j;
        while (k < pairs.length) {
          if (pairs[k].code === 0) {
            var vn = normName(pairs[k].value);
            if (vn === 'VERTEX') {
              var m = k + 1;
              while (m < pairs.length && pairs[m].code !== 0) m++;
              vertexGroups.push(pairs.slice(k + 1, m));
              k = m;
              continue;
            }
            if (vn === 'SEQEND') {
              var s = k + 1;
              while (s < pairs.length && pairs[s].code !== 0) s++;
              after = s;
              break;
            }
            after = k;
            break;
          }
          k += 1;
        }
        emit(parsePolylineRecord(groups, vertexGroups, ctx));
        i = after;
        continue;
      }

      var ent = makeSimpleEntity(name, groups, ctx, depth);
      if (ent === undefined) {
        warn(ctx, 'Сущность ' + name + ' не поддерживается — пропущена');
      } else if (!ent) {
        if (name === 'CIRCLE' || name === 'ARC' || name === 'LINE') {
          warn(ctx, 'Сущность ' + name + ' с некорректными данными — пропущена');
        } else {
          warn(ctx, 'Сущность ' + name + ' не содержит достаточной геометрии — пропущена');
        }
      } else {
        emit(ent);
      }
      i = j;
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /*  Финальная обработка                                                */
  /* ------------------------------------------------------------------ */

  function flattenAll(ctx) {
    var out = [];
    for (var i = 0; i < ctx.entities.length; i++) {
      var e = ctx.entities[i];
      if (e.kind === 'polyline') {
        var flat = flattenPolyline(e.pts, e.closed, TOL);
        flat = cleanupPts(flat, e.closed);
        if (flat.length < 2) {
          warn(ctx, 'Полилиния схлопнулась в точку — пропущена');
          continue;
        }
        e.pts = flat;
      }
      out.push(e);
    }
    return out;
  }

  function mergeLayers(tableLayers, ctx) {
    var layers = [];
    var seen = Object.create(null);
    function add(name, color) {
      var key = normName(name);
      if (!key || seen[key]) return;
      seen[key] = true;
      layers.push({ name: name, color: color });
    }
    for (var i = 0; i < tableLayers.length; i++) add(tableLayers[i].name, tableLayers[i].color);
    for (var j = 0; j < ctx.entities.length; j++) {
      var layer = ctx.entities[j].layer;
      var key = normName(layer);
      if (!key || seen[key]) continue;
      var color = key === 'CUT' ? 5 : key === 'ENGRAVE' ? 1 : 7;
      add(layer, color);
      warn(ctx, 'Слой "' + layer + '" отсутствует в таблице LAYER — добавлен по умолчанию');
    }
    return layers;
  }

  /* ------------------------------------------------------------------ */
  /*  Точка входа                                                        */
  /* ------------------------------------------------------------------ */

  function read(text) {
    if (typeof text !== 'string') {
      throw new Error('DXF: ожидается строка с текстом файла');
    }
    var ctx = newCtx();
    var parsed = parsePairs(text);
    if (parsed.bad > 0) {
      warn(ctx, 'Некорректные пары групп пропущены: ' + parsed.bad);
    }
    var sections = splitSections(parsed.pairs);
    if (!sections.length) {
      warn(ctx, 'В файле не найдены секции DXF — похоже, это не DXF');
      return resultOf(ctx, [], { minX: 0, minY: 0, maxX: 0, maxY: 0 });
    }

    var byName = Object.create(null);
    for (var i = 0; i < sections.length; i++) byName[sections[i].name] = sections[i].pairs;

    if (byName.HEADER) {
      ctx.version = readAcadVer(byName.HEADER);
    }
    if (!ctx.version) warn(ctx, 'В заголовке не найден $ACADVER — версия DXF неизвестна');

    var tableLayers = byName.TABLES ? parseLayers(byName.TABLES, ctx) : [];

    if (byName.BLOCKS) ctx.blocks = parseBlocks(byName.BLOCKS, ctx);

    if (byName.ENTITIES) {
      ctx.entities = parseEntityRecords(byName.ENTITIES, ctx, 0);
    } else {
      warn(ctx, 'Секция ENTITIES отсутствует — файл не содержит геометрии');
    }

    ctx.entities = flattenAll(ctx);
    var layers = mergeLayers(tableLayers, ctx);

    var bbox;
    if (ctx.bbox.empty) {
      bbox = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    } else {
      bbox = { minX: ctx.bbox.minX, minY: ctx.bbox.minY, maxX: ctx.bbox.maxX, maxY: ctx.bbox.maxY };
    }
    return resultOf(ctx, layers, bbox);
  }

  function resultOf(ctx, layers, bbox) {
    return {
      entities: ctx.entities,
      layers: layers,
      bbox: bbox,
      version: ctx.version || '',
      warnings: ctx.warnings
    };
  }

  var API = { read: read, TOL: TOL };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else {
    global.NP = global.NP || {};
    global.NP.dxf = global.NP.dxf || {};
    global.NP.dxf.reader = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
