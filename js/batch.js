/* NP.batch — пакетная генерация документов по строкам таблицы (CSV) */
(function (global) {
  'use strict';

  var FORBIDDEN_CHARS = /[\\/:*?"<>|]/g;      // запрещены в именах файлов Windows
  var CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;
  var MAX_NAME_LENGTH = 120;                  // предел длины имени файла (без расширения)

  /* Ключи столбцов: trim + регистронезависимо. */
  function buildColumnIndex(columns) {
    if (!Array.isArray(columns)) throw new Error('Пакетная генерация: columns должен быть массивом');
    var index = Object.create(null);
    var names = [];
    for (var i = 0; i < columns.length; i++) {
      var name = String(columns[i] === null || columns[i] === undefined ? '' : columns[i]).trim();
      names.push(name || ('column' + (i + 1)));
      var key = name.toLowerCase();
      if (key && !Object.prototype.hasOwnProperty.call(index, key)) index[key] = i;
    }
    return { index: index, names: names };
  }

  /* Подставить {{имя}} в строку. Неизвестные плейсхолдеры остаются как есть. */
  function substitute(text, index, row) {
    return String(text).replace(/\{\{\s*([^{}]*?)\s*\}\}/g, function (match, rawKey) {
      var key = String(rawKey).trim().toLowerCase();
      if (!key) return match; // {{}} — не трогаем
      if (Object.prototype.hasOwnProperty.call(index, key)) {
        var value = row[index[key]];
        return value === null || value === undefined ? '' : String(value);
      }
      return match; // столбца нет — оставляем плейсхолдер видимым
    });
  }

  /* Рекурсивно заменить текст во всех объектах type:'text' (на случай вложенных групп). */
  function substituteTextObjects(node, index, row) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) substituteTextObjects(node[i], index, row);
      return;
    }
    if (node.type === 'text' && typeof node.text === 'string') {
      node.text = substitute(node.text, index, row);
    }
    for (var key in node) {
      if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
      var child = node[key];
      if (child && typeof child === 'object') substituteTextObjects(child, index, row);
    }
  }

  function collectValue(value) {
    return value === null || value === undefined ? '' : String(value);
  }

  function rowValues(row, names) {
    var values = {};
    for (var i = 0; i < names.length; i++) values[names[i]] = collectValue(row[i]);
    return values;
  }

  /* Очистка имени файла: убрать запрещённые символы и пробелы/точки по краям. */
  function sanitizeName(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(FORBIDDEN_CHARS, '')
      .replace(CONTROL_CHARS, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^ +/, '')
      .replace(/[. ]+$/, '');
  }

  /* Обрезать по символам (не по код-юнитам), не оставляя «хвостов» из точек/пробелов. */
  function truncateName(value, limit) {
    var chars = Array.from(String(value));
    if (chars.length <= limit) return value;
    return chars.slice(0, limit).join('').replace(/[. ]+$/, '');
  }

  function uniqueName(base, used) {
    var name = base;
    var counter = 2;
    while (used[name.toLowerCase()]) {
      var suffix = '_' + counter;
      var stem = truncateName(base, MAX_NAME_LENGTH - suffix.length);
      name = (stem || 'shildik') + suffix;
      counter++;
    }
    used[name.toLowerCase()] = true;
    return name;
  }

  function buildFileName(docCopy, template, index, row, filePrefix, used, rowNumber) {
    var base;
    if (template !== null) base = substitute(template, index, row);
    else base = typeof docCopy.name === 'string' ? docCopy.name : '';
    base = sanitizeName(base);
    if (!base) base = 'shildik_' + rowNumber;
    var full = sanitizeName(filePrefix + base);
    if (!full) full = 'shildik_' + rowNumber;
    return uniqueName(truncateName(full, MAX_NAME_LENGTH), used);
  }

  /* Пакетное размножение документа.
     doc     — документ по §1 контракта;
     columns — массив имён столбцов;
     rows    — массив массивов значений (одна строка = один шильдик);
     opts    = { nameTemplate: string, filePrefix: string }
     -> [{ doc, name, values }] */
  function expand(doc, columns, rows, opts) {
    opts = opts || {};
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      throw new Error('Пакетная генерация: документ должен быть объектом');
    }
    if (!Array.isArray(rows)) throw new Error('Пакетная генерация: rows должен быть массивом');

    var info = buildColumnIndex(columns || []);
    var template = null;
    if (opts.nameTemplate !== undefined && opts.nameTemplate !== null && String(opts.nameTemplate) !== '') {
      template = String(opts.nameTemplate);
    }
    var filePrefix = sanitizeName(opts.filePrefix === null || opts.filePrefix === undefined ? '' : opts.filePrefix);
    var used = Object.create(null);
    var result = [];

    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      if (!Array.isArray(row)) throw new Error('Пакетная генерация: строка ' + (r + 1) + ' должна быть массивом значений');

      var copy;
      try {
        copy = JSON.parse(JSON.stringify(doc));
      } catch (err) {
        throw new Error('Пакетная генерация: не удалось скопировать документ: ' + err.message);
      }

      substituteTextObjects(copy, info.index, row);
      if (typeof copy.name === 'string') copy.name = substitute(copy.name, info.index, row);

      result.push({
        doc: copy,
        name: buildFileName(copy, template, info.index, row, filePrefix, used, r + 1),
        values: rowValues(row, info.names)
      });
    }

    return result;
  }

  var API = { expand: expand };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else {
    global.NP = global.NP || {};
    global.NP.batch = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
