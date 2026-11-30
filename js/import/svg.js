/* NP.svgimport — импорт SVG: контуры в пользовательских единицах SVG, Y вниз.
   Без зависимостей: собственный мини-парсер XML, парсер path, матрицы 2D.
   Браузер: global.NP.svgimport = { parse }. Node: module.exports = { parse }. */
(function (global) {
  'use strict';

  var DEFAULT_TOLERANCE = 0.01; // допуск сглаживания, единицы SVG
  var MAX_WARNINGS = 100;
  var MAX_DEPTH = 64;
  var MAX_USE_DEPTH = 16;

  /* ============================ 1. Мини-парсер XML ============================ */

  function localTagName(name) {
    var idx = name.indexOf(':');
    return idx >= 0 ? name.slice(idx + 1) : name;
  }

  function decodeEntities(str) {
    if (str.indexOf('&') < 0) return str;
    return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp);/g, function (whole, body) {
      if (body.charAt(0) === '#') {
        var code = body.charAt(1) === 'x' || body.charAt(1) === 'X'
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
        if (isFinite(code) && code >= 0 && code <= 0x10ffff) {
          try { return String.fromCodePoint(code); } catch (err) { return whole; }
        }
        return whole;
      }
      switch (body) {
        case 'amp': return '&';
        case 'lt': return '<';
        case 'gt': return '>';
        case 'quot': return '"';
        case 'apos': return "'";
        case 'nbsp': return '\u00a0';
        default: return whole;
      }
    });
  }

  /**
   * Разбирает XML в простое дерево: { tag, rawName, attrs, children }.
   * Понимает: теги, атрибуты в кавычках, самозакрывающиеся элементы,
   * комментарии, CDATA, инструкции обработки, DOCTYPE, entity.
   * Бросает Error('Не удалось разобрать SVG: ...') на битом документе.
   */
  function parseXml(text) {
    var i = 0;
    var n = text.length;
    var root = null;
    var stack = [];

    function fail(message) {
      throw new Error('Не удалось разобрать SVG: ' + message);
    }
    function isSpaceCode(c) {
      return c === 32 || c === 9 || c === 10 || c === 13;
    }
    function skipWs() {
      while (i < n && isSpaceCode(text.charCodeAt(i))) i++;
    }
    function readName() {
      var start = i;
      while (i < n) {
        var c = text.charCodeAt(i);
        var ok = (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) ||
          c === 95 || c === 45 || c === 46 || c === 58;
        if (!ok) break;
        i++;
      }
      return i > start ? text.slice(start, i) : '';
    }
    function skipDeclaration() {
      // <!DOCTYPE ...> с возможным внутренним подмножеством [ ... ]
      var bracketDepth = 0;
      i += 2;
      while (i < n) {
        var ch = text.charAt(i);
        if (ch === '[') {
          bracketDepth++;
          i++;
        } else if (ch === ']') {
          if (bracketDepth > 0) bracketDepth--;
          i++;
        } else if (ch === '>') {
          if (bracketDepth === 0) { i++; return; }
          i++;
        } else if (ch === '"' || ch === "'") {
          var close = text.indexOf(ch, i + 1);
          if (close < 0) fail('не закрыта строка в объявлении');
          i = close + 1;
        } else {
          i++;
        }
      }
      fail('не закрыто объявление <!...>');
    }

    while (i < n) {
      var lt = text.indexOf('<', i);
      if (lt < 0) break;
      i = lt;

      if (text.substr(i, 4) === '<!--') {
        var endComment = text.indexOf('-->', i + 4);
        if (endComment < 0) fail('не закрыт комментарий <!--');
        i = endComment + 3;
        continue;
      }
      if (text.substr(i, 9) === '<![CDATA[') {
        var endCdata = text.indexOf(']]>', i + 9);
        if (endCdata < 0) fail('не закрыта секция CDATA');
        i = endCdata + 3;
        continue;
      }
      if (text.substr(i, 2) === '<?') {
        var endPi = text.indexOf('?>', i + 2);
        if (endPi < 0) fail('не закрыта инструкция обработки <?...?>');
        i = endPi + 2;
        continue;
      }
      if (text.substr(i, 2) === '<!') {
        skipDeclaration();
        continue;
      }

      if (text.substr(i, 2) === '</') {
        i += 2;
        skipWs();
        var closeName = readName();
        if (!closeName) fail('пустое имя в закрывающем теге');
        skipWs();
        if (text.charAt(i) !== '>') fail('ожидался > в закрывающем теге </' + closeName + '>');
        i++;
        if (!stack.length) fail('лишний закрывающий тег </' + closeName + '>');
        var top = stack[stack.length - 1];
        if (localTagName(top.rawName).toLowerCase() !== localTagName(closeName).toLowerCase()) {
          fail('закрывающий тег </' + closeName + '> не соответствует открытому <' + top.rawName + '>');
        }
        stack.pop();
        continue;
      }

      // Открывающий тег
      i++;
      var tagName = readName();
      if (!tagName) fail('некорректный открывающий тег (позиция ' + i + ')');
      var element = {
        tag: localTagName(tagName).toLowerCase(),
        rawName: tagName,
        attrs: {},
        children: []
      };
      var selfClosing = false;
      while (true) {
        skipWs();
        if (i >= n) fail('не закрыт тег <' + tagName + '>');
        var c = text.charAt(i);
        if (c === '/') {
          if (text.charAt(i + 1) !== '>') fail('ожидался /> в теге <' + tagName + '>');
          i += 2;
          selfClosing = true;
          break;
        }
        if (c === '>') { i++; break; }
        var attrName = readName();
        if (!attrName) fail('некорректное имя атрибута в теге <' + tagName + '>');
        skipWs();
        if (text.charAt(i) !== '=') fail('ожидался = после атрибута ' + attrName);
        i++;
        skipWs();
        var quote = text.charAt(i);
        if (quote !== '"' && quote !== "'") fail('значение атрибута ' + attrName + ' должно быть в кавычках');
        var quoteEnd = text.indexOf(quote, i + 1);
        if (quoteEnd < 0) fail('не закрыто значение атрибута ' + attrName);
        element.attrs[attrName] = decodeEntities(text.slice(i + 1, quoteEnd));
        i = quoteEnd + 1;
      }

      if (!stack.length) {
        if (root) fail('несколько корневых элементов');
        root = element;
      } else {
        stack[stack.length - 1].children.push(element);
      }
      if (!selfClosing) stack.push(element);
    }

    if (stack.length) fail('не закрыт тег <' + stack[stack.length - 1].rawName + '>');
    if (!root) fail('в документе нет ни одного элемента');
    return root;
  }

  function collectIds(element, map) {
    if (element.attrs && element.attrs.id && !map[element.attrs.id]) map[element.attrs.id] = element;
    var children = element.children || [];
    for (var i = 0; i < children.length; i++) collectIds(children[i], map);
  }

  function findFirstTag(element, tagName) {
    if (element.tag === tagName) return element;
    var children = element.children || [];
    for (var i = 0; i < children.length; i++) {
      var found = findFirstTag(children[i], tagName);
      if (found) return found;
    }
    return null;
  }

  /* ======================= 2. Атрибуты и числа ======================= */

  function getAttr(element, name) {
    if (!element || !element.attrs) return null;
    if (Object.prototype.hasOwnProperty.call(element.attrs, name)) return element.attrs[name];
    var lower = name.toLowerCase();
    var keys = Object.keys(element.attrs);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) return element.attrs[keys[i]];
    }
    return null;
  }

  var NUMBER_RE = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;

  function parseNumberList(text) {
    if (typeof text !== 'string') return [];
    var result = [];
    var m;
    NUMBER_RE.lastIndex = 0;
    while ((m = NUMBER_RE.exec(text)) !== null) {
      var value = parseFloat(m[0]);
      if (isFinite(value)) result.push(value);
    }
    return result;
  }

  function numAttr(element, name, fallback) {
    var raw = getAttr(element, name);
    if (raw == null || raw === '') return fallback;
    var value = parseFloat(raw);
    return isFinite(value) ? value : fallback;
  }

  function parseLength(raw) {
    if (typeof raw !== 'string') return null;
    var m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z%]*)\s*$/.exec(raw);
    if (!m) return null;
    var value = parseFloat(m[1]);
    if (!isFinite(value)) return null;
    var unit = m[2].toLowerCase();
    switch (unit) {
      case '': case 'px': return value;
      case 'pt': return value * 4 / 3;
      case 'pc': return value * 16;
      case 'in': return value * 96;
      case 'cm': return value * 96 / 2.54;
      case 'mm': return value * 96 / 25.4;
      case 'q': return value * 96 / 101.6;
      default: return null; // em/ex/% от размера окна не определены
    }
  }

  function parseViewBox(raw) {
    if (typeof raw !== 'string' || raw.trim() === '') return null;
    var nums = parseNumberList(raw);
    if (nums.length < 4) return null;
    if (!(nums[2] > 0) || !(nums[3] > 0)) return null;
    return { x: nums[0], y: nums[1], w: nums[2], h: nums[3] };
  }

  /* ======================= 3. Матрицы 2D / трансформации ======================= */

  // Матрица как в SVG: [a, b, c, d, e, f]; x' = a*x + c*y + e, y' = b*x + d*y + f.
  function identity() {
    return [1, 0, 0, 1, 0, 0];
  }

  function mulMatrix(m1, m2) {
    return [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
    ];
  }

  function applyMatrix(m, point) {
    return {
      x: m[0] * point.x + m[2] * point.y + m[4],
      y: m[1] * point.x + m[3] * point.y + m[5]
    };
  }

  function warn(ctx, message) {
    if (!ctx || !ctx.warnings) return;
    if (ctx.warningIndex[message]) return;
    if (ctx.warnings.length >= MAX_WARNINGS) return;
    ctx.warningIndex[message] = true;
    ctx.warnings.push(message);
  }

  function parseTransform(text, ctx) {
    var result = identity();
    var re = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
    var found = false;
    var match;
    while ((match = re.exec(text)) !== null) {
      found = true;
      var name = match[1];
      var args = parseNumberList(match[2]);
      var m = null;
      var rad = Math.PI / 180;
      switch (name) {
        case 'matrix':
          if (args.length >= 6) m = [args[0], args[1], args[2], args[3], args[4], args[5]];
          break;
        case 'translate':
          if (args.length >= 1) m = [1, 0, 0, 1, args[0], args.length > 1 ? args[1] : 0];
          break;
        case 'scale':
          if (args.length >= 1) {
            var sx = args[0];
            var sy = args.length > 1 ? args[1] : sx;
            m = [sx, 0, 0, sy, 0, 0];
          }
          break;
        case 'rotate':
          if (args.length >= 1) {
            var angle = args[0] * rad;
            var cos = Math.cos(angle);
            var sin = Math.sin(angle);
            var rot = [cos, sin, -sin, cos, 0, 0];
            if (args.length >= 3) {
              rot = mulMatrix(mulMatrix([1, 0, 0, 1, args[1], args[2]], rot), [1, 0, 0, 1, -args[1], -args[2]]);
            }
            m = rot;
          }
          break;
        case 'skewX':
          if (args.length >= 1) m = [1, 0, Math.tan(args[0] * rad), 1, 0, 0];
          break;
        case 'skewY':
          if (args.length >= 1) m = [1, Math.tan(args[0] * rad), 0, 1, 0, 0];
          break;
        default:
          warn(ctx, 'Преобразование «' + name + '» не поддерживается и пропущено');
          break;
      }
      if (m) {
        for (var k = 0; k < 6; k++) {
          if (!isFinite(m[k])) { m = null; break; }
        }
        if (m) result = mulMatrix(result, m);
        else warn(ctx, 'Некорректные аргументы преобразования «' + name + '»');
      }
    }
    if (!found) warn(ctx, 'Атрибут transform не распознан: «' + text + '»');
    return result;
  }

  /* ======================= 4. Сглаживание кривых ======================= */

  function pointSegmentDistance(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1;
    var dy = y2 - y1;
    var len2 = dx * dx + dy * dy;
    if (len2 === 0) return Math.hypot(px - x1, py - y1);
    var t = ((px - x1) * dx + (py - y1) * dy) / len2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  // Адаптивное сглаживание кубической кривой; в out кладутся точки ПОСЛЕ начальной.
  function flattenCubic(x0, y0, x1, y1, x2, y2, x3, y3, tol, out, depth) {
    depth = depth || 0;
    if (depth > 24) { out.push({ x: x3, y: y3 }); return; }
    var d1 = pointSegmentDistance(x1, y1, x0, y0, x3, y3);
    var d2 = pointSegmentDistance(x2, y2, x0, y0, x3, y3);
    if (d1 <= tol && d2 <= tol) { out.push({ x: x3, y: y3 }); return; }
    var x01 = (x0 + x1) / 2, y01 = (y0 + y1) / 2;
    var x12 = (x1 + x2) / 2, y12 = (y1 + y2) / 2;
    var x23 = (x2 + x3) / 2, y23 = (y2 + y3) / 2;
    var x012 = (x01 + x12) / 2, y012 = (y01 + y12) / 2;
    var x123 = (x12 + x23) / 2, y123 = (y12 + y23) / 2;
    var xm = (x012 + x123) / 2, ym = (y012 + y123) / 2;
    flattenCubic(x0, y0, x01, y01, x012, y012, xm, ym, tol, out, depth + 1);
    flattenCubic(xm, ym, x123, y123, x23, y23, x3, y3, tol, out, depth + 1);
  }

  function flattenQuad(x0, y0, x1, y1, x2, y2, tol, out, depth) {
    depth = depth || 0;
    if (depth > 24) { out.push({ x: x2, y: y2 }); return; }
    if (pointSegmentDistance(x1, y1, x0, y0, x2, y2) <= tol) { out.push({ x: x2, y: y2 }); return; }
    var x01 = (x0 + x1) / 2, y01 = (y0 + y1) / 2;
    var x12 = (x1 + x2) / 2, y12 = (y1 + y2) / 2;
    var xm = (x01 + x12) / 2, ym = (y01 + y12) / 2;
    flattenQuad(x0, y0, x01, y01, xm, ym, tol, out, depth + 1);
    flattenQuad(xm, ym, x12, y12, x2, y2, tol, out, depth + 1);
  }

  /**
   * Точки эллиптической дуги (параметризация эллипса):
   * P(theta) = C + R(phi) * (rx*cos(theta), ry*sin(theta)).
   * Начальная точка не добавляется; последняя точка — точный конец.
   */
  function appendArcPoints(cx, cy, rx, ry, cosPhi, sinPhi, theta1, delta, tol, out) {
    var r = Math.max(rx, ry);
    var step;
    if (!(tol > 0) || !(r > tol)) step = Math.PI / 16;
    else {
      var arg = 1 - tol / r;
      if (arg < -1) arg = -1;
      if (arg > 1) arg = 1;
      step = 2 * Math.acos(arg);
    }
    if (!isFinite(step) || step <= 0) step = Math.PI / 16;
    var count = Math.max(2, Math.ceil(Math.abs(delta) / step));
    if (count > 20000) count = 20000;
    for (var k = 1; k <= count; k++) {
      var theta = theta1 + delta * k / count;
      var ct = Math.cos(theta);
      var st = Math.sin(theta);
      out.push({
        x: cx + rx * ct * cosPhi - ry * st * sinPhi,
        y: cy + rx * ct * sinPhi + ry * st * cosPhi
      });
    }
  }

  // Дуга из конечных точек (SVG F.6.5) -> точки полилинии после начальной.
  function arcToPoints(x0, y0, rx, ry, xAxisRotationDeg, largeArc, sweep, x, y, tol, out) {
    rx = Math.abs(rx);
    ry = Math.abs(ry);
    if (rx === 0 || ry === 0) { out.push({ x: x, y: y }); return; }
    if (x0 === x && y0 === y) return; // по спецификации такая дуга опускается

    var phi = ((xAxisRotationDeg % 360) * Math.PI) / 180;
    var cosPhi = Math.cos(phi);
    var sinPhi = Math.sin(phi);
    var dx = (x0 - x) / 2;
    var dy = (y0 - y) / 2;
    var x1p = cosPhi * dx + sinPhi * dy;
    var y1p = -sinPhi * dx + cosPhi * dy;

    var lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lambda > 1) {
      var scale = Math.sqrt(lambda);
      rx *= scale;
      ry *= scale;
    }

    var rx2 = rx * rx;
    var ry2 = ry * ry;
    var x1p2 = x1p * x1p;
    var y1p2 = y1p * y1p;
    var numerator = rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2;
    var denominator = rx2 * y1p2 + ry2 * x1p2;
    if (numerator < 0) numerator = 0;
    var coef = denominator > 0 ? Math.sqrt(numerator / denominator) : 0;
    var sign = largeArc !== sweep ? 1 : -1;
    var cxp = (sign * coef * rx * y1p) / ry;
    var cyp = (-sign * coef * ry * x1p) / rx;
    var cx = cosPhi * cxp - sinPhi * cyp + (x0 + x) / 2;
    var cy = sinPhi * cxp + cosPhi * cyp + (y0 + y) / 2;

    var theta1 = Math.atan2((y1p - cyp) / ry, (x1p - cxp) / rx);
    var theta2 = Math.atan2((-y1p - cyp) / ry, (-x1p - cxp) / rx);
    var dTheta = theta2 - theta1;
    if (sweep && dTheta < 0) dTheta += 2 * Math.PI;
    else if (!sweep && dTheta > 0) dTheta -= 2 * Math.PI;

    var before = out.length;
    appendArcPoints(cx, cy, rx, ry, cosPhi, sinPhi, theta1, dTheta, tol, out);
    if (out.length > before) out[out.length - 1] = { x: x, y: y };
    else out.push({ x: x, y: y });
  }

  /* ======================= 5. Разбор path d ======================= */

  function PathScanner(text) {
    this.s = text || '';
    this.i = 0;
    this.len = this.s.length;
  }

  PathScanner.prototype.skipSeparators = function () {
    var i = this.i;
    var n = this.len;
    var s = this.s;
    while (i < n) {
      var c = s.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 44) i++;
      else break;
    }
    this.i = i;
  };

  PathScanner.prototype.hasNumber = function () {
    this.skipSeparators();
    if (this.i >= this.len) return false;
    var c = this.s.charCodeAt(this.i);
    return (c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46;
  };

  PathScanner.prototype.readCommand = function () {
    this.skipSeparators();
    if (this.i >= this.len) return null;
    var c = this.s.charAt(this.i);
    if (/[A-Za-z]/.test(c)) { this.i++; return c; }
    return null;
  };

  PathScanner.prototype.readNumber = function () {
    this.skipSeparators();
    var s = this.s;
    var n = this.len;
    var i = this.i;
    var start = i;
    if (i < n && (s.charAt(i) === '+' || s.charAt(i) === '-')) i++;
    var hasDigits = false;
    var c;
    while (i < n) {
      c = s.charCodeAt(i);
      if (c >= 48 && c <= 57) { i++; hasDigits = true; } else break;
    }
    if (i < n && s.charAt(i) === '.') {
      i++;
      while (i < n) {
        c = s.charCodeAt(i);
        if (c >= 48 && c <= 57) { i++; hasDigits = true; } else break;
      }
    }
    if (!hasDigits) throw new Error('в path ожидалось число (позиция ' + start + ')');
    if (i < n && (s.charAt(i) === 'e' || s.charAt(i) === 'E')) {
      var j = i + 1;
      if (j < n && (s.charAt(j) === '+' || s.charAt(j) === '-')) j++;
      var expDigits = false;
      while (j < n) {
        var ce = s.charCodeAt(j);
        if (ce >= 48 && ce <= 57) { j++; expDigits = true; } else break;
      }
      if (expDigits) i = j;
    }
    this.i = i;
    var value = parseFloat(s.slice(start, i));
    if (!isFinite(value)) throw new Error('в path некорректное число');
    return value;
  };

  PathScanner.prototype.readFlag = function () {
    this.skipSeparators();
    var c = this.s.charAt(this.i);
    if (c === '0' || c === '1') { this.i++; return c === '1' ? 1 : 0; }
    throw new Error('в path ожидался флаг дуги 0 или 1 (позиция ' + this.i + ')');
  };

  /** Возвращает массив контуров: [[{x,y},...], ...] в координатах элемента (до transform). */
  function pathToContours(d, tol) {
    var scanner = new PathScanner(d);
    var contours = [];
    var current = null;
    var cx = 0;
    var cy = 0;
    var startX = 0;
    var startY = 0;
    var lastCmd = '';
    var lastCubicX = 0;
    var lastCubicY = 0;
    var lastQuadX = 0;
    var lastQuadY = 0;
    var scratch = [];

    function ensureCurrent() {
      if (!current) {
        current = [{ x: cx, y: cy }];
        startX = cx;
        startY = cy;
      }
      return current;
    }
    function pushPoint(x, y) {
      ensureCurrent().push({ x: x, y: y });
      cx = x;
      cy = y;
    }
    function emit(points) {
      if (!points.length) return;
      var target = ensureCurrent();
      for (var i = 0; i < points.length; i++) target.push(points[i]);
      var last = target[target.length - 1];
      cx = last.x;
      cy = last.y;
    }
    function finishCurrent() {
      if (current && current.length >= 2) contours.push(current);
      current = null;
    }
    function beginSubpath(x, y) {
      finishCurrent();
      current = [{ x: x, y: y }];
      cx = x;
      cy = y;
      startX = x;
      startY = y;
    }
    function closeSubpath() {
      if (!current) {
        cx = startX;
        cy = startY;
        return;
      }
      if (current.length >= 2) {
        var first = current[0];
        var last = current[current.length - 1];
        if (last.x !== first.x || last.y !== first.y) current.push({ x: first.x, y: first.y });
        contours.push(current);
      }
      current = null;
      cx = startX;
      cy = startY;
    }

    var cmd = scanner.readCommand();
    var guard = 0;
    while (cmd !== null) {
      if (++guard > 200000) throw new Error('слишком длинный path');
      var relative = cmd === cmd.toLowerCase();
      var upper = cmd.toUpperCase();
      var x1, y1, x2, y2, x, y, rx, ry, rot, large, sweepFlag, baseX, baseY;

      switch (upper) {
        case 'M':
          var firstPair = true;
          do {
            x = scanner.readNumber();
            y = scanner.readNumber();
            if (relative) { x += cx; y += cy; }
            if (firstPair) { beginSubpath(x, y); firstPair = false; }
            else pushPoint(x, y);
          } while (scanner.hasNumber());
          lastCmd = 'M';
          break;

        case 'L':
          do {
            x = scanner.readNumber();
            y = scanner.readNumber();
            if (relative) { x += cx; y += cy; }
            pushPoint(x, y);
            lastCmd = 'L';
          } while (scanner.hasNumber());
          break;

        case 'H':
          do {
            x = scanner.readNumber();
            if (relative) x += cx;
            pushPoint(x, cy);
            lastCmd = 'H';
          } while (scanner.hasNumber());
          break;

        case 'V':
          do {
            y = scanner.readNumber();
            if (relative) y += cy;
            pushPoint(cx, y);
            lastCmd = 'V';
          } while (scanner.hasNumber());
          break;

        case 'C':
          do {
            baseX = cx;
            baseY = cy;
            x1 = scanner.readNumber(); y1 = scanner.readNumber();
            x2 = scanner.readNumber(); y2 = scanner.readNumber();
            x = scanner.readNumber(); y = scanner.readNumber();
            if (relative) { x1 += baseX; y1 += baseY; x2 += baseX; y2 += baseY; x += baseX; y += baseY; }
            scratch.length = 0;
            flattenCubic(baseX, baseY, x1, y1, x2, y2, x, y, tol, scratch);
            emit(scratch);
            lastCubicX = x2;
            lastCubicY = y2;
            lastCmd = 'C';
          } while (scanner.hasNumber());
          break;

        case 'S':
          do {
            baseX = cx;
            baseY = cy;
            x2 = scanner.readNumber(); y2 = scanner.readNumber();
            x = scanner.readNumber(); y = scanner.readNumber();
            if (relative) { x2 += baseX; y2 += baseY; x += baseX; y += baseY; }
            if (lastCmd === 'C' || lastCmd === 'S') {
              x1 = 2 * baseX - lastCubicX;
              y1 = 2 * baseY - lastCubicY;
            } else {
              x1 = baseX;
              y1 = baseY;
            }
            scratch.length = 0;
            flattenCubic(baseX, baseY, x1, y1, x2, y2, x, y, tol, scratch);
            emit(scratch);
            lastCubicX = x2;
            lastCubicY = y2;
            lastCmd = 'S';
          } while (scanner.hasNumber());
          break;

        case 'Q':
          do {
            baseX = cx;
            baseY = cy;
            x1 = scanner.readNumber(); y1 = scanner.readNumber();
            x = scanner.readNumber(); y = scanner.readNumber();
            if (relative) { x1 += baseX; y1 += baseY; x += baseX; y += baseY; }
            scratch.length = 0;
            flattenQuad(baseX, baseY, x1, y1, x, y, tol, scratch);
            emit(scratch);
            lastQuadX = x1;
            lastQuadY = y1;
            lastCmd = 'Q';
          } while (scanner.hasNumber());
          break;

        case 'T':
          do {
            baseX = cx;
            baseY = cy;
            x = scanner.readNumber(); y = scanner.readNumber();
            if (relative) { x += baseX; y += baseY; }
            if (lastCmd === 'Q' || lastCmd === 'T') {
              x1 = 2 * baseX - lastQuadX;
              y1 = 2 * baseY - lastQuadY;
            } else {
              x1 = baseX;
              y1 = baseY;
            }
            scratch.length = 0;
            flattenQuad(baseX, baseY, x1, y1, x, y, tol, scratch);
            emit(scratch);
            lastQuadX = x1;
            lastQuadY = y1;
            lastCmd = 'T';
          } while (scanner.hasNumber());
          break;

        case 'A':
          do {
            baseX = cx;
            baseY = cy;
            rx = scanner.readNumber();
            ry = scanner.readNumber();
            rot = scanner.readNumber();
            large = scanner.readFlag();
            sweepFlag = scanner.readFlag();
            x = scanner.readNumber();
            y = scanner.readNumber();
            if (relative) { x += baseX; y += baseY; }
            scratch.length = 0;
            arcToPoints(baseX, baseY, rx, ry, rot, large, sweepFlag, x, y, tol, scratch);
            emit(scratch);
            lastCmd = 'A';
          } while (scanner.hasNumber());
          break;

        case 'Z':
          closeSubpath();
          lastCmd = 'Z';
          if (scanner.hasNumber()) throw new Error('числа после Z без команды');
          break;

        default:
          throw new Error('неизвестная команда path «' + cmd + '»');
      }

      cmd = scanner.readCommand();
    }

    finishCurrent();
    return contours;
  }

  /* ======================= 6. Примитивы ======================= */

  function closeRing(points) {
    if (points.length < 2) return;
    var first = points[0];
    var last = points[points.length - 1];
    if (last.x !== first.x || last.y !== first.y) points.push({ x: first.x, y: first.y });
  }

  function rectContours(element, tol) {
    var x = numAttr(element, 'x', 0);
    var y = numAttr(element, 'y', 0);
    var w = numAttr(element, 'width', 0);
    var h = numAttr(element, 'height', 0);
    if (!(w > 0) || !(h > 0)) return [];

    var rxRaw = getAttr(element, 'rx');
    var ryRaw = getAttr(element, 'ry');
    var rx = rxRaw != null && rxRaw !== '' ? Math.max(0, numAttr(element, 'rx', 0)) : null;
    var ry = ryRaw != null && ryRaw !== '' ? Math.max(0, numAttr(element, 'ry', 0)) : null;
    if (rx == null && ry == null) { rx = 0; ry = 0; }
    else if (rx == null) rx = ry;
    else if (ry == null) ry = rx;
    rx = Math.min(rx, w / 2);
    ry = Math.min(ry, h / 2);

    var points;
    if (rx <= 0 || ry <= 0) {
      points = [{ x: x, y: y }, { x: x + w, y: y }, { x: x + w, y: y + h }, { x: x, y: y + h }];
    } else {
      points = [{ x: x + rx, y: y }, { x: x + w - rx, y: y }];
      appendArcPoints(x + w - rx, y + ry, rx, ry, 1, 0, -Math.PI / 2, Math.PI / 2, tol, points);
      points.push({ x: x + w, y: y + h - ry });
      appendArcPoints(x + w - rx, y + h - ry, rx, ry, 1, 0, 0, Math.PI / 2, tol, points);
      points.push({ x: x + rx, y: y + h });
      appendArcPoints(x + rx, y + h - ry, rx, ry, 1, 0, Math.PI / 2, Math.PI / 2, tol, points);
      points.push({ x: x, y: y + ry });
      appendArcPoints(x + rx, y + ry, rx, ry, 1, 0, Math.PI, Math.PI / 2, tol, points);
    }
    closeRing(points);
    return [points];
  }

  function ellipseContours(cx, cy, rx, ry, tol) {
    if (!(rx > 0) || !(ry > 0)) return [];
    var points = [{ x: cx + rx, y: cy }];
    appendArcPoints(cx, cy, rx, ry, 1, 0, 0, 2 * Math.PI, tol, points);
    points[points.length - 1] = { x: cx + rx, y: cy };
    return [points];
  }

  function lineContours(element) {
    var x1 = numAttr(element, 'x1', 0);
    var y1 = numAttr(element, 'y1', 0);
    var x2 = numAttr(element, 'x2', 0);
    var y2 = numAttr(element, 'y2', 0);
    if (x1 === x2 && y1 === y2) return [];
    return [[{ x: x1, y: y1 }, { x: x2, y: y2 }]];
  }

  function pointsContours(element, closed) {
    var raw = getAttr(element, 'points');
    if (raw == null || raw === '') return [];
    var nums = parseNumberList(raw);
    var points = [];
    for (var i = 0; i + 1 < nums.length; i += 2) points.push({ x: nums[i], y: nums[i + 1] });
    if (points.length < 2) return [];
    if (closed) closeRing(points);
    return [points];
  }

  /* ======================= 7. Обход дерева ======================= */

  var SKIP_TAGS = {
    defs: true, symbol: true, pattern: true, marker: true, filter: true,
    lineargradient: true, radialgradient: true, title: true, desc: true,
    metadata: true, script: true, animate: true, animatetransform: true,
    animatemotion: true, set: true, stop: true, feblend: true, fecolormatrix: true,
    fegaussianblur: true, feoffset: true, femerge: true, femergenode: true,
    femorphology: true, feturbulence: true, feimage: true, fespecularlighting: true,
    fecomposite: true, fecomponenttransfer: true, fedisplacementmap: true,
    fepointlight: true, fedistantlight: true, fespotlight: true, fedropshadow: true
  };

  function localTolerance(matrix, tolerance) {
    var sx = Math.sqrt(matrix[0] * matrix[0] + matrix[1] * matrix[1]);
    var sy = Math.sqrt(matrix[2] * matrix[2] + matrix[3] * matrix[3]);
    var scale = Math.max(sx, sy);
    if (!(scale > 1e-9)) return tolerance;
    return tolerance / scale;
  }

  function renderChildren(element, matrix, ctx, depth) {
    var children = element.children || [];
    for (var i = 0; i < children.length; i++) renderElement(children[i], matrix, ctx, depth + 1);
  }

  function renderUse(element, matrix, ctx, depth) {
    var href = getAttr(element, 'href');
    if (href == null) href = getAttr(element, 'xlink:href');
    if (!href || href.charAt(0) !== '#') {
      warn(ctx, 'Элемент use: ссылка должна указывать на элемент документа (#id)');
      return;
    }
    var id = href.slice(1);
    var target = ctx.ids[id];
    if (!target) {
      warn(ctx, 'Элемент use: не найден элемент #' + id);
      return;
    }
    if (ctx.useStack.indexOf(target) >= 0 || depth > MAX_USE_DEPTH) {
      warn(ctx, 'Элемент use: циклическая ссылка #' + id);
      return;
    }
    var ux = numAttr(element, 'x', 0);
    var uy = numAttr(element, 'y', 0);
    var moved = mulMatrix(matrix, [1, 0, 0, 1, ux, uy]);
    ctx.useStack.push(target);
    if (target.tag === 'symbol') {
      // <symbol> не рендерится сам по себе, но через <use> — как группа
      var symbolTransform = getAttr(target, 'transform');
      var symbolMatrix = symbolTransform ? mulMatrix(moved, parseTransform(symbolTransform, ctx)) : moved;
      renderChildren(target, symbolMatrix, ctx, depth + 1);
    } else {
      renderElement(target, moved, ctx, depth + 1);
    }
    ctx.useStack.pop();
  }

  function renderElement(element, parentMatrix, ctx, depth) {
    if (!element || depth > MAX_DEPTH) return;
    var tag = element.tag;
    var display = getAttr(element, 'display');
    if (display === 'none') return;

    var matrix = parentMatrix;
    var transformText = getAttr(element, 'transform');
    if (transformText) matrix = mulMatrix(matrix, parseTransform(transformText, ctx));

    var isRenderable = tag === 'g' || tag === 'a' || tag === 'switch' || tag === 'svg' ||
      tag === 'use' || tag === 'path' || tag === 'rect' || tag === 'circle' ||
      tag === 'ellipse' || tag === 'line' || tag === 'polyline' || tag === 'polygon';
    if (isRenderable) {
      if (getAttr(element, 'clip-path') || getAttr(element, 'mask')) {
        warn(ctx, 'Обрезка (clip-path/mask) не поддерживается — фигура импортирована целиком');
      }
    }

    var tolerance = localTolerance(matrix, ctx.tol);
    var localContours = null;

    switch (tag) {
      case 'g':
      case 'a':
      case 'switch':
        renderChildren(element, matrix, ctx, depth);
        return;

      case 'svg':
        if (depth > 0) {
          var sx = numAttr(element, 'x', 0);
          var sy = numAttr(element, 'y', 0);
          if (sx !== 0 || sy !== 0) matrix = mulMatrix(matrix, [1, 0, 0, 1, sx, sy]);
        }
        renderChildren(element, matrix, ctx, depth);
        return;

      case 'use':
        renderUse(element, matrix, ctx, depth);
        return;

      case 'path':
        var d = getAttr(element, 'd');
        if (d == null || d === '') {
          warn(ctx, 'Элемент path без атрибута d пропущен');
          return;
        }
        try {
          localContours = pathToContours(d, tolerance);
        } catch (err) {
          warn(ctx, 'Не удалось разобрать path: ' + err.message);
          return;
        }
        break;

      case 'rect':
        localContours = rectContours(element, tolerance);
        break;

      case 'circle':
        localContours = ellipseContours(
          numAttr(element, 'cx', 0), numAttr(element, 'cy', 0),
          numAttr(element, 'r', 0), numAttr(element, 'r', 0), tolerance
        );
        break;

      case 'ellipse':
        localContours = ellipseContours(
          numAttr(element, 'cx', 0), numAttr(element, 'cy', 0),
          numAttr(element, 'rx', 0), numAttr(element, 'ry', 0), tolerance
        );
        break;

      case 'line':
        localContours = lineContours(element);
        break;

      case 'polyline':
        localContours = pointsContours(element, false);
        break;

      case 'polygon':
        localContours = pointsContours(element, true);
        break;

      case 'text':
        warn(ctx, 'Текст в SVG не импортируется — наберите его в приложении');
        return;

      case 'image':
        warn(ctx, 'Изображения (image) в SVG не поддерживаются и пропущены');
        return;

      case 'foreignobject':
        warn(ctx, 'Элементы foreignObject не поддерживаются и пропущены');
        return;

      case 'clippath':
        warn(ctx, 'clipPath не поддерживается — содержимое пропущено');
        return;

      case 'mask':
        warn(ctx, 'mask не поддерживается — содержимое пропущено');
        return;

      case 'style':
        warn(ctx, 'CSS-стили (style) в SVG не применяются — используется только геометрия атрибутов');
        return;

      default:
        if (SKIP_TAGS[tag]) return;
        return; // неизвестный элемент — молча пропускаем
    }

    if (!localContours || !localContours.length) return;
    for (var ci = 0; ci < localContours.length; ci++) {
      var source = localContours[ci];
      if (!source || source.length < 2) continue;
      var world = new Array(source.length);
      for (var pi = 0; pi < source.length; pi++) world[pi] = applyMatrix(matrix, source[pi]);
      ctx.contours.push(world);
    }
  }

  function cleanContours(contours) {
    var result = [];
    for (var i = 0; i < contours.length; i++) {
      var source = contours[i];
      var points = [];
      for (var j = 0; j < source.length; j++) {
        var point = source[j];
        if (!isFinite(point.x) || !isFinite(point.y)) continue;
        if (points.length) {
          var prev = points[points.length - 1];
          if (Math.abs(prev.x - point.x) < 1e-12 && Math.abs(prev.y - point.y) < 1e-12) continue;
        }
        points.push(point);
      }
      if (points.length >= 2) result.push(points);
    }
    return result;
  }

  /* ======================= 8. Публичный API ======================= */

  /**
   * NP.svgimport.parse(svgText, opts) -> { width, height, viewBox, contours, warnings }
   * Контуры — в пользовательских единицах SVG (как viewBox), Y вниз.
   * Замкнутые контуры: последняя точка равна первой.
   * opts = { tolerance: 0.01 } — допуск сглаживания в единицах SVG.
   */
  function parse(svgText, opts) {
    var tolerance = DEFAULT_TOLERANCE;
    if (opts && typeof opts.tolerance === 'number' && isFinite(opts.tolerance) && opts.tolerance > 0) {
      tolerance = opts.tolerance;
    }
    if (typeof svgText !== 'string' || svgText.trim() === '') {
      throw new Error('Не удалось разобрать SVG: пустой документ');
    }

    var root = parseXml(svgText);
    if (root.tag !== 'svg') {
      var svgRoot = findFirstTag(root, 'svg');
      if (!svgRoot) throw new Error('Не удалось разобрать SVG: не найден корневой элемент <svg>');
      root = svgRoot;
    }

    var ctx = {
      tol: tolerance,
      warnings: [],
      warningIndex: {},
      contours: [],
      ids: {},
      useStack: []
    };
    collectIds(root, ctx.ids);

    // Размеры: координатное пространство контуров задаёт viewBox,
    // иначе — width/height корня (px трактуются как пользовательские единицы).
    var viewBoxParsed = parseViewBox(getAttr(root, 'viewBox'));
    var widthAttr = parseLength(getAttr(root, 'width'));
    var heightAttr = parseLength(getAttr(root, 'height'));
    var width;
    var height;
    var viewBox;
    if (viewBoxParsed) {
      viewBox = { x: viewBoxParsed.x, y: viewBoxParsed.y, w: viewBoxParsed.w, h: viewBoxParsed.h };
      width = viewBoxParsed.w;
      height = viewBoxParsed.h;
    } else {
      if (widthAttr != null && heightAttr != null) {
        width = widthAttr;
        height = heightAttr;
      } else if (widthAttr != null) {
        width = widthAttr;
        height = 150;
        warn(ctx, 'В SVG не задана высота — принято 150');
      } else if (heightAttr != null) {
        width = 300;
        height = heightAttr;
        warn(ctx, 'В SVG не задана ширина — принято 300');
      } else {
        width = 300;
        height = 150;
        warn(ctx, 'В SVG не заданы width/height и viewBox — приняты размеры 300×150');
      }
      viewBox = { x: 0, y: 0, w: width, h: height };
    }

    var rootMatrix = identity();
    var rootTransform = getAttr(root, 'transform');
    if (rootTransform) rootMatrix = parseTransform(rootTransform, ctx);
    renderChildren(root, rootMatrix, ctx, 0);

    return {
      width: width,
      height: height,
      viewBox: viewBox,
      contours: cleanContours(ctx.contours),
      warnings: ctx.warnings
    };
  }

  var API = { parse: parse };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else {
    global.NP = global.NP || {};
    global.NP.svgimport = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
