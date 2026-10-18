// ============================================================
// 抓娃娃机 · 点格成灯  - 游玩阶段
// ------------------------------------------------------------
// 玩法与「点格成灯 3D」一致：拖动旋转、点击翻转整片邻域、GF(2) 精确最优。
// 关键差异：**题是锁死的** —— 抓到哪个公仔就只能玩它那一套，
// 没有「换题」。娃娃机的价值就在"你只能拿到你抓到的那个"。
// ============================================================
(function (global) {
  'use strict';

  var CFG = global.ClawConfig, U = global.ClawUtil, SO = global.ClawSolid;
  var SPHERE_R = 1;

  /* ---------- 背景星场 ---------- */
  var STARS = (function () {
    var a = [], s = 987654321;
    var rnd = function () { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    var tint = [[150, 215, 255], [210, 180, 255], [255, 190, 230], [180, 255, 240]];
    for (var i = 0; i < 110; i++) {
      var c = tint[(rnd() * tint.length) | 0];
      a.push({ x: rnd(), y: rnd(), r: 0.4 + rnd() * 1.4, a: 0.18 + rnd() * 0.5, s: 0.004 + rnd() * 0.018,
               c: 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')' });
    }
    return a;
  })();

  /* ==========================================================
     Puzzle
     ========================================================== */
  function Puzzle(toy, opts) {
    this.toy = toy;
    this.opts = opts || {};
    this.ctx = null;
    this.W = 1; this.H = 1;

    /* 谜题直接取公仔自带的那一套，不重新生成 */
    this.state = toy.puzzle.state.slice();
    this.bestMoves = toy.puzzle.weight;
    this.bestTaps = toy.puzzle.taps;
    this.diffIdx = toy.diffIdx;

    this.moves = 0;
    this.history = [];
    this.items = { hint: CFG.ECON.items.hint, reveal: CFG.ECON.items.reveal };
    this.usedItem = false;
    this.solved = false;
    this.hintCell = null;
    this.revealSet = null;
    this.anim = new Float64Array(SO.N).fill(-1e9);

    this.Q = SO.defaultQ();
    this.zoom = 1;
    this.invertX = false; this.invertY = false;
    this.rigid = true; this.aid = false;

    this.view = new SO.CubeView(null);
    this.down = null;
    this.bgTick = 0;
    /* ★★★ 第十四轮 2：视口拟合比例与"要不要自己画背景"都变成可注入的。
       早先 k 里写死 0.90、drawBg 无条件糊一整块不透明渐变 + 星场 —— 于是玩法阶段
       把抓娃娃机一格不剩地盖掉，整个画面像是换了一个游戏。
       现在 fit 由 CFG.PLAY.fit 给（0.62），背景交给 game.js 先画机台。 */
    this.fitBase = (this.opts && this.opts.fit) || CFG.PLAY.fit;
    this.selfBg = !(this.opts && this.opts.bg === false);
  }

  Puzzle.prototype.resize = function (W, H) {
    this.W = W; this.H = H;
    this.view.ctx = this.ctx;
  };

  Puzzle.prototype.now = function () {
    return (typeof performance !== 'undefined' ? performance.now() : Date.now());
  };

  Puzzle.prototype.curOpt = function () {
    var b = new Uint8Array(SO.N);
    for (var i = 0; i < SO.N; i++) b[i] = this.state[i] ? 0 : 1;
    return SO.solve(b);
  };

  Puzzle.prototype.doTap = function (i) {
    if (this.solved || i < 0) return;
    var set = SO.TOPO.adj[i];
    for (var s = 0; s < set.length; s++) {
      this.state[set[s]] ^= 1;
      this.anim[set[s]] = this.now();
    }
    this.history.push(i);
    this.moves++;
    this.hintCell = null; this.revealSet = null;
    if (this.state.every(function (v) { return v === 1; })) this.win();
    if (this.opts.onChange) this.opts.onChange(this);
  };

  Puzzle.prototype.win = function () {
    this.solved = true;
    var perfect = CFG.RULES.perfectAt(this.moves, this.bestMoves) && !this.usedItem;
    if (this.opts.onSolved) {
      this.opts.onSolved({
        moves: this.moves, best: this.bestMoves, perfect: perfect,
        stars: CFG.RULES.starFor(this.moves, this.bestMoves)
      });
    }
  };

  /* ---------- 动作 ---------- */
  Puzzle.prototype.act = function (a) {
    var i, set;
    if (a === 'reset') { this.Q = SO.defaultQ(); this.zoom = 1; return; }
    if (this.solved) return;
    if (a === 'undo') {
      if (!this.history.length) return;
      i = this.history.pop();
      set = SO.TOPO.adj[i];
      for (var s = 0; s < set.length; s++) {
        this.state[set[s]] ^= 1;
        this.anim[set[s]] = this.now();
      }
      this.moves = Math.max(0, this.moves - 1);
      this.hintCell = null; this.revealSet = null;
    } else if (a === 'hint') {
      if (this.items.hint <= 0) return;
      var o = this.curOpt();
      if (!o || !o.taps) return;
      var on = [];
      for (i = 0; i < o.taps.length; i++) if (o.taps[i]) on.push(i);
      if (!on.length) return;
      /* ★★★ 第十四轮 3：只能挑**当前看得见**的那一格。
         早先是从整条解法里随机取 —— 而球体一次只露三个面，解法里的格子约一半
         在背面，于是提示框画在了玩家看不见的那一面，看起来还是"按了没反应"。
         量过：toy#3 的最优解 12 格里抽到 hintCell=10，正落在背面（可见高亮 = 0）。
         ★ cellNormalZ 只依赖 view.q，而 q 每帧由 draw() 刷一次；setQ 是纯赋值，
           这里补一次就能拿到"玩家此刻真正看到的"那一面，不需要另存缓存。 */
      this.view.setQ(this.Q);
      var vis = [];
      for (i = 0; i < on.length; i++) if (this.view.cellNormalZ(on[i]) > 0.02) vis.push(on[i]);
      var pick = vis.length ? vis : on;        // 极端朝向（只看得到一个面）才退回全集
      this.hintCell = pick[(Math.random() * pick.length) | 0];
      this.revealSet = null;
      this.items.hint--; this.usedItem = true;
    } else if (a === 'reveal') {
      if (this.items.reveal <= 0) return;
      var o2 = this.curOpt();
      if (!o2 || !o2.taps) return;
      this.revealSet = Uint8Array.from(o2.taps);
      this.hintCell = null;
      this.items.reveal--; this.usedItem = true;
    }
    if (this.opts.onChange) this.opts.onChange(this);
  };

  /* ---------- 输入 ---------- */
  Puzzle.prototype.pointerDown = function (x, y) {
    this.down = { x: x, y: y, t: this.now(), drag: false };
  };
  Puzzle.prototype.pointerMove = function (x, y) {
    if (!this.down) return;
    var dx = x - this.down.x, dy = y - this.down.y;
    if (!this.down.drag) {
      if (Math.hypot(dx, dy) < 8) return;
      this.down.drag = true;
    }
    /* 右乘！Q·R(轴,角) 才是"先在物体自身坐标系里转，再投影"。
       左乘的话生效的轴是世界系那条轴本身，屏幕竖轴就废了。 */
    var S = SO, sens = 0.006;
    if (dx) this.Q = S.qNorm(S.qMul(this.Q, S.qAxis(S.qUnrot(this.Q, S.AXIS_Y), dx * sens * (this.invertX ? -1 : 1))));
    if (dy) this.Q = S.qNorm(S.qMul(this.Q, S.qAxis(S.qUnrot(this.Q, S.AXIS_X), dy * sens * (this.invertY ? -1 : 1))));
    this.down.x = x; this.down.y = y;
  };
  Puzzle.prototype.pointerUp = function (x, y) {
    if (!this.down) return;
    var d = this.down; this.down = null;
    if (d.drag) return;
    if (this.now() - d.t > 600) return;
    this.doTap(SO.hitCell(this.view, x, y));
  };

  /* ---------- 面完成判定 ---------- */
  Puzzle.prototype.faceDone = function (f) {
    for (var i = 0; i < SO.N; i++) {
      if (SO.TOPO.cells[i].f === f && this.state[i] !== 1) return false;
    }
    return true;
  };

  /* ==========================================================
     绘制
     ========================================================== */
  Puzzle.prototype.drawBg = function (t) {
    var ctx = this.ctx, W = this.W, H = this.H;
    var g = ctx.createRadialGradient(W * 0.5, H * 0.38, 0, W * 0.5, H * 0.44, Math.max(W, H) * 0.85);
    g.addColorStop(0, '#1D1654');
    g.addColorStop(0.45, '#0C0C2C');
    g.addColorStop(1, '#03030A');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    for (var i = 0; i < STARS.length; i++) {
      var s = STARS[i];
      var sx = ((s.x + t * s.s) % 1.2 - 0.1) * W;
      var sy = ((s.y - t * s.s * 0.35) % 1.2 - 0.1) * H;
      ctx.fillStyle = s.c.replace('rgb(', 'rgba(').replace(')',
        ',' + (s.a * (0.6 + 0.4 * Math.sin(t * 0.0016 + s.x * 30))).toFixed(3) + ')');
      ctx.fillRect(sx, sy, s.r, s.r);
    }
    /* 扫描线 */
    ctx.fillStyle = 'rgba(0,0,0,0.14)';
    for (var y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
  };

  Puzzle.prototype.draw = function (t) {
    var ctx = this.ctx, W = this.W, H = this.H;
    if (this.selfBg) this.drawBg(++this.bgTick);

    /* 视口拟合：刚性缩放取常数，物体原地转、大小恒定，永不切边。
       ★ 第十四轮 2：0.90 / 0.78 换成 fitBase（CFG.PLAY.fit = 0.62）与它的 0.87 折算。
         量过 1280×554：0.90 → 499px，而机台本体只有 470px 宽，立方体比整台机器
         还大 —— 留不下"背景"。0.62 → 344px，机台从四周把立方体框起来。 */
    var v = this.view;
    v.ctx = ctx;
    v.setQ(this.Q);
    var k = this.rigid ? Math.min(W, H) * this.fitBase / (2 * SPHERE_R) * this.zoom
                       : Math.min(W, H) * this.fitBase * 0.87 * this.zoom;
    v.setViewport(W / 2, H / 2, k);
    v.updateLight();

    /* 翻转脉冲：正在翻的贴纸短暂发光 */
    var DUR = 300, nw = this.now();
    var toy = { faceCol: this.toy.faceCol, state: this.state };
    /* 复用 drawToy 前先处理动画脉冲：把正在翻的格临时提亮 */
    var pulse = {};
    for (var i = 0; i < SO.N; i++) {
      var tt = (nw - this.anim[i]) / DUR;
      if (tt >= 0 && tt < 1) pulse[i] = Math.sin(tt * Math.PI);
    }
    /* ★★★ 第十四轮 3：hl / revealSet 必须挂在**第三个参数**（选项）上。
       早先把它们挂在第二个参数 toy 上 —— 而 drawToy 读的是 o.hl / o.revealSet
       （solid.js 的 @param o 写得很清楚：{ detail, hl, hlColor, dim }）。
       于是提示和透视的**状态全是对的**（hintCell 设上了、道具数也照扣），
       只是高亮一条都没画出来，表现出来就是"点了没反应"。
       ★ 量过：act("hint") 后 hintCell=23，act("reveal") 后 revealSet 12 个亮，
         但那一帧里 #FFE45C 的描边 op 数 = 0。 */
    SO.drawToy(v, toy, {
      detail: 'full',
      hl: this.hintCell,
      revealSet: this.revealSet,
      hlColor: '#FFE45C'
    });
    if (Object.keys(pulse).length) {
      /* 脉冲画在贴纸之上：重画一遍正在翻的格，只画白色描边 */
      for (var j = 0; j < SO.N; j++) {
        var e = pulse[j];
        if (!e) continue;
        if (v.cellNormalZ(j) <= 0.02) continue;
        var pts = v.cellScreen(j);
        ctx.save();
        ctx.globalAlpha = e;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2.4; ctx.lineJoin = 'round';
        SO.pathRound(ctx, pts, 0.24);
        ctx.stroke();
        ctx.restore();
      }
    }

    /* 色弱辅助：面标记 */
    if (this.aid) {
      var glyphs = ['▲', '▼', '●', '■', '◀', '▶'];
      var f = 0;
      for (var ff = 0; ff < 6; ff++) {
        if (v.faceNormalZ(ff) > 0.02) {
          /* 借用该面最靠前的格子定位 */
          var bestI = -1, bestZ = -9;
          for (var c = 0; c < SO.N; c++) {
            if (SO.TOPO.cells[c].f !== ff) continue;
            if (v.cellNormalZ(c) <= 0.02) continue;
            var n = SO.qRot(this.Q, SO.TOPO.faces[ff].n).z;
            if (n > bestZ) { bestZ = n; bestI = c; }
          }
          if (bestI >= 0) {
            var p = v.cellScreen(bestI);
            var cx = 0, cy = 0;
            for (var q = 0; q < p.length; q++) { cx += p[q].x; cy += p[q].y; }
            cx /= p.length; cy /= p.length;
            var on = this.state[bestI] === 1;
            ctx.fillStyle = on ? 'rgba(0,0,0,.5)' : 'rgba(255,255,255,.3)';
            ctx.font = Math.max(9, k * 0.16) + 'px sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(glyphs[ff], cx, cy);
          }
        }
      }
      f++;
    }

    /* 通关呼吸 */
    if (this.solved) {
      ctx.save();
      ctx.globalAlpha = 0.10 + 0.05 * Math.sin(nw / 260);
      ctx.fillStyle = '#FFE45C';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  };

  global.ClawPuzzle = { Puzzle: Puzzle };
})(typeof window !== 'undefined' ? window : this);
