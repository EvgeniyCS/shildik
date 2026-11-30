/* NP.ui.app — контроллер приложения: состояние, undo/redo, объекты, файлы, экспорт, пакетный режим. */
(function (global) {
  'use strict';

  var NP = global.NP = global.NP || {};
  NP.ui = NP.ui || {};

  var docEl = null;

  var state = {
    doc: null,
    resolved: null,
    selectionId: null,
    undo: [],
    redo: [],
    savedSnapshot: '',
    lastUndoTime: 0,
    fileName: null,
    dirty: false,
    drag: null,
    resize: null,
    preview: null,
    el: {},
    focusTextRequest: false,
    batch: { columns: [], rows: [], delimiter: ',' }
  };

  /* ------------------------------------------------------------ утилиты */

  function $(id) { return global.document.getElementById(id); }
  function snap() { return JSON.stringify(state.doc); }
  function toast(msg, kind) { if (NP.ui.toast) NP.ui.toast(msg, kind); }
  function esc(s) { return NP.ui.escapeHtml ? NP.ui.escapeHtml(s) : String(s == null ? '' : s); }
  function fmt(v, d) {
    var n = +v; if (!isFinite(n)) return '';
    var s = n.toFixed(d == null ? 2 : d);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
  }
  function ttl(name) {
    if (global.NP_FONTS_LABEL) return global.NP_FONTS_LABEL[name] || name;
    return name;
  }

  function getSelectedObject() {
    if (!state.selectionId || !state.doc) return null;
    return NP.model.find(state.doc, state.selectionId);
  }

  /* ------------------------------------------------------------ undo/redo */

  function commit(label, coalesce) {
    var after = snap();
    if (after === state.savedSnapshot) return;
    var now = Date.now();
    if (coalesce && state.undo.length) {
      var top = state.undo[state.undo.length - 1];
      if (top.label === label && (now - state.lastUndoTime) < 900) {
        top.after = after;
        state.savedSnapshot = after;
        state.lastUndoTime = now;
        markDirty();
        updateUndoButtons();
        return;
      }
    }
    state.undo.push({ label: label || 'Изменение', before: state.savedSnapshot, after: after, time: now });
    if (state.undo.length > 120) state.undo.shift();
    state.redo.length = 0;
    state.savedSnapshot = after;
    state.lastUndoTime = now;
    markDirty();
    updateUndoButtons();
  }

  function undo() {
    if (!state.undo.length) { toast('Нечего отменять', 'info'); return; }
    var entry = state.undo.pop();
    state.doc = NP.model.normalize(JSON.parse(entry.before));
    state.savedSnapshot = entry.before;
    state.redo.push(entry);
    state.selectionId = null;
    refresh({ forceProps: true });
    updateUndoButtons();
    toast('Отменено: ' + entry.label, 'info', 1600);
  }

  function redo() {
    if (!state.redo.length) { toast('Нечего возвращать', 'info'); return; }
    var entry = state.redo.pop();
    state.doc = NP.model.normalize(JSON.parse(entry.after));
    state.savedSnapshot = entry.after;
    state.undo.push(entry);
    state.selectionId = null;
    refresh({ forceProps: true });
    updateUndoButtons();
    toast('Возвращено: ' + entry.label, 'info', 1600);
  }

  function markDirty() {
    state.dirty = true;
    updateDocTitle();
  }

  function updateUndoButtons() {
    if (state.el.btnUndo) state.el.btnUndo.disabled = !state.undo.length;
    if (state.el.btnRedo) state.el.btnRedo.disabled = !state.redo.length;
  }

  /* ------------------------------------------------------------ рендер */

  function refresh(opts) {
    opts = opts || {};
    try {
      state.resolved = NP.resolve.build(state.doc);
    } catch (e) {
      state.resolved = {
        plate: NP.resolve.plateOf(state.doc), platePoints: [], objects: [], byId: {},
        warnings: ['Ошибка построения: ' + e.message], stats: { objects: 0, cut: 0, engrave: 0 }
      };
      if (!state._errShown) { state._errShown = true; toast('Ошибка построения геометрии: ' + e.message, 'error', 6000); }
    }
    if (state.selectionId && !state.resolved.byId[state.selectionId]) state.selectionId = null;
    var p = state.preview;
    if (p) {
      p.setModel({
        doc: state.doc, resolved: state.resolved,
        selection: state.selectionId, showGrid: state.doc.settings.showGrid !== false
      });
      p.render();
    }
    if (NP.ui.objects && NP.ui.objects.renderList) NP.ui.objects.renderList(app);
    if (NP.ui.props) NP.ui.props.render(app, opts.forceProps);
    syncPlateInputs();
    updateStatus();
    updateDocTitle();
  }

  function updateStatus(cursor) {
    var el = state.el;
    if (cursor && el.statusCursor) {
      el.statusCursor.textContent = 'X ' + cursor.x.toFixed(1) + '   Y ' + cursor.y.toFixed(1) + ' мм';
    }
    var plate = state.doc.plate;
    if (el.statusPlate) {
      el.statusPlate.textContent = 'Плита ' + fmt(plate.width, 1) + ' × ' + fmt(plate.height, 1) + ' мм' +
        (plate.radius > 0 ? ' · R' + fmt(plate.radius, 1) : '');
    }
    if (el.statusCount && state.resolved) {
      var st = state.resolved.stats;
      el.statusCount.textContent = 'Рез: ' + (st.cut + 1) + ' · Гравировка: ' + st.engrave;
    }
    if (el.statusHint) {
      var warn = collectWarnings();
      if (warn.length) {
        el.statusHint.textContent = '⚠ ' + warn[0] + (warn.length > 1 ? ' (+' + (warn.length - 1) + ')' : '');
        el.statusHint.classList.add('is-warn');
      } else {
        el.statusHint.textContent = 'Готово';
        el.statusHint.classList.remove('is-warn');
      }
    }
  }

  function collectWarnings() {
    var list = [];
    if (state.resolved) {
      var outside = 0;
      for (var i = 0; i < state.resolved.objects.length; i++) {
        var o = state.resolved.objects[i];
        if (o.visible && o.outside) outside++;
      }
      if (outside) list.push(outside + ' объект(ов) выходят за плиту');
      if (state.resolved.warnings && state.resolved.warnings.length) {
        for (var k = 0; k < Math.min(2, state.resolved.warnings.length); k++) {
          if (list.indexOf(state.resolved.warnings[k]) < 0) list.push(state.resolved.warnings[k]);
        }
      }
    }
    if (state.doc.plate.radius > Math.min(state.doc.plate.width, state.doc.plate.height) / 2) {
      list.push('Скругление больше половины стороны');
    }
    return list;
  }

  function updateDocTitle() {
    if (!docEl) return;
    var name = state.doc ? state.doc.name || 'Без названия' : '';
    docEl.textContent = name + (state.dirty ? ' •' : '');
    docEl.title = 'Проект: ' + name + (state.dirty ? ' (есть несохранённые изменения)' : '') + '. Нажмите, чтобы переименовать';
  }

  /* ------------------------------------------------------------ выделение */

  function selectObject(id) {
    if (state.selectionId === id) return;
    state.selectionId = id || null;
    refresh();
  }

  function focusTextEditor() {
    var obj = getSelectedObject();
    if (!obj || obj.type !== 'text') return;
    state.focusTextRequest = true;
    NP.ui.props.render(app, true);
    state.focusTextRequest = false;
  }

  /* ------------------------------------------------------------ объекты */

  function addObject(type, at) {
    var obj = NP.model.createObject(state.doc, type, at || null);
    state.doc.objects.push(obj);
    state.selectionId = obj.id;
    /* центрируем вставленный объект по плите */
    try {
      var res = NP.resolve.build(state.doc);
      var geo = res.byId[obj.id];
      if (geo && geo.bbox && geo.bbox.width > 0 && !at) {
        var dx = state.doc.plate.width / 2 - geo.bbox.cx;
        var dy = state.doc.plate.height / 2 - geo.bbox.cy;
        if (type === 'text') { obj.x += dx; obj.y += dy; }
        else if (type === 'rect') { obj.x += dx; obj.y += dy; }
        else if (type === 'circle') { obj.x += dx; obj.y += dy; }
        else if (type === 'line') { obj.x1 += dx; obj.y1 += dy; obj.x2 += dx; obj.y2 += dy; }
      }
    } catch (e) { /* не критично */ }
    refresh({ forceProps: true });
    commit('Добавить: ' + typeLabel(type));
    if (type === 'text') {
      state.focusTextRequest = true;
      NP.ui.props.render(app, true);
      state.focusTextRequest = false;
    }
    toast('Добавлено: ' + typeLabel(type), 'ok', 1400);
  }

  function typeLabel(t) {
    return t === 'text' ? 'текст' : t === 'rect' ? 'рамку' : t === 'circle' ? 'отверстие'
      : t === 'line' ? 'линию' : t === 'path' ? 'логотип' : t;
  }

  function deleteSelected() {
    var obj = getSelectedObject();
    if (!obj) { toast('Ничего не выбрано', 'info'); return; }
    var idx = NP.model.findIndex(state.doc, obj.id);
    state.doc.objects.splice(idx, 1);
    state.selectionId = null;
    refresh({ forceProps: true });
    commit('Удалить объект');
    toast('Удалено', 'ok', 1400);
  }

  function duplicateSelected() {
    var obj = getSelectedObject();
    if (!obj) { toast('Ничего не выбрано', 'info'); return; }
    var copy = NP.model.normalizeObject(JSON.parse(JSON.stringify(obj)), state.doc);
    copy.id = NP.model.uid(copy.type[0]);
    NP.model.moveObject(copy, 2, 2);
    state.doc.objects.push(copy);
    state.selectionId = copy.id;
    refresh({ forceProps: true });
    commit('Дублировать объект');
  }

  function moveOrder(dir) {
    var obj = getSelectedObject();
    if (!obj) return;
    var i = NP.model.findIndex(state.doc, obj.id);
    var j = i + (dir > 0 ? 1 : -1);
    if (j < 0 || j >= state.doc.objects.length) return;
    state.doc.objects[i] = state.doc.objects[j];
    state.doc.objects[j] = obj;
    refresh();
    commit(dir > 0 ? 'Поднять объект' : 'Опустить объект');
  }

  function updateObject(id, patch, opts) {
    opts = opts || {};
    var obj = NP.model.find(state.doc, id);
    if (!obj) return;
    var keys = Object.keys(patch);
    for (var i = 0; i < keys.length; i++) obj[keys[i]] = patch[keys[i]];
    /* нормализация отдельных полей */
    if (patch.width !== undefined) {
      obj.width = (patch.width === null || patch.width === '' || !(+patch.width > 0)) ? null : +patch.width;
    }
    if (patch.keepAspect !== undefined) {
      if (obj.type === 'path' && obj.keepAspect) obj.h = obj.w * (obj.srcH / obj.srcW);
    }
    if (patch.h !== undefined && obj.type === 'path' && obj.keepAspect) {
      obj.w = Math.max(0.1, (+patch.h) * (obj.srcW / obj.srcH));
      obj.h = obj.w * (obj.srcH / obj.srcW);
    }
    if (obj.type === 'text' && patch.size !== undefined) obj.size = Math.max(0.2, obj.size);
    if (obj.type === 'circle' && patch.r !== undefined) obj.r = Math.max(0.1, obj.r);
    if (obj.type === 'rect' && patch.radius !== undefined) obj.radius = Math.max(0, obj.radius);
    if (patch.thickness !== undefined) obj.thickness = Math.max(0, +patch.thickness || 0);
    if (patch.fillMode !== undefined) obj.fillMode = patch.fillMode === 'fill' ? 'fill' : 'line';
    if (obj.type === 'text' && patch.font === '__load') return;
    refresh();
    commit(opts.label || 'Изменение свойств', !!opts.coalesce);
  }

  /* ------------------------------------------------------------ линия: ориентация, длина, концы */

  function lineInfo(obj) {
    var dx = (obj.x2 || 0) - (obj.x1 || 0), dy = (obj.y2 || 0) - (obj.y1 || 0);
    return { dx: dx, dy: dy, len: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) * 180 / Math.PI };
  }

  function roundTo(v, step) { return step > 0 ? Math.round(v / step) * step : v; }

  /* Сделать линию строго горизонтальной/вертикальной: центр и длина сохраняются. */
  function makeLineAxis(id, axis) {
    var obj = NP.model.find(state.doc, id);
    if (!obj || obj.type !== 'line') return;
    var info = lineInfo(obj);
    var len = info.len > 0.05 ? info.len : 10;
    var step = +state.doc.settings.snapStep || 0.5;
    var cx = roundTo((obj.x1 + obj.x2) / 2, step), cy = roundTo((obj.y1 + obj.y2) / 2, step);
    if (axis === 'v') {
      obj.x1 = obj.x2 = cx;
      obj.y1 = roundTo(cy - len / 2, step);
      obj.y2 = roundTo(cy + len / 2, step);
    } else {
      obj.y1 = obj.y2 = cy;
      obj.x1 = roundTo(cx - len / 2, step);
      obj.x2 = roundTo(cx + len / 2, step);
    }
    refresh({ forceProps: true });
    commit('Ориентация линии');
    toast(axis === 'v' ? 'Линия вертикальная' : 'Линия горизонтальная', 'ok', 1400);
  }

  /* Задать длину, сохраняя направление (x1,y1 — на месте). */
  function setLineLength(id, len, opts) {
    var obj = NP.model.find(state.doc, id);
    if (!obj || obj.type !== 'line') return;
    len = +len;
    if (!isFinite(len) || len < 0.1) { refresh({ forceProps: true }); return; }
    var info = lineInfo(obj);
    var ang = info.len > 1e-6 ? info.angle * Math.PI / 180 : 0;
    obj.x2 = obj.x1 + Math.cos(ang) * len;
    obj.y2 = obj.y1 + Math.sin(ang) * len;
    refresh();
    commit((opts && opts.label) || 'Длина линии', true);
  }

  /* Задать угол (градусы; 0 — вправо, 90 — вниз), сохраняя длину и начало. */
  function setLineAngle(id, deg) {
    var obj = NP.model.find(state.doc, id);
    if (!obj || obj.type !== 'line') return;
    deg = +deg;
    if (!isFinite(deg)) { refresh({ forceProps: true }); return; }
    var info = lineInfo(obj);
    var len = info.len > 1e-6 ? info.len : 10;
    var rad = deg * Math.PI / 180;
    obj.x2 = obj.x1 + Math.cos(rad) * len;
    obj.y2 = obj.y1 + Math.sin(rad) * len;
    refresh();
    commit('Угол линии', true);
  }

  /* Границы линии по «проекции»: подтягиваем конец к осям под 0/90° при Shift. */
  function onLineEnd(id, end, pt, shift) {
    var obj = NP.model.find(state.doc, id);
    if (!obj || obj.type !== 'line' || obj.locked) return;
    var nx = pt.x, ny = pt.y;
    if (shift) {
      var ax = end === 0 ? +obj.x2 : +obj.x1;
      var ay = end === 0 ? +obj.y2 : +obj.y1;
      var ang = Math.atan2(ny - ay, nx - ax);
      var snapAng = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
      var len = Math.max(0.1, Math.hypot(nx - ax, ny - ay));
      nx = ax + Math.cos(snapAng) * len;
      ny = ay + Math.sin(snapAng) * len;
    } else if (state.doc.settings.snap !== false) {
      var step = +state.doc.settings.snapStep || 0.5;
      nx = roundTo(nx, step);
      ny = roundTo(ny, step);
    }
    if (end === 0) { obj.x1 = nx; obj.y1 = ny; } else { obj.x2 = nx; obj.y2 = ny; }
    refresh();
  }

  function onLineEndEnd(id) {
    var obj = NP.model.find(state.doc, id);
    if (obj && obj.type === 'line') {
      /* вырожденную линию не оставляем */
      if (Math.hypot(obj.x2 - obj.x1, obj.y2 - obj.y1) < 0.1) {
        obj.x2 = obj.x1 + 5;
        obj.y2 = obj.y1;
      }
    }
    refresh({ forceProps: true });
    commit('Длина линии');
  }

  /* ------------------------------------------------------------ Drag / Resize из preview */

  function setupPreviewHandlers() {
    return {
      hitTest: function (pt, tol) { return NP.resolve.hitTest(state.doc, state.resolved, pt, tol); },
      onDragStart: function (id, pt) {
        var obj = NP.model.find(state.doc, id);
        if (!obj || obj.locked) { state.drag = null; return; }
        selectObject(id);
        state.drag = { id: id, obj0: JSON.parse(JSON.stringify(obj)), anchor: NP.model.objectAnchor(obj) };
      },
      onDragMove: function (id, dx, dy, shift, ctrl) {
        var d = state.drag;
        if (!d || d.id !== id) return;
        var obj = NP.model.find(state.doc, id);
        if (!obj) return;
        var step = shift ? 5 : (ctrl ? 0.1 : (state.doc.settings.snap !== false ? +state.doc.settings.snapStep || 0.5 : 0));
        var ax = d.anchor.x + dx, ay = d.anchor.y + dy;
        if (step > 0) {
          ax = Math.round(ax / step) * step;
          ay = Math.round(ay / step) * step;
        }
        restoreObject(obj, d.obj0);
        NP.model.moveObject(obj, ax - d.anchor.x, ay - d.anchor.y);
        refresh();
      },
      onDragEnd: function (id) {
        state.drag = null;
        commit('Перемещение');
      },
      onResize: function (id, bbox, shift) {
        var obj = NP.model.find(state.doc, id);
        if (!obj) return;
        if (!state.resize) {
          var geo = state.resolved.byId[id];
          state.resize = { id: id, obj0: JSON.parse(JSON.stringify(obj)), bbox0: geo && geo.bbox ? Object.assign({}, geo.bbox) : null };
        }
        var o0 = state.resize.obj0, b0 = state.resize.bbox0 || { width: 1, height: 1 };
        var w = Math.max(0.2, bbox.maxX - bbox.minX);
        var h = Math.max(0.2, bbox.maxY - bbox.minY);
        if (obj.type === 'rect') {
          obj.x = bbox.minX; obj.y = bbox.minY; obj.w = w; obj.h = h;
          if (shift && b0.width > 0) { obj.h = obj.w * (b0.height / b0.width); }
        } else if (obj.type === 'circle') {
          obj.x = (bbox.minX + bbox.maxX) / 2; obj.y = (bbox.minY + bbox.maxY) / 2;
          obj.r = Math.max(0.1, Math.max(w, h) / 2);
        } else if (obj.type === 'path') {
          obj.x = bbox.minX; obj.y = bbox.minY;
          obj.w = Math.max(0.1, w);
          if (obj.keepAspect) obj.h = obj.w * (o0.srcH / o0.srcW);
          else obj.h = Math.max(0.1, h);
        } else if (obj.type === 'text') {
          var scale = b0.width > 0 ? w / b0.width : 1;
          scale = Math.max(0.15, Math.min(scale, 12));
          obj.size = Math.max(0.2, o0.size * scale);
          if (o0.width != null) obj.width = Math.max(0.5, o0.width * scale);
          obj.x = bbox.minX; obj.y = bbox.minY;
        }
        refresh();
      },
      onResizeEnd: function () {
        state.resize = null;
        commit('Размер');
      },
      onLineEnd: function (id, end, pt, shift) { onLineEnd(id, end, pt, shift); },
      onLineEndEnd: function (id) { onLineEndEnd(id); },
      onClickObject: function (id) { selectObject(id); },
      onClickEmpty: function () { selectObject(null); },
      onDoubleClick: function (id) { selectObject(id); focusTextEditor(); },
      onCursor: function (pt) { updateStatus(pt); },
      onViewChange: function (v) {
        if (state.el.zoomLabel) state.el.zoomLabel.textContent = v.zoomPercent + '%';
      }
    };
  }

  function restoreObject(target, srcObj) {
    var keys = Object.keys(target);
    for (var i = 0; i < keys.length; i++) {
      if (srcObj[keys[i]] === undefined) delete target[keys[i]];
    }
    var sk = Object.keys(srcObj);
    for (var j = 0; j < sk.length; j++) target[sk[j]] = srcObj[sk[j]];
  }

  /* ------------------------------------------------------------ файлы проекта */

  function newProject() {
    NP.ui.confirm('Новый проект', 'Текущий шильдик будет очищен. Несохранённые изменения пропадут.', 'Создать')
      .then(function (ok) {
        if (!ok) return;
        var doc = NP.model.emptyDoc();
        doc.objects.push(NP.model.createObject(doc, 'text', { x: 6, y: 8 }));
        doc.objects[0].text = 'Наименование изделия';
        state.doc = NP.model.normalize(doc);
        state.selectionId = null;
        state.undo = []; state.redo = [];
        state.savedSnapshot = snap();
        state.fileName = null;
        refresh({ forceProps: true });
        state.preview.fit();
        updateUndoButtons();
        toast('Новый проект создан', 'ok');
      });
  }

  function openProject() {
    var inp = $('file-open');
    if (!inp) return;
    inp.value = '';
    inp.click();
  }

  function handleProjectFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var raw = String(reader.result || '');
        var data = JSON.parse(raw);
        var doc = NP.model.normalize(data);
        state.doc = doc;
        state.fileName = file.name;
        state.selectionId = null;
        state.undo = []; state.redo = [];
        state.savedSnapshot = snap();
        state.dirty = false;
        NP.text.clearCache();
        refresh({ forceProps: true });
        state.preview.fit();
        updateUndoButtons();
        toast('Открыт проект: ' + file.name, 'ok');
      } catch (e) {
        toast('Не удалось открыть файл: ' + (e && e.message ? e.message : e), 'error', 6000);
      }
    };
    reader.onerror = function () { toast('Не удалось прочитать файл', 'error'); };
    reader.readAsText(file, 'utf-8');
  }

  function saveProject(asNew) {
    var data = JSON.stringify(state.doc, null, 2);
    var name = NP.export.safeFileName(state.doc.name || 'shildik', 'json');
    if (state.fileName && !asNew) name = state.fileName;
    NP.export.saveText(name, data, 'application/json;charset=utf-8',
      [{ description: 'Проект «Шильдик»', accept: { 'application/json': ['.json'] } }])
      .then(function (res) {
        if (res.ok) {
          state.fileName = res.name || name;
          state.dirty = false;
          markDirty();
          state.dirty = false;
          updateUndoButtons();
          toast('Проект сохранён: ' + state.fileName, 'ok');
        } else if (!res.aborted) {
          toast('Не удалось сохранить: ' + (res.error || 'неизвестная ошибка'), 'error', 5000);
        }
      });
  }

  function renameDoc() {
    NP.ui.promptText('Название проекта', 'Название', state.doc.name || '')
      .then(function (v) {
        if (v == null || !v.trim()) return;
        state.doc.name = v.trim();
        refresh();
        commit('Переименование');
      });
  }

  /* ------------------------------------------------------------ экспорт */

  function exportDXFDialog() {
    var s = state.doc.settings;
    var body = '<div class="field"><label class="field-label" for="exp-name">Имя файла</label>' +
      '<input class="input" id="exp-name" type="text" value="' + esc(state.doc.name || 'shildik') + '"></div>' +
      '<div class="field"><label class="field-label" for="exp-ver">Версия DXF</label>' +
      '<select class="select" id="exp-ver">' +
      '<option value="R2000"' + (s.dxfVersion !== 'R12' ? ' selected' : '') + '>R2000 — современный (AutoCAD, CorelDRAW, LightBurn)</option>' +
      '<option value="R12"' + (s.dxfVersion === 'R12' ? ' selected' : '') + '>R12 — для старых лазерных программ</option>' +
      '</select></div>' +
      '<div class="check-row">' +
      '<label class="check"><input type="checkbox" id="exp-cut" checked><span>Слой реза (синий, CUT)</span></label>' +
      '<label class="check"><input type="checkbox" id="exp-engrave" checked><span>Слой гравировки (красный, ENGRAVE)</span></label>' +
      '</div>' +
      '<div class="field"><label class="field-label" for="exp-fill">Заполнение гравировки</label>' +
      '<select class="select" id="exp-fill">' +
      '<option value="contour"' + (s.engraveFill === 'hatch' ? '' : ' selected') + '>Контуры (лазерная программа заливает сама)</option>' +
      '<option value="hatch"' + (s.engraveFill === 'hatch' ? ' selected' : '') + '>Штриховка — сплошные буквы в файле</option>' +
      '</select></div>' +
      '<p class="hint">Координаты в мм, начало — левый нижний угол плиты. Цвет линии: 5 — синий рез, 1 — красная гравировка.</p>';
    var m = NP.ui.modal({
      title: 'Экспорт DXF',
      body: body,
      buttons: [
        { label: 'Отмена' },
        {
          label: 'Экспорт DXF', primary: true, onClick: function () {
            var name = (m.body.querySelector('#exp-name').value || 'shildik').trim();
            var version = m.body.querySelector('#exp-ver').value;
            var cut = m.body.querySelector('#exp-cut').checked;
            var engrave = m.body.querySelector('#exp-engrave').checked;
            var fillMode = m.body.querySelector('#exp-fill').value;
            if (!cut && !engrave) { toast('Выберите хотя бы один слой', 'warn'); return false; }
            try {
              state.doc.settings.engraveFill = fillMode;
              state.doc.settings.dxfVersion = version;
              refresh();
              var res = NP.resolve.build(state.doc);
              var text = NP.export.toDXF(state.doc, res, { version: version, includeCut: cut, includeEngrave: engrave });
              var fname = NP.export.safeFileName(name, 'dxf');
              NP.export.saveText(fname, text, 'application/dxf;charset=utf-8',
                [{ description: 'DXF для лазера', accept: { 'application/dxf': ['.dxf'], 'image/vnd.dxf': ['.dxf'] } }])
                .then(function (r) {
                  if (r.ok) toast('DXF сохранён: ' + (r.name || fname), 'ok', 5000);
                  else if (!r.aborted) toast('Не удалось сохранить DXF: ' + (r.error || ''), 'error', 5000);
                });
            } catch (e) {
              toast('Ошибка экспорта: ' + (e && e.message ? e.message : e), 'error', 6000);
              return false;
            }
            return true;
          }
        }
      ]
    });
  }

  function exportSVG() {
    try {
      var text = NP.export.toSVG(state.doc, state.resolved, { plateOutline: true });
      var fname = NP.export.safeFileName(state.doc.name || 'shildik', 'svg');
      NP.export.saveText(fname, text, 'image/svg+xml;charset=utf-8',
        [{ description: 'SVG', accept: { 'image/svg+xml': ['.svg'] } }]).then(function (res) {
          if (res.ok) toast('SVG сохранён: ' + (res.name || fname), 'ok');
          else if (!res.aborted) toast('Не удалось сохранить SVG', 'error');
        });
    } catch (e) {
      toast('Ошибка экспорта SVG: ' + e.message, 'error', 5000);
    }
  }

  function exportPNG() {
    try {
      var r = NP.export.renderToCanvas(state.doc, state.resolved, { pxPerMM: 12, background: true, padding: 1 });
      var blob = NP.export.canvasToBlobSync(r);
      if (!blob) { toast('Не удалось создать PNG', 'error'); return; }
      var fname = NP.export.safeFileName(state.doc.name || 'shildik', 'png');
      NP.export.saveBlob(fname, blob, [{ description: 'PNG', accept: { 'image/png': ['.png'] } }]).then(function (res) {
        if (res.ok) toast('PNG сохранён: ' + (res.name || fname), 'ok');
        else if (!res.aborted) toast('Не удалось сохранить PNG', 'error');
      });
    } catch (e) {
      toast('Ошибка экспорта PNG: ' + e.message, 'error', 5000);
    }
  }

  /* ------------------------------------------------------------ пакетный режим */

  function batchDialog() {
    var sample = 'Обозначение;Наименование;Зав.№;Дата\n' +
      'ТБМ0724.0.0;ШПМ РНУ;AZ420015;23.02.2026\n' +
      'ТБМ0725.0.0;ВРУ;AZ420016;23.02.2026';
    var body =
      '<p class="hint">Первая строка — заголовки колонок. В текстах шильдика используйте подстановки ' +
      'вида <span class="kbd">{{Зав.№}}</span>, <span class="kbd">{{Наименование}}</span> — они заменятся значениями из строки.</p>' +
      '<div class="field"><label class="field-label" for="batch-csv">Данные (CSV, разделитель «;» или «,»)</label>' +
      '<textarea class="textarea" id="batch-csv" rows="8" spellcheck="false">' + esc(sample) + '</textarea></div>' +
      '<div class="row-actions"><button class="btn btn-sm" id="batch-load">Загрузить CSV-файл…</button>' +
      '<button class="btn btn-sm" id="batch-parse">Разобрать</button>' +
      '<span class="count" id="batch-info"></span></div>' +
      '<div class="field"><label class="field-label" for="batch-name">Шаблон имени файла</label>' +
      '<input class="input" id="batch-name" type="text" value="{{Обозначение}} — {{Наименование}}"></div>' +
      '<div id="batch-preview" class="batch-preview"></div>';
    var m = NP.ui.modal({
      title: 'Пакетная генерация DXF',
      wide: true,
      body: body,
      buttons: [
        { label: 'Отмена' },
        {
          label: 'Экспорт ZIP', primary: true, onClick: function () {
            doBatchExport(m);
            return false;
          }
        }
      ]
    });
    var ta = m.body.querySelector('#batch-csv');
    var info = m.body.querySelector('#batch-info');
    var preview = m.body.querySelector('#batch-preview');
    var parsed = null;

    function parseNow() {
      try {
        parsed = NP.csv.parse(ta.value, { delimiter: 'auto', header: true });
        if (!parsed.columns.length) throw new Error('нет колонок');
        info.textContent = 'Колонок: ' + parsed.columns.length + ', строк: ' + parsed.rows.length;
        state.batch = parsed;
        var html = '<table class="table"><thead><tr>';
        for (var c = 0; c < parsed.columns.length; c++) html += '<th>' + esc(parsed.columns[c]) + '</th>';
        html += '</tr></thead><tbody>';
        for (var r = 0; r < Math.min(5, parsed.rows.length); r++) {
          html += '<tr>';
          for (var c2 = 0; c2 < parsed.columns.length; c2++) html += '<td>' + esc(parsed.rows[r][c2] || '') + '</td>';
          html += '</tr>';
        }
        html += '</tbody></table>';
        if (parsed.rows.length > 5) html += '<p class="hint">…и ещё ' + (parsed.rows.length - 5) + ' строк</p>';
        preview.innerHTML = html;
      } catch (e) {
        info.textContent = 'Ошибка разбора: ' + e.message;
        preview.innerHTML = '';
        parsed = null;
      }
    }
    m.body.querySelector('#batch-parse').addEventListener('click', parseNow);
    ta.addEventListener('input', function () { clearTimeout(m._t); m._t = setTimeout(parseNow, 400); });
    var loadBtn = m.body.querySelector('#batch-load');
    loadBtn.addEventListener('click', function () {
      var inp = global.document.createElement('input');
      inp.type = 'file'; inp.accept = '.csv,.txt';
      inp.onchange = function () {
        var f = inp.files && inp.files[0];
        if (!f) return;
        var fr = new FileReader();
        fr.onload = function () { ta.value = String(fr.result || ''); parseNow(); };
        fr.readAsText(f, 'utf-8');
      };
      inp.click();
    });
    parseNow();
    m._parseNow = parseNow;
  }

  function doBatchExport(m) {
    var parseNow = m._parseNow;
    parseNow();
    var parsed = state.batch;
    if (!parsed || !parsed.rows.length) { toast('Нет данных для генерации', 'warn'); return; }
    var nameTpl = (m.body.querySelector('#batch-name').value || '').trim();
    var items;
    try {
      items = NP.batch.expand(state.doc, parsed.columns, parsed.rows, { nameTemplate: nameTpl || null });
    } catch (e) {
      toast('Ошибка подстановки: ' + e.message, 'error', 6000);
      return;
    }
    var resolvedList = [];
    try {
      for (var i = 0; i < items.length; i++) {
        resolvedList.push({ doc: items[i].doc, resolved: NP.resolve.build(items[i].doc), name: items[i].name });
      }
    } catch (e) {
      toast('Ошибка построения: ' + e.message, 'error', 6000);
      return;
    }
    try {
      var bytes = NP.export.buildBatchZip(state.doc, resolvedList, { version: state.doc.settings.dxfVersion });
      var base = NP.export.safeFileName(state.doc.name || 'shildik', '');
      var fname = base + '_пакет_' + items.length + '.zip';
      NP.export.saveBytes(fname, bytes, 'application/zip',
        [{ description: 'ZIP', accept: { 'application/zip': ['.zip'] } }]).then(function (res) {
          if (res.ok) toast('Готово: ' + items.length + ' DXF в архиве ' + (res.name || fname), 'ok', 6000);
          else if (!res.aborted) toast('Не удалось сохранить архив', 'error', 5000);
        });
      if (m.close) m.close();
    } catch (e) {
      toast('Ошибка ZIP: ' + e.message, 'error', 6000);
    }
  }

  /* ------------------------------------------------------------ шаблоны */

  function allTemplates() {
    var list = (global.NP_TEMPLATES || []).slice();
    try {
      var own = (NP.model.userTemplates && NP.model.userTemplates()) || [];
      for (var i = 0; i < own.length; i++) list.push(own[i]);
    } catch (e) { /* localStorage недоступен */ }
    return list;
  }

  function loadTemplate(id) {
    var list = allTemplates();
    var tpl = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) { tpl = list[i]; break; }
    if (!tpl) { toast('Шаблон не найден', 'warn'); return; }
    function apply() {
      state.doc = NP.model.normalize(JSON.parse(JSON.stringify(tpl.doc)));
      state.selectionId = null;
      state.undo = []; state.redo = [];
      state.savedSnapshot = snap();
      state.fileName = null;
      state.dirty = false;
      NP.text.clearCache();
      refresh({ forceProps: true });
      state.preview.fit();
      updateUndoButtons();
      toast('Шаблон: ' + tpl.name, 'ok');
    }
    if (state.doc && state.doc.objects && state.doc.objects.length) {
      NP.ui.confirm('Загрузить шаблон?', 'Текущее содержимое будет заменено шаблоном «' + tpl.name + '».', 'Загрузить')
        .then(function (ok) { if (ok) apply(); });
    } else apply();
  }

  function saveAsTemplate() {
    var defName = (state.doc.name || 'Мой шаблон').trim();
    NP.ui.promptText('Сохранить как шаблон', 'Название шаблона', defName,
      'Шаблон сохранится в браузере на этом компьютере и появится на вкладке «Шаблоны».')
      .then(function (v) {
        if (!v || !v.trim()) return;
        try {
          NP.model.addUserTemplate(state.doc, v.trim());
          if (NP.ui.objects && NP.ui.objects.renderTemplates) NP.ui.objects.renderTemplates(app);
          showTab('lib');
          toast('Шаблон сохранён: ' + v.trim(), 'ok');
        } catch (e) {
          toast(e && e.message ? e.message : 'Не удалось сохранить шаблон', 'error', 6000);
        }
      });
  }

  function deleteUserTemplate(id) {
    var list = allTemplates();
    var tpl = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) { tpl = list[i]; break; }
    if (!tpl) return;
    NP.ui.confirm('Удалить шаблон?', 'Шаблон «' + tpl.name + '» будет удалён из списка.', 'Удалить')
      .then(function (ok) {
        if (!ok) return;
        try {
          NP.model.removeUserTemplate(id);
          if (NP.ui.objects && NP.ui.objects.renderTemplates) NP.ui.objects.renderTemplates(app);
          toast('Шаблон удалён', 'ok', 1600);
        } catch (e) { toast('Не удалось удалить шаблон', 'error'); }
      });
  }

  /* ------------------------------------------------------------ добавление логотипов */

  function addLogoDialog() {
    var body =
      '<p class="hint">Логотип или товарный знак. Векторные форматы дают лучшее качество гравировки.</p>' +
      '<div class="add-grid add-grid-modal">' +
      '<button class="add-btn" id="lg-svg"><span>SVG</span><small>вектор (рекомендуется)</small></button>' +
      '<button class="add-btn" id="lg-dxf"><span>DXF</span><small>вектор из КОМПАС</small></button>' +
      '<button class="add-btn" id="lg-img"><span>PNG / JPG</span><small>трассировка контуров</small></button>' +
      '</div>';
    var m = NP.ui.modal({ title: 'Добавить логотип', body: body, buttons: [{ label: 'Отмена' }] });
    m.body.querySelector('#lg-svg').addEventListener('click', function () { m.close(); pickFile('.svg', importSVGFile); });
    m.body.querySelector('#lg-dxf').addEventListener('click', function () { m.close(); pickFile('.dxf', importDXFFile); });
    m.body.querySelector('#lg-img').addEventListener('click', function () { m.close(); pickFile('.png,.jpg,.jpeg,.webp,.bmp', importImageFile); });
  }

  function pickFile(accept, cb) {
    var inp = global.document.createElement('input');
    inp.type = 'file'; inp.accept = accept;
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (f) cb(f);
    };
    inp.click();
  }

  function addPathObject(contours, srcW, srcH, opts) {
    opts = opts || {};
    if (!contours || !contours.length) { toast('Не найдено контуров', 'warn'); return null; }
    var bbox = NP.geom.bboxContours(contours);
    if (!(bbox.width > 0) || !(bbox.height > 0)) { toast('Пустая геометрия', 'warn'); return null; }
    /* сдвигаем контуры в 0,0; замкнутость — по флагу или по совпадению концов */
    var shifted = contours.map(function (c) {
      var pts = c.pts || c;
      var n = pts.length;
      var closed = (c.closed !== undefined) ? !!c.closed
        : (n > 2 && Math.abs(pts[0].x - pts[n - 1].x) < 1e-6 && Math.abs(pts[0].y - pts[n - 1].y) < 1e-6);
      return {
        pts: pts.map(function (p) { return { x: p.x - bbox.minX, y: p.y - bbox.minY }; }),
        closed: closed
      };
    });
    var d = NP.geom.contoursToD(shifted, 2);
    var plate = state.doc.plate;
    var targetW = Math.min(plate.width * (opts.widthFrac || 0.28), 40);
    var aspect = bbox.height / bbox.width;
    var w = targetW, h = targetW * aspect;
    if (h > plate.height * 0.75) { h = plate.height * 0.75; w = h / aspect; }
    var obj = NP.model.createObject(state.doc, 'path', null);
    obj.d = d;
    obj.srcW = bbox.width; obj.srcH = bbox.height;
    obj.w = w; obj.h = h; obj.keepAspect = true;
    obj.x = (plate.width - w) / 2;
    obj.y = (plate.height - h) / 2;
    obj.color = opts.color || 'engrave';
    state.doc.objects.push(obj);
    state.selectionId = obj.id;
    NP.text.clearCache();
    refresh({ forceProps: true });
    commit('Добавить логотип');
    toast('Логотип добавлен: ' + shifted.length + ' контуров', 'ok');
    return obj;
  }

  function doImportSVG(text) {
    try {
      var res = NP.svgimport.parse(String(text || ''), { tolerance: 0.05 });
      if (!res.contours.length) { toast('В SVG не найдено контуров', 'warn'); return null; }
      if (res.warnings && res.warnings.length) toast(res.warnings[0], 'warn', 5000);
      return addPathObject(res.contours, res.width, res.height, { color: 'engrave' });
    } catch (e) {
      toast('Ошибка SVG: ' + (e && e.message ? e.message : e), 'error', 6000);
      return null;
    }
  }

  function doImportDXF(text) {
    try {
      var read = NP.dxf.reader.read(String(text || ''));
      var contours = [];
      for (var i = 0; i < read.entities.length; i++) {
        var e = read.entities[i];
        if (e.kind === 'polyline' || e.kind === 'line') {
          var pts = e.pts ? e.pts : [{ x: e.x1, y: e.y1 }, { x: e.x2, y: e.y2 }];
          if (!pts || pts.length < 2) continue;
          contours.push({ pts: pts.map(function (p) { return { x: p.x, y: p.y }; }), closed: !!e.closed });
        } else if (e.kind === 'circle') {
          contours.push({ pts: NP.geom.circlePoints(e.x, e.y, e.r), closed: true });
        } else if (e.kind === 'arc') {
          var arc = NP.geom.flattenArc(e.x, e.y, e.r, e.startAngle * Math.PI / 180, e.endAngle * Math.PI / 180, 0.01);
          contours.push({ pts: arc, closed: false });
        }
      }
      if (!contours.length) { toast('В DXF не найдено геометрии', 'warn'); return null; }
      var bb = NP.geom.bboxContours(contours);
      /* DXF: Y вверх → переворачиваем в модельную СК */
      contours = contours.map(function (c) {
        return { pts: c.pts.map(function (p) { return { x: p.x, y: bb.maxY - p.y }; }), closed: c.closed };
      });
      return addPathObject(contours, bb.width, bb.height, { color: 'engrave' });
    } catch (e) {
      toast('Ошибка DXF: ' + (e && e.message ? e.message : e), 'error', 6000);
      return null;
    }
  }

  function importSVGFile(file) {
    var reader = new FileReader();
    reader.onload = function () { doImportSVG(reader.result); };
    reader.readAsText(file, 'utf-8');
  }

  function importDXFFile(file) {
    var reader = new FileReader();
    reader.onload = function () { doImportDXF(reader.result); };
    reader.readAsText(file, 'utf-8');
  }

  function importImageFile(file) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      try {
        var res = NP.trace.traceImage(img, { threshold: 128, simplify: 0.8, minArea: 4 });
        URL.revokeObjectURL(url);
        if (!res.contours.length) { toast('На изображении не найдено контуров (проверьте контраст)', 'warn', 5000); return; }
        addPathObject(res.contours, res.width, res.height, { color: 'engrave' });
      } catch (e) {
        URL.revokeObjectURL(url);
        toast('Ошибка трассировки: ' + (e && e.message ? e.message : e), 'error', 6000);
      }
    };
    img.onerror = function () { URL.revokeObjectURL(url); toast('Не удалось загрузить изображение', 'error'); };
    img.src = url;
  }

  function loadFontFile() {
    pickFile('.ttf,.otf', function (file) {
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var id = NP.fonts.addCustom(reader.result, { label: file.name.replace(/\.(ttf|otf)$/i, '') });
          var font = NP.fonts.get(id);
          var obj = getSelectedObject();
          if (obj && obj.type === 'text') {
            obj.font = id;
            NP.text.clearCache();
            refresh({ forceProps: true });
            commit('Шрифт: ' + (font ? font.familyName : id));
          } else {
            refresh({ forceProps: true });
          }
          toast('Шрифт загружен: ' + (font ? (font.familyName || id) : id), 'ok');
        } catch (e) {
          toast('Ошибка шрифта: ' + (e && e.message ? e.message : e), 'error', 6000);
        }
      };
      reader.readAsArrayBuffer(file);
    });
  }

  /* ------------------------------------------------------------ «подогнать плиту» */

  function fitPlateToContent() {
    var bb = NP.resolve.contentBBox(state.resolved);
    if (!bb || !(bb.width > 0)) { toast('На плите нет объектов', 'info'); return; }
    var pad = 3;
    var w = Math.max(10, Math.ceil((bb.width + pad * 2) * 2) / 2);
    var h = Math.max(10, Math.ceil((bb.height + pad * 2) * 2) / 2);
    var dx = pad - bb.minX, dy = pad - bb.minY;
    for (var i = 0; i < state.doc.objects.length; i++) NP.model.moveObject(state.doc.objects[i], dx, dy);
    state.doc.plate.width = w;
    state.doc.plate.height = h;
    state.doc.plate.radius = Math.min(state.doc.plate.radius, Math.min(w, h) / 2);
    refresh({ forceProps: true });
    state.preview.fit();
    commit('Подогнать плиту');
    toast('Плита подогнана: ' + fmt(w, 1) + ' × ' + fmt(h, 1) + ' мм', 'ok');
  }

  /* ------------------------------------------------------------ вкладки */

  function showTab(name) {
    var tabs = global.document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('is-active', tabs[i].getAttribute('data-tab') === name);
    }
    var panes = global.document.querySelectorAll('.tab-pane');
    for (var j = 0; j < panes.length; j++) {
      panes[j].classList.toggle('is-active', panes[j].getAttribute('data-pane') === name);
    }
  }

  /* ------------------------------------------------------------ горячие клавиши */

  function isTyping(e) {
    var t = e.target;
    if (!t) return false;
    var tag = (t.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
  }

  function onKeyDown(e) {
    var mod = e.ctrlKey || e.metaKey;
    if (e.key === 'F1') { e.preventDefault(); showGuide(); return; }
    if (isTyping(e)) {
      if (e.key === 'Escape') { e.target.blur(); }
      return;
    }
    if (mod) {
      switch ((e.key || '').toLowerCase()) {
        case 'z': e.preventDefault(); if (e.shiftKey) redo(); else undo(); return;
        case 'y': e.preventDefault(); redo(); return;
        case 's': e.preventDefault(); if (e.shiftKey) saveProject(true); else saveProject(false); return;
        case 'o': e.preventDefault(); openProject(); return;
        case 'n': e.preventDefault(); newProject(); return;
        case 'e': e.preventDefault(); exportDXFDialog(); return;
        case 'd': e.preventDefault(); duplicateSelected(); return;
        case 'g': e.preventDefault(); toggleGrid(); return;
        case 'h': e.preventDefault(); toggleSnap(); return;
        case '0':
        case '1': e.preventDefault(); state.preview.fit(); return;
        case '=':
        case '+': e.preventDefault(); state.preview.zoomBy(1.25); return;
        case '-': e.preventDefault(); state.preview.zoomBy(0.8); return;
        default: return;
      }
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (getSelectedObject()) { e.preventDefault(); deleteSelected(); }
      return;
    }
    if (e.key === 'Escape') { selectObject(null); return; }
    if (e.key === ' ') { e.preventDefault(); return; } /* пробел = панорама, обрабатывается в preview */
    if (e.key.indexOf('Arrow') === 0) {
      var obj = getSelectedObject();
      if (!obj) return;
      e.preventDefault();
      var step = e.shiftKey ? 5 : (+state.doc.settings.snapStep || 0.5);
      var dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      var dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      var o0 = JSON.parse(JSON.stringify(obj));
      restoreObject(obj, o0);
      NP.model.moveObject(obj, dx, dy);
      refresh();
      commit('Сдвиг', true);
      return;
    }
    if (e.key === 'Enter') {
      var o = getSelectedObject();
      if (o && o.type === 'text') { e.preventDefault(); focusTextEditor(); }
    }
  }

  function toggleGrid() {
    state.doc.settings.showGrid = state.doc.settings.showGrid === false;
    if (state.el.btnGrid) state.el.btnGrid.classList.toggle('is-on', state.doc.settings.showGrid !== false);
    refresh();
  }
  function toggleSnap() {
    state.doc.settings.snap = state.doc.settings.snap === false;
    if (state.el.btnSnap) state.el.btnSnap.classList.toggle('is-on', state.doc.settings.snap !== false);
    refresh();
  }

  /* Полную инструкцию держим в отдельном модуле js/ui/guide.js */
  function showGuide(sectionId) {
    if (NP.ui && NP.ui.guide && NP.ui.guide.open) return NP.ui.guide.open(app, sectionId);
    toast('Модуль инструкции не подключён', 'error');
    return null;
  }

  /* совместимость: старые вызовы «справки» открывают инструкцию */
  function showHelp() { return showGuide(); }

  /* ------------------------------------------------------------ перетаскивание файлов */

  function setupDragDrop() {
    var host = state.el.canvasHost || global.document.body;
    ['dragenter', 'dragover'].forEach(function (ev) {
      global.addEventListener(ev, function (e) { e.preventDefault(); });
    });
    global.addEventListener('drop', function (e) {
      e.preventDefault();
      var files = e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length) return;
      var f = files[0];
      var name = (f.name || '').toLowerCase();
      if (/\.json$/.test(name)) handleProjectFile(f);
      else if (/\.svg$/.test(name)) importSVGFile(f);
      else if (/\.dxf$/.test(name)) importDXFFile(f);
      else if (/\.(png|jpe?g|webp|bmp)$/.test(name)) importImageFile(f);
      else if (/\.(ttf|otf)$/.test(name)) {
        var fr = new FileReader();
        fr.onload = function () {
          try {
            var id = NP.fonts.addCustom(fr.result, { label: f.name.replace(/\.(ttf|otf)$/i, '') });
            var obj = getSelectedObject();
            if (obj && obj.type === 'text') { obj.font = id; NP.text.clearCache(); refresh({ forceProps: true }); commit('Шрифт'); }
            else refresh({ forceProps: true });
            toast('Шрифт загружен', 'ok');
          } catch (err) { toast('Ошибка шрифта: ' + err.message, 'error'); }
        };
        fr.readAsArrayBuffer(f);
      } else toast('Такой файл не поддерживается', 'warn');
    });
  }

  /* ------------------------------------------------------------ привязка интерфейса */

  function bindUI() {
    var el = state.el;
    function on(id, ev, fn) { var n = $(id); if (n) n.addEventListener(ev, fn); }

    on('btn-new', 'click', newProject);
    on('btn-open', 'click', openProject);
    on('btn-save', 'click', function () { saveProject(false); });
    on('btn-export-dxf', 'click', exportDXFDialog);
    on('btn-export-svg', 'click', exportSVG);
    on('btn-export-png', 'click', exportPNG);
    on('btn-batch', 'click', batchDialog);
    on('btn-undo', 'click', undo);
    on('btn-redo', 'click', redo);
    on('btn-zoom-in', 'click', function () { state.preview.zoomBy(1.25); });
    on('btn-zoom-out', 'click', function () { state.preview.zoomBy(0.8); });
    on('btn-fit', 'click', function () { state.preview.fit(); });
    on('zoom-label', 'click', function () { state.preview.setZoomPercent(100); });
    on('btn-grid', 'click', toggleGrid);
    on('btn-snap', 'click', toggleSnap);
    on('btn-guide', 'click', function () { showGuide(); });
    on('btn-help', 'click', function () { showGuide(); });
    on('btn-fit-plate', 'click', fitPlateToContent);

    on('btn-add-text', 'click', function () { addObject('text'); });
    on('btn-add-line', 'click', function () { addObject('line'); });
    on('btn-add-rect', 'click', function () { addObject('rect'); });
    on('btn-add-circle', 'click', function () { addObject('circle'); });
    on('btn-add-logo', 'click', addLogoDialog);
    on('btn-add-dxf', 'click', function () { pickFile('.dxf', importDXFFile); });

    on('btn-obj-dup', 'click', duplicateSelected);
    on('btn-obj-del', 'click', deleteSelected);
    on('btn-obj-up', 'click', function () { moveOrder(1); });
    on('btn-obj-down', 'click', function () { moveOrder(-1); });

    /* плита */
    function plateInput(id, key) {
      var n = $(id);
      if (!n) return;
      n.addEventListener('change', function () {
        var v = parseFloat(n.value);
        if (!isFinite(v)) { refresh({ forceProps: true }); return; }
        v = Math.max(key === 'radius' ? 0 : 5, v);
        state.doc.plate[key] = v;
        if (key === 'width' || key === 'height') {
          state.doc.plate.radius = Math.min(state.doc.plate.radius, Math.min(state.doc.plate.width, state.doc.plate.height) / 2);
        }
        refresh({ forceProps: true });
        commit('Размер плиты');
      });
    }
    plateInput('plate-width', 'width');
    plateInput('plate-height', 'height');
    plateInput('plate-radius', 'radius');

    var presets = $('size-presets');
    if (presets) {
      presets.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('.chip') : null;
        if (!b) return;
        var w = parseFloat(b.getAttribute('data-w')), h = parseFloat(b.getAttribute('data-h'));
        if (!isFinite(w) || !isFinite(h)) return;
        state.doc.plate.width = w;
        state.doc.plate.height = h;
        var chips = presets.querySelectorAll('.chip');
        for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('is-active', chips[i] === b);
        syncPlateInputs();
        refresh({ forceProps: true });
        state.preview.fit();
        commit('Размер плиты');
      });
    }

    /* вкладки */
    var tabWrap = $('left-panel');
    if (tabWrap) {
      tabWrap.addEventListener('click', function (e) {
        var t = e.target.closest ? e.target.closest('.tab') : null;
        if (t) showTab(t.getAttribute('data-tab'));
      });
    }

    /* список объектов */
    var list = $('objects-list');
    if (list) {
      list.addEventListener('click', function (e) {
        var row = e.target.closest ? e.target.closest('.list-row') : null;
        if (!row) return;
        var id = row.getAttribute('data-id');
        var btn = e.target.closest('.row-btn');
        if (btn) {
          var act = btn.getAttribute('data-act');
          var obj = NP.model.find(state.doc, id);
          if (!obj) return;
          if (act === 'visible') { obj.visible = obj.visible === false; refresh(); commit('Видимость'); }
          else if (act === 'lock') { obj.locked = !obj.locked; refresh(); commit('Блокировка'); }
          return;
        }
        selectObject(id);
      });
    }

    /* шаблоны */
    var grid = $('template-grid');
    if (grid) {
      grid.addEventListener('click', function (e) {
        var del = e.target.closest ? e.target.closest('[data-del-tpl]') : null;
        if (del) {
          e.stopPropagation();
          deleteUserTemplate(del.getAttribute('data-del-tpl'));
          return;
        }
        var card = e.target.closest ? e.target.closest('.tpl-card') : null;
        if (!card) return;
        loadTemplate(card.getAttribute('data-id'));
      });
    }

    /* документ */
    if (docEl) {
      docEl.addEventListener('click', renameDoc);
    }
    var fileOpen = $('file-open');
    if (fileOpen) fileOpen.addEventListener('change', function () { handleProjectFile(fileOpen.files && fileOpen.files[0]); });

    var fileImport = $('file-import');
    if (fileImport) fileImport.addEventListener('change', function () {
      var f = fileImport.files && fileImport.files[0];
      if (!f) return;
      var n = (f.name || '').toLowerCase();
      if (/\.svg$/.test(n)) importSVGFile(f);
      else if (/\.dxf$/.test(n)) importDXFFile(f);
      else if (/\.(png|jpe?g|webp|bmp)$/.test(n)) importImageFile(f);
    });

    global.document.addEventListener('keydown', onKeyDown);
  }

  function syncPlateInputs() {
    var el = state.el;
    var ae = global.document.activeElement;
    if (el.plateWidth && ae !== el.plateWidth) el.plateWidth.value = fmt(state.doc.plate.width, 2);
    if (el.plateHeight && ae !== el.plateHeight) el.plateHeight.value = fmt(state.doc.plate.height, 2);
    if (el.plateRadius && ae !== el.plateRadius) el.plateRadius.value = fmt(state.doc.plate.radius, 2);
    if (el.btnGrid) el.btnGrid.classList.toggle('is-on', state.doc.settings.showGrid !== false);
    if (el.btnSnap) el.btnSnap.classList.toggle('is-on', state.doc.settings.snap !== false);
  }

  function afterSettingsChange(prop) {
    if (prop === 'flattenTol') NP.text.clearCache();
    if (prop === 'gridStep' || prop === 'showGrid') {
      if (state.el.btnGrid) state.el.btnGrid.classList.toggle('is-on', state.doc.settings.showGrid !== false);
    }
    if (prop === 'snap') {
      if (state.el.btnSnap) state.el.btnSnap.classList.toggle('is-on', state.doc.settings.snap !== false);
    }
    refresh();
    commit('Настройки: ' + prop, true);
  }

  /* ------------------------------------------------------------ init */

  function init() {
    var el = state.el;
    el.canvasHost = $('canvas-host');
    el.sheet = $('sheet');
    el.rulerH = $('ruler-h-canvas');
    el.rulerV = $('ruler-v-canvas');
    el.statusCursor = $('status-cursor');
    el.statusPlate = $('status-plate');
    el.statusCount = $('status-count');
    el.statusHint = $('status-hint');
    el.zoomLabel = $('zoom-label');
    el.btnUndo = $('btn-undo');
    el.btnRedo = $('btn-redo');
    el.btnGrid = $('btn-grid');
    el.btnSnap = $('btn-snap');
    el.plateWidth = $('plate-width');
    el.plateHeight = $('plate-height');
    el.plateRadius = $('plate-radius');
    docEl = $('doc-name');

    NP.fonts.init();

    var tpl = (global.NP_TEMPLATES || [])[0];
    state.doc = tpl ? NP.model.normalize(JSON.parse(JSON.stringify(tpl.doc)))
      : NP.model.normalize({ plate: { width: 100, height: 43, radius: 3 }, objects: [] });
    if (!state.doc.objects.length) {
      var t = NP.model.createObject(state.doc, 'text', { x: 6, y: 8 });
      t.text = 'Наименование изделия';
      state.doc.objects.push(t);
    }
    state.savedSnapshot = snap();
    state.dirty = false;

    state.preview = NP.preview.create({
      host: el.canvasHost, sheet: el.sheet, rulerH: el.rulerH, rulerV: el.rulerV
    }, setupPreviewHandlers());
    state.preview.init();

    bindUI();
    setupDragDrop();
    syncPlateInputs();
    refresh({ forceProps: true });
    state.preview.fit();
    updateUndoButtons();
    if (NP.ui.objects && NP.ui.objects.renderTemplates) NP.ui.objects.renderTemplates(app);

    if (tpl) {
      setTimeout(function () { toast('Открыт пример «' + tpl.name + '». Создать пустой шильдик — кнопка «Новый».', 'info', 5200); }, 500);
    }
    if (!NP.fonts.has('PT_SANS')) {
      setTimeout(function () { toast('Шрифты не загружены: добавьте файл шрифта в папку js/fonts или загрузите его в свойствах текста.', 'warn', 8000); }, 900);
    }
  }

  var app = {
    init: init,
    getDoc: function () { return state.doc; },
    getResolved: function () { return state.resolved; },
    getSelection: function () { return state.selectionId; },
    getSelectedObject: getSelectedObject,
    getFileName: function () { return state.fileName; },
    shouldFocusText: function () { return state.focusTextRequest; },
    updateObject: updateObject,
    selectObject: selectObject,
    addObject: addObject,
    deleteSelected: deleteSelected,
    duplicateSelected: duplicateSelected,
    moveOrder: moveOrder,
    makeLineAxis: makeLineAxis,
    setLineLength: setLineLength,
    setLineAngle: setLineAngle,
    loadFontFile: loadFontFile,
    renameDoc: renameDoc,
    showTab: showTab,
    afterSettingsChange: afterSettingsChange,
    refresh: refresh,
    undo: undo,
    redo: redo,
    saveProject: saveProject,
    loadTemplate: loadTemplate,
    saveAsTemplate: saveAsTemplate,
    deleteUserTemplate: deleteUserTemplate,
    importSVGFile: importSVGFile,
    importDXFFile: importDXFFile,
    importImageFile: importImageFile,
    importSVGText: doImportSVG,
    importDXFText: doImportDXF,
    batchDialog: batchDialog,
    exportDXFDialog: exportDXFDialog,
    showHelp: showHelp,
    showGuide: showGuide,
    getPreview: function () { return state.preview; }
  };
  NP.ui.app = app;
})(typeof globalThis !== 'undefined' ? globalThis : this);
