/* NP — точка входа: инициализация приложения после загрузки страницы. */
(function (global) {
  'use strict';

  function showFatal(err) {
    var msg = 'Не удалось запустить приложение: ' + (err && err.message ? err.message : err);
    try {
      if (global.NP && global.NP.ui && global.NP.ui.toast) { global.NP.ui.toast(msg, 'error', 12000); return; }
    } catch (e) { /* ignore */ }
    var d = global.document.createElement('div');
    d.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:99999;background:#fdecec;border:1px solid #f3b7b7;' +
      'color:#8a1f1f;padding:12px 16px;border-radius:8px;font:13px/1.4 system-ui,sans-serif;white-space:pre-wrap';
    d.textContent = msg;
    global.document.body.appendChild(d);
  }

  function boot() {
    global.addEventListener('error', function (e) {
      if (!e || !e.message) return;
      if (global.console && global.console.error) global.console.error(e.message, e.filename, e.lineno);
    });
    try {
      if (!global.NP || !global.NP.ui || !global.NP.ui.app) throw new Error('модули приложения не загрузились');
      global.NP.ui.app.init();
    } catch (err) {
      if (global.console && global.console.error) global.console.error(err);
      showFatal(err);
    }
  }

  if (global.document.readyState === 'loading') {
    global.document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
