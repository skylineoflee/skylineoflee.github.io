// ============================================================
// 抓娃娃机 · 点格成灯  - 主流程编排
// ------------------------------------------------------------
// 两个阶段共用一块画布：
//   机台阶段 → 摆爪、抓取、抓到哪个公仔
//   游玩阶段 → 玩被抓到的那个公仔自带的谜题（题锁死，不能换）
// 金币是唯一的循环货币：抓一次 -1，通关 +2~+5（按难度，完美再 +1）。
// ============================================================
(function (global) {
  'use strict';

  var CFG = global.ClawConfig, U = global.ClawUtil;
  var $ = function (id) { return document.getElementById(id); };

  function Game() {
    this.cv = $('cv');
    this.ctx = this.cv.getContext('2d');
    this.W = 1; this.H = 1; this.DPR = 1;

    this.sfx = new global.ClawSfx.Sfx();
    this.coins = CFG.ECON.startCoins;
    this.caught = 0;
    this.solvedCount = 0;
    this.perfectCount = 0;
    this.log = [];                 // 抓到的公仔记录（id → 是否解开）
    this.machine = null;
    this.puzzle = null;
    this.currentToy = null;
    this.phase = 'machine';
    this.running = true;
    this.keys = {};
    this.pad = { x: 0, z: 0 };     // 屏幕方向键的按住状态
    this.moveDir = 0;
    this.pendingWin = null;
    this.bgTick = 0;
  }

  /* ==========================================================
     启动
     ========================================================== */
  /* 静态文案里的公仔数量统一从 CFG.TOY_COUNT 派生，避免堆层数改了文案还写死旧数字 */
  Game.prototype.syncStaticCounts = function () {
    var n = CFG.TOY_COUNT;
    var collect = $('collectLabel');
    if (collect) collect.textContent = '收藏（' + n + ' 个公仔，每个谜题都不同）';
    var note = $('cNote');
    if (note) note.textContent = n + ' 个公仔，每个谜题都不一样 —— 全部抓完了。';
    $('leftCount').textContent = n;
    $('cSolved').textContent = '0 / ' + n;
  };

  Game.prototype.start = function () {
    this.syncStaticCounts();
    this.resize();
    var self = this;
    global.addEventListener('resize', function () { self.resize(); });
    this.newMachine();

    var cv = this.cv;
    cv.addEventListener('pointerdown', function (e) {
      self.sfx.unlock();
      try { cv.setPointerCapture(e.pointerId); } catch (err) {}
      var r = cv.getBoundingClientRect();
      var x = e.clientX - r.left, y = e.clientY - r.top;
      if (self.phase === 'play' && self.puzzle) { self.puzzle.pointerDown(x, y); return; }

      /* 机台阶段：先看是不是点在**机身操作件**上（摇杆 / 抓取按钮） */
      self.aimX = null;
      if (self.machine) {
        var hit = self.machine.hitUI(x, y);
        if (hit) {
          self.pressing = hit;
          if (hit.part === 'grab') self.grab();
          else { self.pad.x = hit.dx; self.pad.z = hit.dz; }
          return;
        }
      }
      /* 取奖窗口里已经抓到的公仔：点它才进点格成灯（第 3 条取消了自动跳转，
         但玩法阶段不能变成够不到的死代码，深链 ?toy=N 也照旧能进）。 */
      if (self.machine) {
        var we = self.machine.hitWindow(x, y);
        if (we) { self.aimX = null; self.enterPuzzle(we.toy); return; }
      }
      self.dragAim = true;
    });
    cv.addEventListener('pointermove', function (e) {
      var r = cv.getBoundingClientRect();
      var x = e.clientX - r.left, y = e.clientY - r.top;
      if (self.phase === 'play' && self.puzzle) { self.puzzle.pointerMove(x, y); return; }

      /* 按住摇杆继续推，方向跟着手指走 */
      if (self.pressing && self.pressing.part === 'joy' && self.machine) {
        /* ★ 拖动阶段走 stickDir 而不是 hitUI：摇杆在玻璃柜正下方的台面上，
           "往后推"就是往屏幕上方拖，而屏幕上方正是柜子。起手用 hitUI（柜内不算
           操作件）、拖动用 stickDir（不受这条限制），两套判定缺一不可：
           都用 hitUI 的话杆子一推过头就卡住不动。 */
        var h = self.machine.stickDir(x, y);
        if (h) { self.pad.x = h.dx; self.pad.z = h.dz; }
        return;
      }
      if (self.dragAim && self.machine) {
        /* 玻璃柜内横向拖动 = 左右定位；纵深用摇杆 / 方向键。
           ★ 必须带上爪机当前的 z：透视投影下，同一个屏幕横坐标在前排和后排
             对应的世界 x 差 1/rho 倍，不换算就会出现"拖到左边却把爪机推到最右"。 */
        self.machine.claw.x = U.clamp(self.machine.xAt(x, self.machine.claw.z),
                                      CFG.CABINET.clawMinX, CFG.CABINET.clawMaxX);
      }
    });
    function up(e) {
      var r = cv.getBoundingClientRect();
      if (self.phase === 'play' && self.puzzle) self.puzzle.pointerUp(e.clientX - r.left, e.clientY - r.top);
      if (self.pressing) { self.pressing = null; self.pad.x = 0; self.pad.z = 0; }
      self.releasePress();
      self.dragAim = false;
    }
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', function () {
      self.dragAim = false; self.pressing = null; self.pad.x = 0; self.pad.z = 0;
      self.releasePress();
      if (self.puzzle) self.puzzle.down = null;
    });
    cv.addEventListener('wheel', function (e) {
      if (self.phase !== 'play' || !self.puzzle) return;
      e.preventDefault();
      self.puzzle.zoom = U.clamp(self.puzzle.zoom - e.deltaY * 0.0012, 0.6, 1.8);
    }, { passive: false });

    global.addEventListener('keydown', function (e) {
      self.sfx.unlock();
      self.keys[e.key.toLowerCase()] = true;
      if (e.key === ' ') {
        e.preventDefault();
        if (self.phase === 'machine') self.grab();
        else if (self.puzzle) { self.puzzle.doTap(self.hitNow); }
      }
      if (e.key.toLowerCase() === 'z' && self.phase === 'play' && self.puzzle) self.puzzle.act('undo');
      if (e.key.toLowerCase() === 'r' && self.phase === 'play' && self.puzzle) self.puzzle.act('reset');
      if (e.key.toLowerCase() === 'h' && self.phase === 'play' && self.puzzle) self.puzzle.act('hint');
      if (e.key === 'Escape' && self.phase === 'play') self.quitPuzzle();
    });
    global.addEventListener('keyup', function (e) { self.keys[e.key.toLowerCase()] = false; });

    this.bindUI();
    /* 深链：?toy=N 直接进第 N 个公仔的玩法阶段（也便于逐个核对渲染） */
    (function deepLink() {
      var want = null;
      try {
        if (typeof location !== 'undefined' && location.search) {
          want = new URLSearchParams(location.search).get('toy');
        }
      } catch (e) { /* URLSearchParams 不可用就留在机台阶段 */ }
      if (want === null) return;
      var idx = parseInt(want, 10);
      if (!(idx >= 0 && idx < CFG.TOY_COUNT)) return;
      var toy = self.machine.toys[idx];
      if (toy) self.enterPuzzle(toy);
    })();
    this.loop();
  };

  Game.prototype.resize = function () {
    var r = this.cv.parentElement.getBoundingClientRect();
    this.DPR = Math.min(global.devicePixelRatio || 1, 2.5);
    this.W = Math.max(1, r.width | 0);
    this.H = Math.max(1, r.height | 0);
    this.cv.width = this.W * this.DPR;
    this.cv.height = this.H * this.DPR;
    this.cv.style.width = this.W + 'px';
    this.cv.style.height = this.H + 'px';
    this.ctx.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);
  };

  /* ==========================================================
     机台
     ========================================================== */
  Game.prototype.newMachine = function () {
    var self = this;
    this.machine = new global.ClawMachine.Machine({
      seed: (Date.now() % 100000) | 0,
      sfx: function (k) { self.sfx.play(k); },
      onCatch: function (toy) { self.onCatch(toy); }
    });
    this.phase = 'machine';
    this.puzzle = null;
    this.currentToy = null;
    clearTimeout(this._enterT); this._enterT = null;
    this.syncUI();
  };

  Game.prototype.grab = function () {
    var m = this.machine;
    if (!m || m.claw.state !== 'ready') return;
    if (this.coins <= 0) { this.showGameOver(); return; }
    /* ★★ 第十一轮第 1/3 条：按下去先有**按压反馈**，按不下去时也有**拒绝反馈**。
       早先是无条件 coins-- 再下潜：爪机下面没东西时它会一路扎到柜底空手而归
       （用户原话「向下抓取的时候总是到底」），而币照扣、什么也没发生。
       现在 beginGrab() 先给结论 —— 没对准就返回 false，机器抖一下红圈，币不扣。 */
    if (!m.beginGrab()) { m.denyGrab(); this.syncUI(); return; }
    this.coins--;
    /* 按压量：立刻到底，130ms 后自动回弹。画布上的按钮和 DOM 的"开始抓取"
       走的是同一个 grab()，所以两处反馈完全一致。 */
    m.setGrabPress(true);
    clearTimeout(this._pressT);
    var self = this;
    this._pressT = setTimeout(function () { m.setGrabPress(false); }, 130);
    this.syncUI();
  };

  /* 第十一轮第 1 条：松手 / 指针取消时立刻放掉按压量，不等那个定时器。 */
  Game.prototype.releasePress = function () {
    clearTimeout(this._pressT);
    if (this.machine) this.machine.setGrabPress(false);
  };

  /* 计数仍然是在公仔掉进取奖窗口那一刻才记 —— 跟着画面走，而不是松爪那一刻。
     ★★★ 第十四轮 2：**掉完就自动开始点格成灯**，不再等玩家去点窗口里那只。
       第十一轮第 3 条取消的正是这个自动跳转 —— 那一轮取消的理由是"整个画面
       切到星空 + 立方体"，看着像换了一个游戏。现在机台留在画布上当背景
       （见 draw()），自动进反而是对路的：抓 → 掉 → 直接玩，中间不断。 */
  Game.prototype.onCatch = function (toy) {
    this.caught++;
    this.currentToy = toy;
    this.log.push({ id: toy.id, name: toy.name, solved: false, stars: 0, moves: 0 });
    this.syncUI();
    this.armAutoEnter(toy);
  };

  /* 掉进取奖窗口之后等一小会儿再进玩法，让玩家看见"它掉进去了"这一步。
     三道闸都要过才进：还在机台阶段、玩法没开、而且进的是同一只 ——
     中途按了放弃、或者又抓到了别的，这一个待办就得作废。 */
  Game.prototype.armAutoEnter = function (toy) {
    var self = this;
    clearTimeout(this._enterT);
    this._enterT = setTimeout(function () {
      self._enterT = null;
      if (self.phase !== 'machine' || self.puzzle) return;
      if (self.currentToy !== toy) return;
      self.enterPuzzle(toy);
    }, CFG.PLAY.autoEnterMs);
  };

  Game.prototype.enterPuzzle = function (toy) {
    var self = this;
    /* 自己负责记下当前公仔 —— 早先只由 onCatch 设，深链直接调 enterPuzzle
       时 currentToy 还是 null，syncUI 读 toy.name 直接抛错。 */
    this.currentToy = toy;
    this.phase = 'play';
    /* ★★★ 第十四轮 2：bg:false = 玩法阶段**不再自己画背景**，背景由 draw()
       先画一遍机台；fit 走 CFG.PLAY，尺寸调节只留一个旋钮。 */
    this.puzzle = new global.ClawPuzzle.Puzzle(toy, {
      bg: false,
      fit: CFG.PLAY.fit,
      onChange: function () { self.syncUI(); },
      onSolved: function (r) { self.onSolved(r); }
    });
    this.puzzle.ctx = this.ctx;
    this.puzzle.resize(this.W, this.H);
    /* 进来就把摇杆输入清零：机台还在 update（背景要活），带着旧输入会让玩家
       看着公台在没人碰的情况下自己往柜子里走。 */
    if (this.machine) this.machine.setMove(0, 0);
    clearTimeout(this._enterT); this._enterT = null;
    this.syncUI();
  };

  Game.prototype.quitPuzzle = function () {
    /* 放弃 = 这个公仔没了，不退币。娃娃机的赌注就在这儿。 */
    this.sfx.play('miss');
    this.exitToMachine();
  };

  Game.prototype.exitToMachine = function () {
    /* 待办的"掉完自动进玩法"必须作废：否则玩家放弃之后还会被切走。 */
    clearTimeout(this._enterT); this._enterT = null;
    this.puzzle = null;
    this.currentToy = null;
    this.phase = 'machine';
    this.sfx.play('stop');
    this.syncUI();
  };

  Game.prototype.onSolved = function (r) {
    var toy = this.currentToy;
    var gain = CFG.ECON.solveReward(toy.diffIdx) + (r.perfect ? CFG.ECON.perfectBonus : 0);
    this.coins += gain;
    this.solvedCount++;
    if (r.perfect) this.perfectCount++;
    var rec = this.log[this.log.length - 1];
    if (rec && rec.id === toy.id) { rec.solved = true; rec.stars = r.stars; rec.moves = r.moves; }
    this.sfx.play(r.perfect ? 'perfect' : 'win');
    this.sfx.play('coin');
    var self = this;
    setTimeout(function () { self.showWin(r, gain, toy); }, 500);
  };

  /* ==========================================================
     UI
     ========================================================== */
  Game.prototype.bindUI = function () {
    var self = this;
    $('btnGrab').onclick = function () { self.grab(); };

    /* D-pad：按住持续移动，松手归零 —— 和真实娃娃机的摇杆手感一致 */
    var padEls = document.querySelectorAll('[data-pad]');
    Array.prototype.forEach.call(padEls, function (el) {
      var ax = el.dataset.pad;
      function on() { self.pad[ax] = Number(el.dataset.dir); self.sfx.unlock(); }
      function off() { self.pad[ax] = 0; }
      el.addEventListener('pointerdown', function (e) { e.preventDefault(); el.setPointerCapture(e.pointerId); on(); });
      el.addEventListener('pointerup', off);
      el.addEventListener('pointercancel', off);
      el.addEventListener('pointerleave', off);
    });

    $('playTools').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var a = b.dataset.a;
      if (a === 'quit') { self.quitPuzzle(); return; }
      if (self.puzzle) { self.puzzle.act(a); self.syncUI(); }
    });
    $('opts').addEventListener('change', function (e) {
      var id = e.target.id;
      if (!self.puzzle) return;
      if (id === 'invX') self.puzzle.invertX = e.target.checked;
      else if (id === 'invY') self.puzzle.invertY = e.target.checked;
      else if (id === 'rigid') self.puzzle.rigid = e.target.checked;
      else if (id === 'aid') self.puzzle.aid = e.target.checked;
    });
    $('btnWinBack').onclick = function () {
      $('winModal').classList.add('hidden');
      self.exitToMachine();
      self.checkAllClear();
    };
    $('btnOverAgain').onclick = function () {
      $('overModal').classList.add('hidden');
      self.coins = CFG.ECON.startCoins;
      self.caught = 0; self.solvedCount = 0; self.perfectCount = 0; self.log = [];
      self.newMachine();
    };
    $('btnClearAgain').onclick = function () {
      $('clearModal').classList.add('hidden');
      self.coins = CFG.ECON.startCoins;
      self.caught = 0; self.solvedCount = 0; self.perfectCount = 0; self.log = [];
      self.newMachine();
    };
  };

  Game.prototype.syncUI = function () {
    var mach = this.phase === 'machine';
    $('machHud').className = mach ? 'bar' : 'bar off';
    $('playHud').className = mach ? 'bar off' : 'bar';
    $('machTools').className = mach ? 'tools' : 'tools off';
    $('playTools').className = mach ? 'tools off' : 'tools';
    $('tip').textContent = mach
      ? '推机台上的摇杆前后左右移动（也可 WASD / 方向键）· 按操作台上的红色「抓取」按钮，或空格'
      : '就在机台前玩这只公仔 · 拖动旋转 · 点击翻转 · 方向键旋转 · Z 撤销 · H 提示 · R 复位视角 · Esc 放回';

    if (mach) {
      $('coins').textContent = this.coins;
      $('leftCount').textContent = this.machine ? this.machine.remaining() : 0;
      $('gotCount').textContent = this.caught;
      $('solvedCount').textContent = this.solvedCount;
      if (this.machine) this.syncClawUI();
      $('btnGrab').disabled = this.coins <= 0 ||
        (this.machine && this.machine.claw.state !== 'ready');
      this.renderChips();
    } else if (this.puzzle) {
      var p = this.puzzle, toy = this.currentToy;
      $('toyName').textContent = toy.name + ' · ' + CFG.DIFFS[toy.diffIdx].name;
      $('toyName').style.color = toy.faceCol[0];
      $('pMoves').textContent = p.moves;
      $('pBest').textContent = p.bestMoves;
      var s = CFG.RULES.starFor(p.moves, p.bestMoves);
      $('pStars').textContent = '★'.repeat(s) + '☆'.repeat(3 - s);
      $('pHint').textContent = p.items.hint;
      $('pReveal').textContent = p.items.reveal;
      $('pUndo').textContent = p.history.length;
      var fd = $('pFaces'); fd.innerHTML = '';
      for (var f = 0; f < SO_FACES; f++) {
        var el = document.createElement('i');
        el.style.background = toy.faceCol[f];
        el.title = '面 ' + (f + 1);
        if (p.faceDone(f)) el.className = 'done';
        fd.appendChild(el);
      }
      $('pHint').parentNode.disabled = p.items.hint <= 0 || p.solved;
      $('pReveal').parentNode.disabled = p.items.reveal <= 0 || p.solved;
      $('pUndo').parentNode.disabled = !p.history.length || p.solved;
    }
  };

  /* 机台阶段**每帧**都要刷的三格：爪机位置 / 抓握力 / 提示。
     ★ 早先只在 state 变化时 syncUI()，于是"把爪机挪一挪、抓握力跟着变"这件事
       在画面上完全看不到 —— 那条读数一直停在按下那一下的数字上。
       第十一轮第 4 条「公仔前后摆放看不出位置」有一半就出在这儿：
       玩家根本没有一个随摇杆实时变化的量可以照着瞄。
     ★ 第 4 条的另一半：把"爪机当前压在哪一排"直接写进位置格。
       前排/后排在画面上只差 17.9px（层间距的 0.43 倍），靠眼睛分不出来。 */
  Game.prototype.syncClawUI = function () {
    var m = this.machine;
    if (!m || this.phase !== 'machine') return;
    var cl = m.claw;
    /* ★ 排名（第十一轮第 4 条）放在**小标题那行**，数值格只留两个数。
       6 个 cell 各占 1/6，窄屏下每格不到 100px；
       "左右 115 · 前后 14 · 前排" 会被 ellipsis 截成"左右 1…" ——
       恰恰把最该看见的那两个字截掉了。
       现在数值格是 "115 · 14"，小标题是 "左右 / 前后 · 前排"，两边都不会被截。 */
    $('clawPos').textContent = Math.round(cl.x) + ' · ' + Math.round(cl.z);
    $('clawRow').textContent = '左右 / 前后 · ' + m.rowLabel();
    $('gripVal').textContent = cl.gripToy ? (cl.grip * 100).toFixed(0) + '%' : '—';
    $('gripVal').style.color = !cl.gripToy ? '#8A93B8'
                              : cl.grip > 0.66 ? '#2BE8A8'
                              : cl.grip > 0.36 ? '#FFD34E' : '#FF6B6B';
    /* "再按 = 提前收爪"是句假话：grab() 开头就 return（state 必须是 ready），
       按了不会有任何反应。改成实话。 */
    $('grabHint').textContent = cl.state === 'ready' ? (cl.gripToy ? '消耗 1 金币' : '把爪机对准一只公仔')
                                 : cl.state === 'descend' ? '下潜中…' : '抓取中…';
  };

  var SO_FACES = 6;

  /* 收集栏：已抓到的公仔按配色显示，抓了但没解开的画成暗色 */
  Game.prototype.renderChips = function () {
    var box = $('chips');
    if (!box) return;
    box.innerHTML = '';
    if (!this.machine) return;
    var m = this.machine;
    var byId = {};
    m.toys.forEach(function (t) { byId[t.id] = t; });
    this.log.forEach(function (rec) {
      var t = byId[rec.id]; if (!t) return;
      var el = document.createElement('i');
      el.className = 'chip' + (rec.solved ? ' ok' : '');
      el.title = t.name + ' · ' + CFG.DIFFS[t.diffIdx].name + (rec.solved ? ' · ' + rec.moves + ' 步' : ' · 未解开');
      var g = document.createElement('span');
      t.faceCol.slice(0, 3).forEach(function (c) {
        var b = document.createElement('b');
        b.style.background = c; g.appendChild(b);
      });
      el.appendChild(g);
      if (rec.solved) {
        var st = document.createElement('em');
        st.textContent = '★'.repeat(rec.stars);
        el.appendChild(st);
      }
      box.appendChild(el);
    });
  };

  /* ==========================================================
     弹窗
     ========================================================== */
  Game.prototype.showWin = function (r, gain, toy) {
    $('winStars').textContent = '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars);
    $('winTitle').textContent = r.perfect ? '完美通关' : '点亮完成';
    $('w1').textContent = r.moves + ' 步';
    $('w2').textContent = r.best + ' 步';
    $('w3').textContent = r.perfect ? '是（达最优且未用道具）' : (r.moves > r.best ? '否（超出最优）' : '否（用过道具）');
    $('wGain').textContent = '+' + gain;
    $('winModal').classList.remove('hidden');
  };

  Game.prototype.showGameOver = function () {
    this.sfx.play('over');
    $('oCaught').textContent = this.caught;
    $('oSolved').textContent = this.solvedCount;
    $('overModal').classList.remove('hidden');
  };

  Game.prototype.checkAllClear = function () {
    if (this.caught < CFG.TOY_COUNT) return;
    var acc = this.solvedCount / Math.max(1, this.caught);
    $('cSolved').textContent = this.solvedCount + ' / ' + this.caught;
    $('cPerfect').textContent = this.perfectCount;
    $('cRate').textContent = Math.round(acc * 100) + '%';
    $('clearModal').classList.remove('hidden');
    this.sfx.play('perfect');
  };

  /* ==========================================================
     主循环
     ========================================================== */
  Game.prototype.loop = function () {
    var self = this;
    var last = performance.now();
    function frame(ts) {
      var dt = Math.min(0.05, (ts - last) / 1000);
      last = ts;
      self.step(dt);
      self.draw();
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  };

  Game.prototype.step = function (dt) {
    var SO = global.ClawSolid;
    /* ★★★ 第十四轮 2：机台**两个阶段都在 update**。
       早先是 phase==='machine' 才更新，玩法阶段机器是一张静止的图；现在它要
       当背景，灯箱跑马灯和堆里的公仔都该是活的。但**操控只在自己阶段生效** ——
       玩法阶段按方向键不能让玩家在背后偷偷把爪机推走。 */
    if (this.machine) {
      var m = this.machine, cl = m.claw;
      if (this.phase === 'machine') {
        var k = this.keys;
        var dx = 0, dz = 0;
        /* 四向：左右控 x，前后控 z（↑ = 更靠后） */
        if (k['arrowleft']  || k['a']) dx -= 1;
        if (k['arrowright'] || k['d']) dx += 1;
        if (k['arrowup']    || k['w']) dz += 1;
        if (k['arrowdown']  || k['s']) dz -= 1;
        if (this.pad.x) dx += this.pad.x;
        if (this.pad.z) dz += this.pad.z;
        var ready = cl.state === 'ready';
        m.setMove(ready ? dx : 0, ready ? dz : 0);
      } else {
        m.setMove(0, 0);
      }
      var wasState = cl.state;
      m.update(dt);
      if (this.phase === 'machine') {
        this.syncClawUI();
        if (wasState !== cl.state) {
          if (cl.state === 'descend') this.sfx.play('motor');
          if (cl.state === 'return') this.sfx.play('stop');
          this.syncUI();
        }
      }
    }
    if (this.phase === 'play' && this.puzzle) {
      var p = this.puzzle;
      var a = 0.10;
      if (this.keys['arrowleft'])  p.Q = SO.qNorm(SO.qMul(p.Q, SO.qAxis(SO.qUnrot(p.Q, SO.AXIS_Y), -a * (p.invertX ? -1 : 1))));
      if (this.keys['arrowright']) p.Q = SO.qNorm(SO.qMul(p.Q, SO.qAxis(SO.qUnrot(p.Q, SO.AXIS_Y),  a * (p.invertX ? -1 : 1))));
      if (this.keys['arrowup'])    p.Q = SO.qNorm(SO.qMul(p.Q, SO.qAxis(SO.qUnrot(p.Q, SO.AXIS_X), -a * (p.invertY ? -1 : 1))));
      if (this.keys['arrowdown'])  p.Q = SO.qNorm(SO.qMul(p.Q, SO.qAxis(SO.qUnrot(p.Q, SO.AXIS_X),  a * (p.invertY ? -1 : 1))));
      p.updateLight && p.updateLight();
    }
  };

  Game.prototype.draw = function () {
    var ctx = this.ctx;
    ctx.save();
    if (this.phase === 'machine' && this.machine) {
      this.machine.render(ctx, this.W, this.H, performance.now());
    } else if (this.phase === 'play' && this.puzzle) {
      /* ★★★ 第十四轮 2：机台**留在画布上当背景**，玩法叠在它前面。
         早先这条分支只调 puzzle.draw()，而 drawBg 会先用不透明径向渐变把整块
         画布糊死、再叠一层星场 —— 娃娃机一格不剩，看起来像整个游戏换了一个。
         用户原话「不要全转过去，要以现在的抓娃娃机为背景，只不过主角变成了
         抓到的六面体玩点格成灯」。压暗层是让立方体读成前景而不是贴纸的关键。 */
      if (this.machine) {
        this.machine.render(ctx, this.W, this.H, performance.now());
        ctx.fillStyle = CFG.PLAY.dim;
        ctx.fillRect(0, 0, this.W, this.H);
      }
      this.puzzle.resize(this.W, this.H);
      this.puzzle.draw(performance.now());
    }
    ctx.restore();
  };

  global.ClawGame = { Game: Game };
})(typeof window !== 'undefined' ? window : this);
