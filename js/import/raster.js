/* NP.trace — трассировка чёрно-белого растра в контуры для гравировки.
   Бинаризация -> обход границ (по рёбрам пикселей / marching squares)
   -> упрощение Дугласа-Пекера -> отбрасывание мелочи.
   Браузер: global.NP.trace = { traceImage, traceToContours }.
   Node: module.exports = { traceImage, traceToContours }. */
(function (global) {
  'use strict';

  var MAX_SIDE = 1600; // длинная сторона при растеризации в браузере

  var DEFAULTS = {
    threshold: 128,      // порог яркости: темнее = гравировка
    invert: false,       // поменять местами фон и фигуру
    alphaThreshold: 128, // альфа ниже порога = прозрачное (фон)
    simplify: 0.6,       // допуск упрощения Дугласа-Пекера, px
    minArea: 6           // минимальная площадь контура, px²
  };

  function numberOption(value, fallback, min, max) {
    if (typeof value !== 'number' || !isFinite(value)) return fallback;
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function normalizeOptions(opts) {
    opts = opts || {};
    return {
      threshold: numberOption(opts.threshold, DEFAULTS.threshold, 0, 255),
      invert: !!opts.invert,
      alphaThreshold: numberOption(opts.alphaThreshold, DEFAULTS.alphaThreshold, 0, 255),
      simplify: numberOption(opts.simplify, DEFAULTS.simplify, 0, 1000),
      minArea: numberOption(opts.minArea, DEFAULTS.minArea, 0, 1e12)
    };
  }

  function validateImageData(imageData) {
    if (!imageData || !imageData.data || !imageData.data.length) {
      throw new Error('Трассировка: не переданы данные изображения (ожидался ImageData)');
    }
    var width = imageData.width | 0;
    var height = imageData.height | 0;
    if (width <= 0 || height <= 0) {
      throw new Error('Трассировка: некорректные ширина/высота изображения');
    }
    if (imageData.data.length < width * height * 4) {
      throw new Error('Трассировка: размер данных не соответствует ширине и высоте');
    }
    return { width: width, height: height, data: imageData.data };
  }

  /* -------------------- 1. Бинаризация -------------------- */

  function binarize(data, width, height, options) {
    var mask = new Uint8Array(width * height);
    var threshold = options.threshold;
    var alphaThreshold = options.alphaThreshold;
    var invert = options.invert;
    var total = width * height;
    var p = 0;
    for (var i = 0; i < total; i++, p += 4) {
      var alpha = data[p + 3];
      var foreground;
      if (alpha < alphaThreshold) {
        foreground = 0; // прозрачное считаем фоном
      } else {
        // полупрозрачное подмешиваем к белому, чтобы сглаженные края не «чернели»
        var luminance = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
        if (alpha < 255) luminance = (luminance * alpha + 255 * (255 - alpha)) / 255;
        foreground = luminance < threshold ? 1 : 0;
      }
      if (invert) foreground = foreground ? 0 : 1;
      mask[i] = foreground;
    }
    return mask;
  }

  /* -------------------- 2. Обход границ -------------------- */

  /**
   * Строит границы областей по «трещинам» между пикселями: каждая граница —
   * замкнутая ломаная по углам пиксельной сетки (1 пиксель = 1 единица).
   * Внешние и внутренние (дырки) контуры находятся автоматически.
   */
  function traceMask(mask, width, height) {
    var vertexWidth = width + 1;
    var incident = new Map(); // индекс вершины -> массив id рёбер
    var ax = [];
    var ay = [];
    var bx = [];
    var by = [];

    function addEdge(x1, y1, x2, y2) {
      var id = ax.length;
      ax.push(x1); ay.push(y1); bx.push(x2); by.push(y2);
      var ka = y1 * vertexWidth + x1;
      var kb = y2 * vertexWidth + x2;
      var list = incident.get(ka);
      if (!list) { list = []; incident.set(ka, list); }
      list.push(id);
      list = incident.get(kb);
      if (!list) { list = []; incident.set(kb, list); }
      list.push(id);
    }

    var x, y;
    for (y = 0; y < height; y++) {
      var row = y * width;
      for (x = 0; x < width; x++) {
        if (!mask[row + x]) continue;
        // сверху
        if (y === 0 || !mask[row - width + x]) addEdge(x, y, x + 1, y);
        // снизу
        if (y === height - 1 || !mask[row + width + x]) addEdge(x + 1, y + 1, x, y + 1);
        // слева
        if (x === 0 || !mask[row + x - 1]) addEdge(x, y + 1, x, y);
        // справа
        if (x === width - 1 || !mask[row + x + 1]) addEdge(x + 1, y, x + 1, y + 1);
      }
    }

    var edgeCount = ax.length;
    var loops = [];
    if (!edgeCount) return loops;

    var used = new Uint8Array(edgeCount);

    function otherEndpoint(edge, px, py) {
      if (ax[edge] === px && ay[edge] === py) return { x: bx[edge], y: by[edge] };
      return { x: ax[edge], y: ay[edge] };
    }
    function directionTo(px, py, qx, qy) {
      var dx = qx - px;
      if (dx === 1) return 0; // восток
      if (dx === -1) return 2; // запад
      return qy - py === 1 ? 1 : 3; // юг : север
    }

    for (var start = 0; start < edgeCount; start++) {
      if (used[start]) continue;
      var startX = ax[start];
      var startY = ay[start];
      var points = [{ x: startX, y: startY }];
      used[start] = 1;
      var prevX = startX;
      var prevY = startY;
      var curX = bx[start];
      var curY = by[start];
      var guard = 0;
      var closed = false;
      while (guard++ < edgeCount + 4) {
        if (curX === startX && curY === startY) { closed = true; break; }
        points.push({ x: curX, y: curY });
        var vertexIndex = curY * vertexWidth + curX;
        var list = incident.get(vertexIndex);
        if (!list) break;
        var arriveDir = directionTo(prevX, prevY, curX, curY);
        var byDirection = [-1, -1, -1, -1];
        for (var k = 0; k < list.length; k++) {
          var edge = list[k];
          if (used[edge]) continue;
          var other = otherEndpoint(edge, curX, curY);
          byDirection[directionTo(curX, curY, other.x, other.y)] = edge;
        }
        // «держим фигуру справа»: сначала самый правый поворот, затем прямо, влево, назад
        var preferences = [(arriveDir + 1) & 3, arriveDir, (arriveDir + 3) & 3, (arriveDir + 2) & 3];
        var next = -1;
        for (var q = 0; q < 4; q++) {
          if (byDirection[preferences[q]] >= 0) { next = byDirection[preferences[q]]; break; }
        }
        if (next < 0) break;
        used[next] = 1;
        var target = otherEndpoint(next, curX, curY);
        prevX = curX;
        prevY = curY;
        curX = target.x;
        curY = target.y;
      }
      if (closed && points.length >= 4) {
        points.push({ x: startX, y: startY });
        loops.push(points);
      }
    }
    return loops;
  }

  /* -------------------- 3. Упрощение -------------------- */

  function douglasPeucker(points, tolerance) {
    var n = points.length;
    if (n <= 2) return points.slice();
    var keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    var stack = [0, n - 1];
    while (stack.length) {
      var last = stack.pop();
      var first = stack.pop();
      if (last - first < 2) continue;
      var p1 = points[first];
      var p2 = points[last];
      var dx = p2.x - p1.x;
      var dy = p2.y - p1.y;
      var len2 = dx * dx + dy * dy;
      var maxDistance = -1;
      var maxIndex = -1;
      for (var i = first + 1; i < last; i++) {
        var point = points[i];
        var distance;
        if (len2 === 0) {
          distance = Math.hypot(point.x - p1.x, point.y - p1.y);
        } else {
          var t = ((point.x - p1.x) * dx + (point.y - p1.y) * dy) / len2;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          distance = Math.hypot(point.x - (p1.x + t * dx), point.y - (p1.y + t * dy));
        }
        if (distance > maxDistance) {
          maxDistance = distance;
          maxIndex = i;
        }
      }
      if (maxDistance > tolerance) {
        keep[maxIndex] = 1;
        stack.push(first, maxIndex, maxIndex, last);
      }
    }
    var result = [];
    for (var j = 0; j < n; j++) if (keep[j]) result.push(points[j]);
    return result;
  }

  function simplifyClosedLoop(loop, tolerance) {
    var n = loop.length;
    if (n <= 4) return loop.slice();
    if (!(tolerance > 0)) return loop.slice();
    var ring = loop.slice(0, n - 1);
    var count = ring.length;
    if (count <= 3) return loop.slice();

    var firstX = ring[0].x;
    var firstY = ring[0].y;
    var farIndex = 1;
    var bestDistance = -1;
    for (var i = 1; i < count; i++) {
      var dx = ring[i].x - firstX;
      var dy = ring[i].y - firstY;
      var distance = dx * dx + dy * dy;
      if (distance > bestDistance) { bestDistance = distance; farIndex = i; }
    }
    if (bestDistance <= 1e-12) return loop.slice();

    var chain1 = ring.slice(0, farIndex + 1);
    var chain2 = ring.slice(farIndex);
    chain2.push({ x: firstX, y: firstY });

    var simple1 = douglasPeucker(chain1, tolerance);
    var simple2 = douglasPeucker(chain2, tolerance);
    var result = simple1.slice();
    for (var j = 1; j < simple2.length; j++) result.push(simple2[j]);
    result[result.length - 1] = { x: result[0].x, y: result[0].y };
    return result;
  }

  /* -------------------- 4. Площадь/габариты, сборка результата -------------------- */

  function ringArea(points) {
    var sum = 0;
    for (var i = 0; i + 1 < points.length; i++) {
      sum += points[i].x * points[i + 1].y - points[i + 1].x * points[i].y;
    }
    return sum / 2;
  }

  function ringBounds(points) {
    var minX = Infinity;
    var minY = Infinity;
    var maxX = -Infinity;
    var maxY = -Infinity;
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY, w: maxX - minX, h: maxY - minY };
  }

  function buildContours(loops, options) {
    var found = [];
    for (var i = 0; i < loops.length; i++) {
      var contour = simplifyClosedLoop(loops[i], options.simplify);
      if (!contour || contour.length < 4) continue;
      var area = Math.abs(ringArea(contour));
      var bounds = ringBounds(contour);
      var boundsArea = bounds.w * bounds.h;
      // отбрасываем мелкие контуры; тонкие линии (площадь≈0) сохраняем,
      // если у них заметный габарит — иначе обводка логотипа исчезнет целиком
      if (area < options.minArea && boundsArea < options.minArea) continue;
      found.push({ area: area, points: contour });
    }
    found.sort(function (a, b) { return b.area - a.area; });
    var contours = new Array(found.length);
    for (var j = 0; j < found.length; j++) contours[j] = found[j].points;
    return contours;
  }

  /* -------------------- 5. Публичный API -------------------- */

  /**
   * traceToContours(imageData, opts) -> { contours, width, height }
   * imageData = { data: Uint8ClampedArray|Uint8Array, width, height } (RGBA).
   * Контуры замкнуты: последняя точка равна первой. Координаты — в пикселях.
   */
  function traceToContours(imageData, opts) {
    var image = validateImageData(imageData);
    var options = normalizeOptions(opts);
    var mask = binarize(image.data, image.width, image.height, options);
    var loops = traceMask(mask, image.width, image.height);
    return {
      contours: buildContours(loops, options),
      width: image.width,
      height: image.height
    };
  }

  /**
   * traceImage(img, opts) -> { contours, width, height }
   * img: HTMLImageElement | HTMLCanvasElement | ImageData | ImageBitmap.
   * В браузере картинка масштабируется так, чтобы длинная сторона была ≤ 1600 px.
   */
  function traceImage(img, opts) {
    if (!img) throw new Error('Трассировка: изображение не передано');
    if (img.data && typeof img.width === 'number' && typeof img.height === 'number' &&
        img.data.length >= img.width * img.height * 4) {
      return traceToContours(img, opts);
    }
    var sourceWidth = img.naturalWidth || img.width || 0;
    var sourceHeight = img.naturalHeight || img.height || 0;
    if (!(sourceWidth > 0) || !(sourceHeight > 0)) {
      throw new Error('Трассировка: изображение ещё не загружено');
    }
    var doc = typeof document !== 'undefined' ? document : null;
    if (!doc || typeof doc.createElement !== 'function') {
      throw new Error('Трассировка: в этой среде недоступен canvas');
    }
    var scale = Math.min(1, MAX_SIDE / Math.max(sourceWidth, sourceHeight));
    var canvasWidth = Math.max(1, Math.round(sourceWidth * scale));
    var canvasHeight = Math.max(1, Math.round(sourceHeight * scale));
    var canvas = doc.createElement('canvas');
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    var context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Трассировка: не удалось получить 2D-контекст canvas');
    context.clearRect(0, 0, canvasWidth, canvasHeight);
    context.drawImage(img, 0, 0, canvasWidth, canvasHeight);
    var imageData = context.getImageData(0, 0, canvasWidth, canvasHeight);
    return traceToContours(imageData, opts);
  }

  var API = {
    traceImage: traceImage,
    traceToContours: traceToContours
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else {
    global.NP = global.NP || {};
    global.NP.trace = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
