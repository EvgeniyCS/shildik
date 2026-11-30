/* NP.dxf.writer — запись нейтральной геометрии в DXF (AC1015/R2000 или AC1009/R12).
 *
 * Вход («нейтральная геометрия», мм, Y вверх — как в DXF):
 *   { units: 'mm', entities: [
 *       { layer:'CUT'|'ENGRAVE', kind:'polyline', pts:[{x,y,bulge?}], closed:true },
 *       { layer, kind:'line', x1,y1,x2,y2 },
 *       { layer, kind:'circle', x,y,r },
 *       { layer, kind:'arc', x,y,r,startAngle,endAngle }  // градусы, против часовой
 *   ] }
 *   options = { version:'R2000'|'R12', title?, layerColors?:{CUT?,ENGRAVE?} }
 *
 * Выход — строка DXF (ASCII; CRLF; числа с точкой, 4 знака). Текст в DXF не пишется.
 *
 * R2000 (AC1015) пишется полным «строгим» каркасом, который требует AutoCAD:
 *   HEADER → CLASSES (пусто) → TABLES (VPORT, LTYPE, LAYER, STYLE, VIEW, UCS, APPID,
 *   DIMSTYLE, BLOCK_RECORD) → BLOCKS (*Model_Space / *Paper_Space) → ENTITIES → OBJECTS
 *   (корневой словарь + ACAD_GROUP) → EOF. У каждой сущности handle (5), owner (330) и
 *   подкласс AcDbEntity.
 * R12 (AC1009) — без handles: HEADER → TABLES (LTYPE/LAYER/STYLE) → BLOCKS → ENTITIES → EOF,
 *   полилинии как POLYLINE+VERTEX+SEQEND.
 *
 * Без зависимостей: браузер (global.NP.dxf.writer), node (module.exports).
 */
(function (global) {
  'use strict';

  var ACADVER = { R2000: 'AC1015', R12: 'AC1009' };
  var DEFAULT_COLORS = { CUT: 5, ENGRAVE: 1 };
  var HANDLE_START = 0x20;
  var PT_EPS = 1e-7;      /* схлопывание совпадающих точек, мм */
  var TWO_PI = Math.PI * 2;

  /* ------------------------------------------------------------------ */
  /*  Числа, строки, слои                                                */
  /* ------------------------------------------------------------------ */

  function num(v, def) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? n : def;
  }

  function fmt(v) {
    if (!isFinite(v)) return '0.0000';
    var s = v.toFixed(4);
    if (s === '-0.0000') s = '0.0000';
    return s;
  }

  function norm360(deg) {
    var d = num(deg, 0) % 360;
    if (d < 0) d += 360;
    return d;
  }

  function degToRad(d) { return d * Math.PI / 180; }

  /* Дуга от startDeg до endDeg против часовой; возвращает разворот (0, 360] град. */
  function arcSweepDeg(startDeg, endDeg) {
    var s = norm360(startDeg);
    var e = norm360(endDeg);
    var sweep = e - s;
    if (sweep <= 0) sweep += 360;
    return sweep;
  }

  function clampColor(c, def) {
    var n = Math.round(num(c, def));
    if (!isFinite(n) || n < 1 || n > 255) return def;
    return n;
  }

  /* Только не-ASCII экранируется по правилам DXF: \U+XXXX. В файл кириллица не попадает. */
  function escDxfString(s) {
    s = String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ');
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 32 && c <= 126) {
        out += s.charAt(i);
      } else {
        out += '\\U+' + ('000' + c.toString(16).toUpperCase()).slice(-4);
      }
    }
    return out;
  }

  function layerName(name) {
    var s = String(name == null ? '' : name).trim().toUpperCase();
    if (s === 'ENGRAVE') return 'ENGRAVE';
    /* неизвестный/пустой слой считаем резом — так безопаснее для лазера */
    return 'CUT';
  }

  function clampBulge(b) {
    b = num(b, 0);
    if (b > 1) b = 1;
    if (b < -1) b = -1;
    if (Math.abs(b) < 1e-12) b = 0;
    return b;
  }

  /* ------------------------------------------------------------------ */
  /*  Нормализация геометрии                                             */
  /* ------------------------------------------------------------------ */

  function cleanPolyline(raw) {
    var pts = [];
    if (!Array.isArray(raw)) return pts;
    for (var i = 0; i < raw.length; i++) {
      var p = raw[i];
      if (!p || typeof p !== 'object') continue;
      var x = num(p.x, NaN);
      var y = num(p.y, NaN);
      if (!isFinite(x) || !isFinite(y)) continue;
      var bulge = clampBulge(p.bulge);
      if (pts.length) {
        var prev = pts[pts.length - 1];
        if (Math.abs(x - prev.x) < PT_EPS && Math.abs(y - prev.y) < PT_EPS) {
          /* дубль точки: если у выброшенной точки был дуговой флаг — сохраняем на предыдущей */
          if (!prev.bulge && bulge) prev.bulge = bulge;
          continue;
        }
      }
      pts.push({ x: x, y: y, bulge: bulge });
    }
    return pts;
  }

  function dropClosingDuplicate(pts) {
    if (pts.length >= 3) {
      var f = pts[0];
      var l = pts[pts.length - 1];
      if (Math.abs(f.x - l.x) < PT_EPS && Math.abs(f.y - l.y) < PT_EPS) pts.pop();
    }
  }

  /* Приводит вход к списку валидных сущностей; вырождённые пропускаются. */
  function prepare(drawing) {
    var out = [];
    var src = drawing && Array.isArray(drawing.entities) ? drawing.entities : [];
    for (var i = 0; i < src.length; i++) {
      var e = src[i];
      if (!e || typeof e !== 'object') continue;
      var kind = String(e.kind == null ? '' : e.kind).toLowerCase();
      var layer = layerName(e.layer);

      if (kind === 'polyline') {
        var pts = cleanPolyline(e.pts);
        var closed = !!e.closed;
        if (closed) dropClosingDuplicate(pts);
        if (pts.length < 2) continue;             /* пустая/одноточечная — пропустить */
        out.push({ kind: 'polyline', layer: layer, pts: pts, closed: closed });
        continue;
      }

      if (kind === 'line') {
        var x1 = num(e.x1, NaN), y1 = num(e.y1, NaN);
        var x2 = num(e.x2, NaN), y2 = num(e.y2, NaN);
        if (!isFinite(x1) || !isFinite(y1) || !isFinite(x2) || !isFinite(y2)) continue;
        if (Math.abs(x1 - x2) < PT_EPS && Math.abs(y1 - y2) < PT_EPS) continue;
        out.push({ kind: 'line', layer: layer, x1: x1, y1: y1, x2: x2, y2: y2 });
        continue;
      }

      if (kind === 'circle') {
        var cx = num(e.x, NaN), cy = num(e.y, NaN), cr = num(e.r, NaN);
        if (!isFinite(cx) || !isFinite(cy) || !(cr > 0)) continue;
        out.push({ kind: 'circle', layer: layer, x: cx, y: cy, r: cr });
        continue;
      }

      if (kind === 'arc') {
        var ax = num(e.x, NaN), ay = num(e.y, NaN), ar = num(e.r, NaN);
        if (!isFinite(ax) || !isFinite(ay) || !(ar > 0)) continue;
        var sweep = arcSweepDeg(num(e.startAngle, 0), num(e.endAngle, 360));
        if (sweep >= 360 - 1e-9) {
          /* полная окружность: ARC в DXF лучше не писать, отдаём CIRCLE */
          out.push({ kind: 'circle', layer: layer, x: ax, y: ay, r: ar });
          continue;
        }
        if (sweep < 1e-9) continue;
        var start = norm360(num(e.startAngle, 0));
        out.push({
          kind: 'arc', layer: layer, x: ax, y: ay, r: ar,
          startAngle: start, endAngle: norm360(start + sweep)
        });
        continue;
      }
      /* неизвестный kind молча пропускаем: писать в DXF нечего */
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /*  Габариты (точные, с учётом дуг и bulge)                            */
  /* ------------------------------------------------------------------ */

  /* Дуга по хорде (x1,y1)-(x2,y2) с bulge b: центр, радиус, начальный угол, разворот. */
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
    var nx = -uy, ny = ux;                       /* левая нормаль */
    var h = (c / 2) / Math.tan(theta / 2);
    var cx = mx + nx * h, cy = my + ny * h;
    var a1 = Math.atan2(y1 - cy, x1 - cx);
    return { cx: cx, cy: cy, r: r, a1: a1, a2: a1 + theta, theta: theta };
  }

  function addArcBBox(add, cx, cy, r, a1, theta) {
    add(cx + r * Math.cos(a1), cy + r * Math.sin(a1));
    add(cx + r * Math.cos(a1 + theta), cy + r * Math.sin(a1 + theta));
    var lo = theta > 0 ? a1 : a1 + theta;
    var span = Math.abs(theta);
    for (var k = 0; k < 4; k++) {
      var ang = k * Math.PI / 2;
      var rel = ang - lo;
      rel -= Math.floor(rel / TWO_PI) * TWO_PI;  /* rel в [0, 2*pi) */
      if (rel <= span + 1e-12) add(cx + r * Math.cos(ang), cy + r * Math.sin(ang));
    }
  }

  function addArcDegBBox(add, cx, cy, r, startDeg, endDeg) {
    addArcBBox(add, cx, cy, r, degToRad(norm360(startDeg)), degToRad(arcSweepDeg(startDeg, endDeg)));
  }

  function computeBBox(ents) {
    var bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, empty: true };
    function add(x, y) {
      if (!isFinite(x) || !isFinite(y)) return;
      if (x < bb.minX) bb.minX = x;
      if (y < bb.minY) bb.minY = y;
      if (x > bb.maxX) bb.maxX = x;
      if (y > bb.maxY) bb.maxY = y;
      bb.empty = false;
    }
    for (var i = 0; i < ents.length; i++) {
      var e = ents[i];
      if (e.kind === 'line') {
        add(e.x1, e.y1); add(e.x2, e.y2);
      } else if (e.kind === 'circle') {
        add(e.x - e.r, e.y); add(e.x + e.r, e.y);
        add(e.x, e.y - e.r); add(e.x, e.y + e.r);
      } else if (e.kind === 'arc') {
        addArcDegBBox(add, e.x, e.y, e.r, e.startAngle, e.endAngle);
      } else if (e.kind === 'polyline') {
        var pts = e.pts;
        for (var j = 0; j < pts.length; j++) add(pts[j].x, pts[j].y);
        var last = pts.length - 1;
        for (var k = 0; k < pts.length; k++) {
          var p1 = pts[k];
          var p2;
          if (k < last) p2 = pts[k + 1];
          else if (e.closed) p2 = pts[0];
          else continue;
          if (!p1.bulge) continue;
          var info = segArcInfo(p1.x, p1.y, p2.x, p2.y, p1.bulge);
          if (info) addArcBBox(add, info.cx, info.cy, info.r, info.a1, info.theta);
        }
      }
    }
    if (bb.empty) return { minX: 0, minY: 0, maxX: 0, maxY: 0, empty: true };
    return bb;
  }

  /* ------------------------------------------------------------------ */
  /*  Генератор handles                                                  */
  /* ------------------------------------------------------------------ */

  function makeHandleGen(start) {
    var n = start;
    return {
      next: function () { var s = n.toString(16).toUpperCase(); n++; return s; },
      peek: function () { return n.toString(16).toUpperCase(); }
    };
  }

  /* ------------------------------------------------------------------ */
  /*  HEADER                                                             */
  /* ------------------------------------------------------------------ */

  function headerLines(version, bbox, handseed) {
    var L = [];
    L.push('0', 'SECTION', '2', 'HEADER');
    L.push('9', '$ACADVER', '1', ACADVER[version]);
    L.push('9', '$DWGCODEPAGE', '3', 'ANSI_1251');
    L.push('9', '$INSBASE', '10', '0.0000', '20', '0.0000', '30', '0.0000');
    L.push('9', '$EXTMIN', '10', fmt(bbox.minX), '20', fmt(bbox.minY), '30', '0.0000');
    L.push('9', '$EXTMAX', '10', fmt(bbox.maxX), '20', fmt(bbox.maxY), '30', '0.0000');
    L.push('9', '$LIMMIN', '10', '0.0000', '20', '0.0000');
    var limX = bbox.empty ? 420 : Math.max(bbox.maxX, 1);
    var limY = bbox.empty ? 297 : Math.max(bbox.maxY, 1);
    L.push('9', '$LIMMAX', '10', fmt(limX), '20', fmt(limY));
    L.push('9', '$INSUNITS', '70', '4');       /* 4 = миллиметры */
    L.push('9', '$MEASUREMENT', '70', '1');    /* метрическая система */
    if (version === 'R2000') L.push('9', '$HANDSEED', '5', handseed);
    L.push('0', 'ENDSEC');
    return L;
  }

  /* ------------------------------------------------------------------ */
  /*  R2000: таблицы, блоки, объекты, сущности                           */
  /* ------------------------------------------------------------------ */

  function pushTable(L, gen, name, count) {
    var h = gen.next();
    L.push('0', 'TABLE', '2', name, '5', h, '330', '0',
      '100', 'AcDbSymbolTable', '70', String(count));
    return h;
  }

  function pushRecord(L, gen, type, table, subclasses) {
    var h = gen.next();
    L.push('0', type, '5', h, '330', table, '100', 'AcDbSymbolTableRecord');
    for (var i = 0; i < subclasses.length; i++) L.push('100', subclasses[i]);
    return h;
  }

  function pushLtype(L, gen, table, name, desc) {
    pushRecord(L, gen, 'LTYPE', table, ['AcDbLinetypeTableRecord']);
    L.push('2', name, '70', '0', '3', desc, '72', '65', '73', '0', '40', '0.0000');
  }

  function pushLayer(L, gen, table, name, color) {
    pushRecord(L, gen, 'LAYER', table, ['AcDbLayerTableRecord']);
    L.push('2', name, '70', '0', '62', String(color), '6', 'CONTINUOUS', '370', '0');
  }

  /* Пустая таблица (VIEW/UCS): AutoCAD требует таблицу, записи не нужны. */
  function pushEmptyTable(L, gen, name) {
    pushTable(L, gen, name, 0);
    L.push('0', 'ENDTAB');
  }

  /* Пустое определение layout-блока (*Model_Space / *Paper_Space). */
  function pushEmptyBlock(L, gen, owner, name, paper) {
    var b = gen.next();
    L.push('0', 'BLOCK', '5', b, '330', owner, '100', 'AcDbEntity');
    if (paper) L.push('67', '1');
    L.push('8', '0', '100', 'AcDbBlockBegin',
      '2', name, '70', '0', '10', '0.0000', '20', '0.0000', '30', '0.0000',
      '3', name, '1', '');
    var e = gen.next();
    L.push('0', 'ENDBLK', '5', e, '330', owner, '100', 'AcDbEntity');
    if (paper) L.push('67', '1');
    L.push('8', '0', '100', 'AcDbBlockEnd');
  }

  /* Полный каркас R2000, который принимает AutoCAD. modelHandle нужен сущностям как owner. */
  function bodyR2000(gen, colors, bbox, ents) {
    var L = [];

    /* CLASSES: обязательная (пустая) секция AC1015. */
    L.push('0', 'SECTION', '2', 'CLASSES', '0', 'ENDSEC');

    L.push('0', 'SECTION', '2', 'TABLES');

    /* VPORT: *Active, вид на весь габарит. */
    var vportTable = pushTable(L, gen, 'VPORT', 1);
    var cx = bbox.empty ? 0 : (bbox.minX + bbox.maxX) / 2;
    var cy = bbox.empty ? 0 : (bbox.minY + bbox.maxY) / 2;
    var w = bbox.empty ? 0 : bbox.maxX - bbox.minX;
    var h = bbox.empty ? 0 : bbox.maxY - bbox.minY;
    var viewHeight = Math.max(h, w / 1.5) * 1.1;
    if (!isFinite(viewHeight) || viewHeight <= 0) viewHeight = 1;
    pushRecord(L, gen, 'VPORT', vportTable, ['AcDbViewportTableRecord']);
    L.push('2', '*Active', '70', '0');
    L.push('10', '0.0000', '20', '0.0000');
    L.push('11', '1.0000', '21', '1.0000');
    L.push('12', fmt(cx), '22', fmt(cy));
    L.push('13', '0.0000', '23', '0.0000');
    L.push('14', '10.0000', '24', '10.0000');
    L.push('15', '10.0000', '25', '10.0000');
    L.push('16', '0.0000', '26', '0.0000', '36', '1.0000');
    L.push('17', '0.0000', '27', '0.0000', '37', '0.0000');
    L.push('40', fmt(viewHeight), '41', '1.5000', '42', '50.0000', '43', '0.0000', '44', '0.0000');
    L.push('50', '0.0000', '51', '0.0000');
    L.push('71', '0', '72', '1000', '73', '1', '74', '3', '75', '0', '76', '0', '77', '0', '78', '0');
    L.push('0', 'ENDTAB');

    /* LTYPE: ByBlock/ByLayer нужны строгим читателям, CONTINUOUS — слоям. */
    var ltypeTable = pushTable(L, gen, 'LTYPE', 3);
    pushLtype(L, gen, ltypeTable, 'ByBlock', '');
    pushLtype(L, gen, ltypeTable, 'ByLayer', '');
    pushLtype(L, gen, ltypeTable, 'CONTINUOUS', 'Solid line');
    L.push('0', 'ENDTAB');

    /* LAYER: 0 + CUT(5) + ENGRAVE(1), линия CONTINUOUS, толщина 0. */
    var layerTable = pushTable(L, gen, 'LAYER', 3);
    pushLayer(L, gen, layerTable, '0', 7);
    pushLayer(L, gen, layerTable, 'CUT', colors.CUT);
    pushLayer(L, gen, layerTable, 'ENGRAVE', colors.ENGRAVE);
    L.push('0', 'ENDTAB');

    /* STYLE: STANDARD. */
    var styleTable = pushTable(L, gen, 'STYLE', 1);
    pushRecord(L, gen, 'STYLE', styleTable, ['AcDbTextStyleTableRecord']);
    L.push('2', 'STANDARD', '70', '0', '40', '0.0000', '41', '1.0000', '50', '0.0000',
      '71', '0', '42', '0.2000', '3', 'txt', '4', '');
    L.push('0', 'ENDTAB');

    pushEmptyTable(L, gen, 'VIEW');
    pushEmptyTable(L, gen, 'UCS');

    /* APPID: запись ACAD обязательна для R2000+. */
    var appidTable = pushTable(L, gen, 'APPID', 1);
    pushRecord(L, gen, 'APPID', appidTable, ['AcDbRegAppTableRecord']);
    L.push('2', 'ACAD', '70', '0');
    L.push('0', 'ENDTAB');

    /* DIMSTYLE: у таблицы свой подкласс, у записи handle в коде 105. */
    var dimstyleTable = pushTable(L, gen, 'DIMSTYLE', 1);
    L.push('100', 'AcDbDimStyleTable');
    var dimH = gen.next();
    L.push('0', 'DIMSTYLE', '105', dimH, '330', dimstyleTable,
      '100', 'AcDbSymbolTableRecord', '100', 'AcDbDimStyleTableRecord');
    L.push('2', 'Standard', '70', '0');
    L.push('0', 'ENDTAB');

    /* BLOCK_RECORD: *Model_Space — владелец всех сущностей ENTITIES. */
    var brTable = pushTable(L, gen, 'BLOCK_RECORD', 2);
    var modelHandle = gen.next();
    L.push('0', 'BLOCK_RECORD', '5', modelHandle, '330', brTable,
      '100', 'AcDbSymbolTableRecord', '100', 'AcDbBlockTableRecord', '2', '*Model_Space');
    var paperHandle = gen.next();
    L.push('0', 'BLOCK_RECORD', '5', paperHandle, '330', brTable,
      '100', 'AcDbSymbolTableRecord', '100', 'AcDbBlockTableRecord', '2', '*Paper_Space');
    L.push('0', 'ENDTAB');
    L.push('0', 'ENDSEC');

    /* BLOCKS: пустые определения layout-блоков. */
    L.push('0', 'SECTION', '2', 'BLOCKS');
    pushEmptyBlock(L, gen, modelHandle, '*Model_Space', false);
    pushEmptyBlock(L, gen, paperHandle, '*Paper_Space', true);
    L.push('0', 'ENDSEC');

    /* ENTITIES: каждая сущность с handle, owner 330 и подклассом AcDbEntity. */
    L.push('0', 'SECTION', '2', 'ENTITIES');
    for (var i = 0; i < ents.length; i++) {
      var eL = entityR2000(gen, ents[i], modelHandle);
      for (var j = 0; j < eL.length; j++) L.push(eL[j]);
    }
    L.push('0', 'ENDSEC');

    /* OBJECTS: корневой словарь обязан называть ACAD_GROUP. */
    var root = gen.next();
    var groups = gen.next();
    L.push('0', 'SECTION', '2', 'OBJECTS');
    L.push('0', 'DICTIONARY', '5', root, '330', '0', '100', 'AcDbDictionary', '281', '1');
    L.push('3', 'ACAD_GROUP', '350', groups);
    L.push('0', 'DICTIONARY', '5', groups, '330', root, '100', 'AcDbDictionary', '281', '1');
    L.push('0', 'ENDSEC');

    return L;
  }

  /* Сущности R2000: LWPOLYLINE / LINE / CIRCLE / ARC, цвет 256 (BYLAYER). */
  function entityR2000(gen, e, owner) {
    var L = [];
    var base = ['330', owner, '100', 'AcDbEntity', '8', e.layer, '62', '256', '370', '-1'];

    if (e.kind === 'polyline') {
      L.push('0', 'LWPOLYLINE', '5', gen.next());
      L.push.apply(L, base);
      L.push('100', 'AcDbPolyline', '90', String(e.pts.length), '70', e.closed ? '1' : '0', '43', '0.0000');
      for (var i = 0; i < e.pts.length; i++) {
        var p = e.pts[i];
        L.push('10', fmt(p.x), '20', fmt(p.y));
        if (p.bulge) L.push('42', fmt(p.bulge));
      }
      return L;
    }

    if (e.kind === 'line') {
      L.push('0', 'LINE', '5', gen.next());
      L.push.apply(L, base);
      L.push('100', 'AcDbLine',
        '10', fmt(e.x1), '20', fmt(e.y1), '30', '0.0000',
        '11', fmt(e.x2), '21', fmt(e.y2), '31', '0.0000');
      return L;
    }

    if (e.kind === 'circle' || e.kind === 'arc') {
      L.push('0', e.kind === 'circle' ? 'CIRCLE' : 'ARC', '5', gen.next());
      L.push.apply(L, base);
      L.push('100', 'AcDbCircle',
        '10', fmt(e.x), '20', fmt(e.y), '30', '0.0000', '40', fmt(e.r));
      if (e.kind === 'arc') {
        L.push('100', 'AcDbArc', '50', fmt(e.startAngle), '51', fmt(e.endAngle));
      }
      return L;
    }
    return L;
  }

  /* ------------------------------------------------------------------ */
  /*  R12: таблицы и сущности                                            */
  /* ------------------------------------------------------------------ */

  function tablesR12(colors) {
    var L = [];
    L.push('0', 'SECTION', '2', 'TABLES');

    L.push('0', 'TABLE', '2', 'LTYPE', '70', '1');
    L.push('0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line',
      '72', '65', '73', '0', '40', '0.0000');
    L.push('0', 'ENDTAB');

    L.push('0', 'TABLE', '2', 'LAYER', '70', '3');
    L.push('0', 'LAYER', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS');
    L.push('0', 'LAYER', '2', 'CUT', '70', '0', '62', String(colors.CUT), '6', 'CONTINUOUS');
    L.push('0', 'LAYER', '2', 'ENGRAVE', '70', '0', '62', String(colors.ENGRAVE), '6', 'CONTINUOUS');
    L.push('0', 'ENDTAB');

    L.push('0', 'TABLE', '2', 'STYLE', '70', '1');
    L.push('0', 'STYLE', '2', 'STANDARD', '70', '0', '40', '0.0000', '41', '1.0000',
      '50', '0.0000', '71', '0', '42', '0.2000', '3', 'txt', '4', '');
    L.push('0', 'ENDTAB');

    L.push('0', 'ENDSEC');
    return L;
  }

  /* Сущности R12: без handles; полилиния — POLYLINE + VERTEX + SEQEND. */
  function entityR12(e) {
    var L = [];

    if (e.kind === 'polyline') {
      L.push('0', 'POLYLINE', '8', e.layer, '62', '256', '66', '1',
        '10', '0.0000', '20', '0.0000', '30', '0.0000',
        '70', e.closed ? '1' : '0');
      for (var i = 0; i < e.pts.length; i++) {
        var p = e.pts[i];
        L.push('0', 'VERTEX', '8', e.layer, '10', fmt(p.x), '20', fmt(p.y), '30', '0.0000');
        if (p.bulge) L.push('42', fmt(p.bulge));
      }
      L.push('0', 'SEQEND', '8', e.layer);
      return L;
    }

    if (e.kind === 'line') {
      L.push('0', 'LINE', '8', e.layer, '62', '256',
        '10', fmt(e.x1), '20', fmt(e.y1), '30', '0.0000',
        '11', fmt(e.x2), '21', fmt(e.y2), '31', '0.0000');
      return L;
    }

    if (e.kind === 'circle' || e.kind === 'arc') {
      L.push('0', e.kind === 'circle' ? 'CIRCLE' : 'ARC', '8', e.layer, '62', '256',
        '10', fmt(e.x), '20', fmt(e.y), '30', '0.0000', '40', fmt(e.r));
      if (e.kind === 'arc') L.push('50', fmt(e.startAngle), '51', fmt(e.endAngle));
      return L;
    }
    return L;
  }

  /* ------------------------------------------------------------------ */
  /*  Точка входа                                                        */
  /* ------------------------------------------------------------------ */

  function normalizeVersion(v) {
    var s = String(v == null ? '' : v).trim().toUpperCase();
    if (!s) return 'R2000';
    if (s === 'R2000' || s === 'AC1015' || s === '2000') return 'R2000';
    if (s === 'R12' || s === 'AC1009' || s === '12') return 'R12';
    throw new Error('DXF: неизвестная версия "' + v + '" — поддерживаются R2000 и R12');
  }

  function write(drawing, options) {
    if (!drawing || typeof drawing !== 'object') {
      throw new Error('DXF: не передана геометрия для записи');
    }
    var opts = options || {};
    var version = normalizeVersion(opts.version);
    var ents = prepare(drawing);
    var bbox = computeBBox(ents);

    var colors = {
      CUT: clampColor(opts.layerColors && opts.layerColors.CUT, DEFAULT_COLORS.CUT),
      ENGRAVE: clampColor(opts.layerColors && opts.layerColors.ENGRAVE, DEFAULT_COLORS.ENGRAVE)
    };

    var lines = [];
    var body;
    var handseed = '';

    if (version === 'R2000') {
      var gen = makeHandleGen(HANDLE_START);
      body = bodyR2000(gen, colors, bbox, ents);
      handseed = gen.peek();
      lines.push.apply(lines, headerLines('R2000', bbox, handseed));
    } else {
      lines.push.apply(lines, headerLines('R12', bbox, ''));
      var tables = tablesR12(colors);
      for (var t = 0; t < tables.length; t++) lines.push(tables[t]);
      body = [];
      body.push('0', 'SECTION', '2', 'BLOCKS', '0', 'ENDSEC');
      body.push('0', 'SECTION', '2', 'ENTITIES');
      for (var m = 0; m < ents.length; m++) {
        var e12 = entityR12(ents[m]);
        for (var n = 0; n < e12.length; n++) body.push(e12[n]);
      }
      body.push('0', 'ENDSEC');
    }

    var title = opts.title ? escDxfString(opts.title) : '';
    var tail = [];
    if (title) tail.push('999', 'Shildik: ' + title);
    for (var i = 0; i < lines.length; i++) tail.push(lines[i]);
    for (var b = 0; b < body.length; b++) tail.push(body[b]);
    tail.push('0', 'EOF');

    return tail.join('\r\n') + '\r\n';
  }

  var API = { write: write };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else {
    global.NP = global.NP || {};
    global.NP.dxf = global.NP.dxf || {};
    global.NP.dxf.writer = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
