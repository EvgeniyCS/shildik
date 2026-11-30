/* NP.ttf — парсер TrueType (sfnt, таблица glyf) без внешних зависимостей.
   Контракт: docs/CONTRACT.md §3.1. Работает и в браузере (глобальный NP.ttf),
   и в node (module.exports).

   Поддерживается: cmap 0/4/6/12, loca short/long, простые и составные глифы
   (все виды трансформаций и защита от циклов), hmtx/hhea, name (UTF-16BE и
   Mac Roman), OS/2 sCapHeight/sxHeight с фолбэком на bbox глифов, kern (MS и
   Apple, формат 0). CFF/OTF и TTC не поддерживаются — бросаем понятную ошибку.

   Единицы координат — единицы шрифта, Y вверх (как в самом TTF). */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Утилиты                                                            */
  /* ------------------------------------------------------------------ */

  function fail(message) {
    throw new Error(message);
  }

  function toBytes(data) {
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(data)) {
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    fail('Не передан ArrayBuffer со шрифтом');
  }

  var MAC_ROMAN_HIGH = [
    '\u00C4\u00C5\u00C7\u00C9\u00D1\u00D6\u00DC\u00E1' +
    '\u00E0\u00E2\u00E4\u00E3\u00E5\u00E7\u00E9\u00E8' +
    '\u00EA\u00EB\u00ED\u00EC\u00EE\u00EF\u00F1\u00F3' +
    '\u00F2\u00F4\u00F6\u00F5\u00FA\u00F9\u00FB\u00FC' +
    '\u2020\u00B0\u00A2\u00A3\u00A7\u2022\u00B6\u00DF' +
    '\u00AE\u00A9\u2122\u00B4\u00A8\u2260\u00C6\u00D8' +
    '\u221E\u00B1\u2264\u2265\u00A5\u00B5\u2202\u2211' +
    '\u220F\u03C0\u222B\u00AA\u00BA\u03A9\u00E6\u00F8' +
    '\u00BF\u00A1\u00AC\u221A\u0192\u2248\u2206\u00AB' +
    '\u00BB\u2026\u00A0\u00C0\u00C3\u00D5\u0152\u0153' +
    '\u2013\u2014\u201C\u201D\u2018\u2019\u00F7\u25CA' +
    '\u00FF\u0178\u2044\u20AC\u2039\u203A\uFB01\uFB02' +
    '\u2021\u00B7\u201A\u201E\u2030\u00C2\u00CA\u00C1' +
    '\u00CB\u00C8\u00CD\u00CE\u00CF\u00CC\u00D3\u00D4' +
    '\uF8FF\u00D2\u00DA\u00DB\u00D9\u0131\u02C6\u02DC' +
    '\u00AF\u02D8\u02D9\u02DA\u00B8\u02DD\u02DB\u02C7'
  ].join('');

  function decodeMacRoman(bytes, start) {
    var s = '';
    for (var i = start; i < bytes.length; i++) {
      var b = bytes[i] & 0xFF;
      s += b < 0x80 ? String.fromCharCode(b) : MAC_ROMAN_HIGH.charAt(b - 0x80);
    }
    return s;
  }

  function base64ToBytes(b64) {
    var s = String(b64 == null ? '' : b64);
    s = s.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
    if (!s) fail('Пустая строка base64 со шрифтом');
    var bin = null;
    if (typeof atob === 'function') {
      try { bin = atob(s); } catch (e) { bin = null; }
    }
    if (bin !== null) {
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 0xFF;
      return out;
    }
    if (typeof Buffer !== 'undefined') {
      try {
        var buf = Buffer.from(s, 'base64');
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      } catch (e2) { /* ниже общая ошибка */ }
    }
    fail('Не удалось декодировать base64 со шрифтом');
  }

  /* ------------------------------------------------------------------ */
  /* Разбор шрифта                                                      */
  /* ------------------------------------------------------------------ */

  function parse(data) {
    var bytes = toBytes(data);
    var len = bytes.byteLength;
    if (len < 12) fail('Слишком короткие данные: это не TrueType-шрифт');

    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    /* Чтения с защитой от выхода за пределы файла. */
    function u8(p) { return (p >= 0 && p + 1 <= len) ? dv.getUint8(p) : 0; }
    function i8(p) { var v = u8(p); return v > 127 ? v - 256 : v; }
    function u16(p) { return (p >= 0 && p + 2 <= len) ? dv.getUint16(p, false) : 0; }
    function i16(p) { return (p >= 0 && p + 2 <= len) ? dv.getInt16(p, false) : 0; }
    function u32(p) { return (p >= 0 && p + 4 <= len) ? dv.getUint32(p, false) : 0; }
    function f2dot14(p) { return i16(p) / 16384; }

    /* Сигнатура sfnt. */
    var sfnt = u32(0);
    if (sfnt === 0x4F54544F) { // 'OTTO'
      fail('Шрифты CFF/OTF (сигнатура OTTO) не поддерживаются — нужен TrueType с таблицей glyf');
    }
    if (sfnt === 0x74746366) { // 'ttcf'
      fail('Шрифтовые коллекции (TTC) не поддерживаются — нужен отдельный файл .ttf');
    }
    if (sfnt !== 0x00010000 && sfnt !== 0x74727565) { // 1.0 / 'true'
      fail('Это не файл TrueType (неверная сигнатура sfnt)');
    }

    /* Каталог таблиц. */
    var tables = {};
    var numTables = u16(4);
    if (numTables <= 0 || numTables > 4096) fail('Повреждён каталог таблиц TrueType');
    for (var ti = 0; ti < numTables; ti++) {
      var rec = 12 + ti * 16;
      if (rec + 16 > len) break;
      var tag = String.fromCharCode(u8(rec), u8(rec + 1), u8(rec + 2), u8(rec + 3));
      var toff = u32(rec + 8);
      var tlen = u32(rec + 12);
      if (toff < 12 || toff >= len) continue;
      if (toff + tlen > len) tlen = len - toff;
      tables[tag] = { offset: toff, length: tlen };
    }

    function table(tagName) { return tables[tagName] || null; }

    function needTable(tagName, reason) {
      var t = tables[tagName];
      if (!t) fail('В шрифте отсутствует обязательная таблица «' + tagName + '»' + (reason ? ': ' + reason : ''));
      return t;
    }

    /* --- head / maxp -------------------------------------------------- */
    var head = needTable('head', 'в ней масштаб шрифта');
    if (head.length < 54) fail('Повреждена таблица head');
    var unitsPerEm = u16(head.offset + 18);
    if (unitsPerEm < 16 || unitsPerEm > 16384) unitsPerEm = 1000;

    var maxp = needTable('maxp', 'в ней число глифов');
    var numGlyphs = u16(maxp.offset + 4);

    /* --- hhea / hmtx -------------------------------------------------- */
    var hhea = table('hhea');
    var ascender = 0;
    var descender = 0;
    var numberOfHMetrics = 0;
    if (hhea && hhea.length >= 36) {
      ascender = i16(hhea.offset + 4);
      descender = i16(hhea.offset + 6);
      numberOfHMetrics = u16(hhea.offset + 34);
    }
    var hmtx = table('hmtx');
    if (hmtx) {
      var fitMetrics = Math.floor(hmtx.length / 4);
      if (fitMetrics < numberOfHMetrics) numberOfHMetrics = fitMetrics;
    }
    if (numberOfHMetrics < 0) numberOfHMetrics = 0;
    var defaultAdvance = Math.round(unitsPerEm * 0.5);

    /* --- loca / glyf -------------------------------------------------- */
    var glyf = needTable('glyf', 'поддерживается только TrueType (не CFF)');
    var loca = needTable('loca', 'нужна для адресации глифов в glyf');

    var locFormat = i16(head.offset + 50);
    var needShort = (numGlyphs + 1) * 2;
    var needLong = (numGlyphs + 1) * 4;
    var shortOk = loca.length >= needShort;
    var longOk = loca.length >= needLong;
    if (locFormat === 0 && !shortOk && longOk) locFormat = 1;
    else if (locFormat !== 0 && !longOk && shortOk) locFormat = 0;

    function buildLoca(shortMode) {
      var arr = new Uint32Array(numGlyphs + 1);
      var bad = 0;
      for (var i = 0; i <= numGlyphs; i++) {
        var v = shortMode ? u16(loca.offset + i * 2) * 2 : u32(loca.offset + i * 4);
        arr[i] = v;
        if (v > glyf.length) bad++;
        if (i > 0 && v < arr[i - 1]) bad++;
      }
      return { arr: arr, bad: bad };
    }

    var locaOffsets;
    if (shortOk && longOk) {
      var locaShort = buildLoca(true);
      var locaLong = buildLoca(false);
      if (locFormat === 0) locaOffsets = (locaShort.bad <= locaLong.bad) ? locaShort.arr : locaLong.arr;
      else locaOffsets = (locaLong.bad <= locaShort.bad) ? locaLong.arr : locaShort.arr;
    } else if (shortOk) {
      locaOffsets = buildLoca(true).arr;
    } else if (longOk) {
      locaOffsets = buildLoca(false).arr;
    } else {
      locaOffsets = new Uint32Array(numGlyphs + 1); // всё пусто — битые данные
    }

    function locaAt(i) {
      if (i < 0 || i >= locaOffsets.length) return 0;
      return locaOffsets[i];
    }

    /* --- cmap --------------------------------------------------------- */
    var mappers = [];
    var cmap = table('cmap');
    if (cmap) {
      try { mappers = buildCmap(); } catch (e) { mappers = []; }
    }

    function cmapPriority(pid, eid, fmt) {
      if (fmt === 12) {
        if (pid === 3 && eid === 10) return 0;
        if (pid === 0 && (eid === 4 || eid === 6)) return 1;
        if (pid === 3 && eid === 1) return 2;
        return 3;
      }
      if (fmt === 4) {
        if (pid === 3 && eid === 1) return 10;
        if (pid === 0) return 11;
        if (pid === 3) return 12;
        return 13;
      }
      if (fmt === 6) return 20;
      if (fmt === 0) return 30;
      return -1;
    }

    function buildCmap() {
      var n = u16(cmap.offset + 2);
      if (n > 256) n = 256;
      var cmapEnd = cmap.offset + cmap.length;
      var recs = [];
      for (var i = 0; i < n; i++) {
        var recPos = cmap.offset + 4 + i * 8;
        if (recPos + 8 > cmapEnd) break;
        var pid = u16(recPos);
        var eid = u16(recPos + 2);
        var sub = u32(recPos + 4);
        if (sub + 2 > cmap.length) continue;
        var abs = cmap.offset + sub;
        var fmt = u16(abs);
        var prio = cmapPriority(pid, eid, fmt);
        if (prio < 0) continue;
        recs.push({ prio: prio, abs: abs, fmt: fmt });
      }
      recs.sort(function (a, b) { return a.prio - b.prio; });
      var result = [];
      var seen = {};
      for (i = 0; i < recs.length; i++) {
        var key = recs[i].abs + ':' + recs[i].fmt;
        if (seen[key]) continue;
        seen[key] = 1;
        var mapper = null;
        try { mapper = buildCmapSubtable(recs[i].abs, recs[i].fmt); } catch (e) { mapper = null; }
        if (mapper) result.push(mapper);
      }
      return result;
    }

    function buildCmapSubtable(abs, fmt) {
      var cmapEnd = cmap.offset + cmap.length;

      if (fmt === 12) {
        var numGroups = u32(abs + 12);
        var maxGroups = Math.floor(Math.max(0, Math.min(cmapEnd, len) - (abs + 16)) / 12);
        if (numGroups > maxGroups) numGroups = maxGroups;
        if (numGroups <= 0) return null;
        var starts = new Uint32Array(numGroups);
        var ends = new Uint32Array(numGroups);
        var startGids = new Uint32Array(numGroups);
        for (var gi = 0; gi < numGroups; gi++) {
          var gp = abs + 16 + gi * 12;
          starts[gi] = u32(gp);
          ends[gi] = u32(gp + 4);
          startGids[gi] = u32(gp + 8);
        }
        return {
          get: function (cp) {
            if (cp < 0 || cp > 0x10FFFF) return 0;
            var lo = 0, hi = numGroups - 1;
            while (lo <= hi) {
              var mid = (lo + hi) >> 1;
              if (cp < starts[mid]) hi = mid - 1;
              else if (cp > ends[mid]) lo = mid + 1;
              else {
                var g = startGids[mid] + (cp - starts[mid]);
                return g <= 0xFFFF ? g : 0;
              }
            }
            return 0;
          }
        };
      }

      if (fmt === 4) {
        var segCount = u16(abs + 6) >> 1;
        if (segCount <= 0 || segCount > 32768) return null;
        var endBase = abs + 14;
        var startBase = endBase + segCount * 2 + 2;
        var deltaBase = startBase + segCount * 2;
        var rangeBase = deltaBase + segCount * 2;
        var endCodes = new Uint16Array(segCount);
        var startCodes = new Uint16Array(segCount);
        var deltas = new Int16Array(segCount);
        var ranges = new Uint16Array(segCount);
        for (var si = 0; si < segCount; si++) {
          endCodes[si] = u16(endBase + si * 2);
          startCodes[si] = u16(startBase + si * 2);
          deltas[si] = i16(deltaBase + si * 2);
          ranges[si] = u16(rangeBase + si * 2);
        }
        return {
          get: function (cp) {
            if (cp < 0 || cp > 0xFFFF) return 0;
            var lo = 0, hi = segCount - 1, seg = -1;
            while (lo <= hi) {
              var mid = (lo + hi) >> 1;
              if (endCodes[mid] < cp) lo = mid + 1;
              else { seg = mid; hi = mid - 1; }
            }
            if (seg < 0) return 0;
            if (startCodes[seg] > cp) return 0;
            if (ranges[seg] === 0) return (cp + deltas[seg]) & 0xFFFF;
            var addr = rangeBase + seg * 2 + ranges[seg] + (cp - startCodes[seg]) * 2;
            var gid = u16(addr);
            if (gid === 0) return 0;
            return (gid + deltas[seg]) & 0xFFFF;
          }
        };
      }

      if (fmt === 6) {
        var firstCode = u16(abs + 6);
        var entryCount = u16(abs + 8);
        if (entryCount <= 0) return null;
        return {
          get: function (cp) {
            if (cp < firstCode || cp >= firstCode + entryCount) return 0;
            return u16(abs + 10 + (cp - firstCode) * 2);
          }
        };
      }

      if (fmt === 0) {
        return {
          get: function (cp) {
            if (cp < 0 || cp > 255) return 0;
            return u8(abs + 6 + cp);
          }
        };
      }

      return null;
    }

    function codePointOf(ch) {
      if (typeof ch === 'number') {
        return (isFinite(ch) && ch >= 0 && ch <= 0x10FFFF) ? (ch | 0) : -1;
      }
      if (ch == null) return -1;
      var s = String(ch);
      if (s.length === 0) return -1;
      return s.codePointAt(0);
    }

    function glyphIndexForChar(ch) {
      var cp = codePointOf(ch);
      if (cp < 0) return 0;
      for (var i = 0; i < mappers.length; i++) {
        var gid = 0;
        try { gid = mappers[i].get(cp); } catch (e) { gid = 0; }
        if (gid > 0) return gid;
      }
      return 0;
    }

    function hasChar(ch) {
      return glyphIndexForChar(ch) > 0;
    }

    /* --- name --------------------------------------------------------- */
    var familyName = '';
    var subfamilyName = '';
    var nameTable = table('name');
    if (nameTable) {
      try {
        var names = readNames();
        familyName = names.family;
        subfamilyName = names.subfamily;
      } catch (e) { /* битая name — просто пустые имена */ }
    }

    function nameScore(pid, eid, lang) {
      if (pid === 3) {
        if (lang === 0x0409) return 100;
        if (lang === 0x0419) return 98;
        return 80;
      }
      if (pid === 0) return 90;
      if (pid === 1) return lang === 0 ? 50 : 40;
      return 10;
    }

    function readNames() {
      var count = u16(nameTable.offset + 2);
      var stringOffset = u16(nameTable.offset + 4);
      var stringsBase = nameTable.offset + stringOffset;
      var bestFamily = { score: -1, value: '' };
      var bestSub = { score: -1, value: '' };
      var bestFamily16 = { score: -1, value: '' };
      var nameTableEnd = nameTable.offset + nameTable.length;
      for (var i = 0; i < count; i++) {
        var recPos = nameTable.offset + 6 + i * 12;
        if (recPos + 12 > nameTableEnd) break;
        var pid = u16(recPos);
        var eid = u16(recPos + 2);
        var lang = u16(recPos + 4);
        var nameId = u16(recPos + 6);
        var slen = u16(recPos + 8);
        var soff = u16(recPos + 10);
        if (nameId !== 1 && nameId !== 2 && nameId !== 16) continue;
        var score = nameScore(pid, eid, lang);
        var start = stringsBase + soff;
        if (start < 0 || start + slen > len) continue;
        var value;
        if (pid === 1) {
          value = decodeMacRoman(new Uint8Array(bytes.buffer, bytes.byteOffset + start, slen), 0);
        } else {
          var parts = [];
          for (var k = 0; k + 1 < slen; k += 2) parts.push(String.fromCharCode(u16(start + k)));
          value = parts.join('');
        }
        if (!value) continue;
        if (nameId === 1 && score > bestFamily.score) bestFamily = { score: score, value: value };
        else if (nameId === 2 && score > bestSub.score) bestSub = { score: score, value: value };
        else if (nameId === 16 && score > bestFamily16.score) bestFamily16 = { score: score, value: value };
      }
      return {
        family: bestFamily.value || bestFamily16.value,
        subfamily: bestSub.value
      };
    }

    /* --- OS/2: capHeight / xHeight, запасные ascent/descent ----------- */
    var os2 = table('OS/2');
    var os2CapHeight = 0;
    var os2XHeight = 0;
    var os2TypoAscender = 0;
    var os2TypoDescender = 0;
    var os2WinAscent = 0;
    var os2WinDescent = 0;
    if (os2 && os2.length >= 78) {
      os2TypoAscender = i16(os2.offset + 68);
      os2TypoDescender = i16(os2.offset + 70);
      os2WinAscent = u16(os2.offset + 74);
      os2WinDescent = u16(os2.offset + 76);
      if (os2.length >= 88) {
        var xh = i16(os2.offset + 86);
        if (xh > 0) os2XHeight = xh;
      }
      if (os2.length >= 90) {
        var ch = i16(os2.offset + 88);
        if (ch > 0) os2CapHeight = ch;
      }
    }

    var ascent = ascender > 0 ? ascender : 0;
    var descent = Math.abs(descender);
    if (ascent <= 0) {
      if (os2TypoAscender > 0) ascent = os2TypoAscender;
      else if (os2WinAscent > 0) ascent = os2WinAscent;
      else ascent = Math.round(unitsPerEm * 0.8);
    }
    if (descent <= 0) {
      if (os2TypoDescender < 0) descent = Math.abs(os2TypoDescender);
      else if (os2WinDescent > 0) descent = os2WinDescent;
      else descent = Math.round(unitsPerEm * 0.2);
    }

    /* --- kern ---------------------------------------------------------- */
    var kernMap = null;
    var kernTable = table('kern');
    if (kernTable) {
      try { kernMap = buildKern(); } catch (e) { kernMap = null; }
    }

    function buildKern() {
      var map = new Map();
      var base = kernTable.offset;
      var end = base + kernTable.length;

      function readPairs(pairsStart, pairsCount) {
        if (pairsCount <= 0 || pairsCount > 65535) return;
        for (var i = 0; i < pairsCount; i++) {
          var p = pairsStart + i * 6;
          if (p + 6 > end) break;
          var left = u16(p);
          var right = u16(p + 2);
          var value = i16(p + 4);
          if (left < numGlyphs && right < numGlyphs) map.set(left * 65536 + right, value);
        }
      }

      var version = u16(base);
      if (version === 0) {
        var nTables = u16(base + 2);
        var p = base + 4;
        for (var t = 0; t < nTables && p + 6 <= end; t++) {
          var subLen = u16(p + 2);
          var coverage = u16(p + 4);
          var fmt = (coverage >> 8) & 0xFF;
          var horizontal = (coverage & 0x0001) !== 0;
          var minimum = (coverage & 0x0002) !== 0;
          if (fmt === 0 && horizontal && !minimum) readPairs(p + 14, u16(p + 6));
          if (subLen < 6) break;
          p += subLen;
        }
      } else if (version === 1) {
        var nTables32 = u32(base + 4);
        var p32 = base + 8;
        for (t = 0; t < nTables32 && p32 + 8 <= end; t++) {
          var subLen32 = u32(p32);
          var coverage32 = u16(p32 + 4);
          var fmt32 = (coverage32 >> 8) & 0xFF;
          if (fmt32 === 0) readPairs(p32 + 16, u16(p32 + 8));
          if (subLen32 < 8) break;
          p32 += subLen32;
        }
      }
      return map;
    }

    function kerning(left, right) {
      if (!kernMap || kernMap.size === 0) return 0;
      var l = typeof left === 'string' ? glyphIndexForChar(left) : Number(left);
      var r = typeof right === 'string' ? glyphIndexForChar(right) : Number(right);
      if (!isFinite(l) || !isFinite(r)) return 0;
      l = Math.floor(l);
      r = Math.floor(r);
      if (l < 0 || r < 0 || l > 0xFFFF || r > 0xFFFF) return 0;
      var value = kernMap.get(l * 65536 + r);
      return (typeof value === 'number' && isFinite(value)) ? value : 0;
    }

    /* ------------------------------------------------------------------ */
    /* Глифы                                                              */
    /* ------------------------------------------------------------------ */

    var MAX_COMPOSITE_DEPTH = 12;
    var glyphCache = Object.create(null);

    function emptyGlyph() { return { bbox: null, contours: [] }; }

    function readGlyfHeaderBBox(p) {
      var x0 = i16(p + 2);
      var y0 = i16(p + 4);
      var x1 = i16(p + 6);
      var y1 = i16(p + 8);
      if (x1 >= x0 && y1 >= y0) return { x0: x0, y0: y0, x1: x1, y1: y1 };
      return null;
    }

    function boundsOf(contours) {
      var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      var any = false;
      for (var i = 0; i < contours.length; i++) {
        var c = contours[i];
        for (var j = 0; j < c.length; j++) {
          var p = c[j];
          any = true;
          if (p.x < x0) x0 = p.x;
          if (p.y < y0) y0 = p.y;
          if (p.x > x1) x1 = p.x;
          if (p.y > y1) y1 = p.y;
        }
      }
      return any ? { x0: x0, y0: y0, x1: x1, y1: y1 } : null;
    }

    function finalizeGlyph(headerBBox, contours) {
      var bounds = contours.length ? boundsOf(contours) : null;
      var bbox = headerBBox;
      var headerEmpty = !bbox || (bbox.x0 === 0 && bbox.y0 === 0 && bbox.x1 === 0 && bbox.y1 === 0);
      var boundsNotEmpty = bounds && (bounds.x1 > bounds.x0 || bounds.y1 > bounds.y0);
      if (headerEmpty && boundsNotEmpty) bbox = bounds;
      if (!contours.length && headerEmpty) bbox = null;
      return { bbox: bbox, contours: contours };
    }

    function parseSimpleGlyph(p, limit) {
      var headerBBox = readGlyfHeaderBBox(p);
      var numberOfContours = i16(p);
      if (numberOfContours === 0) return finalizeGlyph(headerBBox, []);
      if (numberOfContours < 0) return finalizeGlyph(headerBBox, []);

      if (p + 10 + numberOfContours * 2 > limit) return finalizeGlyph(headerBBox, []);
      var endPts = new Int32Array(numberOfContours);
      var numPoints = 0;
      for (var i = 0; i < numberOfContours; i++) {
        endPts[i] = u16(p + 10 + i * 2);
        if (endPts[i] + 1 > numPoints) numPoints = endPts[i] + 1;
      }
      if (numPoints <= 0 || numPoints > 0xFFFF) return finalizeGlyph(headerBBox, []);

      var q = p + 10 + numberOfContours * 2;
      if (q + 2 > limit) return finalizeGlyph(headerBBox, []);
      var instructionLength = u16(q);
      q += 2 + instructionLength;

      /* Флаги точек (с учётом повторов). */
      var flags = new Uint8Array(numPoints);
      var fi = 0;
      while (fi < numPoints) {
        if (q + 1 > limit) break;
        var flag = u8(q);
        q++;
        flags[fi++] = flag;
        if (flag & 0x08) {
          if (q + 1 > limit) break;
          var repeat = u8(q);
          q++;
          while (repeat > 0 && fi < numPoints) {
            flags[fi++] = flag;
            repeat--;
          }
        }
      }

      /* Координаты X, затем Y (дельты). */
      var xs = new Int32Array(numPoints);
      var ys = new Int32Array(numPoints);
      var value = 0;
      for (i = 0; i < numPoints; i++) {
        var fx = flags[i];
        if (fx & 0x02) {
          if (q + 1 <= limit) {
            var dx = u8(q);
            q++;
            value += (fx & 0x10) ? dx : -dx;
          }
        } else if (!(fx & 0x10)) {
          if (q + 2 <= limit) {
            value += i16(q);
            q += 2;
          }
        }
        xs[i] = value;
      }
      value = 0;
      for (i = 0; i < numPoints; i++) {
        var fy = flags[i];
        if (fy & 0x04) {
          if (q + 1 <= limit) {
            var dy = u8(q);
            q++;
            value += (fy & 0x20) ? dy : -dy;
          }
        } else if (!(fy & 0x20)) {
          if (q + 2 <= limit) {
            value += i16(q);
            q += 2;
          }
        }
        ys[i] = value;
      }

      /* Контуры по endPtsOfContours. */
      var contours = [];
      var startPt = 0;
      for (i = 0; i < numberOfContours; i++) {
        var endPt = Math.min(endPts[i], numPoints - 1);
        if (endPt >= startPt) {
          var points = [];
          for (var j = startPt; j <= endPt; j++) {
            points.push({ x: xs[j], y: ys[j], on: (flags[j] & 0x01) !== 0 });
          }
          if (points.length > 0) contours.push(points);
        }
        startPt = endPt + 1;
      }
      return finalizeGlyph(headerBBox, contours);
    }

    function parseCompositeGlyph(p, limit, depth, stack) {
      var headerBBox = readGlyfHeaderBBox(p);
      var contours = [];
      var q = p + 10;
      var more = true;

      while (more) {
        if (q + 4 > limit) break;
        var flags = u16(q);
        var componentGid = u16(q + 2);
        q += 4;

        var arg1 = 0;
        var arg2 = 0;
        if (flags & 0x0001) { // ARG_1_AND_2_ARE_WORDS
          if (q + 4 > limit) break;
          arg1 = i16(q);
          arg2 = i16(q + 2);
          q += 4;
        } else {
          if (q + 2 > limit) break;
          arg1 = i8(q);
          arg2 = i8(q + 1);
          q += 2;
        }

        var a = 1, b = 0, c = 0, d = 1;
        if (flags & 0x0008) { // WE_HAVE_A_SCALE
          if (q + 2 > limit) break;
          var scale = f2dot14(q);
          q += 2;
          a = d = scale;
        } else if (flags & 0x0040) { // WE_HAVE_AN_X_AND_Y_SCALE
          if (q + 4 > limit) break;
          a = f2dot14(q);
          d = f2dot14(q + 2);
          q += 4;
        } else if (flags & 0x0080) { // WE_HAVE_A_TWO_BY_TWO
          if (q + 8 > limit) break;
          a = f2dot14(q);
          b = f2dot14(q + 2);
          c = f2dot14(q + 4);
          d = f2dot14(q + 6);
          q += 8;
        }

        var dx = 0;
        var dy = 0;
        if (flags & 0x0002) { // ARGS_ARE_XY_VALUES
          dx = arg1;
          dy = arg2;
          if ((flags & 0x0800) && !(flags & 0x1000)) { // SCALED_COMPONENT_OFFSET
            var ndx = a * dx + c * dy;
            var ndy = b * dx + d * dy;
            dx = ndx;
            dy = ndy;
          }
        }
        /* Иначе ARGS — номера точек для совмещения; смещение не вычисляем
           (редкий случай, обходимся без трансляции). */

        more = (flags & 0x0020) !== 0; // MORE_COMPONENTS

        var child = resolveGlyph(componentGid, depth + 1, stack);
        if (child && child.contours && child.contours.length) {
          var identity = a === 1 && b === 0 && c === 0 && d === 1 && dx === 0 && dy === 0;
          for (var ci = 0; ci < child.contours.length; ci++) {
            var src = child.contours[ci];
            var dst = new Array(src.length);
            for (var pi = 0; pi < src.length; pi++) {
              var pt = src[pi];
              if (identity) dst[pi] = { x: pt.x, y: pt.y, on: pt.on };
              else dst[pi] = { x: a * pt.x + c * pt.y + dx, y: b * pt.x + d * pt.y + dy, on: pt.on };
            }
            contours.push(dst);
          }
        }

        if (!more && (flags & 0x0100)) { // WE_HAVE_INSTRUCTIONS
          if (q + 2 <= limit) {
            var instructionLength = u16(q);
            q += 2 + instructionLength;
          }
        }
      }

      return finalizeGlyph(headerBBox, contours);
    }

    function resolveGlyph(gid, depth, stack) {
      if (gid < 0 || gid >= numGlyphs || depth > MAX_COMPOSITE_DEPTH) return emptyGlyph();
      if (stack && stack[gid]) return emptyGlyph();
      var cached = glyphCache[gid];
      if (cached) return cached;

      var start = locaAt(gid);
      var end = locaAt(gid + 1);
      if (!(end > start)) {
        glyphCache[gid] = emptyGlyph();
        return glyphCache[gid];
      }
      if (start >= glyf.length) {
        glyphCache[gid] = emptyGlyph();
        return glyphCache[gid];
      }
      var startAbs = glyf.offset + start;
      var endAbs = glyf.offset + Math.min(end, glyf.length);
      if (startAbs + 10 > endAbs || startAbs + 10 > len) {
        glyphCache[gid] = emptyGlyph();
        return glyphCache[gid];
      }

      var result;
      try {
        var numberOfContours = i16(startAbs);
        if (numberOfContours >= 0) {
          result = parseSimpleGlyph(startAbs, endAbs);
        } else {
          var childStack = {};
          if (stack) {
            for (var key in stack) childStack[key] = 1;
          }
          childStack[gid] = 1;
          result = parseCompositeGlyph(startAbs, endAbs, depth, childStack);
        }
      } catch (e) {
        result = emptyGlyph();
      }
      if (!result) result = emptyGlyph();
      glyphCache[gid] = result;
      return result;
    }

    function advanceOf(gid) {
      if (gid < 0 || gid >= numGlyphs) return 0;
      if (!hmtx || numberOfHMetrics <= 0) return defaultAdvance;
      var metricIndex = gid < numberOfHMetrics ? gid : numberOfHMetrics - 1;
      return u16(hmtx.offset + metricIndex * 4);
    }

    function glyph(index) {
      var gid = Number(index);
      if (!isFinite(gid)) return { advance: 0, bbox: null, contours: [] };
      gid = Math.floor(gid);
      if (gid < 0 || gid >= numGlyphs) return { advance: 0, bbox: null, contours: [] };
      var raw = resolveGlyph(gid, 0, null);
      var bbox = raw.bbox ? { x0: raw.bbox.x0, y0: raw.bbox.y0, x1: raw.bbox.x1, y1: raw.bbox.y1 } : null;
      return { advance: advanceOf(gid), bbox: bbox, contours: raw.contours };
    }

    /* ---------------------- сглаживание контуров ---------------------- */

    function pushPoint(out, p) {
      var last = out.length ? out[out.length - 1] : null;
      if (last && last.x === p.x && last.y === p.y) return;
      out.push({ x: p.x, y: p.y });
    }

    /* Квадратичная Безье p0-p1-p2: рекурсивное деление пополам, пока
       максимальное отклонение кривой от хорды (0.5 * dist(p1, chord))
       не станет меньше допуска. */
    function quadTo(out, p0, p1, p2, tol, depth) {
      if (out.length > 20000) { pushPoint(out, p2); return; }
      var dx = p2.x - p0.x;
      var dy = p2.y - p0.y;
      var len2 = dx * dx + dy * dy;
      var deviation;
      if (len2 > 1e-12) {
        var cross = Math.abs((p1.x - p0.x) * dy - (p1.y - p0.y) * dx);
        deviation = 0.5 * cross / Math.sqrt(len2);
      } else {
        var ex = p1.x - p0.x;
        var ey = p1.y - p0.y;
        deviation = 0.5 * Math.sqrt(ex * ex + ey * ey);
      }
      if (deviation <= tol || depth >= 18) {
        pushPoint(out, p2);
        return;
      }
      var x01 = (p0.x + p1.x) * 0.5, y01 = (p0.y + p1.y) * 0.5;
      var x12 = (p1.x + p2.x) * 0.5, y12 = (p1.y + p2.y) * 0.5;
      var xm = (x01 + x12) * 0.5, ym = (y01 + y12) * 0.5;
      quadTo(out, p0, { x: x01, y: y01 }, { x: xm, y: ym }, tol, depth + 1);
      quadTo(out, { x: xm, y: ym }, { x: x12, y: y12 }, p2, tol, depth + 1);
    }

    function flattenContour(contour, tol) {
      var n = contour.length;
      if (n < 2) return null;

      /* Вставляем неявные on-точки между соседними off-точками
         (контур может целиком состоять из off-точек). */
      var pts = [];
      for (var i = 0; i < n; i++) {
        var p = contour[i];
        var next = contour[(i + 1) % n];
        pts.push(p);
        if (!p.on && !next.on) {
          pts.push({ x: (p.x + next.x) * 0.5, y: (p.y + next.y) * 0.5, on: true });
        }
      }

      var start = -1;
      for (i = 0; i < pts.length; i++) {
        if (pts[i].on) { start = i; break; }
      }
      if (start < 0) return null;

      /* Начинаем обход с on-точки. */
      var ordered = pts.slice(start).concat(pts.slice(0, start));
      var total = ordered.length;
      var out = [];
      pushPoint(out, ordered[0]);
      var pendingOff = null;
      for (var k = 1; k <= total; k++) {
        var cur = ordered[k % total];
        if (cur.on) {
          if (pendingOff) {
            quadTo(out, out[out.length - 1], pendingOff, cur, tol, 0);
            pendingOff = null;
          } else {
            pushPoint(out, cur);
          }
        } else {
          pendingOff = cur;
        }
      }
      if (out.length < 2) return null;
      var first = out[0];
      var last = out[out.length - 1];
      if (last.x !== first.x || last.y !== first.y) out.push({ x: first.x, y: first.y });
      return out;
    }

    function glyphPolylines(index, tol) {
      var tolerance = (typeof tol === 'number' && isFinite(tol) && tol > 0) ? tol : unitsPerEm / 1000;
      var g = glyph(index);
      var result = [];
      for (var i = 0; i < g.contours.length; i++) {
        var poly = flattenContour(g.contours[i], tolerance);
        if (poly && poly.length >= 3) result.push(poly);
      }
      return result;
    }

    /* ------------------------------------------------------------------ */
    /* Метрики прописных/строчных с фолбэком на bbox глифов               */
    /* ------------------------------------------------------------------ */

    function glyphTopForChar(ch) {
      var gid = glyphIndexForChar(ch);
      if (!gid) return 0;
      var raw = resolveGlyph(gid, 0, null);
      return raw.bbox ? raw.bbox.y1 : 0;
    }

    var capHeight = os2CapHeight;
    if (!(capHeight > 0)) {
      capHeight = Math.max(glyphTopForChar('H'), glyphTopForChar('\u041D'));
    }
    if (!(capHeight > 0)) capHeight = Math.round(unitsPerEm * 0.7);

    var xHeight = os2XHeight;
    if (!(xHeight > 0)) xHeight = glyphTopForChar('x');
    if (!(xHeight > 0)) xHeight = Math.round(unitsPerEm * 0.52);

    /* ------------------------------------------------------------------ */
    /* Публичный объект Font                                              */
    /* ------------------------------------------------------------------ */

    return {
      unitsPerEm: unitsPerEm,
      ascent: ascent,
      descent: descent,
      capHeight: capHeight,
      xHeight: xHeight,
      familyName: familyName,
      subfamilyName: subfamilyName,
      numGlyphs: numGlyphs,
      glyphIndexForChar: glyphIndexForChar,
      hasChar: hasChar,
      glyph: glyph,
      glyphPolylines: glyphPolylines,
      kerning: kerning
    };
  }

  function fromBase64(base64String) {
    return parse(base64ToBytes(base64String));
  }

  /* ------------------------------------------------------------------ */
  /* Экспорт: браузер — NP.ttf, node — module.exports                   */
  /* ------------------------------------------------------------------ */

  var API = { parse: parse, fromBase64: fromBase64 };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else { global.NP = global.NP || {}; global.NP.ttf = API; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
