/* NP.ui.props — панель свойств выделенного объекта (или документа, если ничего не выделено). */
(function (global) {
  'use strict';

  var NP = global.NP = global.NP || {};
  NP.ui = NP.ui || {};

  var lastKey = null;
  var bound = false;
  /* объект, для которого сейчас построена панель: поля помечаются data-obj,
     чтобы игнорировать запоздавшие события от полей другого объекта */
  var ownerId = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function f(v, d) {
    var n = +v;
    if (!isFinite(n)) return '';
    var s = n.toFixed(d == null ? 2 : d);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
  }

  function own() { return ownerId ? ' data-obj="' + esc(ownerId) + '"' : ''; }

  function section(title, inner, extraClass) {
    return '<div class="props-section' + (extraClass ? ' ' + extraClass : '') + '">' +
      (title ? '<h3 class="props-title">' + title + '</h3>' : '') + inner + '</div>';
  }
  function fieldNum(prop, label, value, opts) {
    opts = opts || {};
    var extra = '';
    if (opts.conv) extra += ' data-conv="' + opts.conv + '"';
    if (opts.disabled) extra += ' disabled';
    var shown = (value === null || value === undefined || value === '') ? '' : f(value, opts.decimals == null ? 2 : opts.decimals);
    return '<div class="field">' +
      '<label class="field-label" for="p-' + prop + '">' + label + '</label>' +
      '<input class="input num" id="p-' + prop + '" data-prop="' + prop + '" data-kind="num"' + extra + own() +
      ' type="number" step="' + (opts.step == null ? 0.1 : opts.step) + '"' +
      (opts.min != null ? ' min="' + opts.min + '"' : '') +
      (opts.max != null ? ' max="' + opts.max + '"' : '') +
      ' value="' + shown + '"></div>';
  }
  function fieldRow(inner) { return '<div class="field-row">' + inner + '</div>'; }
  function fieldText(prop, label, value, opts) {
    opts = opts || {};
    return '<div class="field">' +
      (label ? '<label class="field-label" for="p-' + prop + '">' + label + '</label>' : '') +
      '<textarea class="textarea" id="p-' + prop + '" data-prop="' + prop + '" data-kind="text"' + own() + ' rows="' +
      (opts.rows || 3) + '"' + (opts.placeholder ? ' placeholder="' + esc(opts.placeholder) + '"' : '') + '>' +
      esc(value) + '</textarea></div>';
  }
  function fieldSelect(prop, label, options, value, opts) {
    var html = '<div class="field"><label class="field-label" for="p-' + prop + '">' + label + '</label>' +
      '<select class="select" id="p-' + prop + '" data-prop="' + prop + '" data-kind="select"' + own() +
      (opts && opts.disabled ? ' disabled' : '') + '>';
    for (var i = 0; i < options.length; i++) {
      var o = options[i];
      html += '<option value="' + esc(o.v) + '"' + (String(o.v) === String(value) ? ' selected' : '') + '>' + esc(o.l) + '</option>';
    }
    return html + '</select></div>';
  }
  function fieldSeg(prop, label, options, value) {
    var html = '<div class="field"><span class="field-label">' + label + '</span><div class="seg" data-seg="' + prop + '">';
    for (var i = 0; i < options.length; i++) {
      var o = options[i];
      html += '<button class="seg-btn' + (String(o.v) === String(value) ? ' is-active' : '') + '" data-seg-prop="' + prop +
        '" data-value="' + esc(o.v) + '"' + own() + (o.title ? ' title="' + esc(o.title) + '"' : '') + '>' + o.l + '</button>';
    }
    return html + '</div></div>';
  }
  function checkRow(items) {
    var html = '<div class="check-row">';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      html += '<label class="check"><input type="checkbox" data-prop="' + it.prop + '" data-kind="check"' + own() +
        (it.value ? ' checked' : '') + '><span>' + esc(it.label) + '</span></label>';
    }
    return html + '</div>';
  }
  function actions(buttons) {
    var html = '<div class="row-actions">';
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      html += '<button class="btn btn-sm' + (b.danger ? ' btn-danger' : '') + '" data-act="' + b.act + '"' +
        (b.title ? ' title="' + esc(b.title) + '"' : '') + '>' + b.label + '</button>';
    }
    return html + '</div>';
  }

  function colorSeg(obj) {
    return fieldSeg('color', 'Слой', [
      { v: 'engrave', l: '<span class="dot dot-engrave"></span>Гравировка', title: 'Красный слой — гравировка' },
      { v: 'cut', l: '<span class="dot dot-cut"></span>Рез', title: 'Синий слой — сквозной рез' }
    ], obj.color === 'cut' ? 'cut' : 'engrave');
  }

  function buildObjectPanel(app, obj) {
    var html = [];
    if (obj.type === 'text') {
      html.push(section('Текст',
        fieldText('text', '', obj.text, { rows: 4, placeholder: 'Введите текст. Enter — новая строка' }) +
        '<p class="hint">Enter — перенос строки. <span class="kbd">{{Колонка}}</span> — подстановка в пакетном режиме.</p>'));
      var fontOptions = [];
      try {
        var fonts = (global.NP.fonts && global.NP.fonts.list()) || [];
        for (var i = 0; i < fonts.length; i++) fontOptions.push({ v: fonts[i].id, l: fonts[i].label });
      } catch (e) { /* нет шрифтов */ }
      fontOptions.push({ v: '__load', l: 'Загрузить шрифт (.ttf)…' });
      html.push(section('Шрифт',
        fieldSelect('font', 'Гарнитура', fontOptions, obj.font) +
        fieldRow(fieldNum('size', 'Высота прописных, мм', obj.size, { step: 0.1, min: 0.2, decimals: 2 }) +
          fieldNum('lineHeight', 'Межстрочный', obj.lineHeight, { step: 0.05, min: 0.5, decimals: 2 })) +
        fieldRow(fieldNum('letterSpacing', 'Разрядка, мм', obj.letterSpacing, { step: 0.05, decimals: 2 }) +
          fieldNum('rotation', 'Поворот, °', obj.rotation || 0, { step: 1, decimals: 1 })) +
        fieldSeg('align', 'Выравнивание', [
          { v: 'left', l: '<svg class="icon" aria-hidden="true"><use href="#i-align-left"></use></svg>', title: 'По левому краю' },
          { v: 'center', l: '<svg class="icon" aria-hidden="true"><use href="#i-align-center"></use></svg>', title: 'По центру' },
          { v: 'right', l: '<svg class="icon" aria-hidden="true"><use href="#i-align-right"></use></svg>', title: 'По правому краю' }
        ], obj.align || 'left') +
        fieldRow(fieldNum('width', 'Ширина поля, мм', obj.width == null ? '' : obj.width, { step: 0.5, min: 0, decimals: 2 }) +
          fieldSelect('autoFit', 'Подгонка', [
            { v: 'none', l: 'Не менять' },
            { v: 'shrink', l: 'Уменьшить размер' },
            { v: 'stretch', l: 'Изменить разрядку' }
          ], obj.autoFit || 'none')) +
        '<p class="hint">Ширина поля нужна для точного выравнивания и подгонки длинных строк. Пусто — по тексту.</p>'));
      html.push(section('Положение',
        fieldRow(fieldNum('x', 'X, мм', obj.x, { step: 0.1 }) + fieldNum('y', 'Y, мм', obj.y, { step: 0.1 })),
        ''));
    } else if (obj.type === 'rect') {
      html.push(section('Рамка',
        fieldRow(fieldNum('x', 'X, мм', obj.x, { step: 0.1 }) + fieldNum('y', 'Y, мм', obj.y, { step: 0.1 })) +
        fieldRow(fieldNum('w', 'Ширина, мм', obj.w, { step: 0.5 }) + fieldNum('h', 'Высота, мм', obj.h, { step: 0.5 })) +
        fieldRow(fieldNum('radius', 'Скругление, мм', obj.radius, { step: 0.5, min: 0 }) +
          fieldNum('rotation', 'Поворот, °', obj.rotation || 0, { step: 1, decimals: 1 })) +
        fieldNum('thickness', 'Толщина линии рамки, мм', obj.thickness || 0, { step: 0.05, min: 0, decimals: 2 }) +
        fieldSeg('fillMode', 'Способ гравировки', [
          { v: 'line', l: 'Только линия', title: 'Гравируется контур рамки' },
          { v: 'fill', l: 'Заливка', title: 'Внутренность рамки гравируется сплошняком' }
        ], obj.fillMode || 'line') +
        '<p class="hint">Толщина 0 — тонкая линия. При толщине &gt; 0 контур становится полосой заданной ширины ' +
        '(в DXF — кольцо из двух контуров). «Заливка» заполняет всю внутренность — при штриховке в файл пишутся линии.</p>'));
    } else if (obj.type === 'circle') {
      html.push(section('Отверстие',
        fieldRow(fieldNum('x', 'Центр X, мм', obj.x, { step: 0.1 }) + fieldNum('y', 'Центр Y, мм', obj.y, { step: 0.1 })) +
        fieldNum('r', 'Диаметр, мм', obj.r * 2, { step: 0.1, min: 0.2, conv: 'x2' }) +
        fieldNum('thickness', 'Толщина контура, мм', obj.thickness || 0, { step: 0.05, min: 0, decimals: 2 }) +
        fieldSeg('fillMode', 'Способ гравировки', [
          { v: 'line', l: 'Только контур', title: 'Гравируется окружность/кольцо' },
          { v: 'fill', l: 'Внутренность', title: 'Гравируется сплошной диск' }
        ], obj.fillMode || 'line') +
        '<p class="hint">Отверстие под крепёж — слой «Рез», толщина 0, «Только контур». ' +
        'Толщина &gt; 0 делает кольцо; «Внутренность» — залитый диск (например, метка или выжигание площадки).</p>'));
    } else if (obj.type === 'line') {
      var ldx = (+obj.x2 || 0) - (+obj.x1 || 0), ldy = (+obj.y2 || 0) - (+obj.y1 || 0);
      var llen = Math.hypot(ldx, ldy);
      var lang = Math.atan2(ldy, ldx) * 180 / Math.PI;
      var isH = Math.abs(ldy) < 0.01, isV = Math.abs(ldx) < 0.01;
      html.push(section('Ориентация',
        '<div class="row-actions">' +
        '<button class="btn btn-sm' + (isH ? ' btn-primary' : '') + '" data-act="line-h" title="Строго горизонтально (Shift при перетаскивании конца — тоже 45°)">Горизонтальная</button>' +
        '<button class="btn btn-sm' + (isV ? ' btn-primary' : '') + '" data-act="line-v" title="Строго вертикально">Вертикальная</button>' +
        '</div>' +
        fieldRow(fieldNum('len', 'Длина, мм', llen, { step: 0.5, min: 0.1, decimals: 2 }) +
          fieldNum('angle', 'Угол, °', lang, { step: 1, decimals: 1 })) +
        fieldNum('thickness', 'Толщина линии, мм', obj.thickness || 0, { step: 0.05, min: 0, decimals: 2 }) +
        '<p class="hint">Длину и направление можно менять мышью: потяните за квадратный маркер на конце линии. ' +
        'Shift — шаг 45°. Вращение — полем «Угол» (0° — вправо, 90° — вниз). ' +
        'Толщина 0 — тонкая линия; при толщине &gt; 0 линия становится полосой (в DXF — замкнутый контур).</p>'));
      html.push(section('Координаты',
        fieldRow(fieldNum('x1', 'X1, мм', obj.x1, { step: 0.1 }) + fieldNum('y1', 'Y1, мм', obj.y1, { step: 0.1 })) +
        fieldRow(fieldNum('x2', 'X2, мм', obj.x2, { step: 0.1 }) + fieldNum('y2', 'Y2, мм', obj.y2, { step: 0.1 })) +
        '<p class="hint">Линия разметки: обычно гравировка, но может быть и резом.</p>'));
    } else if (obj.type === 'path') {
      html.push(section('Изображение',
        fieldRow(fieldNum('x', 'X, мм', obj.x, { step: 0.1 }) + fieldNum('y', 'Y, мм', obj.y, { step: 0.1 })) +
        fieldRow(fieldNum('w', 'Ширина, мм', obj.w, { step: 0.5, min: 0.1 }) +
          fieldNum('h', 'Высота, мм', obj.keepAspect ? obj.w * (obj.srcH / obj.srcW) : obj.h, { step: 0.5, min: 0.1, disabled: obj.keepAspect })) +
        checkRow([
          { prop: 'keepAspect', label: 'Сохранять пропорции', value: obj.keepAspect !== false }
        ]) +
        fieldNum('rotation', 'Поворот, °', obj.rotation || 0, { step: 1, decimals: 1 }) +
        '<p class="hint">Исходный размер: ' + f(obj.srcW, 1) + ' × ' + f(obj.srcH, 1) + ' ед. Контуры: ' +
        (obj.d ? obj.d.split('M').length - 1 : 0) + '.</p>'));
    }

    html.push(section('Слой и видимость',
      colorSeg(obj) +
      checkRow([
        { prop: 'visible', label: 'Показывать', value: obj.visible !== false },
        { prop: 'locked', label: 'Заблокировать', value: !!obj.locked }
      ])));

    html.push(section('', actions([
      { act: 'dup', label: 'Дублировать' },
      { act: 'front', label: 'Наверх' },
      { act: 'back', label: 'Вниз' },
      { act: 'del', label: 'Удалить', danger: true }
    ])));
    return html.join('');
  }

  function buildDocPanel(app) {
    var doc = app.getDoc();
    var res = app.getResolved();
    var st = res ? res.stats : { objects: 0, cut: 0, engrave: 0 };
    var s = doc.settings;
    var dxfColors = '<div class="legend">' +
      '<span class="legend-row"><span class="dot dot-cut"></span> CUT — синий, рез</span>' +
      '<span class="legend-row"><span class="dot dot-engrave"></span> ENGRAVE — красный, гравировка</span>' +
      '</div>';
    var out = [];
    out.push(section('Документ',
      '<div class="kv"><span class="kv-k">Плита</span><span class="kv-v">' + f(doc.plate.width, 1) + ' × ' + f(doc.plate.height, 1) +
      ' мм, R' + f(doc.plate.radius, 1) + '</span></div>' +
      '<div class="kv"><span class="kv-k">Объектов</span><span class="kv-v">' + st.objects +
      ' (рез ' + st.cut + ', грав. ' + st.engrave + ')</span></div>' +
      '<div class="kv"><span class="kv-k">Проект</span><span class="kv-v" id="p-file-name">' + esc(app.getFileName() || 'не сохранён') + '</span></div>' +
      '<div class="row-actions"><button class="btn btn-sm" data-act="rename-doc">Переименовать проект</button>' +
      '<button class="btn btn-sm" data-act="save-template">Сохранить как шаблон</button></div>'));
    out.push(section('Экспорт DXF',
      fieldSelect('dxfVersion', 'Версия формата', [
        { v: 'R2000', l: 'R2000 (AutoCAD 2000+, CorelDRAW)' },
        { v: 'R12', l: 'R12 (старые лазерные программы)' }
      ], s.dxfVersion || 'R2000') +
      fieldNum('flattenTol', 'Точность кривых, мм', s.flattenTol, { step: 0.005, min: 0.001, decimals: 3 }) +
      fieldSelect('engraveFill', 'Заполнение гравировки', [
        { v: 'contour', l: 'Контуры (заливка в лазерной программе)' },
        { v: 'hatch', l: 'Штриховка (сплошная, в файле)' }
      ], s.engraveFill || 'contour') +
      fieldNum('hatchStep', 'Шаг штриховки, мм', s.hatchStep, { step: 0.01, min: 0.02, decimals: 2 }) +
      dxfColors +
      '<p class="hint">Единицы — миллиметры. Слои <b>CUT</b> (синий, рез) и <b>ENGRAVE</b> (красный, гравировка). ' +
      'Если лазерная программа не заливает контуры, выберите «Штриховка» — буквы будут сплошными.</p>'));
    out.push(section('Сетка и привязка',
      fieldRow(fieldNum('gridStep', 'Шаг сетки, мм', s.gridStep, { step: 0.5, min: 0.1 }) +
        fieldNum('snapStep', 'Шаг привязки, мм', s.snapStep, { step: 0.1, min: 0.05 })) +
      checkRow([
        { prop: 'snap', label: 'Привязка', value: s.snap !== false },
        { prop: 'showGrid', label: 'Сетка', value: s.showGrid !== false }
      ])));
    out.push(section('Подсказка',
      '<p class="hint">Выберите объект на сцене или в списке, чтобы изменить его свойства.<br>' +
      'Колесо мыши — масштаб, Alt+перетаскивание — панорама.</p>'));
    out.push(section('Начать с шаблона',
      '<div class="row-actions"><button class="btn btn-sm" data-act="open-templates">Открыть шаблоны</button></div>'));
    return out.join('');
  }

  function render(app, force) {
    var body = global.document.getElementById('props-body');
    var title = global.document.getElementById('props-title');
    if (!body) return;
    var doc = app.getDoc();
    var obj = app.getSelectedObject();
    var key = obj ? obj.id + ':' + obj.type : 'doc';
    if (force !== true && key === lastKey && body.getAttribute('data-built') === '1') {
      sync(app);
      return;
    }
    lastKey = key;
    if (title) title.textContent = obj ? (obj.type === 'text' ? 'Текст' : obj.type === 'rect' ? 'Рамка' :
      obj.type === 'circle' ? 'Отверстие' : obj.type === 'line' ? 'Линия' : 'Изображение') : 'Документ';
    ownerId = obj ? obj.id : null;
    body.innerHTML = obj ? buildObjectPanel(app, obj) : buildDocPanel(app);
    ownerId = null;
    body.setAttribute('data-built', '1');
    bindEvents(app, body);
    if (obj) {
      var ta = body.querySelector('#p-text');
      if (ta && app.shouldFocusText && app.shouldFocusText()) {
        ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    }
  }

  function bindEvents(app, body) {
    if (body.getAttribute('data-bound') === '1') return;
    body.setAttribute('data-bound', '1');
    body.addEventListener('input', onInput);
    body.addEventListener('change', onInput);
    body.addEventListener('click', onClick);
  }

  function readValue(el) {
    var kind = el.getAttribute('data-kind');
    if (kind === 'check') return !!el.checked;
    if (kind === 'num') {
      var v = parseFloat(String(el.value).replace(',', '.'));
      if (!isFinite(v)) return undefined;
      if (el.getAttribute('data-conv') === 'x2') v = v / 2;
      return v;
    }
    return el.value;
  }

  function onInput(e) {
    var el = e.target;
    if (!el || !el.getAttribute) return;
    var prop = el.getAttribute('data-prop');
    if (!prop) return;
    /* запоздавшее событие от поля, которое относилось к другому объекту
       (Chrome присылает change старого поля уже после смены выделения) */
    var owner = el.getAttribute('data-obj');
    if (owner && NP.ui.app && NP.ui.app.getSelection() !== owner) return;
    var app = NP.ui.app;
    var obj = app.getSelectedObject();
    var val = readValue(el);
    if (val === undefined) return;
    if (prop === 'font' && val === '__load') {
      app.loadFontFile();
      return;
    }
    if (!obj) {
      /* настройки документа */
      var doc = app.getDoc();
      if (prop === 'dxfVersion' || prop === 'flattenTol' || prop === 'gridStep' || prop === 'snapStep' ||
          prop === 'snap' || prop === 'showGrid' || prop === 'engraveFill' || prop === 'hatchStep') {
        doc.settings[prop] = val;
        app.afterSettingsChange(prop);
      }
      return;
    }
    var patch = {};
    patch[prop] = val;
    if (obj.type === 'line' && prop === 'len') { app.setLineLength(obj.id, val); return; }
    if (obj.type === 'line' && prop === 'angle') { app.setLineAngle(obj.id, val); return; }
    app.updateObject(obj.id, patch, { coalesce: true, label: 'Свойства: ' + prop });
  }

  function onClick(e) {
    var seg = e.target.closest ? e.target.closest('[data-seg-prop]') : null;
    if (seg) {
      var owns = seg.getAttribute('data-obj');
      if (owns && NP.ui.app && NP.ui.app.getSelection() !== owns) return;
      var prop = seg.getAttribute('data-seg-prop');
      var value = seg.getAttribute('data-value');
      var app = NP.ui.app;
      var obj = app.getSelectedObject();
      if (obj) {
        var patch = {}; patch[prop] = value;
        app.updateObject(obj.id, patch, { label: 'Свойства: ' + prop });
        var segWrap = seg.parentNode;
        var btns = segWrap.querySelectorAll('.seg-btn');
        for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('is-active', btns[i] === seg);
      }
      return;
    }
    var btn = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn) return;
    var act = btn.getAttribute('data-act');
    var app2 = NP.ui.app;
    if (act === 'dup') app2.duplicateSelected();
    else if (act === 'del') app2.deleteSelected();
    else if (act === 'front') app2.moveOrder(1);
    else if (act === 'back') app2.moveOrder(-1);
    else if (act === 'line-h') app2.makeLineAxis(app2.getSelection(), 'h');
    else if (act === 'line-v') app2.makeLineAxis(app2.getSelection(), 'v');
    else if (act === 'rename-doc') app2.renameDoc();
    else if (act === 'save-template') app2.saveAsTemplate();
    else if (act === 'open-templates') app2.showTab('lib');
  }

  /* Обновляет значения полей без перестройки DOM (после перетаскивания и т.п.). */
  function sync(app) {
    var body = global.document.getElementById('props-body');
    if (!body) return;
    var obj = app.getSelectedObject();
    if (!obj) return;
    var inputs = body.querySelectorAll('[data-prop]');
    for (var i = 0; i < inputs.length; i++) {
      var el = inputs[i];
      if (global.document.activeElement === el) continue;
      var prop = el.getAttribute('data-prop');
      var kind = el.getAttribute('data-kind');
      var v = obj[prop];
      if (kind === 'check') { el.checked = !!v; continue; }
      if (kind === 'num') {
        if (prop === 'r') v = obj.r * 2;
        if (prop === 'h' && obj.type === 'path' && obj.keepAspect) v = obj.w * (obj.srcH / obj.srcW);
        if (obj.type === 'line' && prop === 'len') {
          v = Math.hypot((+obj.x2 || 0) - (+obj.x1 || 0), (+obj.y2 || 0) - (+obj.y1 || 0));
        }
        if (obj.type === 'line' && prop === 'angle') {
          v = Math.atan2((+obj.y2 || 0) - (+obj.y1 || 0), (+obj.x2 || 0) - (+obj.x1 || 0)) * 180 / Math.PI;
        }
        el.value = (v === null || v === undefined || v === '') ? '' : f(v, (prop === 'flattenTol' ? 3 : 2));
        continue;
      }
      if (kind === 'select') { el.value = v == null ? '' : v; continue; }
      if (kind === 'text') { if (el.value !== String(v == null ? '' : v)) el.value = String(v == null ? '' : v); continue; }
    }
  }

  NP.ui.props = { render: render, sync: sync };
})(typeof globalThis !== 'undefined' ? globalThis : this);
