/* Нодония — диагностика: перехват необработанных ошибок, отчёт для поддержки, регистрация офлайн-кэша.
   Загружается первым и не зависит от остального кода. */
(function (G) {
  'use strict';
  const ND = G.ND = G.ND || {};
  const D = ND.diag = { errors: [], max: 30, lastToast: 0 };
  D.add = function (kind, msg, stack) {
    D.errors.push({ t: new Date().toISOString(), kind, msg: String(msg).slice(0, 300), stack: String(stack || '').split('\n').slice(0, 6).join('\n') });
    if (D.errors.length > D.max) D.errors.shift();
    const now = Date.now();
    if (ND.ui && ND.ui.toast && now - D.lastToast > 4000) { D.lastToast = now; ND.ui.toast('Произошла ошибка: ' + String(msg).slice(0, 120) + ' (Справка → Диагностика)', 'bad', 5000); }
  };
  D.report = function () {
    let scheme = null; try { const c = ND.ui && ND.ui.cur; scheme = c && c.getScheme ? c.getScheme() : null; } catch (e) { }
    return JSON.stringify({ app: 'nodonia', version: ND.version, time: new Date().toISOString(), ua: G.navigator && navigator.userAgent, section: ND.ui && ND.ui.curKey, scheme, errors: D.errors }, null, 1);
  };
  if (typeof G.addEventListener === 'function') {
    G.addEventListener('error', e => D.add('error', e.message, e.error && e.error.stack));
    G.addEventListener('unhandledrejection', e => D.add('promise', (e.reason && e.reason.message) || e.reason, e.reason && e.reason.stack));
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) G.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => { }); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
