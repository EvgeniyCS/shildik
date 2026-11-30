/* NP.ui.objects — список объектов и галерея шаблонов (миниатюры строятся реальным рендером). */
(function (global) {
  'use strict';

  var NP = global.NP = global.NP || {};
  NP.ui = NP.ui || {};

  var ICON = {
    eye: '<svg class="icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 12S5 5.5 12 5.5 22.5 12 22.5 12 19 18.5 12 18.5 1.5 12 1.5 12Z"/><circle cx="12" cy="12" r="3.2"/></svg>',
    eyeOff: '<svg class="icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.8A9.7 9.7 0 0 1 12 5.5c7 0 10.5 6.5 10.5 6.5a17 17 0 0 1-3.4 4.1"/><path d="M6.1 6.9A17 17 0 0 0 1.5 12S5 18.5 12 18.5c1.6 0 3-.4 4.3-1"/><path d="M9.9 9.9a3.2 3.2 0 0 0 4.4 4.4"/></svg>',
    lock: '<svg class="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
    unlock: '<svg class="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2" opacity=".45"/><path d="M8 10.5V7.5a4 4 0 0 1 7.5-2"/></svg>',
    trash: '<svg class="icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6.5h16"/><path d="M9.5 6.5V4.2h5v2.3"/><path d="M6.2 6.5l1 13.3h9.6l1-13.3"/><path d="M10 10.5v6M14 10.5v6"/></svg>'
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* Список объектов (сверху — верхний по z-порядку). */
  function renderList(app) {
    var host = global.document.getElementById('objects-list');
    if (!host) return;
    var doc = app.getDoc();
    var resolved = app.getResolved();
    var sel = app.getSelection();
    var counted = global.document.getElementById('objects-count');
    if (counted) counted.textContent = String((doc.objects || []).length);
    if (!doc.objects || !doc.objects.length) {
      host.innerHTML = '<div class="empty">Пока пусто.<br>Добавьте текст, линию или логотип.</div>';
      return;
    }
    var rows = [];
    for (var i = doc.objects.length - 1; i >= 0; i--) {
      var o = doc.objects[i];
      var geo = resolved && resolved.byId ? resolved.byId[o.id] : null;
      var cls = 'list-row' + (o.id === sel ? ' is-selected' : '') + (o.visible === false ? ' is-hidden' : '') +
        (o.locked ? ' is-locked' : '') + (geo && geo.outside ? ' is-warn' : '');
      var label = NP.model.label(o);
      rows.push(
        '<div class="' + cls + '" data-id="' + esc(o.id) + '" title="' + esc(label) + (geo && geo.outside ? ' — выходит за плиту' : '') + '">' +
        '<span class="dot dot-' + (o.color === 'cut' ? 'cut' : 'engrave') + '" title="' + (o.color === 'cut' ? 'Рез (синий)' : 'Гравировка (красный)') + '"></span>' +
        '<span class="list-row-icon">' + esc(NP.model.iconLetter(o)) + '</span>' +
        '<span class="list-row-label">' + esc(label) + '</span>' +
        (geo && geo.outside ? '<span class="warn-mark" title="Выходит за пределы плиты">!</span>' : '') +
        '<button class="icon-btn row-btn" data-act="visible" title="' + (o.visible === false ? 'Показать' : 'Скрыть') + '">' +
        (o.visible === false ? ICON.eyeOff : ICON.eye) + '</button>' +
        '<button class="icon-btn row-btn" data-act="lock" title="' + (o.locked ? 'Разблокировать' : 'Заблокировать') + '">' +
        (o.locked ? ICON.lock : ICON.unlock) + '</button>' +
        '</div>');
    }
    host.innerHTML = rows.join('');
  }

  function pathsD(geo) {
    var G = global.NP.geom;
    var parts = [];
    for (var i = 0; i < (geo.paths || []).length; i++) {
      var p = geo.paths[i];
      if (!p.pts || p.pts.length < 2) continue;
      var s = 'M' + G.fmtNum(p.pts[0].x, 2) + ' ' + G.fmtNum(p.pts[0].y, 2);
      for (var j = 1; j < p.pts.length; j++) s += 'L' + G.fmtNum(p.pts[j].x, 2) + ' ' + G.fmtNum(p.pts[j].y, 2);
      if (p.closed) s += 'Z';
      parts.push(s);
    }
    for (var k = 0; k < (geo.prims || []).length; k++) {
      var pr = geo.prims[k];
      if (pr.kind === 'circle') {
        parts.push('M' + G.fmtNum(pr.cx - pr.r, 2) + ' ' + G.fmtNum(pr.cy, 2) +
          'a' + G.fmtNum(pr.r, 2) + ' ' + G.fmtNum(pr.r, 2) + ' 0 1 0 ' + G.fmtNum(2 * pr.r, 2) + ' 0' +
          'a' + G.fmtNum(pr.r, 2) + ' ' + G.fmtNum(pr.r, 2) + ' 0 1 0 ' + G.fmtNum(-2 * pr.r, 2) + ' 0');
      }
    }
    return parts.join('');
  }

  /* Миниатюра шаблона: настоящий рендер документа. */
  function templateThumb(doc) {
    var resolved = NP.resolve.build(doc);
    var p = resolved.plate;
    var sw = Math.max(p.width, p.height) / 160;
    var out = ['<svg class="tpl-svg" viewBox="' + (-1) + ' ' + (-1) + ' ' + (p.width + 2) + ' ' + (p.height + 2) + '" preserveAspectRatio="xMidYMid meet">'];
    out.push('<rect x="0" y="0" width="' + p.width + '" height="' + p.height + '" rx="' + p.radius + '" fill="#ffffff"/>');
    var groups = [['engrave', '#ff0000'], ['cut', '#0000ff']];
    for (var g = 0; g < groups.length; g++) {
      var gd = [];
      for (var i = 0; i < resolved.objects.length; i++) {
        var geo = resolved.objects[i];
        if (!geo.visible || geo.color !== groups[g][0]) continue;
        var d = pathsD(geo);
        if (d) gd.push(d);
      }
      if (groups[g][0] === 'cut') gd.unshift(NP.geom.roundRectSvgPath(p.width, p.height, p.radius));
      if (!gd.length) continue;
      out.push('<g fill="none" stroke="' + groups[g][1] + '" stroke-width="' + sw + '" stroke-linejoin="round" stroke-linecap="round">');
      for (var k = 0; k < gd.length; k++) out.push('<path d="' + gd[k] + '"/>');
      out.push('</g>');
    }
    out.push('</svg>');
    return out.join('');
  }

  function renderTemplates(app) {
    var host = global.document.getElementById('template-grid');
    if (!host) return;
    var list = (global.NP_TEMPLATES || []).slice();
    try {
      var own = (NP.model.userTemplates && NP.model.userTemplates()) || [];
      for (var u = 0; u < own.length; u++) list.push(own[u]);
    } catch (e) { /* localStorage недоступен */ }
    if (!list.length) {
      host.innerHTML = '<div class="empty">Шаблоны не найдены.</div>';
      return;
    }
    var html = [];
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      var thumb = '';
      try { thumb = templateThumb(NP.model.normalize(t.doc)); } catch (e) { thumb = ''; }
      var inner = '<span class="tpl-thumb">' + thumb + '</span>' +
        '<span class="tpl-name">' + esc(t.name) + '</span>' +
        '<span class="tpl-desc">' + esc(t.desc || '') + '</span>';
      if (t.custom) {
        html.push('<div class="tpl-card tpl-card-custom" data-id="' + esc(t.id) + '" role="button" tabindex="0" title="' +
          esc(t.desc || t.name) + '">' + inner +
          '<button class="icon-btn tpl-del" data-del-tpl="' + esc(t.id) + '" title="Удалить шаблон">✕</button></div>');
      } else {
        html.push('<button class="tpl-card" data-id="' + esc(t.id) + '" title="' + esc(t.desc || t.name) + '">' + inner + '</button>');
      }
    }
    host.innerHTML = html.join('');
  }

  NP.ui.objects = {
    renderList: renderList, renderTemplates: renderTemplates,
    templateThumb: templateThumb, ICON: ICON, esc: esc
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
