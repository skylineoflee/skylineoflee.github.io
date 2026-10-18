// ============================================================
// 抓娃娃机 · 点格成灯  - 工具函数
// ------------------------------------------------------------
// 纯函数 + WebAudio 音效。音效全部用振荡器现场合成，不依赖任何音频文件。
// ============================================================
(function (global) {
  'use strict';

  /* ---------- 数学 ---------- */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function invLerp(a, b, v) { return b === a ? 0 : clamp((v - a) / (b - a), 0, 1); }
  function dist(x1, y1, x2, y2) { var dx = x2 - x1, dy = y2 - y1; return Math.sqrt(dx * dx + dy * dy); }
  function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
  function randFloat(a, b) { return a + Math.random() * (b - a); }

  /* ---------- 可复现随机源 ----------
     ★ 必须用 mulberry32，而不是随手写的 LCG：`s*1103515245` 会超出双精度整数
     范围（>2^53），低位被舍掉后序列退化，量出来的"难度分布"与真实生成器
     完全对不上（探针会全绿而实际命中率只有 2%）。
     同一个种子 ⇒ 同一批公仔谜题，刷新页面不会换题，便于回归核对。 */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function rngInt(rng, a, b) { return a + Math.floor(rng() * (b - a + 1)); }

  /* ---------- 缓动 ---------- */
  var Ease = {
    outCubic: function (t) { var u = 1 - t; return 1 - u * u * u; },
    inOutSine: function (t) { return -(Math.cos(Math.PI * t) - 1) / 2; },
    outBack: function (t) { var c = 1.70158, u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; },
    outElastic: function (t) {
      if (t === 0 || t === 1) return t;
      return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI / 3)) + 1;
    }
  };

  /* ---------- 颜色 ---------- */
  function hex2rgb(h) {
    var v = parseInt(h.slice(1), 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgb2hex(c) {
    return '#' + ((1 << 24) + (cl255(c[0]) << 16) + (cl255(c[1]) << 8) + cl255(c[2])).toString(16).slice(1);
  }
  function cl255(c) { return Math.max(0, Math.min(255, Math.round(c))); }
  /** 按 k(-1..1) 向白/黑提亮并保持色相。既收 '#RRGGBB' 也收 [r,g,b]。 */
  function tone(col, k) {
    var c = (typeof col === 'string') ? hex2rgb(col) : col;
    var f = k >= 0 ? 255 : 0, a = Math.abs(k);
    return [cl255(c[0] + (f - c[0]) * a), cl255(c[1] + (f - c[1]) * a), cl255(c[2] + (f - c[2]) * a)];
  }
  function toneHex(col, k) { return rgb2hex(tone(col, k)); }
  function rgba(c, a) { return 'rgba(' + cl255(c[0]) + ',' + cl255(c[1]) + ',' + cl255(c[2]) + ',' + a + ')'; }

  /* --- HSL 色相旋转：用来派生一整套互相可辨的公仔配色 --- */
  function hex2hsl(hex) {
    var c = hex2rgb(hex).map(function (v) { return v / 255; });
    var mx = Math.max.apply(null, c), mn = Math.min.apply(null, c);
    var h = 0, s = 0, l = (mx + mn) / 2, d = mx - mn;
    if (d > 1e-6) {
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      if (mx === c[0])      h = ((c[1] - c[2]) / d + (c[1] < c[2] ? 6 : 0));
      else if (mx === c[1]) h = ((c[2] - c[0]) / d + 2);
      else                  h = ((c[0] - c[1]) / d + 4);
      h *= 60;
    }
    return [h, s, l];
  }
  function hsl2hex(h, s, l) {
    h = ((h % 360) + 360) % 360;
    var c = (1 - Math.abs(2 * l - 1)) * s;
    var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    var m = l - c / 2, rgb;
    if (h < 60)       rgb = [c, x, 0];
    else if (h < 120) rgb = [x, c, 0];
    else if (h < 180) rgb = [0, c, x];
    else if (h < 240) rgb = [0, x, c];
    else if (h < 300) rgb = [x, 0, c];
    else              rgb = [c, 0, x];
    return rgb2hex([(rgb[0] + m) * 255, (rgb[1] + m) * 255, (rgb[2] + m) * 255]);
  }
  /** 把一整套色板整体旋转 deg 度色相 —— 派生新公仔配色 */
  function rotatePalette(pal, deg) {
    return pal.map(function (p) {
      var a = hex2hsl(p.col), b = hex2hsl(p.dim);
      return {
        col: hsl2hex(a[0] + deg, a[1], a[2]),
        dim: hsl2hex(b[0] + deg, b[1], b[2])
      };
    });
  }
  function hueName(deg) {
    var n = ClawConfig.HUE_NAMES.length;
    var idx = Math.round((((deg % 360) + 360) % 360) / (360 / n)) % n;
    return ClawConfig.HUE_NAMES[idx];
  }

  global.ClawUtil = {
    clamp: clamp, lerp: lerp, invLerp: invLerp, dist: dist,
    randInt: randInt, randFloat: randFloat,
    mulberry32: mulberry32, rngInt: rngInt, Ease: Ease,
    hex2rgb: hex2rgb, rgb2hex: rgb2hex, cl255: cl255, tone: tone, toneHex: toneHex, rgba: rgba,
    hex2hsl: hex2hsl, hsl2hex: hsl2hex, rotatePalette: rotatePalette, hueName: hueName
  };
})(typeof window !== 'undefined' ? window : this);
