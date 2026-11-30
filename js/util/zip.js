/* NP.zip — создание ZIP-архивов (метод STORE, без сжатия) для пакетного экспорта */
(function (global) {
  'use strict';

  var MIME = 'application/zip';

  /* ---------- константы формата ---------- */
  var SIG_LOCAL = 0x04034b50;   // PK\x03\x04
  var SIG_CENTRAL = 0x02014b50; // PK\x01\x02
  var SIG_EOCD = 0x06054b50;    // PK\x05\x06
  var FLAG_UTF8 = 0x0800;       // имена файлов в UTF-8
  var METHOD_STORE = 0;
  var VERSION_NEEDED = 20;      // 2.0 — достаточно для STORE
  var VERSION_MADE_BY = 20;     // MS-DOS/FAT, версия 2.0
  var DOS_TIME = 0x6000;        // 12:00:00 — фиксированное время
  var DOS_DATE = 0x5021;        // 2020-01-01 — фиксированная дата
  var MAX_U16 = 0xFFFF;
  var MAX_U32 = 0xFFFFFFFF;

  /* ---------- CRC32 (IEEE 802.3, полином 0xEDB88320) ---------- */
  var CRC_TABLE = (function () {
    var table = new Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  /* Строка -> байты UTF-8. TextEncoder есть и в браузере, и в node;
     запасной ручной кодировщик — на случай очень старых окружений. */
  function utf8Encode(str) {
    str = String(str);
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code < 0x80) {
        out.push(code);
      } else if (code < 0x800) {
        out.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
      } else if (code >= 0xD800 && code <= 0xDBFF) {
        var next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
        if (next >= 0xDC00 && next <= 0xDFFF) {
          i++;
          var cp = 0x10000 + ((code - 0xD800) << 10) + (next - 0xDC00);
          out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
        } else {
          out.push(0xEF, 0xBF, 0xBD); // одиночный суррогат -> U+FFFD
        }
      } else if (code >= 0xDC00 && code <= 0xDFFF) {
        out.push(0xEF, 0xBF, 0xBD);
      } else {
        out.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
      }
    }
    return new Uint8Array(out);
  }

  /* Строка | Uint8Array | ArrayBuffer -> Uint8Array */
  function toBytes(data, fileName) {
    if (typeof data === 'string') return utf8Encode(data);
    if (data instanceof Uint8Array) return data;
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(data)) {
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    if (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer) return new Uint8Array(data);
    throw new Error('ZIP: данные файла "' + fileName + '" должны быть строкой или Uint8Array');
  }

  function crc32(data) {
    var bytes = typeof data === 'string' ? utf8Encode(data) : data;
    if (!bytes || typeof bytes.length !== 'number') throw new Error('CRC32: ожидается строка или Uint8Array');
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) {
      crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xFF];
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  /* ---------- запись чисел little-endian ---------- */
  function u16(view, pos, value) { view.setUint16(pos, value & MAX_U16, true); }
  function u32(view, pos, value) { view.setUint32(pos, value >>> 0, true); }

  /* Создать ZIP-архив. files = [{ name: 'имя.dxf', data: string|Uint8Array }] */
  function create(files) {
    if (!Array.isArray(files)) throw new Error('ZIP: ожидается массив файлов [{name, data}]');
    if (files.length > MAX_U16) throw new Error('ZIP: слишком много файлов (ZIP без Zip64 допускает до 65535)');

    var entries = [];
    var localSize = 0;
    var centralSize = 0;

    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      if (!file || typeof file !== 'object') {
        throw new Error('ZIP: элемент ' + (i + 1) + ' должен быть объектом {name, data}');
      }
      var name = typeof file.name === 'string' ? file.name : '';
      if (!name) throw new Error('ZIP: у файла ' + (i + 1) + ' пустое имя');
      if (name.indexOf('\u0000') >= 0) throw new Error('ZIP: имя файла содержит нулевой символ: ' + name);
      var nameBytes = utf8Encode(name);
      if (nameBytes.length > MAX_U16) throw new Error('ZIP: слишком длинное имя файла: ' + name);
      var data = toBytes(file.data, name);
      if (data.length > MAX_U32) throw new Error('ZIP: файл слишком большой для ZIP без Zip64: ' + name);

      entries.push({ name: name, nameBytes: nameBytes, data: data, crc: crc32(data), offset: localSize });
      localSize += 30 + nameBytes.length + data.length;
      centralSize += 46 + nameBytes.length;
    }

    var total = localSize + centralSize + 22;
    if (total > MAX_U32) throw new Error('ZIP: архив слишком большой для ZIP без Zip64');

    var out = new Uint8Array(total);
    var view = new DataView(out.buffer);
    var pos = 0;

    /* ---- локальные заголовки + данные ---- */
    for (var e = 0; e < entries.length; e++) {
      var en = entries[e];
      u32(view, pos, SIG_LOCAL);
      u16(view, pos + 4, VERSION_NEEDED);
      u16(view, pos + 6, FLAG_UTF8);
      u16(view, pos + 8, METHOD_STORE);
      u16(view, pos + 10, DOS_TIME);
      u16(view, pos + 12, DOS_DATE);
      u32(view, pos + 14, en.crc);
      u32(view, pos + 18, en.data.length); // сжатый размер = исходному (STORE)
      u32(view, pos + 22, en.data.length);
      u16(view, pos + 26, en.nameBytes.length);
      u16(view, pos + 28, 0); // extra
      pos += 30;
      out.set(en.nameBytes, pos);
      pos += en.nameBytes.length;
      out.set(en.data, pos);
      pos += en.data.length;
      if (pos !== en.offset + 30 + en.nameBytes.length + en.data.length) {
        throw new Error('ZIP: внутренняя ошибка разметки локального заголовка');
      }
    }

    var cdStart = pos;
    if (cdStart !== localSize) throw new Error('ZIP: внутренняя ошибка размера локальной части архива');

    /* ---- центральный каталог ---- */
    for (var c = 0; c < entries.length; c++) {
      var ce = entries[c];
      u32(view, pos, SIG_CENTRAL);
      u16(view, pos + 4, VERSION_MADE_BY);
      u16(view, pos + 6, VERSION_NEEDED);
      u16(view, pos + 8, FLAG_UTF8);
      u16(view, pos + 10, METHOD_STORE);
      u16(view, pos + 12, DOS_TIME);
      u16(view, pos + 14, DOS_DATE);
      u32(view, pos + 16, ce.crc);
      u32(view, pos + 20, ce.data.length);
      u32(view, pos + 24, ce.data.length);
      u16(view, pos + 28, ce.nameBytes.length);
      u16(view, pos + 30, 0); // extra
      u16(view, pos + 32, 0); // comment
      u16(view, pos + 34, 0); // номер диска
      u16(view, pos + 36, 0); // внутренние атрибуты
      u32(view, pos + 38, 0); // внешние атрибуты
      u32(view, pos + 42, ce.offset);
      pos += 46;
      out.set(ce.nameBytes, pos);
      pos += ce.nameBytes.length;
    }

    /* ---- EOCD ---- */
    u32(view, pos, SIG_EOCD);
    u16(view, pos + 4, 0); // номер диска
    u16(view, pos + 6, 0); // диск с каталогом
    u16(view, pos + 8, entries.length);
    u16(view, pos + 10, entries.length);
    u32(view, pos + 12, centralSize);
    u32(view, pos + 16, cdStart);
    u16(view, pos + 20, 0); // комментарий
    pos += 22;

    if (pos !== total) throw new Error('ZIP: внутренняя ошибка размера архива');
    return out;
  }

  var API = { create: create, crc32: crc32, mime: MIME };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else {
    global.NP = global.NP || {};
    global.NP.zip = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
