// ============================================================
// 抓娃娃机 · 点格成灯  - 正六面体内核
// ------------------------------------------------------------
// 移植自「点格成灯 3D」的立方体部分：
//   · 面细分（每个面 3×3 → 共 54 张贴纸）
//   · 邻域 = 细分网格里共边的两格（含自身）
//   · GF(2) 高斯消元 + 枚举零空间取最小权重解
//   · 四元数朝向 + 正交投影 + 赛璐璐平涂渲染
// ------------------------------------------------------------
// 与原版的唯一结构性差别：渲染器不再用模块级全局 ctx/fit，
// 而是收进 CubeView 实例。机台阶段要同时画满一柜公仔（各自位姿），
// 玩法阶段要画 1 个大方块（可命中测试），两种用法共用同一份代码。
// ============================================================
(function (global) {
  'use strict';

  var CFG = global.ClawConfig;
  var U = global.ClawUtil;
  var S = CFG.CUBE;

  /* ==========================================================
     1. 面细分
     ========================================================== */
  /* 相邻两面在公共棱上的细分点必须并成同一个顶点，否则网格不闭合、
     邻接会在棱上断开 —— 所以按坐标（6 位小数）归并。 */
  function mix3(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  function subdivideQuad(P, k, intern) {
    var G = [], out = [];
    for (var i = 0; i <= k; i++) {
      G.push([]);
      for (var j = 0; j <= k; j++) {
        var t = i / k, u = j / k;
        G[i].push(intern(mix3(mix3(P[0], P[1], t), mix3(P[3], P[2], t), u)));
      }
    }
    for (var a = 0; a < k; a++) {
      for (var b = 0; b < k; b++) out.push([G[a][b], G[a + 1][b], G[a + 1][b + 1], G[a][b + 1]]);
    }
    return out;
  }

  /* ==========================================================
     2. 拓扑：格子 / 邻接 / 面 / 棱
     ========================================================== */
  function buildSolid() {
    var vmap = new Map(), polys = [];
    for (var f = 0; f < S.F.length; f++) {
      var ring = S.F[f].map(function (i) { return S.V[i]; });
      subdivideQuad(ring, S.sub.quad, function (p) {
        var key = p[0].toFixed(6) + ',' + p[1].toFixed(6) + ',' + p[2].toFixed(6);
        if (!vmap.has(key)) vmap.set(key, { id: vmap.size, p: p.slice() });
        return vmap.get(key).id;
      }).forEach(function (v) { polys.push({ v: v, f: f }); });
    }

    /* 共边的两格互为邻居。先按棱收集，再两两配对。 */
    var eMap = new Map();
    polys.forEach(function (p, i) {
      for (var q = 0; q < p.v.length; q++) {
        var a = p.v[q], b = p.v[(q + 1) % p.v.length];
        var ek = a < b ? a + ',' + b : b + ',' + a;
        if (!eMap.has(ek)) eMap.set(ek, []);
        eMap.get(ek).push(i);
      }
    });
    var adj = polys.map(function (_, i) { return [i]; });
    eMap.forEach(function (list) {
      for (var a = 0; a < list.length; a++) {
        for (var b = a + 1; b < list.length; b++) {
          adj[list[a]].push(list[b]); adj[list[b]].push(list[a]);
        }
      }
    });
    /* ★ 必须去重：一对格子只该在邻域里出现一次。
       applyFlip 是逐项 toggle，重复项翻两次等于没翻，会静默破坏规则。 */
    for (var i = 0; i < adj.length; i++) {
      if (adj[i].length < 3) continue;
      var seen = new Set([i]), uniq = [i];
      for (var j = 0; j < adj[i].length; j++) {
        var v = adj[i][j];
        if (!seen.has(v)) { seen.add(v); uniq.push(v); }
      }
      adj[i] = uniq;
    }

    var faces = S.F.map(function (ring, f) {
      var c = ring.reduce(function (a, i) {
        return [a[0] + S.V[i][0] / ring.length, a[1] + S.V[i][1] / ring.length, a[2] + S.V[i][2] / ring.length];
      }, [0, 0, 0]);
      var m = Math.hypot(c[0], c[1], c[2]) || 1;
      return { n: [c[0] / m, c[1] / m, c[2] / m], c: c, ring: ring };
    });

    var edges = [], seenE = new Set();
    S.F.forEach(function (ring) {
      for (var q = 0; q < ring.length; q++) {
        var a = ring[q], b = ring[(q + 1) % ring.length];
        var ek = a < b ? a + ',' + b : b + ',' + a;
        if (seenE.has(ek)) continue;
        seenE.add(ek); edges.push([a, b]);
      }
    });

    return {
      cells: polys, adj: adj, faces: faces, edges: edges,
      verts: Array.from(vmap.values()).map(function (x) { return x.p; }),
      n: polys.length
    };
  }

  var TOPO = buildSolid();
  var N = TOPO.n;                                  // 54

  /* ==========================================================
     3. GF(2) 求解
     ========================================================== */
  /* A[c] = 点第 c 格时的翻转集合（行向量）。 */
  var A = TOPO.adj.map(function (s) {
    var r = new Uint8Array(N);
    for (var i = 0; i < s.length; i++) r[s[i]] = 1;
    return r;
  });

  function rankOf() {
    var M = A.map(function (r) { return Uint8Array.from(r); });
    var rk = 0;
    for (var c = 0; c < N && rk < N; c++) {
      var p = -1;
      for (var i = rk; i < N; i++) if (M[i][c]) { p = i; break; }
      if (p < 0) continue;
      var t = M[rk]; M[rk] = M[p]; M[p] = t;
      for (var j = 0; j < N; j++) {
        if (j !== rk && M[j][c]) for (var k = c; k < N; k++) M[j][k] ^= M[rk][k];
      }
      rk++;
    }
    return rk;
  }
  var RANK = rankOf();
  var NULLITY = N - RANK;                          // 立方体 = 6 ⇒ 每局面 64 个解

  /** 一组落子 → 翻转结果（异或叠加） */
  function applyMoves(sel) {
    var b = new Uint8Array(N);
    for (var c = 0; c < N; c++) {
      if (!sel[c]) continue;
      var row = A[c];
      for (var i = 0; i < N; i++) if (row[i]) b[i] ^= 1;
    }
    return b;
  }

  /** 解 Ax = b，取最小权重解。零空间维数 ≤20 时枚举全部 2^nullity 个解，取精确最优。 */
  function solve(b) {
    var M = A.map(function (row, rw) {
      var r = new Uint8Array(N + 1);
      r.set(row); r[N] = b[rw] ? 1 : 0;
      return r;
    });
    var piv = {}, r = 0;
    for (var c = 0; c < N && r < N; c++) {
      var p = -1;
      for (var i = r; i < N; i++) if (M[i][c]) { p = i; break; }
      if (p < 0) continue;
      var t = M[r]; M[r] = M[p]; M[p] = t;
      for (var j = 0; j < N; j++) {
        if (j !== r && M[j][c]) for (var k = c; k <= N; k++) M[j][k] ^= M[r][k];
      }
      piv[c] = r++;
    }
    for (var i2 = r; i2 < N; i2++) if (M[i2][N]) return null;    // 无解

    var P = [], Fr = [];
    for (var c2 = 0; c2 < N; c2++) (piv[c2] !== undefined ? P : Fr).push(c2);

    var part = new Uint8Array(N);
    for (var q = 0; q < P.length; q++) if (M[piv[P[q]]][N]) part[P[q]] = 1;

    var bas = Fr.map(function (fc) {
      var v = new Uint8Array(N);
      v[fc] = 1;
      for (var q2 = 0; q2 < P.length; q2++) if (M[piv[P[q2]]][fc]) v[P[q2]] = 1;
      return v;
    });

    function wt(v) { var s = 0; for (var i = 0; i < N; i++) s += v[i]; return s; }

    var bw = wt(part), best = part, exact = Fr.length <= 20;
    if (exact && Fr.length > 0) {
      var lim = 1 << Fr.length, cur = new Uint8Array(N);
      for (var mk = 1; mk < lim; mk++) {
        cur.set(part);
        for (var k2 = 0; k2 < Fr.length; k2++) {
          if ((mk >>> k2) & 1) { var bv = bas[k2]; for (var j2 = 0; j2 < N; j2++) cur[j2] ^= bv[j2]; }
        }
        var w = wt(cur);
        if (w < bw) { bw = w; best = cur.slice(); }
      }
    }
    return { weight: bw, taps: best, exact: exact };
  }

  /** 出题：从「全亮态」点 w 下 ⇒ 必有解。
   *  ★ 必须用传入的 rng（本模块自己的 mulberry32），不要在调用方另写随机源。 */
  function buildPuzzle(rng, lo, hi) {
    for (var attempt = 0; attempt < 600; attempt++) {
      var w = U.rngInt(rng, lo, hi);
      var sel = new Uint8Array(N), used = new Set(), cnt = 0;
      while (cnt < w) {
        var c = U.rngInt(rng, 0, N - 1);
        if (!used.has(c)) { used.add(c); sel[c] = 1; cnt++; }
      }
      var b = applyMoves(sel), sol = solve(b);
      if (!sol || !sol.exact) continue;
      if (sol.weight < lo || sol.weight > hi) continue;
      return {
        state: Array.prototype.map.call(b, function (v) { return v ? 0 : 1; }),
        weight: sol.weight,
        taps: Array.prototype.slice.call(sol.taps)
      };
    }
    /* 兜底：单点题必可解 */
    var s1 = new Uint8Array(N); s1[0] = 1;
    var b1 = applyMoves(s1), sol1 = solve(b1);
    return {
      state: Array.prototype.map.call(b1, function (v) { return v ? 0 : 1; }),
      weight: sol1.weight,
      taps: Array.prototype.slice.call(sol1.taps)
    };
  }

  /* ==========================================================
     4. 四元数
     ========================================================== */
  var AXIS_X = { x: 1, y: 0, z: 0 }, AXIS_Y = { x: 0, y: 1, z: 0 }, AXIS_Z = { x: 0, y: 0, z: 1 };
  function qAxis(ax, ang) {
    var h = ang / 2, s = Math.sin(h);
    return { x: ax.x * s, y: ax.y * s, z: ax.z * s, w: Math.cos(h) };
  }
  function qMul(a, b) {
    return {
      x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
      y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
      z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
      w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
    };
  }
  function qRot(q, v) {
    var tx = 2 * (q.y * v.z - q.z * v.y),
        ty = 2 * (q.z * v.x - q.x * v.z),
        tz = 2 * (q.x * v.y - q.y * v.x);
    return {
      x: v.x + q.w * tx + (q.y * tz - q.z * ty),
      y: v.y + q.w * ty + (q.z * tx - q.x * tz),
      z: v.z + q.w * tz + (q.x * ty - q.y * tx)
    };
  }
  function qUnrot(q, v) { return qRot({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, v); }
  function qNorm(q) {
    var m = Math.hypot(q.x, q.y, q.z, q.w) || 1;
    return { x: q.x / m, y: q.y / m, z: q.z / m, w: q.w / m };
  }
  function qFromEuler(yaw, pitch, roll) {
    return qNorm(qMul(qMul(qAxis(AXIS_Y, yaw), qAxis(AXIS_X, pitch)), qAxis(AXIS_Z, roll)));
  }
  /** 初始 3/4 视角（与点格成灯一致） */
  function defaultQ() { return qNorm(qMul(qAxis(AXIS_X, 0.42), qAxis(AXIS_Y, -0.62))); }

  /* ==========================================================
     5. 光照 / 赛璐璐常量（沿用点格成灯）
     ========================================================== */
  function unit(v) { var m = Math.hypot(v[0], v[1], v[2]); return [v[0] / m, v[1] / m, v[2] / m]; }
  var LIGHT = unit([-0.46, 0.80, 0.40]);
  var FILL  = unit([0.70, 0.05, 0.45]);
  var KW = 0.78, KF = 0.40;
  var PLASTIC = '#2E3A66';
  var INK = '#080A16';
  var BANDS = [-0.46, -0.16, 0.10, 0.26];
  var BBANDS = [-0.24, -0.08, 0.06, 0.20];
  /* ★ 满柜公仔专用的一档：比 BANDS 拉开得更狠。
     旧版三层 42 只、每只 30px，视觉上没有"看清一个面"的余地，只有**明暗差**
     能说明这是个立体的东西。量过当时机台上 42 只公仔的可见面，lambert 只有五档：
       0.000 (25%) / 0.336 / 0.357 / 0.526 / 0.644
     CUTS 把它们分成四档（0.336 与 0.357 落进同一档，差 0.02，本来就看不出差别），
     于是"背光面 / 侧光面 / 顺光面 / 顶光面"四档亮度，一眼能分。 */
  var SBANDS = [-0.46, -0.18, 0.10, 0.34];
  var CUTS = [0.62, 0.40, 0.18];
  function bandOf(sh) { return sh >= CUTS[0] ? 3 : sh >= CUTS[1] ? 2 : sh >= CUTS[2] ? 1 : 0; }

  function lambert(f) {
    var n = TOPO.faces[f].n;
    return KW * Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2])
         + KF * Math.max(0, n[0] * FILL[0] + n[1] * FILL[1] + n[2] * FILL[2]);
  }

  /* ==========================================================
     6. CubeView —— 可复用的 3D 视口
     ========================================================== */
  /**
   * @param ctx   CanvasRenderingContext2D
   * 视口由 setViewport(ox, oy, k) 显式给定；机台与玩法各自摆自己的位置。
   * 投影是正交的：相机空间 z 就是深度，画的时候按 z 从远到近排。
   */
  function CubeView(ctx) {
    this.ctx = ctx;
    this.ox = 0; this.oy = 0; this.k = 1;
    this.q = defaultQ();
    this.lightScreen = { x: -1, y: 0 };
  }
  CubeView.prototype.setViewport = function (ox, oy, k) {
    this.ox = ox; this.oy = oy; this.k = k;
  };
  CubeView.prototype.setQ = function (q) { this.q = q; };
  CubeView.prototype.rot = function (p) { return qRot(this.q, p); };
  CubeView.prototype.proj  = function (x, y) { return this.ox + x * this.k; };
  CubeView.prototype.projY = function (y) { return this.oy - y * this.k; };
  CubeView.prototype.updateLight = function () {
    var r = qRot(this.q, { x: LIGHT[0], y: LIGHT[1], z: LIGHT[2] });
    var m = Math.hypot(r.x, r.y) || 1;
    this.lightScreen = { x: r.x / m, y: -r.y / m };
  };
  CubeView.prototype.faceNormalZ = function (f) {
    var n = TOPO.faces[f].n;
    return qRot(this.q, { x: n[0], y: n[1], z: n[2] }).z;
  };
  CubeView.prototype.cellNormalZ = function (i) {
    return this.faceNormalZ(TOPO.cells[i].f);
  };
  /** 格子 i 的多边形 → 屏幕点 */
  CubeView.prototype.cellScreen = function (i) {
    var vs = TOPO.cells[i].v, out = [], cx = 0, cy = 0, cz = 0;
    for (var k = 0; k < vs.length; k++) {
      var p = TOPO.verts[vs[k]];
      cx += p[0]; cy += p[1]; cz += p[2];
    }
    cx /= vs.length; cy /= vs.length; cz /= vs.length;
    for (var j = 0; j < vs.length; j++) {
      var q = TOPO.verts[vs[j]];
      var r = qRot(this.q, { x: q[0], y: q[1], z: q[2] });
      out.push({ x: this.proj(r.x), y: this.projY(r.y) });
    }
    return out;
  };
  /** 该朝向下的漫反射强度（0..1） */
  CubeView.prototype.lambert = function (f) {
    var n = TOPO.faces[f].n;
    return KW * Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2])
         + KF * Math.max(0, n[0] * FILL[0] + n[1] * FILL[1] + n[2] * FILL[2]);
  };

  /** 圆角多边形路径（积木的圆角 = 廉价的倒角） */
  function pathRound(ctx, pts, r) {
    var n = pts.length;
    ctx.beginPath();
    for (var i = 0; i < n; i++) {
      var p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n];
      var d0 = Math.hypot(p0.x - p1.x, p0.y - p1.y) || 1;
      var d1 = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      var rr = Math.min(d0, d1) * r;
      var a = { x: p1.x + (p0.x - p1.x) / d0 * rr, y: p1.y + (p0.y - p1.y) / d0 * rr };
      var b = { x: p1.x + (p2.x - p1.x) / d1 * rr, y: p1.y + (p2.y - p1.y) / d1 * rr };
      if (i) ctx.lineTo(a.x, a.y); else ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(p1.x, p1.y, b.x, b.y);
    }
    ctx.closePath();
  }

  /**
   * 正多面体在该朝向下投影出来的**轮廓**。
   * @param view  CubeView（已设好视口与朝向）
   * @param scale 轮廓相对本体的放大倍率（>1 = 半影外扩）
   * @param dx,dy 屏幕偏移（像素），用来把轮廓挪成"投在背板上的影子"
   *
   * ★ 为什么按质心极角排序就是精确轮廓：凸多面体的正投影一定是凸多边形，
   *   所以 8 个投影顶点按绕质心的角度排一圈，得到的就是它的外边界。
   *   早先想用"边长 × 2/√3 的六边形"去近似 —— 可公仔姿态是随机转过的，
   *   那个六边形根本对不上真轮廓，投影出来就是一块跟本体错位的脏影子。
   */
  function silhouette(view, scale, dx, dy) {
    var out = [], i, k = scale == null ? 1 : scale;
    var ox = dx || 0, oy = dy || 0;
    for (i = 0; i < TOPO.verts.length; i++) {
      var q = TOPO.verts[i];
      var r = qRot(view.q, { x: q[0] * k, y: q[1] * k, z: q[2] * k });
      out.push({ x: view.proj(r.x) + ox, y: view.projY(r.y) + oy });
    }
    var cx = 0, cy = 0;
    for (i = 0; i < out.length; i++) { cx += out[i].x; cy += out[i].y; }
    cx /= out.length; cy /= out.length;
    out.sort(function (a, b) {
      return Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx);
    });
    return out;
  }

  /** 轮廓多边形 → 当前路径 */
  function pathSil(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
  }

  /**
   * 画一个受光的面。
   * @param view  CubeView
   * @param pts   屏幕多边形
   * @param base  基色 '#RRGGBB' 或 [r,g,b]
   * @param f     面号（决定法线 → 漫反射）
   * @param fog   0..1 深度衰减
   * @param o     { shine, ink, bevel, bands, round }
   */
  function paintFace(view, pts, base, f, fog, rr, o) {
    var ctx = view.ctx;
    var cx = 0, cy = 0;
    for (var i = 0; i < pts.length; i++) { cx += pts[i].x; cy += pts[i].y; }
    cx /= pts.length; cy /= pts.length;          // 顶点数恒为 4，但别写死
    var span = 0;
    for (var j = 0; j < pts.length; j++) span = Math.max(span, Math.hypot(pts[j].x - cx, pts[j].y - cy));
    span = Math.max(2, span * 1.5);

    var sh = view.lambert(f);
    var b = bandOf(sh);
    var bands = o.bands || BANDS;

    ctx.fillStyle = U.rgba(U.tone(base, bands[b] * (0.62 + 0.38 * fog)), 1);
    pathRound(ctx, pts, rr); ctx.fill();

    /* 硬边高光：裁到面内画一条斜带。软渐变高光是塑料玩具的标志。 */
    if (o.shine && sh > 0.18) {
      ctx.save();
      pathRound(ctx, pts, rr); ctx.clip();
      var LS = view.lightScreen;
      var g = ctx.createLinearGradient(cx - LS.x * span, cy - LS.y * span, cx + LS.x * span, cy + LS.y * span);
      var a = Math.min(0.42, (sh - 0.18) * 0.85) * fog;
      g.addColorStop(0.00, 'rgba(255,255,255,0)');
      g.addColorStop(0.38, 'rgba(255,255,255,0)');
      g.addColorStop(0.44, 'rgba(255,255,255,' + a.toFixed(3) + ')');
      g.addColorStop(0.60, 'rgba(255,255,255,' + (a * 0.18).toFixed(3) + ')');
      g.addColorStop(0.66, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - span * 1.2, cy - span * 1.2, span * 2.4, span * 2.4);
      ctx.restore();
    }

    if (o.ink) {
      pathRound(ctx, pts, rr);
      ctx.lineWidth = o.ink; ctx.lineJoin = 'round';
      ctx.strokeStyle = U.rgba(U.tone(base, 0.34), 0.30 * fog);
      ctx.stroke();
      pathRound(ctx, pts, rr);
      ctx.lineWidth = o.ink * 0.66; ctx.strokeStyle = INK;
      ctx.stroke();
    }
    return pts;
  }

  /**
   * 画一个公仔。
   * @param view   CubeView（已设好视口与朝向）
   * @param toy    { faceCol:[6色], state:[54], diffIndex }
   * @param o      { detail:'full'|'simple', hl:格子下标, hlColor, dim }
   *
   * detail='simple' 是机台用的轻量档：平涂 + 细边框，不做高光/辉光/棱线，
   * 满柜小方块同屏才跑得动 60fps。玩法阶段用 'full'。
   */
  function drawToy(view, toy, o) {
    o = o || {};
    var ctx = view.ctx;
    var simple = o.detail === 'simple';
    var i, f, cell, pts;

    /* 收集可见面 / 可见格，按相机空间 z 由远及近排序（正交投影下 z 就是深度） */
    var visFaces = [], visCells = [];
    for (f = 0; f < TOPO.faces.length; f++) {
      if (view.faceNormalZ(f) > 0.02) visFaces.push(f);
    }
    for (i = 0; i < N; i++) {
      if (view.cellNormalZ(i) > 0.02) visCells.push(i);
    }
    var zOf = function (idx) {
      var vs = TOPO.cells[idx].v, z = 0;
      for (var q = 0; q < vs.length; q++) {
        var p = TOPO.verts[vs[q]];
        z += qRot(view.q, { x: p[0], y: p[1], z: p[2] }).z;
      }
      return z / vs.length;
    };
    visFaces.sort(function (a, b) { return zOf(a) - zOf(b); });
    visCells.sort(function (a, b) { return zOf(a) - zOf(b); });

    var z0 = visCells.length ? zOf(visCells[0]) : 0;
    var zr = Math.max(1e-3, zOf(visCells[visCells.length - 1]) - z0);
    var fogOf = function (idx) { return 0.52 + 0.48 * ((zOf(idx) - z0) / zr); };

    /* ① 塑料体：面拼成连续表面 */
    if (!simple) {
      for (var fi = 0; fi < visFaces.length; fi++) {
        f = visFaces[fi];
        var fp = TOPO.faces[f].ring.map(function (vi) {
          var r = qRot(view.q, { x: S.V[vi][0], y: S.V[vi][1], z: S.V[vi][2] });
          return { x: view.proj(r.x), y: view.projY(r.y) };
        });
        paintFace(view, fp, PLASTIC, f, fogOf(f), 0.20,
                  { shine: false, ink: 1.6, bands: BBANDS });
      }
    }

    /* ② 贴纸 */
    for (var ci = 0; ci < visCells.length; ci++) {
      i = visCells[ci];
      f = TOPO.cells[i].f;
      var on = toy.state[i] === 1;
      var fc = toy.faceCol[f];
      var base = on ? fc : U.toneHex(fc, -0.70);
      pts = view.cellScreen(i);
      var fog = fogOf(i);

      if (simple) {
        /* ★★★ 第 3 条：轻量档也**逐面给明暗**。
           早先这里是平涂 —— 三张可见面填的是同一个 fc，再加一圈 0.8px 的描边。
           满柜公仔（当时 42 只）这样画出来就是一堆**彩色贴纸**，每只读成一片没有厚度的色块，
           这正是用户说的"公仔堆叠完全看不出立体感"。所以哪怕是最省的那一档，
           也要按这个面自己的法线取一次漫反射、落到四个亮度档上，
           再给最亮那一档补一道顶边硬高光（塑料玩具最省的一笔立体感）。
           ★ 仍不做高光/辉光/棱线：满柜 × 30 格的调用量摆在那儿，
             逐面填色只多一次 lambert 和一次 tone，不增加绘制调用。 */
        var shS = view.lambert(f);
        var bS = bandOf(shS);
        var litS = on ? fc : U.toneHex(fc, -0.66);
        ctx.fillStyle = U.rgba(U.tone(litS, SBANDS[bS] * (0.62 + 0.38 * fog)), 1);
        pathRound(ctx, pts, 0.16); ctx.fill();
        if (bS >= 3) {
          /* 顶边 = 投影后 y 最小的那个顶点，连它两个邻居里更靠上的那条边 */
          var nS = pts.length, bi = 0, hi;
          for (hi = 1; hi < nS; hi++) if (pts[hi].y < pts[bi].y) bi = hi;
          var a1 = pts[(bi + 1) % nS], a2 = pts[(bi - 1 + nS) % nS];
          var t1 = a1.y <= a2.y ? a1 : a2;
          ctx.beginPath();
          ctx.moveTo(pts[bi].x, pts[bi].y); ctx.lineTo(t1.x, t1.y);
          ctx.lineWidth = 1.1; ctx.lineCap = 'round';
          ctx.strokeStyle = U.rgba(U.tone(fc, 0.46), (0.52 * fog).toFixed(3));
          ctx.stroke();
        }
        ctx.lineWidth = 0.8; ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(8,10,22,0.55)';
        pathRound(ctx, pts, 0.16); ctx.stroke();
      } else {
        paintFace(view, pts, base, f, fog, 0.24, { shine: true, ink: 2.8 });
        if (on) {
          var rim = U.tone(fc, 0.42);
          var ga = (0.10 + 0.16 * view.lambert(f)) * fog;
          var rims = [[6, 0.09], [3.4, 0.15], [2.2, 0.30]];
          for (var w = 0; w < rims.length; w++) {
            ctx.lineWidth = rims[w][0]; ctx.lineJoin = 'round';
            ctx.strokeStyle = U.rgba(rim, (rims[w][1] * ga / 0.26).toFixed(3));
            pathRound(ctx, pts, 0.24); ctx.stroke();
          }
        }
      }

      /* 高亮（提示 / 透视 / 命中预览）—— 两档都画 */
      var hl = (o.hl === i) || (o.revealSet && o.revealSet[i]);
      if (hl) {
        ctx.save();
        ctx.lineWidth = simple ? 1.8 : 2.6;
        ctx.strokeStyle = o.hlColor || '#FFE45C';
        ctx.lineJoin = 'round';
        pathRound(ctx, pts, 0.24); ctx.stroke();
        ctx.lineWidth = simple ? 3 : 6;
        ctx.strokeStyle = 'rgba(255,228,92,0.30)';
        pathRound(ctx, pts, 0.24); ctx.stroke();
        ctx.restore();
      }
    }

    /* ③ 棱线：正多面体是凸的，背面棱一定被挡住 —— 两端面都朝后的必须不画 */
    if (!simple) {
      for (var ei = 0; ei < TOPO.edges.length; ei++) {
        var ia = TOPO.edges[ei][0], ib = TOPO.edges[ei][1];
        var fa = -1, fb = -1;
        for (var ff = 0; ff < TOPO.faces.length; ff++) {
          var ring = TOPO.faces[ff].ring;
          /* ★ 必须同时含 ia 与 ib：只查含 ia 的面会把不含这条棱的面也算进来，
             背面棱会被误判成可见棱（症状是转起来看见内部黑线）。 */
          if (ring.indexOf(ia) < 0 || ring.indexOf(ib) < 0) continue;
          if (fa < 0) fa = ff; else { fb = ff; break; }
        }
        if (fb < 0) continue;
        var na = view.faceNormalZ(fa), nb = view.faceNormalZ(fb);
        if (na <= 0.02 && nb <= 0.02) continue;
        var pa = qRot(view.q, { x: S.V[ia][0], y: S.V[ia][1], z: S.V[ia][2] });
        var pb = qRot(view.q, { x: S.V[ib][0], y: S.V[ib][1], z: S.V[ib][2] });
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(view.proj(pa.x), view.projY(pa.y));
        ctx.lineTo(view.proj(pb.x), view.projY(pb.y));
        var both = na > 0.02 && nb > 0.02;
        ctx.lineWidth = both ? 1.6 : 3.4;
        ctx.strokeStyle = both ? 'rgba(10,13,28,0.80)' : 'rgba(4,5,14,0.95)';
        ctx.stroke();
      }
    }

    /* ★ 空气透视：整只盖一层冷暗。画在**本体之后**，所以棱线也跟着压下去 ——
       先盖暗再补棱线的话，那圈亮棱会让压暗的后排照样跳出来。 */
    if (o.dim != null && o.dim < 0.995) {
      var sil = silhouette(view, 1, 0, 0);
      pathSil(ctx, sil);
      ctx.fillStyle = 'rgba(7,10,30,' + Math.min(0.75, (1 - o.dim)).toFixed(3) + ')';
      ctx.fill();
    }
  }

  /** 命中测试：返回离观察者最近的、正对相机的格子下标；没有则 -1。
   *  入参是 CubeView 所在画布上的屏幕坐标。 */
  function hitCell(view, sx, sy) {
    var list = [], i;
    for (i = 0; i < N; i++) {
      if (view.cellNormalZ(i) <= 0.02) continue;
      var q = view.cellScreen(i);
      var zs = qRot(view.q, { x: 0, y: 0, z: 0 });
      /* 用格心深度排序（近的优先）；格心由投影点均值反推代价高，
         这里直接用面的法线深度即可 —— 正交投影下同面各格深度差很小。 */
      list.push({ i: i, z: view.faceNormalZ(TOPO.cells[i].f) });
    }
    list.sort(function (a, b) { return b.z - a.z; });
    for (var j = 0; j < list.length; j++) {
      var poly = view.cellScreen(list[j].i);
      var inside = false;
      for (var a = 0, b = poly.length - 1; a < poly.length; b = a++) {
        if ((poly[a].y > sy) !== (poly[b].y > sy) &&
            sx < (poly[b].x - poly[a].x) * (sy - poly[a].y) / (poly[b].y - poly[a].y) + poly[a].x) {
          inside = !inside;
        }
      }
      if (inside) return list[j].i;
    }
    return -1;
  }

  /* ==========================================================
     导出
     ========================================================== */
  global.ClawSolid = {
    N: N, TOPO: TOPO, A: A, RANK: RANK, NULLITY: NULLITY,
    applyMoves: applyMoves, solve: solve, buildPuzzle: buildPuzzle,
    CubeView: CubeView, drawToy: drawToy, hitCell: hitCell, pathRound: pathRound,
    silhouette: silhouette, pathSil: pathSil,
    AXIS_X: AXIS_X, AXIS_Y: AXIS_Y, AXIS_Z: AXIS_Z,
    qAxis: qAxis, qMul: qMul, qRot: qRot, qUnrot: qUnrot, qNorm: qNorm,
    qFromEuler: qFromEuler, defaultQ: defaultQ,
    tone: U.tone, toneHex: U.toneHex, rgba: U.rgba
  };
})(typeof window !== 'undefined' ? window : this);
