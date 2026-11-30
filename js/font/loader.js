/* NP.fonts — реестр шрифтов: встроенные (base64 из js/fonts/builtin.js), пользовательские (.ttf/.otf из файла).
   Парсинг ленивый: base64 декодируется и разбирается при первом использовании. */
(function (global) {
  'use strict';

  var entries = [];   /* {id, label, family, sort, custom, b64, buffer, font} */
  var byId = {};
  var inited = false;

  function b64ToBuffer(b64) {
    if (b64 && b64.indexOf(',') >= 0 && b64.slice(0, 5) === 'data:') b64 = b64.slice(b64.indexOf(',') + 1);
    var bin = global.atob(b64);
    var len = bin.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function register(entry) {
    if (!entry.id) return null;
    if (byId[entry.id]) return byId[entry.id];
    entries.push(entry);
    byId[entry.id] = entry;
    return entry;
  }

  function init() {
    if (inited) return;
    inited = true;
    var builtins = global.NP_FONTS_BUILTIN || {};
    Object.keys(builtins).forEach(function (id) {
      var f = builtins[id] || {};
      register({
        id: id, label: f.label || id, family: f.family || f.label || id,
        sort: f.sort == null ? 100 : f.sort, custom: false, b64: f.data, font: null
      });
    });
    entries.sort(function (a, b) { return (a.sort - b.sort) || a.label.localeCompare(b.label, 'ru'); });
  }

  function list() {
    init();
    return entries.map(function (e) {
      return { id: e.id, label: e.label, family: e.family, custom: !!e.custom };
    });
  }

  function has(id) { init(); return !!byId[id]; }

  var parseFn = null;
  function getParser() {
    if (parseFn) return parseFn;
    var api = (global.NP && global.NP.ttf) || null;
    parseFn = (api && (api.parse || api.fromBase64)) || null;
    return parseFn;
  }

  /* Возвращает разобранный шрифт по id (или null). Бросает, если модуль парсера не подключён. */
  function get(id) {
    init();
    var e = byId[id];
    if (!e) return null;
    if (e.font) return e.font;
    var parser = getParser();
    if (!parser) throw new Error('Модуль разбора шрифтов (NP.ttf) не подключён');
    try {
      e.font = parser(e.buffer || (e.buffer = b64ToBuffer(e.b64)));
    } catch (err) {
      throw new Error('Не удалось разобрать шрифт «' + e.label + '»: ' + (err && err.message ? err.message : err));
    }
    return e.font;
  }

  function getOrThrow(id) {
    var f = get(id);
    if (!f) throw new Error('Шрифт «' + id + '» не найден');
    return f;
  }

  /* Добавить пользовательский шрифт из ArrayBuffer. Возвращает id. */
  function addCustom(arrayBuffer, opts) {
    init();
    var parser = getParser();
    if (!parser) throw new Error('Модуль разбора шрифтов (NP.ttf) не подключён');
    var font = parser(arrayBuffer);
    var family = (font.familyName || 'Шрифт').trim();
    var sub = (font.subfamilyName || '').trim();
    var label = family + (sub && sub.toLowerCase() !== 'regular' ? ' ' + sub : '');
    var id = 'U_' + Math.abs(hashString(label + ':' + (arrayBuffer.byteLength || 0))).toString(36).toUpperCase();
    var base = id, n = 2;
    while (byId[id]) { id = base + '_' + n; n++; }
    var entry = register({
      id: id, label: (opts && opts.label) || label, family: family,
      sort: 200 + entries.length, custom: true, buffer: arrayBuffer, font: font
    });
    return entry.id;
  }

  function removeCustom(id) {
    init();
    var e = byId[id];
    if (!e || !e.custom) return false;
    delete byId[id];
    var idx = entries.indexOf(e);
    if (idx >= 0) entries.splice(idx, 1);
    return true;
  }

  function hashString(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 16777619) | 0; }
    return h;
  }

  /* Запасные шрифты для символов, отсутствующих в основном. */
  function fallbacksFor(id) {
    init();
    var order = ['PT_SANS_N', 'PT_SANS_NB', 'PT_SANS_B', 'PT_SANS'];
    var out = [];
    for (var i = 0; i < order.length; i++) {
      if (order[i] === id) continue;
      var f = get(order[i]);
      if (f) out.push(f);
    }
    return out;
  }

  function defaultId() {
    init();
    var prefer = ['PT_SANS', 'PT_SANS_N', 'PT_SANS_B', 'PT_SANS_NB'];
    for (var i = 0; i < prefer.length; i++) if (byId[prefer[i]]) return prefer[i];
    return entries.length ? entries[0].id : null;
  }

  function labelOf(id) {
    init();
    var e = byId[id];
    return e ? e.label : id;
  }

  var API = {
    init: init, list: list, has: has, get: get, getOrThrow: getOrThrow,
    addCustom: addCustom, removeCustom: removeCustom, fallbacksFor: fallbacksFor,
    defaultId: defaultId, labelOf: labelOf, b64ToBuffer: b64ToBuffer
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else { global.NP = global.NP || {}; global.NP.fonts = API; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
