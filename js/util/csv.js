/* NP.csv — разбор и сериализация CSV для пакетной генерации (RFC4180-подобно) */
(function (global) {
  'use strict';

  var DELIMITERS = [',', ';', '\t'];

  function normalizeDelimiter(value) {
    if (typeof value !== 'string' || value.length !== 1) {
      throw new Error('CSV: разделитель должен быть одним символом (",", ";" или табуляция)');
    }
    return value;
  }

  /* Первая «значащая» строка (запись) с учётом кавычек: кавычки могут содержать переводы строк. */
  function firstSignificantRecord(text) {
    var recordStart = 0;
    var inQuotes = false;
    var i = 0;
    var n = text.length;
    while (i < n) {
      var ch = text.charAt(i);
      if (inQuotes) {
        if (ch === '"') {
          if (text.charAt(i + 1) === '"') i += 2;
          else { inQuotes = false; i++; }
        } else {
          i++;
        }
        continue;
      }
      if (ch === '"') { inQuotes = true; i++; continue; }
      if (ch === '\r' || ch === '\n') {
        var record = text.slice(recordStart, i);
        if (/\S/.test(record)) return record;
        if (ch === '\r' && text.charAt(i + 1) === '\n') { i += 2; } else { i++; }
        recordStart = i;
        continue;
      }
      i++;
    }
    return text.slice(recordStart);
  }

  function countOutsideQuotes(record, delimiter) {
    var inQuotes = false;
    var count = 0;
    for (var i = 0; i < record.length; i++) {
      var ch = record.charAt(i);
      if (inQuotes) {
        if (ch === '"') {
          if (record.charAt(i + 1) === '"') i++;
          else inQuotes = false;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        count++;
      }
    }
    return count;
  }

  function detectDelimiter(text) {
    var record = firstSignificantRecord(text);
    var best = ',';
    var bestCount = 0;
    for (var i = 0; i < DELIMITERS.length; i++) {
      var count = countOutsideQuotes(record, DELIMITERS[i]);
      if (count > bestCount) {
        bestCount = count;
        best = DELIMITERS[i];
      }
    }
    return best;
  }

  /* Разбить текст на записи (массив массивов строк). Пустые строки пропускаются. */
  function splitRecords(text, delimiter) {
    var records = [];
    var record = [];
    var field = '';
    var inQuotes = false;
    var i = 0;
    var n = text.length;

    while (i < n) {
      var ch = text.charAt(i);
      if (inQuotes) {
        if (ch === '"') {
          if (text.charAt(i + 1) === '"') { field += '"'; i += 2; continue; }
          inQuotes = false;
          i++;
          continue;
        }
        field += ch;
        i++;
        continue;
      }
      if (ch === '"' && field === '') {
        inQuotes = true;
        i++;
        continue;
      }
      if (ch === delimiter) {
        record.push(field);
        field = '';
        i++;
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        record.push(field);
        field = '';
        if (record.length === 1 && record[0] === '') record = [];
        else records.push(record);
        record = [];
        if (ch === '\r' && text.charAt(i + 1) === '\n') i += 2;
        else i++;
        continue;
      }
      field += ch;
      i++;
    }

    /* последняя запись без перевода строки в конце */
    if (field !== '' || record.length > 0) {
      record.push(field);
      if (!(record.length === 1 && record[0] === '')) records.push(record);
    }
    return records;
  }

  function padRow(row, length) {
    var out = row.slice(0, length);
    while (out.length < length) out.push('');
    return out;
  }

  /* Разобрать CSV. opts = { delimiter: 'auto'|','|';'|'\t', header: true } */
  function parse(text, opts) {
    opts = opts || {};
    if (typeof text !== 'string') throw new Error('CSV: ожидается строка');
    if (text.charAt(0) === '\uFEFF') text = text.slice(1); // BOM

    var delimiter;
    if (opts.delimiter === undefined || opts.delimiter === null || opts.delimiter === 'auto') {
      delimiter = detectDelimiter(text);
    } else {
      delimiter = normalizeDelimiter(opts.delimiter);
    }

    var withHeader = opts.header !== false;
    var records = splitRecords(text, delimiter);
    var columns = [];
    var rows = [];

    if (!withHeader) {
      return { columns: columns, rows: records, delimiter: delimiter };
    }

    if (records.length > 0) {
      columns = records[0].map(function (name) { return String(name).trim(); });
      for (var r = 1; r < records.length; r++) rows.push(padRow(records[r], columns.length));
    }
    return { columns: columns, rows: rows, delimiter: delimiter };
  }

  /* Заключить ячейку в кавычки, если это требуется. */
  function quoteCell(value, delimiter) {
    var s = value === null || value === undefined ? '' : String(value);
    if (s.indexOf('"') >= 0 || s.indexOf(delimiter) >= 0 ||
        s.indexOf('\r') >= 0 || s.indexOf('\n') >= 0) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  /* Сериализовать таблицу. opts = { delimiter: ',', header: true, newline: '\r\n' } */
  function serialize(columns, rows, opts) {
    opts = opts || {};
    var delimiter = opts.delimiter === undefined || opts.delimiter === null || opts.delimiter === 'auto'
      ? ',' : normalizeDelimiter(opts.delimiter);
    var withHeader = opts.header !== false;
    var newline = typeof opts.newline === 'string' && opts.newline ? opts.newline : '\r\n';

    if (!Array.isArray(rows)) throw new Error('CSV: rows должен быть массивом строк');
    var lines = [];

    if (withHeader) {
      var cols = Array.isArray(columns) ? columns : [];
      if (cols.length > 0) {
        lines.push(cols.map(function (c) { return quoteCell(c, delimiter); }).join(delimiter));
      }
    }

    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      if (!Array.isArray(row)) throw new Error('CSV: строка ' + (r + 1) + ' должна быть массивом');
      lines.push(row.map(function (cell) { return quoteCell(cell, delimiter); }).join(delimiter));
    }

    return lines.length ? lines.join(newline) + newline : '';
  }

  var API = { parse: parse, serialize: serialize };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else {
    global.NP = global.NP || {};
    global.NP.csv = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
