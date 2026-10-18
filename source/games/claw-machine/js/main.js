// ============================================================
// 抓娃娃机 · 点格成灯  - 启动
// ============================================================
(function () {
  'use strict';
  function boot() {
    var g = new window.ClawGame.Game();
    window.__clawGame = g;          // 调试用
    g.start();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
