/* NP.ui.modal / toast / confirm — диалоги и уведомления. */
(function (global) {
  'use strict';

  var NP = global.NP = global.NP || {};
  NP.ui = NP.ui || {};

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function root() {
    var el = global.document.getElementById('modal-root');
    if (!el) { el = global.document.createElement('div'); el.id = 'modal-root'; global.document.body.appendChild(el); }
    return el;
  }

  /* Модальное окно. Возвращает {el, close}. */
  function modal(opts) {
    opts = opts || {};
    var host = root();
    var backdrop = global.document.createElement('div');
    backdrop.className = 'modal-backdrop';
    var box = global.document.createElement('div');
    box.className = 'modal' + (opts.wide ? ' modal-wide' : '');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');

    var head = global.document.createElement('div');
    head.className = 'modal-head';
    head.innerHTML = '<h2 class="modal-title">' + escapeHtml(opts.title || '') + '</h2>';
    var closeBtn = global.document.createElement('button');
    closeBtn.className = 'icon-btn modal-close';
    closeBtn.title = 'Закрыть';
    closeBtn.innerHTML = '✕';
    head.appendChild(closeBtn);

    var body = global.document.createElement('div');
    body.className = 'modal-body';
    if (typeof opts.body === 'function') {
      var r = opts.body(body);
      if (r && typeof r.then === 'function') { /* асинхронно — не ждём */ }
    } else if (typeof opts.body === 'string') {
      body.innerHTML = opts.body;
    }

    var foot = global.document.createElement('div');
    foot.className = 'modal-foot';
    var api = { el: box, body: body, close: close };
    var buttons = opts.buttons || [{ label: 'Закрыть' }];
    buttons.forEach(function (b) {
      var btn = global.document.createElement('button');
      btn.className = 'btn' + (b.primary ? ' btn-primary' : '') + (b.danger ? ' btn-danger' : '');
      btn.textContent = b.label;
      if (b.title) btn.title = b.title;
      btn.addEventListener('click', function () {
        var res = b.onClick ? b.onClick(api) : null;
        if (res !== false) close();
      });
      foot.appendChild(btn);
    });

    box.appendChild(head);
    box.appendChild(body);
    if (buttons.length) box.appendChild(foot);
    backdrop.appendChild(box);
    host.appendChild(backdrop);
    host.style.pointerEvents = 'auto';

    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      backdrop.classList.add('is-closing');
      setTimeout(function () { if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop); }, 120);
      global.document.removeEventListener('keydown', onKey, true);
      if (opts.onClose) opts.onClose();
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      else if (e.key === 'Enter' && e.target && e.target.tagName !== 'TEXTAREA' && !e.ctrlKey) {
        var primary = foot.querySelector('.btn-primary');
        if (primary) { e.preventDefault(); primary.click(); }
      }
    }
    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('mousedown', function (e) { if (e.target === backdrop) close(); });
    global.document.addEventListener('keydown', onKey, true);

    var firstInput = body.querySelector('input,select,textarea,button');
    if (firstInput) setTimeout(function () { try { firstInput.focus(); } catch (e) { } }, 30);
    return api;
  }

  /* Уведомление. kind: 'ok' | 'warn' | 'error' | 'info' */
  function toast(msg, kind, ms) {
    var host = global.document.getElementById('toast-root');
    if (!host) {
      host = global.document.createElement('div');
      host.id = 'toast-root';
      global.document.body.appendChild(host);
    }
    /* одновременно не больше трёх плашек — старые убираем */
    while (host.children.length >= 3) host.removeChild(host.firstChild);
    var el = global.document.createElement('div');
    el.className = 'toast toast-' + (kind || 'info');
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(function () {
      el.classList.add('is-hiding');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
    }, ms == null ? 3400 : ms);
    return el;
  }

  function confirmDlg(title, message, okLabel) {
    return new Promise(function (resolve) {
      var done = false;
      modal({
        title: title,
        body: '<p class="modal-text">' + escapeHtml(message) + '</p>',
        buttons: [
          { label: 'Отмена' },
          { label: okLabel || 'Продолжить', primary: true, onClick: function () { done = true; resolve(true); } }
        ],
        onClose: function () { if (!done) resolve(false); }
      });
    });
  }

  function promptText(title, label, value, hint) {
    return new Promise(function (resolve) {
      var done = false;
      var m = modal({
        title: title,
        body: '<div class="field"><label class="field-label">' + escapeHtml(label) + '</label>' +
          '<input class="input" id="prompt-input" type="text" value="' + escapeHtml(value || '') + '"></div>' +
          (hint ? '<p class="hint">' + escapeHtml(hint) + '</p>' : ''),
        buttons: [
          { label: 'Отмена' },
          {
            label: 'ОК', primary: true, onClick: function () {
              done = true;
              var inp = m.body.querySelector('#prompt-input');
              resolve(inp ? inp.value : '');
            }
          }
        ],
        onClose: function () { if (!done) resolve(null); }
      });
    });
  }

  NP.ui.escapeHtml = escapeHtml;
  NP.ui.modal = modal;
  NP.ui.toast = toast;
  NP.ui.confirm = confirmDlg;
  NP.ui.promptText = promptText;
})(typeof globalThis !== 'undefined' ? globalThis : this);
