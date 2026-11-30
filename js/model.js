/* NP.model — модель документа: значения по умолчанию, нормализация, создание объектов, утилиты. */
(function (global) {
  'use strict';

  var DEFAULT_SETTINGS = {
    gridStep: 1, snapStep: 0.5, snap: true, showGrid: true,
    dxfVersion: 'R2000', flattenTol: 0.02, showRulers: true, units: 'mm',
    engraveFill: 'contour', hatchStep: 0.12
  };

  var seq = 0;
  function uid(prefix) {
    seq++;
    return (prefix || 'o') + seq.toString(36) + Math.floor(Math.random() * 1296).toString(36);
  }

  function num(v, def) { var n = +v; return isFinite(n) ? n : def; }

  function defaultFontId() {
    try {
      var fapi = global.NP && global.NP.fonts;
      return (fapi && fapi.defaultId && fapi.defaultId()) || 'PT_SANS';
    } catch (e) { return 'PT_SANS'; }
  }

  function defaultDoc() {
    return {
      app: 'shildik',
      version: 1,
      name: 'Новый шильдик',
      plate: { width: 100, height: 43, radius: 3 },
      settings: Object.assign({}, DEFAULT_SETTINGS),
      objects: []
    };
  }

  function emptyDoc() {
    var doc = defaultDoc();
    doc.plate = { width: 100, height: 43, radius: 3 };
    return doc;
  }

  function num2(v, def) { var n = +v; return isFinite(n) ? n : def; }

  function normalizeObject(obj, doc) {
    if (!obj || typeof obj !== 'object') return null;
    if (!obj.type) return null;
    var o = Object.assign({}, obj);
    if (!o.id) o.id = uid(o.type[0]);
    o.color = o.color === 'cut' ? 'cut' : 'engrave';
    o.visible = o.visible !== false;
    o.locked = !!o.locked;
    o.rotation = num2(o.rotation, 0);
    if (o.type === 'text') {
      o.text = o.text == null ? '' : String(o.text);
      o.font = o.font || defaultFontId();
      o.size = Math.max(0.2, num2(o.size, 3.5));
      o.lineHeight = Math.max(0.5, num2(o.lineHeight, 1.35));
      o.letterSpacing = num2(o.letterSpacing, 0);
      o.align = (o.align === 'center' || o.align === 'right') ? o.align : 'left';
      o.autoFit = (o.autoFit === 'shrink' || o.autoFit === 'stretch') ? o.autoFit : 'none';
      o.width = (o.width === null || o.width === undefined || o.width === '' || !(+o.width > 0)) ? null : +o.width;
      o.x = num2(o.x, 5); o.y = num2(o.y, 6);
    } else if (o.type === 'line') {
      o.x1 = num2(o.x1, 5); o.y1 = num2(o.y1, 10); o.x2 = num2(o.x2, 95); o.y2 = num2(o.y2, 10);
      o.thickness = Math.max(0, num2(o.thickness, 0));
    } else if (o.type === 'rect') {
      o.x = num2(o.x, 5); o.y = num2(o.y, 5);
      o.w = num2(o.w, 20); o.h = num2(o.h, 10); o.radius = Math.max(0, num2(o.radius, 0));
      o.thickness = Math.max(0, num2(o.thickness, 0));
      o.fillMode = o.fillMode === 'fill' ? 'fill' : 'line';
    } else if (o.type === 'circle') {
      o.x = num2(o.x, 50); o.y = num2(o.y, 21.5); o.r = Math.max(0.1, num2(o.r, 1.6));
      o.thickness = Math.max(0, num2(o.thickness, 0));
      o.fillMode = o.fillMode === 'fill' ? 'fill' : 'line';
    } else if (o.type === 'path') {
      o.x = num2(o.x, 5); o.y = num2(o.y, 5);
      o.w = Math.max(0.1, num2(o.w, 20)); o.h = Math.max(0.1, num2(o.h, 20));
      o.srcW = Math.max(0.001, num2(o.srcW, o.w)); o.srcH = Math.max(0.001, num2(o.srcH, o.h));
      o.d = o.d || '';
      o.keepAspect = o.keepAspect !== false;
    }
    return o;
  }

  /* Нормализация документа: заполняет пропущенное, чистит мусор. Ничего не теряет. */
  function normalize(doc) {
    var d = doc && typeof doc === 'object' ? doc : {};
    var base = defaultDoc();
    var out = {
      app: 'shildik',
      version: 1,
      name: d.name ? String(d.name) : base.name,
      plate: {
        width: Math.max(5, num(d.plate && d.plate.width, 100)),
        height: Math.max(5, num(d.plate && d.plate.height, 43)),
        radius: Math.max(0, num(d.plate && d.plate.radius, 0))
      },
      settings: Object.assign({}, DEFAULT_SETTINGS, d.settings || {}),
      objects: []
    };
    out.plate.radius = Math.min(out.plate.radius, Math.min(out.plate.width, out.plate.height) / 2);
    out.settings.gridStep = Math.max(0.1, num(out.settings.gridStep, 1));
    out.settings.snapStep = Math.max(0.05, num(out.settings.snapStep, 0.5));
    out.settings.dxfVersion = out.settings.dxfVersion === 'R12' ? 'R12' : 'R2000';
    out.settings.flattenTol = Math.max(0.001, num(out.settings.flattenTol, 0.02));
    var ids = {};
    var arr = Array.isArray(d.objects) ? d.objects : [];
    for (var i = 0; i < arr.length; i++) {
      var o = normalizeObject(arr[i], out);
      if (!o) continue;
      if (ids[o.id]) o.id = uid(o.type[0]);
      ids[o.id] = true;
      out.objects.push(o);
    }
    return out;
  }

  function clone(doc) { return normalize(JSON.parse(JSON.stringify(doc))); }

  function findIndex(doc, id) {
    for (var i = 0; i < doc.objects.length; i++) if (doc.objects[i].id === id) return i;
    return -1;
  }
  function find(doc, id) { var i = findIndex(doc, id); return i < 0 ? null : doc.objects[i]; }

  /* Объект по умолчанию по типу; at — точка вставки (мм, модельная СК) или null. */
  function createObject(doc, type, at) {
    type = type || 'text';
    var W = doc.plate.width, H = doc.plate.height;
    var x = at && isFinite(at.x) ? at.x : null;
    var y = at && isFinite(at.y) ? at.y : null;
    var obj;
    if (type === 'text') {
      obj = {
        id: uid('t'), type: 'text', color: 'engrave', visible: true, locked: false,
        x: x == null ? 6 : x, y: y == null ? 6 : y,
        text: 'Новый текст', font: defaultFontId(), size: 3.5, lineHeight: 1.35,
        letterSpacing: 0, align: 'left', width: null, autoFit: 'none', rotation: 0
      };
    } else if (type === 'line') {
      obj = {
        id: uid('l'), type: 'line', color: 'cut', visible: true, locked: false,
        x1: x == null ? 5 : x, y1: y == null ? H / 2 : y,
        x2: x == null ? W - 5 : x + Math.min(40, W / 2), y2: y == null ? H / 2 : y,
        thickness: 0, rotation: 0
      };
    } else if (type === 'rect') {
      obj = {
        id: uid('r'), type: 'rect', color: 'engrave', visible: true, locked: false,
        x: x == null ? 5 : x, y: y == null ? 5 : y,
        w: W - 10, h: H - 10, radius: 1.5, thickness: 0, fillMode: 'line', rotation: 0
      };
    } else if (type === 'circle') {
      obj = {
        id: uid('c'), type: 'circle', color: 'cut', visible: true, locked: false,
        x: x == null ? W / 2 : x, y: y == null ? H / 2 : y, r: 1.6,
        thickness: 0, fillMode: 'line', rotation: 0
      };
    } else if (type === 'path') {
      obj = {
        id: uid('p'), type: 'path', color: 'engrave', visible: true, locked: false,
        x: x == null ? 5 : x, y: y == null ? 5 : y, w: 20, h: 20, srcW: 20, srcH: 20,
        d: '', keepAspect: true, rotation: 0
      };
    } else {
      obj = { id: uid('o'), type: type, color: 'engrave', visible: true, locked: false, x: 0, y: 0 };
    }
    return normalizeObject(obj, doc);
  }

  /* Подпись объекта для списка. */
  function label(obj) {
    if (!obj) return '';
    if (obj.name) return obj.name;
    if (obj.type === 'text') {
      var t = String(obj.text || '').replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
      if (!t) return 'Текст (пусто)';
      return t.length > 28 ? t.slice(0, 27) + '…' : t;
    }
    if (obj.type === 'line') return 'Линия';
    if (obj.type === 'rect') return 'Рамка';
    if (obj.type === 'circle') return 'Отверстие Ø' + (+obj.r * 2).toFixed(1);
    if (obj.type === 'path') return 'Логотип';
    return obj.type;
  }

  function iconLetter(obj) {
    if (!obj) return '?';
    if (obj.type === 'text') return 'T';
    if (obj.type === 'line') return '—';
    if (obj.type === 'rect') return '▭';
    if (obj.type === 'circle') return '◯';
    if (obj.type === 'path') return '◆';
    return '?';
  }

  function deepEqual(a, b) {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return a === b; }
  }

  /* Перемещение объекта на dx,dy (учитывая тип). */
  function moveObject(obj, dx, dy) {
    if (!obj) return;
    if (obj.type === 'line') { obj.x1 += dx; obj.y1 += dy; obj.x2 += dx; obj.y2 += dy; }
    else { obj.x = (obj.x || 0) + dx; obj.y = (obj.y || 0) + dy; }
  }

  function objectAnchor(obj) {
    if (!obj) return { x: 0, y: 0 };
    if (obj.type === 'line') return { x: (obj.x1 + obj.x2) / 2, y: (obj.y1 + obj.y2) / 2 };
    if (obj.type === 'circle') return { x: obj.x, y: obj.y };
    if (obj.type === 'rect') return { x: obj.x + obj.w / 2, y: obj.y + obj.h / 2 };
    return { x: obj.x, y: obj.y };
  }

  /* ---------- пользовательские шаблоны (localStorage) ---------- */
  var LS_KEY = 'shildik.userTemplates.v1';

  function storageAvailable() {
    try { return typeof global.localStorage !== 'undefined' && !!global.localStorage; } catch (e) { return false; }
  }

  function userTemplates() {
    if (!storageAvailable()) return [];
    try {
      var raw = global.localStorage.getItem(LS_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter(function (t) { return t && t.doc && t.id; }) : [];
    } catch (e) { return []; }
  }

  function writeUserTemplates(list) {
    if (!storageAvailable()) throw new Error('Браузер не даёт сохранять шаблоны (localStorage недоступен)');
    try {
      global.localStorage.setItem(LS_KEY, JSON.stringify(list));
    } catch (e) {
      throw new Error('Не хватило места для шаблона. Удалите лишние свои шаблоны или уменьшите логотип.');
    }
  }

  function addUserTemplate(doc, name, desc) {
    var list = userTemplates();
    var item = {
      id: 'user-' + uid('t').replace(/[^a-z0-9]/gi, ''),
      name: name || doc.name || 'Мой шаблон',
      desc: desc || ((doc.plate.width + ' × ' + doc.plate.height + ' мм, объектов: ' + (doc.objects || []).length)),
      custom: true,
      created: Date.now(),
      doc: normalize(JSON.parse(JSON.stringify(doc)))
    };
    list.unshift(item);
    if (list.length > 40) list = list.slice(0, 40);
    writeUserTemplates(list);
    return item;
  }

  function removeUserTemplate(id) {
    var list = userTemplates().filter(function (t) { return t.id !== id; });
    writeUserTemplates(list);
    return list;
  }

  function clearUserTemplates() {
    if (storageAvailable()) { try { global.localStorage.removeItem(LS_KEY); } catch (e) { /* ignore */ } }
  }

  var API = {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    uid: uid, defaultDoc: defaultDoc, emptyDoc: emptyDoc, normalize: normalize,
    normalizeObject: normalizeObject, clone: clone, find: find, findIndex: findIndex,
    createObject: createObject, label: label, iconLetter: iconLetter, deepEqual: deepEqual,
    moveObject: moveObject, objectAnchor: objectAnchor, defaultFontId: defaultFontId,
    userTemplates: userTemplates, addUserTemplate: addUserTemplate,
    removeUserTemplate: removeUserTemplate, clearUserTemplates: clearUserTemplates
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else { global.NP = global.NP || {}; global.NP.model = API; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
