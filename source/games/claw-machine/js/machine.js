// ============================================================
// 抓娃娃机 · 点格成灯  - 机台
// ------------------------------------------------------------
// 模拟现实娃娃机：爪机走导轨，可**前后左右**移动，按「开始抓取」后
// 下落、再按可提前收爪，闭合、松手、上升、送奖、掉进取物口。
// ------------------------------------------------------------
// 坐标：x 左右，y 上下，z 前后（0 最靠玻璃，d 最靠背板）。
// z 是真的一维 —— 够得着哪一排由它决定，不是装饰。
//
// 抓握判定 = 对准度(x) × 前后对准(z) × 咬合深度，不是掷骰子。
// 埋得深的、抓边角的、纵深对不上的，本来就该失败。
// ============================================================
(function (global) {
  'use strict';

  var CFG = global.ClawConfig, U = global.ClawUtil, SO = global.ClawSolid;
  var CAB = CFG.CABINET, CLAW = CFG.CLAW, GRIP = CFG.GRIP;
  var HALF = CAB.toySize / 2;

  var PRONG_L = CAB.toySize * 0.55;
  /* ★★★ 第十三轮 1：外侧两根指偏离竖直的角度（张开时），0.96 rad ≈ 55°。
     三根爪尖落在同一半径 R = PRONG_L·cos(openAng) 的圆上，只是方向不同 ——
     早先 tipY = sin(a)·L·cos(open) 让外侧只伸到中间那根的一半（6.56 vs 13.12 个
     单位），画出来是一根长矛配两片小翅膀。0.96 是爪口宽 21.5 单位对公仔边长
     26 单位（83%）量出来的；再大爪口就盖过公仔，比例反而假了。 */
  var PRONG_SPLAY = 0.96;

  /* ★ 咬合参考高度：爪爪**张开**时爪尖的水平高度系数。
     爪爪张开时 cos(0.62)=0.81，闭合时 cos(0.085)=0.996 —— 闭合会把爪尖往下拉近
     1.5 个单位。所以"该在什么高度收爪"必须按**张开**状态算，否则收爪时机比
     爪尖抵达公仔还早 1.7，爪会先捅进公仔把它推跑（实测偏 11 单位的命中率
     反而比偏 6 高，歪打正着）。 */
  var REF_COS = Math.cos(CLAW.openAng);

  /* 静置阈值：低于这个速度就算"睡着了"，冻住不积分。
     堆里十几个方块靠对称冲量解算本来就很难收敛（无摩擦的等质量对撞会永远
     微抖），不睡的话堆底的公仔 vy 恒为 -8 却位置不动 —— 看着像卡住了。 */
  var STILL_V = 1.1;
/* 取奖窗口最多摆几只、竖管里下坠要多久
   ★ WIN_MAX 4 → 1（第九轮）：用户要"公仔槽位只留一个，宽度和滑出的轨道相同"。
     窗口宽度不再自己定，而是**直接取取物竖管的 x 范围**（tube.x0..tube.x1 =
     58.3 个局部单位）—— 公仔从管口出来落进一个和管口一样宽的槽里，
     读起来就是"同一条轨道的两端"，而不是"机器左侧开了一格货架"。
     窗口因此只占机身左四分之一，右边整片让给摇杆和抓取钮。
   ★ TOY_WIN 0.62 → 0.72：窗口内宽 = 58.3 − 2×窗框(mh*0.011 = 5.43) = 47.4，
     内高 39.5，winU = toySize×ppu×TOY_WIN 必须同时塞进这两个数。
     0.72 → 33.2，上下左右都留得出气；再大就顶到窗框了。 */
var WIN_MAX = 1, TOY_WIN = 0.72, TUBE_MS = 460;

/* ★ 空气透视强度：后排（离玻璃最远的一排）压暗多少。
   ★★ 0.45 这个数是量出来的，而且量的时候踩过一个坑，值得记下来：
     ① 必须**一次只渲染一排**。前后排同时渲染时，后排那只的屏幕中心早被前排
        盖住了 —— 量到的是前排的颜色。
     ② 必须**冻结 Math.random**。helpers.randFloat 用的是 Math.random()
        （不是 machine 的 this.rng），每台机台满柜公仔的朝向都不同，
        同一段代码量出来的"后排亮度"能在 89~117 之间乱跳。
   两件事都做对之后（旧版三层 42 只时实测：1280×525，后排 21 只、各采 1701px）：
     0.00 → 117.1    0.30 → 108.3    0.45 → 97.2    0.60 → 81.7
   取 0.45：后排比关掉时暗 20/255（8%），肉眼分得出，又不至于糊成一团黑。
   存在实例上（this.depthDim）是为了判据能真的把它关掉做反向对照。
   ★★ 第十一轮 0.45 → 0.58：用户原话「公仔前后摆放看不出位置」。
     量过（1280×525）：10° 俯角下前后两排的屏幕纵向位移只有 17.9px，
     而层间距是 41.8px —— 排/层 = 0.43。也就是说"后排底层"和"前排上层"
     在屏上只差 23.9px，两排读起来是一堵墙，不是两排。
     透视缩放只给到 7.5%（前排比后排大），这个量级在密集堆里读不出来，
     所以剩下的活只能由明暗扛：0.58 让后排落到 0.42，判据那条 "<0.85" 仍有 2 倍余量。 */
var DEPTH_DIM = 0.58;

/* 机身进深 / 机身宽度 —— 见 layout() 里那段长注释 */
var DEPTH_RATIO = 0.543;

  /* ★★★ z 向尺寸必须是**常量**，不能按 mw 缩放。
   proj0 里 z 方向是 (lz − mcz)·depthEx，而 depthEx 现在 ∝ mw（见 layout）。
   于是：x/y 尺寸 ∝ mw 缩放一次，z 尺寸却缩放两次 —— 投影出来的机身宽度
   ∝ mw、深度 ∝ mw²，不再是同一个形状的放大。台面在 1920×1080 上会探出去
   好几倍、取奖窗口会深成一个桶。

   下面四个常量 = 参考画布 1280×525（mw 433.3 / mh 493.5）上原来那几条公式的值，
   取整到一位小数（偏差 ≤ 0.2%）：
     deckD  mw*0.050 = 21.66 → 21.7    mqD  mw*0.058 = 25.13 → 25.1
     winRec mh*0.030 = 14.81 → 14.8    tubeRec mh*0.022 = 10.86 → 10.9
   乘上 depthEx 之后正好 ∝ mw，与 x/y 同阶。 */
var Z_DECK = 21.7, Z_MARQUEE = 25.1, Z_WIN = 14.8, Z_TUBE = 10.9;

/* 抓取钮凸起高度 = 半径 × 这个数。
   ★★ 第十轮 0.62 → 0.80。上一轮把它当成"立体感的主要来源"，量过之后发现
     那是个误判：10° 俯视下竖直段按 cos(10°)=0.985 投影，本来就几乎原大，
     可 0.62 倍半径的那截竖壁在屏上只有十来个像素 —— 加高它并不能让它立体，
     只会让它读成"一只更高的圆柱"（用户原话：「你只是增加了高度，一点都不立体」）。
     真正缺的是**锥度**（上窄下宽）、**嵌进台面的沉孔**、**顶盖是球冠不是圆盘**，
     这三样见 drawControlPanel 里那段。0.80 只是在三样之外再补一点厚度。 */
var GRAB_H = 0.80;

  var METAL = '#8FA3C4', METAL_DK = '#46587A', METAL_LT = '#C6D4EA';

  /* ==========================================================
     机台
     ========================================================== */
  /** 公仔姿态：绕两根随机轴侧过去，幅度 0.40~0.90 rad（23°~52°）。
      ★ 为什么不能只轴对齐：见下面构造器里那一整段。 */
  function toyTiltQ() {
    return SO.qNorm(SO.qMul(
      SO.qMul(SO.qAxis(SO.AXIS_X, U.randFloat(-0.45, 0.45)),
              SO.qAxis(SO.AXIS_Y, U.randFloat(-0.45, 0.45))),
      SO.qAxis(SO.AXIS_Z, U.randFloat(-0.18, 0.18))));
  }

  function Machine(opts) {
    this.opts = opts || {};
    this.rng = U.mulberry32(this.opts.seed || 20261016);

    /* 娃娃堆：每个公仔一份独立的谜题 + 配色 */
    this.toys = CFG.LADDER.map(function (diffIdx, i) {
      /* 步进由公仔总数反推：写死 30° 的话，加到第 13 只就开始整圈撞色 */
      var deg = i * (360 / CFG.LADDER.length);
      var pal = U.rotatePalette(CFG.BASE, deg);
      var D = CFG.DIFFS[diffIdx];
      var puz = SO.buildPuzzle(U.mulberry32(9000 + i * 137), D.lo, D.hi);
      var slot = CFG.PILE_LAYOUT[i];
      return {
        id: i, diffIdx: diffIdx,
        name: U.hueName(deg),
        degree: deg,
        pal: pal,
        /* 面 f 的颜色：第 6 面用暗档，熄灯时仍认得出 */
        faceCol: pal.map(function (c, f) { return f < 5 ? c.col : c.dim; }),
        puzzle: puz,
        /* drawToy 直接读 toy.state，所以把谜题状态摊一份在公仔上 */
        state: puz.state,
        /* 运行时状态 */
        x: slot.x + U.randFloat(-0.35, 0.35),
        y: slot.y,
        /* z 的抖动必须小：排间距是 toySize+0.5，只比不同排判定线 0.8×toySize
           多出 0.2×toySize（21 的公仔才 4.2），抖动超过这个量同列上下两只
           就会被判成同一排、互相竖直顶起来。抖动幅度按边长走，不写死。 */
        z: U.clamp(slot.z + U.randFloat(-0.35, 0.35), HALF + 1, CAB.d - HALF - 1),
        /* ★★★ 第 3 条：姿态改成**码齐、但明显侧过来**。
             上一版是三轴各自吸附到 90° 的整数倍再抖 ±0.10 rad。在 yaw=0、
             pitch=10° 这套投影下，轴对齐的立方体**正好只有一张面正对镜头**，
             另外两张退化成零点几像素的细边 —— 满柜公仔一起被填成一张张平涂的
             3×3 贴纸。这就是用户说的"公仔堆叠毫无立体感"。
             量过（probe-tumble.js，旧版三层 42 只时测的，量的是每张可见面的投影面积占比）：
               轴对齐        42 只里 14 只只有一张面 >5%，最大面占 90%
               侧 0.20~0.45  只有 1 只，最大面占 74%，19 只露出三张面
               侧 0.40~0.90  只有 1 只，最大面占 60%，26 只露出三张面  ← 取这档
               侧 0.55~1.00  只有 1 只，最大面占 56%，30 只露出三张面（开始太糊）
             ★ "水平铺满"靠的是**位置**，不是姿态 —— 中心仍然码在
               x0+c·step / y=h+k·T / z=z0 的网格上，一格没动。
               侧过之后轮廓约涨到 1.2 倍边长（> 列距 26.5），相邻公仔互相压着一点：
               真实公仔堆就是这样，没有缝才读得出"一片"。
             ★ 朝向仍然随机，所以每只露出的配色面也不同（认得出是哪只）。 */
        q: toyTiltQ(),
        vx: 0, vy: 0, vz: 0, spin: 0,
        held: false, gone: false, tilt: 0, still: 0
      };
    });

    /* 开局停在左右行程中点。★ 注意 HUD 的"抓握力"在这一格显示 0% 是**设计如此**：
       candidate() 有 `if (dy0 > 4) continue` —— 爪停在导轨上（railY 现在是 148，
       早先是 132、再早是 110）时离任何公仔顶都远不止 4 个单位，压根没有候选，
       grip 必然是 0。早先误以为是"初始 x 没
       对准"、把 x 改成对准某只公仔中心，白改一场：grip 照样是 0，只是顺手打破了一条
       本来正确的判据。抓握力要在按下去下降的那一段才有意义。 */
    this.claw = {
      x: (CAB.clawMinX + CAB.clawMaxX) / 2,
      /* ★ 开局停在**前排**公仔正上方，不是停在 clawMinZ。
         爪机行程下限在柜壁之外（要留出爪子张开和公仔掉落的余量），
         停在那儿离最前排公仔还有 5.5 个单位，比 slackZ=5 还远 ——
         于是 HUD 的"抓握力"一上来就是 0%，看着像坏的而不是像玩法。 */
      z: CFG.PILE_LAYOUT[0].z,
      /* ★★ 第十一轮第 2 条：停在横杆**下方** CLAW.idleDrop，不停在横杆上。
         朝上那根爪爪的爪尖在 hub 上方 PRONG_L·cos(openAng) ≈ 13.1 个单位，
         停在 railY 上时它整根戳在横梁上方（用户原话「在横杆上方突出了一段」）。 */
      y: CAB.railY - CLAW.idleDrop,
      openAng: CLAW.openAng,
      state: 'ready',
      t: 0,
      heldToy: null,
      grip: 0,
      gripToy: null,
      /* ★★ 第十一轮第 1 条：抓取钮的按压量（0..1，连续量不是开关）。
         早先是"按下 = 立刻扣币下潜"，画面上按下去和没按下去完全一样。 */
      target: null,
      aim: null,
      wobble: 0
    };

    /* 空气透视的深度区间直接由 PILE_LAYOUT 推：改了 ROW_GAP 也跟着走，
       不会在机台里留下一个写死的旧 z。 */
    this.pileZ = CFG.PILE_LAYOUT.reduce(function (a, sl) {
      return { z0: Math.min(a.z0, sl.z), z1: Math.max(a.z1, sl.z) };
    }, { z0: Infinity, z1: -Infinity });
    this.depthDim = DEPTH_DIM;
    /* 接触阴影：跟着 solid.js 的 LIGHT（-0.46, 0.80, 0.40，左上后）往**右下**偏。
       往左上偏就成了"物体自己在发光"。搬到实例上是为了判据能改坏它做反向对照。 */
    this.shadowK = { s: 1.07, dx: 0.115, dy: 0.145, a: 0.34 };

    this.scale = 1; this.k0 = 1; this.W = 1; this.H = 1;
    this.view = new SO.CubeView(null);
    this.tray = [];
    this.settleT = 0;
    this.moveX = 0; this.moveZ = 0;
    /* 抓取钮按压量 / 拒绝提示量（第十一轮第 1 条） */
    this.grabPress = 0; this.grabPressT = 0; this.grabDeny = 0;
  }

  /* ---------- 视口 / 投影 ----------
     整台机器（灯箱 / 玻璃柜 / 操作台）当成**一个盒子**做偏航 + 俯仰 + 透视。
     机身局部坐标：x∈[0,mw]、y∈[0,mh]、z=0 是前脸、z=d 是背板。
     投影链：局部 → 偏航(绕竖轴) → 俯仰(绕横轴) → 透视除法 → 屏幕。 */
  Machine.prototype.layout = function (W, H) {
    this.W = W; this.H = H;

    /* 机身宽 / 机高。★ 不是随手定的，要和柜子的投影比例配平：
       柜子投到屏幕上就是 w:h = 230:172 = 1.34，而机身内腔比例
       ch/cw = (0.640-0.06A)/(0.94A)。两者相等解得 A≈0.839。
       配不平的话，窄的一边会在内腔里空出一条，宽的一边则溢出内腔被裁掉。 */
    /* ★ 机身宽 / 机高。ASPECT 不只是"配不配平"，它还决定了**内腔映射是不是等比**：
         cwx = (mw - 2fw) / CAB.w ，cyh = ((pc-mq)mh - 2fw) / CAB.h
       柜内世界是各向同性的（方块就是方的），cwx ≠ cyh 就等于把公仔拉成矩形，
       画出来大小也就没法用同一个系数。
       解 0.94·172·mw = 230·(0.67·mh − 0.06·mw) 得 mw/mh = 0.878。 */
    var ASPECT = 0.878;
    var mh = H * 0.94;
    var mw = mh * ASPECT;
    if (mw > W * 0.95) { mw = W * 0.95; mh = mw / ASPECT; }
    var mx = (W - mw) / 2, my = (H - mh) / 2;

    var mq = mh * 0.105;               // 灯箱
    var mqD = Z_MARQUEE;               // 灯箱进深（顶面/右板跟着一起转的那一段，z 向常量）
    var RAIL_DROP = 2.6;               // ★★★ 横梁画出来的下沿离导轨中心多少（第十三轮 1）
    var sideW = Math.max(4, mw * 0.028);// 右侧箱板厚
    var pc = mh * 0.775;               // 玻璃柜底
    var pt = mh * 0.830;               // 台面上表面（那块朝上的水平板）
    var pb = mh * 0.972;               // 底座底
    var fw = Math.max(3, mw * 0.030);  // 铝框厚度
    /* 台面前伸深度。★ 取**负 z**（朝观众探出来），不是像柜体那样齐着前口 ——
       用户要的是"摇杆和按钮放在向上的操作台面上"，台面就得是一块真的水平板，
       从上面能看见它整个面，摇杆底座和按钮都是落在它上面的圆盘（投影成椭圆）。 */
    /* 台面前伸深度。★ 这段 z 同样会被 depthEx 夸大、再乘 sin(俯角) 才投到屏幕上，
       所以"世界里看着不长"的一段，屏幕上会长得多 —— mw*0.19 那版在 45° 下投出
       182px（占画布 26%），整台机器像托着一个大盘子。
       收到 mw*0.050 之后屏幕上约 46px，正好是"操作台伸出来一点"的分量。 */
    var deckD = Z_DECK;

    /* 局部矩形：机身分段先在**局部坐标**里定，屏幕坐标一律由投影算出来。
       ★ 早先这里直接写屏幕矩形、再单独给柜内做立体投影，两套坐标系永远对不上缝 ——
         柜子怎么投影都像贴在机身上的贴纸。现在整台机器是一个盒子，一起投。 */
    var body = {
      w: mw, h: mh,
      /* ★ 第十二条 3：灯箱（那行"抓娃娃机 · 点格成灯"）往里收 mw*0.006。
         量过（1280×525）：原来 w = mw 的灯箱，**投影出来的右端 865.2px 比机身
         其余部分的最外沿 862.8px 还宽 2.4px**，左右各一次 —— 两个上角戳在机身的
         轮廓之外（用户原话「标题行右侧超出边界了」）。
         差的来源是透视：灯箱只挂在 z = 0…mqD 上，比机身其余部分更靠前，
         s 更大、投得更宽。0.006·mw ≈ 2.6 个世界单位 ≈ 2.7px，正好抵掉。
         ★ 内收之后灯泡和标题都跟着 M.x / M.w 走，不用另改。 */
      marquee: { x: mw * 0.006, y: 0, w: mw * 0.988, h: mq },
      cavity: { x: fw, y: mq + fw, w: mw - fw * 2, h: (pc - mq) - fw * 2 },
      panel: { x: mw * 0.025, y: pt, w: mw * 0.95, h: pb - pt },
      deckD: deckD
    };
    this.body = body;
    this.frame = body; this.marquee = body.marquee;      // 旧字段别名
    this.caseRect = body.cavity; this.panel = body.panel;
    this.mq = mq; this.pc = pc; this.pt = pt; this.pb = pb; this.deckD = deckD;
    this.mqD = mqD; this.sideW = sideW; this.rx = mw - sideW;
    /* ★★★ 第十三轮 1：横梁**画出来**的下沿离导轨中心多远（柜内单位）。
       drawRail 里那道贯通全柜宽的横梁画的是 railY ± RAIL_DROP；而钢缆的起点
       早先用的是 railY − carH。carH = 8 是**两侧滑座**的半高，横梁本身根本没画到
       那里 —— 于是缆的顶端停在半空，跟横梁之间空出 5.4 个单位 ≈ 9px
       （用户原话「抓手上面没连着横杆」）。像素扫描证实：横梁亮带止于 y=124，
       缆从 y=134 才开始。
       ★★ 这个数必须由 drawRail 和 drawClawBody **共用同一个常量**，各写各的
         必然再次对不上。 */
    this.railDrop = RAIL_DROP;

/* ---- 相机：偏航 + 俯仰 + 透视 ----
       正视图下柜子永远是个正方形，一侧箱板和顶板一点都露不出来。
       偏航让右侧箱板转过来，俯仰让顶板和柜底都看得见一点。 */
    /* 由机身 8 个角的投影包围盒反推 k0 和屏幕中心：偏航之后轮廓是个不规则
       六边形，靠 8 角自动卡进画布最省心 —— 手算内腔比例那条路连错了三轮。 */
    var cam = CFG.CAM;
    this.cosY = Math.cos(cam.yaw); this.sinY = Math.sin(cam.yaw);
    this.cosP = Math.cos(cam.pitch); this.sinP = Math.sin(cam.pitch);
    /* ★★ 机身进深必须**跟着机身宽度缩放**，不能写死。
       proj0 里 z 方向是 (lz − mcz)·depthEx，而 x/y 走的是腔体的世界尺度
       cwx / cyh —— 那两个是 ∝ mw 的。depthEx 写死 2.80 时画布一大，
       机身变宽而进深不变，整台机被压成一张纸。

       最先崩的是柜内前后两排：它们的屏幕间距 ∝ Δz·depthEx·sinP，
       而公仔的屏幕尺寸 ∝ ppu（∝ mw），比值随画布一路掉下去。实测后排
       从上一层前排上方露出的比例：
         1280×525  29%      1600×760  −11%
         1440×600  12%      1920×880  −23%
         820×560   21%      1920×1080 −37%
       也就是说在**任何正常尺寸的显示器上**，后排都又被盖死了 ——
       用户第 4 条要的"看得出来前后关系"直接作废。

       0.543 = CAB.d × 2.80 ÷ mw(1280×525)，即"机身进深 = 机身宽度的 54.3%"。
       参考画布 1280×525 上算出来是 2.8013，与原来的 2.80 差 0.05% ——
       那一档的画面基本逐位不变（判据里的阈值都留了余量）。 */
    this.depthEx = DEPTH_RATIO * mw / CAB.d;
    this.mcx = mw / 2; this.mcy = mh / 2; this.mcz = CAB.d / 2;
    this.focal = cam.dist * mh;
    var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    /* ★ 包围盒要连台面前伸出去的那两个前角一起算。只取机身 8 角的话，
       台面会掉到画布外面去 —— 它探到 z=-deckD，比柜体任何一点都更靠前。 */
    /* ★ 只取**真正画出来**的极值点。早先把机身 8 个角全丢进去，等于假设
       "机身从头到尾都有柜子那么深 d"。可机身最上面那块是灯箱，灯箱只有 mqD 深；
       拿 d 去算，包围盒凭空多出一百多个单位的高度，k0 被压小 15% ——
       真实画布是 #stage(flex:1)、桌面约 1280x525（2.44:1），机身投影又接近
       正方形，于是机器只占画布高度七成，左右全是空的。 */
    var fitPts = [], fy, i;
    /* 灯箱 4 角（只有 mqD 深）—— 机身最高点就在这里 */
    fitPts.push(this.proj0(0, 0, 0), this.proj0(mw, 0, 0),
                 this.proj0(0, 0, mqD), this.proj0(mw, 0, mqD));
    /* 机身前脸的上下沿 */
    fitPts.push(this.proj0(0, mq, 0), this.proj0(this.rx, mq, 0),
                 this.proj0(0, pb, 0), this.proj0(this.rx, pb, 0));
    /* 右侧箱板的后沿：偏航之后这一面是可见轮廓的一部分 */
    fitPts.push(this.proj0(this.rx, mq, CAB.d), this.proj0(this.rx, this.pb, CAB.d));
    /* 内腔背板的上沿两角。
       ★★ 偏航 + 俯视之后，背板上沿这两个角在屏上比机身任何一个角都高
         （它们同时更靠左、纵深又到 d，Z 项把 Y 抬上去）。
         漏掉它们，包围盒就矮一截：宽扁画布（1280x525 这类）上机器顶部
         直接出画 14~16px —— 判据见 diag-fit.js，扫的是**真正画出来的**
         每条路径的包围盒，不是 fitPts 自己声称的那几个点。 */
    var cvr = body.cavity;
    fitPts.push(this.proj0(cvr.x, cvr.y, CAB.d),
                 this.proj0(cvr.x + cvr.w, cvr.y, CAB.d));
    /* 操作台前伸出去的 4 角 */
    for (fy = 0; fy <= 1; fy++) for (i = 0; i <= 1; i++) {
      fitPts.push(this.proj0(i ? body.panel.x + body.panel.w : body.panel.x,
                             fy ? pb : pt, -deckD));
    }
    /* 踢脚尺寸放这里，是为了让"包围盒自适应"和"实际绘制"读同一份数。
       ★ 早先绘制里写成 -D*1.40 而 fitPts 还按 -D*1.06 算，踢脚探出去的那一截
         落在包围盒外，渲染出来底边直接被画布切掉。 */
    var plH = mh * 0.024, plFlare = mw * 0.026, plZ = -deckD * 1.40;
    this.plH = plH; this.plFlare = plFlare; this.plZ = plZ;
    for (fy = 0; fy <= 1; fy++) for (i = 0; i <= 1; i++) {
      fitPts.push(this.proj0(i ? body.panel.x + body.panel.w + plFlare : body.panel.x - plFlare,
                             fy ? pb : pb - plH, plZ));
    }
    for (i = 0; i < fitPts.length; i++) {
      if (fitPts[i].x < minX) minX = fitPts[i].x;
      if (fitPts[i].x > maxX) maxX = fitPts[i].x;
      if (fitPts[i].y < minY) minY = fitPts[i].y;
      if (fitPts[i].y > maxY) maxY = fitPts[i].y;
    }
    this.k0 = Math.min(W * 0.965 / (maxX - minX), H * 0.965 / (maxY - minY));
    this.cxp = W / 2 - (minX + maxX) / 2 * this.k0;
    this.cyp = H / 2 - (minY + maxY) / 2 * this.k0;
    var cv = body.cavity;
    this.cx0 = cv.x; this.cy1 = cv.y + cv.h;
    this.cwx = cv.w / CAB.w; this.cyh = cv.h / CAB.h;
    /* ★ 一个柜内世界单位对应多少机身局部单位（ASPECT 已保证 cwx ≈ cyh）。
       画公仔大小必须乘它：位置走的是 px() = cxp + X·s·k0，X 用的是**局部单位**，
       而 toySize 是**柜内世界单位**。少乘这一项，公仔就被画小 cwx 倍 ——
       实测 24.1px 对 41.4px 的间距，缝比公仔还大（用户说的"空隙太大"）。 */
    this.ppu = (this.cwx + this.cyh) * 0.5;
    /* 第 2 条：机箱内壁上的**纵向轨道槽** + 骑在槽上的滑座。
       全放实例上，判据要能把槽塌掉 / 把滑座压扁做反向对照。
       10° 俯视下侧壁被压成一条窄斜带，槽画在它上面正好是"一条往柜子里伸的轨"——
       再矮就淹没在侧壁的明暗里，再宽就变成一块贴在墙上的补丁。
    /* ★ 这两个数是一对，而且**跟着 railY 变**：量过（diag-r9b.js，1280×525）
       导轨在 110 时槽的屏幕包围盒 45.5×46.8px、滑座 23.3×27.7px（比值 0.59）。
       第十轮把导轨抬到 148 之后比值掉到 **0.86** —— 透视缩放是绕画面中心做的，
       点离中心越远，同样 Δz 投到屏上的纵向位移就越小；槽里那一条"沿纵深伸进去"
       的贡献从约 19px 缩到 4.6px，槽净矮了一截，上下只剩两三个像素的唇边，
       渲染图里"这是一条槽"基本读不出来。槽加到 22 之后比值回到 0.65。 */
    this.slotH = 22;      // 轨道槽的世界高度
    this.carH = 8;        // 滑座半高
    this.carHW = 9;       // 滑座自壁面向柜内的半进深
    this.carZ = 6.5;      // 滑座沿 z 的半长

    /* ---- 取物竖管 + 取奖窗口（第 4/5 条）----
       取物口开在柜内左前角，直落下去要穿过机身下半段；窗口就开在**台面正下方**
       那块机身上（base 的前脸，z = -deckD），于是"从取物口掉到窗口"整段过程
       都在同一张画面里，不用切镜头。
       ★ 窗口高度是被逼出来的：base 前脸只有 (pb-plH) - (pt+fasciaH) 高，
         早先是 19.8 个局部单位 —— 连一只缩小到 TOY_WIN 的公仔都塞不下。
         所以 pt 从 0.872mh 上移到 0.830mh、fasciaH/plH 各收到 0.024mh，
         才换来 46.5 单位。改 TOY_WIN 必须同时满足
         CAB.toySize*ppu*TOY_WIN <= win.y1 - win.y0 - 2*wpad。 */
    var wpad = mh * 0.007;
    /* ★★ 第九轮第 1 条：取奖窗口**只留一个槽**，横向范围直接等于取物竖管的。
       上一版是"左侧一格窄窗"（x 0.030mw → 0.420mw，内宽 169），四只公仔横着排 ——
       可用户要的是"和滑出的轨道宽度相同"，那就不是货架，是**一条轨道的两端**。
       ★ 所以窗口的横向范围不能自己写一个数，得由 tube 算出来：
         tube.x0/x1 = lx(chute.x0/x1) ± mw*0.010 = 58.3 个局部单位。
       ★ 代价：窗口右沿落在 0.1751mw，而摇杆按 0.275 挪回来之后左沿在 0.2233mw ——
         中间只剩 20.8px 的缝（1280×525）。这个数是量的，不是估的。 */
    var tubeX0 = this.lx(CAB.chute.x0) - mw * 0.010;
    var tubeW = this.lx(CAB.chute.x1) - this.lx(CAB.chute.x0) + mw * 0.020;
    /* ★★ 宽度照旧**等于竖管**（用户原话："和滑出的轨道宽度相同"），但左沿往里收。
       量过（diag-r9b.js）：不收的话窗框左沿在 6.8，而机身台面左沿在 10.8 ——
       窗框探出机身 4.1 个局部单位，渲染图里读成"挂在机器侧边的一个小窗口"。
       往里收一个窗框的量之后，竖管口（12.2…70.5）和窗口（21.4…79.6）仍然重叠
       51.7/58 —— 公仔出管之后只横移 6.6 个局部单位，trayPos 的 lerp 已经在做这件事。 */
    var frameW = mh * 0.011;
    var winX0 = Math.max(tubeX0, P0x(mw) + frameW + mw * 0.008);
    this.win = {
      x0: winX0, x1: winX0 + tubeW,
      y0: pt + fasciaHOf(mh) + wpad, y1: pb - mh * 0.024 - wpad,
      z: -deckD
    };
    this.winRec = Z_WIN;                       // 窗口往机身里凹的深度（z 向常量）
    this.winU = CAB.toySize * this.ppu * TOY_WIN;
    this.tubeRec = Z_TUBE;
    /* ★ 竖管必须**斜着往前下方伸**，不能是一根立在 z=-deckD 上的直管。
       俯视下 z 项经 sinP 放大：同一个局部高度，z 从 8 挪到 -deckD
       在屏幕上差十几像素。直管的话公仔从井里出来会"跳"一格，
       而这一跳比管子本身还显眼。 */
    this.tube = {
      x0: tubeX0, x1: tubeX0 + tubeW,
      y0: this.cy1, y1: this.win.y0,
      z0: CAB.clawMinZ, z1: this.win.z + this.winRec * 0.42
    };

/* 操作件落在**台面上表面**（y = panel.y 的那块水平板，z 在 -deckD…0 之间）。
   屏幕坐标由投影算出来 —— 命中判定和绘制同源，改这里两处一起跟着走。
   ★ 同时把局部坐标（wx/wz/wr）也存下来：绘制要在台面上按世界坐标铺圆盘，
     而不只是拿屏幕中心画个圆 —— 直接画圆会读成"贴在台面前脸上"。 */
    var P = body.panel;
    var uiZ = -deckD * 0.52;
    /* ★ 摇杆**挪回原位**（0.600 → 0.275）：窗口收成"和轨道同宽的一格"之后，
       右沿退到 0.1751mw，摇杆 0.2863mw 正好错开，两控件之间也重新拉开到
       0.2863 → 0.855 的整段台面。抓取钮保持 0.855 不动。
       ★ 半径按 mw 的固定比例给（0.063 / 0.056），**不能再乘 this.depthEx**：
       depthEx 改成 ∝ mw 之后 deckD·depthEx·0.45 就成了 mw²，
       摇杆会随画布超线性地胀大。 */
    /* ★★★ 第十二条 2：摇杆和抓取钮**往中间聚拢**（用户原话「摇杆和抓取按钮中间太空」）。
       量过（两控件圆心之间的净空，1280×525 / 1024×430 / 820×560 / 400×540）：
         0.275 / 0.855 → 186 / 152 / 198 / 158 px   ← 空出来的那一大片台面
         0.355 / 0.715 →  96 /  78 / 102 /  82 px
         0.380 / 0.700 →  79 /  65 /  85 /  68 px（再收就贴到内侧凹槽了）
       取中间那档 0.355 / 0.715：净空砍掉约一半，两侧仍各留出 110~150px 的落指区。
       ★ 取奖窗口右沿在 0.1751mw，摇杆左沿仍在它右边 100px 以上，互不重叠。 */
    var joyW = { x: P.x + P.w * 0.355, r: mw * 0.063 };
    var grabW = { x: P.x + P.w * 0.715, r: mw * 0.056 };
    /* ★ 抓取钮是**凸起**的，命中圆必须落在顶盖上，不能落在台面上 ——
       否则点在按钮的腰上（屏幕上按钮下半截那一段）会判空。
       凸起高度按 GRAB_H × 半径给，10° 下竖向投影是 cos(10°)=0.985，
       几乎原大，所以"厚度"全靠这段竖壁交代。 */
    var grabH = grabW.r * GRAB_H;
    var jp = this.proj(joyW.x, P.y, uiZ);
    var gt = this.proj(grabW.x, P.y - grabH, uiZ);
    this.grabH = grabH;
    this.ui = {
      joy:  { cx: jp.x, cy: jp.y, r: joyW.r * jp.s, wx: joyW.x, wz: uiZ, wr: joyW.r },
      grab: { cx: gt.x, cy: gt.y, r: grabW.r * gt.s, wx: grabW.x, wz: uiZ, wr: grabW.r, h: grabH }
    };
  };

  /** 台面（机身下半段面板）的左沿 —— 局部坐标 y 向下、x 从机身左缘起算 */
  function P0x(mw) { return mw * 0.025; }

  /** 台面前脸的厚度 —— layout() 和 drawControlPanel() 必须读同一个数，
      否则窗口内腔的上沿会和台面底沿差一段（窗框会浮起来/陷进去）。 */
  function fasciaHOf(mh) { return mh * 0.024; }

  /** 机身局部坐标 → 单位尺度视空间偏移（不含 k0 与屏幕中心） */
  Machine.prototype.proj0 = function (lx, ly, lz) {
    /* ★ 机身局部坐标的 y 是**向下**增长的（marquee.y = 0 在最上面），
       而投影内部用的是 y 向上，所以这里必须取反。早先漏了这一步，整台机
       是倒着画的 —— 操作台跑到灯箱上面、娃娃悬在柜顶，数值判据一条都没红，
       因为它们只比"相对偏移"，谁在上谁在下根本没测。 */
    var px = lx - this.mcx, py = this.mcy - ly;
    var pz = (lz - this.mcz) * this.depthEx;
    var X = px * this.cosY + pz * this.sinY;
    var Z = -px * this.sinY + pz * this.cosY;
    /* ★ 相机俯仰的正交分解（先偏航、后俯仰，故作用在**偏航后的深度 Z** 上）：
         z_c = Z·cosP − py·sinP
         y_c = py·cosP + Z·sinP        ← **Z·sinP 就是"往下看"的那一项**
     ★★ 早先这里写的是 `Y = py*cosP`，**把 y_c 里的纵深项整项丢了**。
        少了它，水平面在任何俯角下都只随透视缩放、不会往后缩：
        实测 45° 时柜底纵深在屏幕上只有 13px（背板 339px）、公仔顶面的深度投影
        只有 1px —— 整台机读起来是正视图，pitch 调到多少都没用。
     ★★ 上一轮补的时候又只补了一半：y_c 里写的是 `pz·sinP` 而 z_c 里直接用了
        未缩放的 `Z`。俯仰是绕**偏航之后的 x 轴**转的，所以两项都得吃偏航后的
        深度 Z，而且 z_c 上的 Z 还要乘 cosP（否则透视强度凭空大 1/cosP 倍）。
        yaw=0 时 Z≡pz 看不出来；yaw=0.14 时 y_c 差 −px·sinY·sinP（半宽 ±276
        个局部单位 → 屏幕上约 ±27px），灯箱和柜体因此对不齐。 */
    var Y = py * this.cosP + Z * this.sinP;
    var Z2 = Z * this.cosP - py * this.sinP;
    var s = this.focal / (this.focal + Z2);
    return { x: X * s, y: -Y * s, s: s };
  };
  /** 机身局部坐标 → 屏幕坐标（带当处的透视缩放 s，供物件定尺寸用） */
  Machine.prototype.proj = function (lx, ly, lz) {
    var p = this.proj0(lx, ly, lz);
    return { x: this.cxp + p.x * this.k0, y: this.cyp + p.y * this.k0, s: p.s * this.k0 };
  };
  /** 点集包围盒 */
  Machine.prototype.bbox = function (pts) {
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, i;
    for (i = 0; i < pts.length; i++) {
      if (pts[i].x < x0) x0 = pts[i].x; if (pts[i].x > x1) x1 = pts[i].x;
      if (pts[i].y < y0) y0 = pts[i].y; if (pts[i].y > y1) y1 = pts[i].y;
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  /** 局部矩形 → 屏幕四边形 */
  Machine.prototype.rectPts = function (r, z0, z1) {
    var a = z1 === undefined ? z0 : z1;
    return [this.proj(r.x, r.y, z0), this.proj(r.x + r.w, r.y, z0),
            this.proj(r.x + r.w, r.y + r.h, a), this.proj(r.x, r.y + r.h, a)];
  };
  /** 局部平面上的圆 → 投影后的多边形（圆盘在斜面上是椭圆，不能直接画圆）
   *  ★ 这一支画的是**竖直面**上的圆（变 x/y，z 固定）—— 正面贴花用。
   *    躺在水平台面上的圆盘要用下面那个 discPtsH，用错这支就会把台面上的
   *    摇杆底座画成一颗正圆，看着像贴在机器正面的图案而不是台面上的零件。 */
  Machine.prototype.discPts = function (cx, cy, r, z, n) {
    var pts = [], i, a;
    n = n || 16;
    for (i = 0; i < n; i++) {
      a = i / n * Math.PI * 2;
      pts.push(this.proj(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z));
    }
    return pts;
  };
  /** **水平面**（y 固定）上的圆盘 → 投影后的椭圆。台面上的圆钮/底座用这个。
   *  ★ z 那一半要除以 depthEx：纵深在 proj0 里被夸大了 depthEx 倍才投到屏幕上，
   *    同一个世界半径在 z 方向会铺开 depthEx·sin(俯角)（45° 下约 1.7 倍），
   *    于是"台面上的一个圆"画出来是个**竖着的**椭圆。
   *    除回去之后高/宽正好是 sin(俯角)，才是躺在水平面上的圆该有的样子。 */
  Machine.prototype.discPtsH = function (cx, cy, r, z, n) {
    var pts = [], i, a;
    n = n || 20;
    for (i = 0; i < n; i++) {
      a = i / n * Math.PI * 2;
      pts.push(this.proj(cx + Math.cos(a) * r, cy, z + Math.sin(a) * r / this.depthEx));
    }
    return pts;
  };
  Machine.prototype.pathPts = function (ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
  };
  /** 画一个盒子（局部坐标）：右侧面 + 顶面 + 前脸
   *  z0 是盒子占据的纵深起点，默认 0（前脸贴着柜体前口）。
   *  ★ 要往**前**伸出台面时传负值 —— 操作台是朝观众探出来的一块水平板，
   *    前脸在 z = -deckD，而不是像柜体那样齐着前口。 */
  Machine.prototype.box3 = function (ctx, r, d, cFace, cTop, cSide, z0) {
    var p = this, f = z0 || 0;
    if (cSide) {
      p.pathPts(ctx, [p.proj(r.x + r.w, r.y, f), p.proj(r.x + r.w, r.y, f + d),
                      p.proj(r.x + r.w, r.y + r.h, f + d), p.proj(r.x + r.w, r.y + r.h, f)]);
      ctx.fillStyle = cSide; ctx.fill();
    }
    if (cTop) {
      p.pathPts(ctx, [p.proj(r.x, r.y, f), p.proj(r.x + r.w, r.y, f),
                      p.proj(r.x + r.w, r.y, f + d), p.proj(r.x, r.y, f + d)]);
      ctx.fillStyle = cTop; ctx.fill();
    }
    if (cFace) {
      p.pathPts(ctx, [p.proj(r.x, r.y, f), p.proj(r.x + r.w, r.y, f),
                      p.proj(r.x + r.w, r.y + r.h, f), p.proj(r.x, r.y + r.h, f)]);
      ctx.fillStyle = cFace; ctx.fill();
    }
  };

  /* ---- 柜内世界坐标的便捷投影 ---- */
  Machine.prototype.lx = function (x) { return this.cx0 + x * this.cwx; };
  Machine.prototype.ly = function (y) { return this.cy1 - y * this.cyh; };
  /** 柜内世界坐标 → 屏幕。四角判定用这个，别拿 sx/sy 拼 */
  Machine.prototype.pw = function (x, y, z) { return this.proj(this.lx(x), this.ly(y), z); };
  /* ★★ 柜内**一个世界单位**在某个纵深处是多少 px。
     proj() 返回的 .s 是**机身局部单位**的缩放，而柜内坐标要先过 ly() 里的
     cyh = 腔高/CAB.h 才变成机身局部 —— 两者差的就是这一个系数。
     ★★★ 第十二条 4：早先 drawClawBody 直接拿 p.s 当"柜内单位→px"用，等于漏掉
     cyh，于是**整副爪子被钉死在 18.5px 宽**，跟画布多大无关：
       画布       柜内单位px   爪子实测宽   折合柜内单位   应该是
       320×568      1.18       18.1          15.3         16.2   ✓ 差不多
       1280×525     1.73       18.5          10.7         16.2   ✗ 只画了 66%
       1920×1080    3.56       18.5           5.2         16.2   ✗ 只画了 33%
     画面上爪子就是柜顶一个细小的「Y」，而缆照常按柜内单位画 —— 于是读成
     「一根长线挂着小玩意」（用户原话「抓手上面的线停止状态下太长」）。
     公仔一直是对的（drawToy 走 ppu），所以一换算就露馅：爪子只有公仔宽的 1/3。
     ★ 第十一轮末曾按"爪子画小了"报过一次，当时只把相位从 −π/2 改成 π/2，
       尖端恰好顶到了 refY 的假设位置，尺度本身没动 —— 那次是**碰巧对上了**。 */
  Machine.prototype.cu = function (s) { return s * this.cyh; };
  /** 纵深 z 处的缩放（取柜心那一列） */
  Machine.prototype.kz = function (z) { return this.proj(this.lx(CAB.w / 2), this.ly(CAB.h / 2), z).s; };
  Machine.prototype.sx = function (x, z) { return this.proj(this.lx(x), this.ly(CAB.h / 2), z).x; };
  Machine.prototype.sy = function (y, z) { return this.proj(this.lx(CAB.w / 2), this.ly(y), z).y; };
  Machine.prototype.w = function (u, z) { return u * this.kz(z); };

  /** 屏幕横坐标 → 世界 x。
     偏航之后 sx 对 x 不再是过原点的直线（透视缩放 s 本身含 x），必须解方程，
     不能再写 (px-cxp)/k0 —— 那样拖到左边反而会把爪机推到最右。 */
  Machine.prototype.xAt = function (px, z) {
    var lz = U.clamp(z || 0, 0, CAB.d);
    var pz = (lz - this.mcz) * this.depthEx;
    var py = this.mcy - this.ly(CAB.h / 2);
    var C = pz * this.cosY * this.cosP - py * this.sinP;
    var D = pz * this.sinY;
    var F = this.focal, Q = (px - this.cxp) / this.k0;
    var den = F * this.cosY + Q * this.sinY * this.cosP;
    if (Math.abs(den) < 1e-9) return CAB.w / 2;
    /* 解 Q = (px·cosY + D)·F/(F + C - px·sinY) 得 px = (Q(F+C) − F·D)/(F·cosY + Q·sinY)。
       ★ D 的系数是 F 不是 Q —— 写成 Q(F+C−D) 时中档 z 恰好 D=0 而准，两端整体偏。 */
    var local = (Q * (F + C) - F * D) / den;     // = lx - mcx
    return (local + this.mcx - this.cx0) / this.cwx;
  };

  /* ---------- 机身操作件命中测试（游戏层用） ---------- */
  /** 屏幕点是否落在玻璃柜内腔里。
   *  ★ 操作件全在柜子**正下方**的台面上，可摇杆按 1.6 倍半径、按钮按 1.25 倍容许，
   *    容许圈天生会往上爬进柜子（实测 1280x700 下摇杆圈探进柜底 36px）。而
   *    game.js 每次 pointerdown 都先试 hitUI —— 不挡的话，"想点柜里的娃娃"
   *    会先把摇杆推了。所以规则是"柜内一律不算操作件"，而不是把圈硬缩小
   *    （缩小了就没法往下/往两边起手）。 */
  Machine.prototype.insideCase = function (x, y) {
    var c = this.caseRect;
    var q = [this.proj(c.x, c.y, 0), this.proj(c.x + c.w, c.y, 0),
             this.proj(c.x + c.w, c.y + c.h, 0), this.proj(c.x, c.y + c.h, 0)];
    var inside = false, i, j;
    /* 投影变换把矩形映成凸四边形，标准奇偶射线法 */
    for (i = 0, j = 3; i < 4; j = i++) {
      var a = q[i], b = q[j];
      if ((a.y > y) !== (b.y > y) &&
          x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  };
  /** 摇杆方向。**按住之后**跟着手指走，不受"柜内不算操作件"限制 ——
   *  "往后推"就是往屏幕上方拖，而屏幕上方正是柜子，起手与拖动必须用两套判定。 */
  Machine.prototype.stickDir = function (x, y) {
    var j = this.ui && this.ui.joy;
    if (!j) return null;
    var nx = (x - j.cx) / (j.r * 1.6);
    var nz = -(y - j.cy) / (j.r * 1.6);   // 屏幕向上 = 往后
    var len = Math.hypot(nx, nz);
    if (len < 0.22) return { part: 'joy', dx: 0, dz: 0 };    // 死区
    if (len > 1) { nx /= len; nz /= len; }
    return { part: 'joy', dx: nx, dz: nz };
  };
  Machine.prototype.hitUI = function (x, y) {
    var u = this.ui;
    if (!u) return null;
    if (this.insideCase(x, y)) return null;
    if (Math.hypot(x - u.grab.cx, y - u.grab.cy) <= u.grab.r * 1.25) return { part: 'grab' };
    /* 摇杆按 1.6 倍半径容许：真机器的杆子可推范围大于底座 */
    if (Math.hypot(x - u.joy.cx, y - u.joy.cy) <= u.joy.r * 1.6) return this.stickDir(x, y);
    return null;
  };

  /* ---------- 抓握判定 ---------- */
  Machine.prototype.refY = function (toy) { return toy.y + PRONG_L * REF_COS; };

  /* ★★ 第十一轮第 2 条：空闲 / 归位时爪机停在哪。
     比导轨低 CLAW.idleDrop —— 整副爪爪（含朝上那根）都落在横梁下方，
     而不是有一根从横梁顶上戳出来。见 config.js 里 idleDrop 那段。 */
  Machine.prototype.parkY = function () { return CAB.railY - CLAW.idleDrop; };

  /** 该纵深上堆面有多高（柜内世界 y）。没有公仔时返回 0。 */
  Machine.prototype.pileTopAt = function (z) {
    var top = 0;
    for (var i = 0; i < this.toys.length; i++) {
      var t = this.toys[i];
      if (t.gone || t.held) continue;
      if (Math.abs(t.z - z) > GRIP.slackZ) continue;
      if (t.y > top) top = t.y;
    }
    return top;
  };

  /** 没有目标时爪停在哪：压在**堆面**上，不是扎到柜底。
      柜底那 14 个单位（y = 半边长 + 1）里什么也没有，爪停在那儿既抓不到东西，
      视觉上又像"一路钻到最底下" —— 用户第十一轮第 3 条说的就是这个。 */
  Machine.prototype.restY = function (z) { return this.pileTopAt(z) + HALF + 2; };

  /** ★★★ 第十一轮第 3/4 条：**按下之前**的那一次预演 —— 爪机会抓到哪一只。
      为什么必须新写一个、不能直接用 candidate()：
        candidate() 的窗口 dy0 = cl.y − (t.y + 半边长)，只在 −半边长−2 ≤ dy0 ≤ 4
        时认这只公仔，也就是**爪已经插进堆里**才认。爪机停在导轨上时它对每一只
        都返回 null —— HUD 的抓握力恒为 0、目标圈压根不画，玩家按下"抓取"之前
        完全不知道会抓到哪一只。
      这里按"爪从上面落下来会先碰到谁"来算：窗口取 x 侧的爪张度（与 candidate()
      同宽，前后同样吃 slackZ），在窗口内取**最高**的那只，同高（±0.6）时取左右
      更近的那只 —— 高度优先是必须的：两层满堆里，上层任何一只都压在底层之上，
      爪从上面落下来先碰到的必然是上层那只。这也是为什么改前不管瞄哪一只，
      落点都是堆顶（实测见下面的注释）。
      ★ 返回的 center / cz 与 candidate() 同口径，gripAt 的权重才能直接复用。 */
  Machine.prototype.aimed = function () {
    var cl = this.claw;
    /* ★★ 两档窗口，这是"够得着底层"的关键。
       ① 张得开的那一列：|dx| ≤ PRONG_L·sin(openAng)·1.15 ≈ 10.8 个单位。
          爪爪张到这个宽度，这一条缝里的公仔才是爪从上面落下来会先碰到的。
       ② 张度之外、勉强够得着的那一列：|dx| < 半边长+slack = 15.6（与 candidate() 同宽）。
       取①里最高的那只；①里一只都没有才退回②。
       ★ 为什么不能简单地"窗口内取最高的那只"：上层错开半格（step/2 = 13.25），
         于是任何 x 上都有一只上层公仔落在 ② 窗口里 —— 那样底层**永远**够不着，
         下潜落点次次都是堆顶（实测：改前四个瞄法落点全是 52.9）。
       ★ 有了①之后，上层公仔之间 26.5 − 13 = 13.5 宽的那条缝就是一条真通道：
         爪机挪进去，下潜时会把两侧的上层往边上推开，然后抱住底下那只。
         量过（1280×525，28 只两层）：全 (x,z) 网格 2414 个取样里，
         落点分三档 y≈27（底层通道）/ y≈53（上层面）/ 拒绝（堆外）。
         改前是**一档**：全部 52.9。 */
    var span = PRONG_L * Math.sin(CLAW.openAng) * 1.15;
    var near = null, nDx = 1e9, nCz = 0, wide = null, wDx = 1e9, wCz = 0;
    for (var i = 0; i < this.toys.length; i++) {
      var t = this.toys[i];
      if (t.gone || t.held) continue;
      var dz = Math.abs(cl.z - t.z);
      if (dz > GRIP.slackZ) continue;
      var dx = Math.abs(cl.x - t.x);
      if (dx >= HALF + GRIP.slack) continue;
      if (!wide || t.y > wide.y + 0.6 || (t.y > wide.y - 0.6 && dx < wDx - 0.01)) { wide = t; wDx = dx; wCz = dz; }
      if (dx > span) continue;
      if (!near || t.y > near.y + 0.6 || (t.y > near.y - 0.6 && dx < nDx - 0.01)) { near = t; nDx = dx; nCz = dz; }
    }
    var b = near || wide;
    if (!b) return null;
    var bdx = near ? nDx : wDx, bcz = near ? nCz : wCz;
    return {
      toy: b, lane: !!near,
      center: U.clamp(1 - bdx / (HALF + GRIP.slack), 0, 1),
      cz: U.clamp(1 - bcz / GRIP.slackZ, 0, 1)
    };
  };

  /** 预演抓握力：与真正判定同一套权重，但深度项按"落到位"算（dy = 1）——
      落点高度上爪爪必定咬到公仔中心，剩下的全是左右/前后对不对准。
      用爪机当前高度去算的话，停在导轨上永远是 0，那条读数就废了。 */
  Machine.prototype.aimGrip = function (a) {
    if (!a) return 0;
    return U.clamp(Math.pow(a.center, 1.2) * 0.46 + 0.30 + Math.pow(a.cz, 1.2) * 0.24, 0, 1);
  };

  /** HUD 上的排名：爪机当前压在哪一排上。 */
  Machine.prototype.rowLabel = function () {
    var tg = this.claw.gripToy;
    if (!tg) return '两排之间';
    return tg.z < (this.pileZ.z0 + this.pileZ.z1) / 2 ? '前排' : '后排';
  };

  /** 第十一轮第 1 条：抓取钮按下 / 松开。 */
  Machine.prototype.setGrabPress = function (on) { this.grabPressT = on ? 1 : 0; };
  /** 第十一轮第 3 条：没对准目标时的拒绝反馈（按钮闪红 + 抖两下）。 */
  Machine.prototype.denyGrab = function () { this.grabDeny = 1; this.sfx('miss'); };

  /** 爪下方（前后也够得着）的最佳公仔 */
  Machine.prototype.candidate = function () {
    var cl = this.claw, best = null, bestScore = -1, bestCz = 0;
    for (var i = 0; i < this.toys.length; i++) {
      var t = this.toys[i];
      if (t.gone || t.held) continue;

      /* 纵深先筛：前后对不上的那一排根本够不着 */
      var dz = Math.abs(cl.z - t.z);
      if (dz > GRIP.slackZ) continue;
      var cz = 1 - dz / GRIP.slackZ;

      var dy0 = cl.y - (t.y + HALF);
      if (dy0 > 4) continue;                      // 爪还在公仔上方，没伸到
      if (dy0 < -HALF - 2) continue;              // 扎太深，公仔早被推开了

      var cx = 1 - Math.abs(cl.x - t.x) / (HALF + GRIP.slack);
      if (cx <= 0) continue;
      cx = U.clamp(cx, 0, 1);

      var dy = U.clamp(1 - Math.abs(cl.y - this.refY(t)) / GRIP.depthSlack, 0, 1);
      var sc = cx * dy * (0.35 + 0.65 * cz);
      if (sc > bestScore) { bestScore = sc; best = t; bestCz = cz; }
    }
    if (!best) return null;
    return {
      toy: best, cz: bestCz,
      center: U.clamp(1 - Math.abs(cl.x - best.x) / (HALF + GRIP.slack), 0, 1)
    };
  };

  /** 当前（若此刻收爪）能有多大概率抓中 —— 与真正判定用同一个函数 */
  Machine.prototype.gripAt = function (cand) {
    if (!cand) return 0;
    var dy = U.clamp(1 - Math.abs(this.claw.y - this.refY(cand.toy)) / GRIP.depthSlack, 0, 1);
    /* 左右对准占大头：没对准就咬不死，深度再好也没用。
       用乘方再加权，而不是直接加权和 —— 后者会让"偏了但很深"也拿到 0.4。 */
    var g = Math.pow(cand.center, 1.2) * 0.46
          + Math.pow(dy, 1.2) * 0.30
          + Math.pow(cand.cz, 1.2) * 0.24;
    return U.clamp(g, 0, 1);
  };

  /** 屏幕上"当前会被抓到的那个"是谁 —— 高亮与判定必须同源 */
  Machine.prototype.preview = function () {
    return this.candidate();
  };

  /* ---------- 状态推进 ---------- */
  Machine.prototype.beginGrab = function () {
    var cl = this.claw;
    /* ★★★ 第十一轮第 3 条：**没有对准就不下潜**（return false，调用方据此不扣币）。
       早先是无条件下潜，而 candidate() 在堆顶之外一律返回 null，爪于是会一路
       扎到柜底（y = 半边长+1 = 14）空手而归 —— 币扣了、什么也没发生，
       玩家看到的正是「向下抓取的时候总是到底」。
       ★ 同时把目标**锁定**下来：descend 期间不再每帧重算，否则爪一落进堆就被
         上层公仔抢走候选（上层先满足 dy 饱和），瞄底层也照样停在堆顶。
         实测（1280×525，dbg-plunge）：瞄前排底层 / 前排上层 / 后排底层 / 后排上层，
         四个瞄法改前的落点**全都是 y = 52.9**（堆顶）。 */
    if (cl.state === 'ready') {
      var a = this.aimed();
      if (!a) return false;
      cl.target = a.toy;
      cl.gripToy = a.toy;
      cl.state = 'descend'; cl.t = 0; this.sfx('motor');
      return true;
    }
    if (cl.state === 'descend') { cl.state = 'close'; cl.t = 0; return true; }
    return false;
  };

  Machine.prototype.setMove = function (dx, dz) { this.moveX = dx || 0; this.moveZ = dz || 0; };
  Machine.prototype.sfx = function (kind) { if (this.opts.sfx) this.opts.sfx(kind); };

  Machine.prototype.update = function (dt) {
    var cl = this.claw, i, t;
    cl.t += dt * 1000;
    this.settleT += dt;

    /* ★★ 第十一轮第 1 条：抓取钮的按压量是一条连续曲线，不是开关。
       指数趋近（按下 30/s、松手 13/s —— 机械按钮的回弹本来就比按下迟钝）。
       早先 pointerdown 直接 self.grab()，画面上按下去和没按下去完全一样，
       只剩那圈 0.005 rad/ms 的呼吸环，读成"按了没反应"。 */
    var gp = this.grabPress, gt = this.grabPressT;
    this.grabPress = gp + (gt - gp) * (1 - Math.exp(-dt * (gt > gp ? 30 : 13)));
    if (this.grabDeny > 0) this.grabDeny = Math.max(0, this.grabDeny - dt * 2.0);

    switch (cl.state) {
      case 'ready': {
        /* ★★ 第十三轮 2：前后（z）比左右（x）慢一档（用户原话「前后移动速度慢一些，
           其它速度不要变」）。左右在柜宽 169 个单位上滑动、前后只在 66 个单位的
           进深里滑动，同一个速度下前后显得又快又飘，一推到底就压到后壁。
           只拆 ready 里的玩家操控这一处；dropSpeed / liftSpeed / autoSpeed
           （下潜、上升、送奖归位）一律不动。 */
        var spx = CLAW.moveSpeed * dt, spz = CLAW.depthSpeed * dt;
        cl.x = U.clamp(cl.x + this.moveX * spx, CAB.clawMinX, CAB.clawMaxX);
        cl.z = U.clamp(cl.z + this.moveZ * spz, CAB.clawMinZ, CAB.clawMaxZ);
        /* 第十一轮第 3/4 条：空闲时就把"按下去会抓到哪一只"算出来。
           candidate() 这一格原来算的是"爪停在导轨上够得着谁" —— 答案是谁也够不着，
           于是 gripToy 恒为 null：HUD 抓握力恒 0%、目标圈恒不画。 */
        var a = this.aimed();
        cl.aim = a;
        cl.grip = this.aimGrip(a);
        cl.gripToy = a ? a.toy : null;
        break;
      }
      case 'descend': {
        cl.y -= CLAW.dropSpeed * dt;
        /* 落点只看锁定的那只（beginGrab 里定的 cl.target）。
           ★ 中途目标被挤走 / 被别人先抓走时，改为压在**堆面**上停（restY），
             不是继续扎到柜底 —— 那条老路径是"总是到底"的另一半。 */
        var tg = cl.target;
        if (tg && (tg.gone || tg.held)) tg = cl.target = null;
        var stopY = tg ? this.refY(tg) + 0.8 : this.restY(cl.z);
        if (cl.y <= stopY) {
          cl.y = stopY;
          /* 收爪的这一帧必须先把高亮同步过去：下面 close 里是以 gripToy 为准的，
             而这一帧会直接 break 掉、跳过常规的 gripToy 更新，差一帧就可能
             "瞄准 A、圈还在旧的那只、抓起来另一只"。 */
          if (tg) {
            cl.grip = this.gripAt({
              toy: tg,
              center: U.clamp(1 - Math.abs(cl.x - tg.x) / (HALF + GRIP.slack), 0, 1),
              cz: U.clamp(1 - Math.abs(cl.z - tg.z) / GRIP.slackZ, 0, 1)
            });
            cl.gripToy = tg;
          }
          cl.state = 'close'; cl.t = 0; break;
        }
        cl.gripToy = tg;

        /* 爪下降时会推开挡路的公仔。
           ★ 推挤必须从**张开的爪尖碰到公仔顶**才开始，且只推**爪张度以外**的：
             落在爪爪之间的公仔是要被抱住的正主，不能扫出去
             （早先不分内外，dx≈0 时推力反而取最大、方向还恒定朝右，满堆命中率只剩 13%）。 */
        var tipY = cl.y - PRONG_L * REF_COS;
        var prongSpan = PRONG_L * Math.sin(CLAW.openAng);
        for (i = 0; i < this.toys.length; i++) {
          t = this.toys[i];
          if (t.gone || t.held) continue;
          if (Math.abs(t.z - cl.z) > GRIP.slackZ) continue;   // 不同排，够不着
          var dxp = t.x - cl.x;
          if (Math.abs(dxp) <= prongSpan) continue;
          if (Math.abs(dxp) < HALF + 3 && tipY < t.y + HALF && tipY > t.y - HALF) {
            var push = (HALF + 3 - Math.abs(dxp)) * dt * 9;
            t.vx += (dxp >= 0 ? push : -push);
            t.spin += (dxp >= 0 ? 1 : -1) * dt * 2.2;
            t.still = 0;
          }
        }
        break;
      }
      case 'close': {
        var k = U.clamp(cl.t / CLAW.closeDur, 0, 1);
        cl.openAng = U.lerp(CLAW.openAng, CLAW.shutAng, U.Ease.outCubic(k));
        if (k >= 1) {
          /* ★ 抓的就是高亮圈里那个 —— 用 gripToy，不再重算一次 candidate()。
             重算会让"瞄准 A、圈画在 A、抓起来 B"成为可能，玩家完全无法预期。 */
          var cand = this.candidate();
          var target = (cl.gripToy && (!cand || cand.toy !== cl.gripToy)) ? cl.gripToy : (cand ? cand.toy : null);
          var grip = this.gripAt(target ? { toy: target, center: U.clamp(1 - Math.abs(cl.x - target.x) / (HALF + GRIP.slack), 0, 1), cz: U.clamp(1 - Math.abs(cl.z - target.z) / GRIP.slackZ, 0, 1) } : null);
          cl.grip = grip;
          var p = GRIP.floor + grip * GRIP.skill;
          var ok = !!target && this.rng() < p;
          if (ok) {
            cl.heldToy = target;
            target.held = true;
            this.sfx('grab');
          } else {
            this.sfx('miss');
            if (target) { target.vy += 3; target.spin += (this.rng() < 0.5 ? -1 : 1) * 2.4; target.still = 0; }
          }
          cl.state = 'lift'; cl.t = 0;
        }
        break;
      }
      case 'lift': {
        cl.y += CLAW.liftSpeed * dt;
        /* 抓得越弱，提到顶上越容易滑脱 —— 现实娃娃机最经典的失败方式 */
        if (cl.heldToy && cl.grip < GRIP.slipFrom) {
          cl.wobble = (GRIP.slipFrom - cl.grip) / GRIP.slipFrom;
          if (cl.y > this.parkY() - 14 && this.rng() < GRIP.slipScale * cl.wobble * dt * 2.2) this.dropHeld('slip');
        } else if (cl.heldToy) {
          cl.wobble *= 0.94;
        }
        /* ★ 提到**停泊位**（导轨下方 idleDrop），不是导轨本身 —— 否则
             归位停住时朝上那根爪爪又从横梁顶上戳出来（第 2 条）。 */
        if (cl.y >= this.parkY()) { cl.y = this.parkY(); cl.state = cl.heldToy ? 'deliver' : 'return'; cl.t = 0; }
        break;
      }
      case 'deliver': {
        var tx = (CAB.chute.x0 + CAB.chute.x1) / 2, tz = CAB.clawMinZ;
        var ddx = tx - cl.x, ddz = tz - cl.z;
        var stepx = Math.sign(ddx) * Math.min(Math.abs(ddx), CLAW.autoSpeed * dt);
        var stepz = Math.sign(ddz) * Math.min(Math.abs(ddz), CLAW.autoSpeed * dt);
        cl.x += stepx; cl.z += stepz;
        if (Math.abs(ddx) < 0.5 && Math.abs(ddz) < 0.5) { cl.state = 'release'; cl.t = 0; }
        break;
      }
      case 'release': {
        var k2 = U.clamp(cl.t / CLAW.closeDur, 0, 1);
        cl.openAng = U.lerp(CLAW.shutAng, CLAW.openAng, U.Ease.outCubic(k2));
        if (k2 >= 1) { this.dropHeld('win'); cl.state = 'return'; cl.t = 0; this.sfx('prize'); }
        break;
      }
      case 'return': {
        var rx = (CAB.clawMinX + CAB.clawMaxX) / 2, rz = CAB.clawMinZ;
        var ex = rx - cl.x, ez = rz - cl.z;
        cl.x += Math.sign(ex) * Math.min(Math.abs(ex), CLAW.autoSpeed * dt);
        cl.z += Math.sign(ez) * Math.min(Math.abs(ez), CLAW.autoSpeed * dt);
        if (Math.abs(ex) < 0.5 && Math.abs(ez) < 0.5) {
          cl.x = rx; cl.z = rz;
          /* ★★ 归位时必须**重新张开**。抓空的那条路径是 close → lift(没抓着)
             → return，全程 openAng 一直停在 shutAng 上；只有送奖路径会经过
             release 那一步（那里有 lerp(shutAng, openAng)）。于是抓空一次之后，
             爪就一直闭着，下一次按"抓取"下去，合着的爪谁也抱不住 ——
             表现为"第二次就再也抓不到了"。 */
          cl.openAng = CLAW.openAng;
          cl.state = 'ready'; cl.t = 0; cl.grip = 0; cl.gripToy = null;
          cl.target = null; cl.aim = null; cl.wobble = 0;
        }
        break;
      }
    }

    if (cl.heldToy) {
      var toy = cl.heldToy;
      var sway = cl.wobble ? Math.sin(this.settleT * 26) * cl.wobble * 0.55 : 0;
      toy.x = cl.x + sway;
      toy.z = cl.z;
      toy.y = cl.y - PRONG_L * Math.cos(cl.openAng);
      if (this.rng() < cl.wobble * dt * 4) toy.spin += (this.rng() - 0.5) * 2;
    }

    this.stepToys(dt);
    this.stepTray(dt);
  };

  /** 松爪：公仔落进取物口（或半路滑脱掉回堆里） */
  Machine.prototype.dropHeld = function (why) {
    var cl = this.claw, toy = cl.heldToy;
    if (!toy) return;
    toy.held = false;
    toy.still = 0;
    if (why === 'win') {
      toy.gone = true;
      if (this.tray.length >= WIN_MAX) this.tray.shift();
      this.tray.push({ toy: toy, x: toy.x, y: toy.y, z: toy.z, z0: toy.z,
                       vx: 0, vy: 0, t: 0, phase: 'well', toX: 0 });
      this.layoutWinSlots();
    } else {
      toy.vy = 0;
      toy.vx = (this.rng() - 0.5) * 12;
      toy.vz = (this.rng() - 0.5) * 6;
      toy.spin = (this.rng() - 0.5) * 5;
      this.sfx('slip');
    }
    cl.heldToy = null;
  };

  /* ---------- 娃娃堆物理 ---------- */
  Machine.prototype.stepToys = function (dt) {
    var G = 260, list = this.toys, i, j;
    for (i = 0; i < list.length; i++) {
      var t = list[i];
      if (t.gone || t.held) continue;
      if (t.still === undefined) t.still = 0;

      /* 支撑判定必须在**积分之前**。
         ★ 早先放在积分之后：先给 -G·dt、再靠"下面有东西"把 vy 清零，于是每帧
           都攒起一个下落速度又被清掉，sleep 计数只看到 0 而持续累加 ——
           公仔在半空就"睡着"了，最后停在上下穿透 1.9 个单位的位置。 */
      var supported = false;
      for (j = 0; j < list.length; j++) {
        var u = list[j];
        if (u === t || u.gone || u.held) continue;
        /* ★ 1.05 不是随便放的：ROW_GAP 收到 1.0 之后前后两排只差一个 step
           （26.5），原来的闸值 toySize×0.8 = 20.8 会把跨排托举全判成"托不着"，
           后排每只只剩正下方一个支撑、边缘随时塌。1.05 → 27.3 刚好放行一步之遥。 */
        if (Math.abs(u.z - t.z) > CAB.toySize * 1.05) continue;  // 不同排，托不着
        if (Math.abs(u.x - t.x) < CAB.toySize - 0.4 && u.y < t.y - 0.2 && (t.y - u.y) < CAB.toySize + 0.5) {
          supported = true; break;
        }
      }

      if (supported) { if (t.vy < 0) t.vy = 0; }
      else t.vy -= G * dt;

      t.x += t.vx * dt; t.y += t.vy * dt; t.z += t.vz * dt;
      t.spin *= (1 - dt * 1.2);

      /* 柜壁：四边都按边长留 HALF+1。早先前后写死 z>=2 / z<=d-3，改了
         toySize 也不跟着变 —— 公仔会被推进玻璃/背板里半截再显示出来。 */
      if (t.x < HALF + 1) { t.x = HALF + 1; t.vx = Math.abs(t.vx) * 0.4; t.still = 0; }
      if (t.x > CAB.w - HALF - 1) { t.x = CAB.w - HALF - 1; t.vx = -Math.abs(t.vx) * 0.4; t.still = 0; }
      if (t.z < HALF + 1) { t.z = HALF + 1; t.vz = Math.abs(t.vz) * 0.4; t.still = 0; }
      if (t.z > CAB.d - HALF - 1) { t.z = CAB.d - HALF - 1; t.vz = -Math.abs(t.vz) * 0.4; t.still = 0; }

      /* 柜底：取物口之外的地面。取物口有挡沿，静止的公仔不会自己掉进去。 */
      var overChute = t.x > CAB.chute.x0 && t.x < CAB.chute.x1;
      var floorY = overChute ? -999 : HALF;
      if (t.y < floorY) {
        t.y = floorY;
        if (t.vy < 0) t.vy = t.vy < -26 ? -t.vy * 0.28 : 0;
        t.vx *= 0.86; t.vz *= 0.86; t.spin *= 0.8;
        t.still = 0;
      }
      /* 取物口左侧挡沿 */
      if (!overChute && t.x < CAB.chute.x1 + HALF && t.y < HALF + 1 && t.vy <= 0) {
        t.x = CAB.chute.x1 + HALF;
        t.vx = Math.abs(t.vx) * 0.3;
        t.still = 0;
      }

      /* 公仔之间：轴对齐方块碰撞，完全非弹性。
         ★ 绝不能用"对称冲量"：那边写成两个正在分离的物体各自再被加速
           （t.vy -= imp/2、o.vy += imp/2），等于持续向堆里注入能量，
           公仔会被弹飞到柜顶外面（实测 y 冲到 149，柜子才 132 高）。
         容差 0.06：静止贴合的浮点误差不该反复触发解算。 */
      for (j = i + 1; j < list.length; j++) {
        var o = list[j];
        if (o.gone || o.held) continue;
        if (Math.abs(o.z - t.z) > CAB.toySize * 0.8) continue;    // 前后够不着，不算碰
        var dx = o.x - t.x, dy = o.y - t.y;
        var ox = CAB.toySize - Math.abs(dx) - 0.06;
        var oy = CAB.toySize - Math.abs(dy) - 0.06;
        if (ox <= 0 || oy <= 0) continue;
        if (ox < oy) {
          var s = (dx >= 0 ? 1 : -1);
          t.x -= s * ox / 2; o.x += s * ox / 2;
          var av = (t.vx + o.vx) * 0.5;
          t.vx = av; o.vx = av;
          t.still = 0; o.still = 0;
        } else {
          var s2 = (dy >= 0 ? 1 : -1);
          t.y -= s2 * oy / 2; o.y += s2 * oy / 2;
          var av2 = (t.vy + o.vy) * 0.5;
          t.vy = av2; o.vy = av2;
          t.still = 0; o.still = 0;
        }
      }

      /* 休眠：连续多帧慢下来才睡；睡之前速度清零，不带着速度冻结。 */
      var slow = Math.abs(t.vx) < STILL_V && Math.abs(t.vy) < STILL_V && Math.abs(t.vz) < STILL_V && Math.abs(t.spin) < STILL_V;
      if (slow) { if (t.still < 40) t.still++; } else t.still = 0;
      if (t.still >= 40) { t.vx = 0; t.vy = 0; t.vz = 0; t.spin = 0; }

      /* 倾斜跟随碰撞方向，落定后回正 */
      var tiltT = U.clamp(t.vx * 0.02, -0.12, 0.12);
      t.tilt += (tiltT - t.tilt) * Math.min(1, dt * 6);
    }
  };

  Machine.prototype.stepTray = function (dt) {
    for (var i = this.tray.length - 1; i >= 0; i--) {
      var e = this.tray[i];
      e.t += dt * 1000;
      if (e.phase === 'well') {
        /* 井里自由落体。掉到井口附近时把它往竖管口挪 —— 柜底平面在 z=0、竖管在
           z=-deckD，两者屏幕上差十几像素，直接换阶段会跳一下。 */
        e.vy -= 300 * dt;
        e.y += e.vy * dt;
        e.vx *= (1 - dt * 2.2);
        e.x += e.vx * dt;
        e.z = U.lerp(e.z0, this.tube.z0, U.clamp(1 - e.y / 10, 0, 1));
        var lo = CAB.chute.x0 + HALF * 0.55, hi = CAB.chute.x1 - HALF * 0.55;
        if (e.x < lo) { e.x = lo; e.vx = 0; }
        if (e.x > hi) { e.x = hi; e.vx = 0; }
        if (e.y <= 0) { e.y = 0; e.phase = 'tube'; e.t = 0; e.toy.tilt = 0; }
      } else if (e.phase === 'tube') {
        e.toy.tilt += dt * 5.5;
        if (e.t >= TUBE_MS) {
          e.phase = 'win'; e.t = 0;
          /* 到窗口了才算"抓到" —— HUD 的已抓数跟着画面一起走 */
          if (this.opts.onCatch) this.opts.onCatch(e.toy);
          this.sfx('coin');
        }
      } else if (e.phase === 'win') {
        var tt = e.toy.tilt;
        e.toy.tilt = U.lerp(tt, Math.round(tt / (Math.PI / 2)) * (Math.PI / 2), Math.min(1, dt * 5));
      }
    }
  };
  /** 窗口里每只公仔的落位：从左到右排，最多 WIN_MAX 只 */
  Machine.prototype.layoutWinSlots = function () {
    var w = this.win, n = this.tray.length, i;
    var avail = (w.x1 - w.x0) * 0.90;
    var step = Math.min(avail / Math.max(n, 1), this.winU * 1.7);
    var x = w.x0 + ((w.x1 - w.x0) - step * n) / 2 + step / 2;
    for (i = 0; i < n; i++) this.tray[i].toX = x + i * step;
  };

  Machine.prototype.remaining = function () {
    return this.toys.filter(function (t) { return !t.gone; }).length;
  };

  /* ==========================================================
     绘制
     ========================================================== */
Machine.prototype.render = function (ctx, W, H, t) {
    this.layout(W, H);
    this.drawRoom(ctx, W, H);
    this.drawCaseShell(ctx);          // 机身外壳（右侧箱板 + 顶梁 + 暗底）
    /* ★ 灯箱画在外壳**之后**：灯箱正面在 z=0（最前面那层），外壳的顶梁/箱板都在
       它后面或下面，顺序反了会被盖掉。 */
    this.drawMarquee(ctx, t);

    /* ---- 内腔：背板 / 地面 / 公仔 / 爪机 ----
       裁到"前口"这个梯形上：偏航之后它不是矩形，用 rect() 裁会切掉一半。 */
    ctx.save();
    this.pathPts(ctx, this.rectPts(this.body.cavity, 0));
    ctx.clip();
    this.drawInterior(ctx);
    this.drawChuteWell(ctx);
    /* ★★ 第十一轮第 3 条：导轨单独先画，爪机本体交给 drawPile 与公仔堆按 z 混排。
       早先是 drawToys() 画完整堆、再 drawClaw() 画爪 —— 爪永远压在所有公仔之上，
       于是"爪子推进后排"在画面上根本不存在：后排的爪照样浮在前排公仔前面。 */
    this.drawRail(ctx, this.claw.z);
    this.drawPile(ctx, t);
    ctx.restore();

    this.drawCaseFrame(ctx);
    this.drawControlPanel(ctx, t);
    this.drawChuteDoor(ctx);
    /* 窗口内腔 → 竖管后半 → 公仔 → 竖管前半 → 玻璃窗框。
       公仔夹在两层之间，才读得出"它在管子里面"。 */
    this.drawPrizeWindow(ctx, t, true);
    this.drawChuteTube(ctx, true);
    this.drawTrayToys(ctx, t);
    this.drawChuteTube(ctx, false);
    this.drawPrizeWindow(ctx, t, false);
    this.drawGlass(ctx, W, H);
  };

  /** 机身外壳：右侧箱板 + 顶部横梁 + 内腔暗底 —— 全是投影出来的面 */
  Machine.prototype.drawCaseShell = function (ctx) {
    var b = this.body, d = CAB.d;
    var rx = this.rx;

    /* 右侧箱板：偏航之后这一面正对着观众，是"立体感"的主要来源。
       ★ 下沿拉到 pb（机身底），不收在 pc（玻璃柜底）—— 只画到柜底的话，
         柜底到操作台之间那一段机身没有右板，整台机器像被切掉了一条腰。 */
    var side = [this.proj(rx, b.marquee.h, 0), this.proj(rx, b.marquee.h, d),
                this.proj(rx, this.pb, d), this.proj(rx, this.pb, 0)];
    var sg = ctx.createLinearGradient(side[0].x, 0, side[3].x, 0);
    sg.addColorStop(0, '#46587A'); sg.addColorStop(0.5, '#7A8FB4'); sg.addColorStop(1, '#2E3C58');
    ctx.fillStyle = sg;
    this.pathPts(ctx, side); ctx.fill();

    /* 机台腰部：玻璃柜底（pc）到操作台上表面（pt）之间那一段机身。
       ★ 早先没人画这一段。台面小的时候 pt-pc 只有 0.055 个机身高，看不出来；
         台面挪到 0.850 之后这段空白有 0.105 个机身高，渲染出来就是
         "操作台悬空飘在机器底下"，一眼露馅。
       ★★ 画出来还不够：早期版本给的是很暗的 #1A2340，和上下两段都拉不开，
         中间那条暗缝反而让操作台读成"飘在机身下面的托盘"。
         提亮到和机身上半段同一族颜色，并加一道柜底投下来的暗边。 */
    if (this.pt - this.pc > 1) {
      this.box3(ctx, { x: 0, y: this.pc, w: rx, h: this.pt - this.pc }, d,
                '#252F55', '#3E5084', null, 0);
      this.pathPts(ctx, [this.proj(0, this.pc, 0), this.proj(rx, this.pc, 0)]);
      ctx.strokeStyle = 'rgba(6,9,24,0.7)';
      ctx.lineWidth = Math.max(1.5, 2.4 * this.proj(0, 0, 0).s);
      ctx.stroke();
    }

    /* 顶部横梁：柜顶前沿那条铝型材。
       ★ ★ 早先这块板是往**后**铺满整个柜深 d 的。45° 俯视下一块往后铺的平板
         会往屏幕上方伸出去 —— 而它上方的灯箱正面同样在那片区域，于是横梁整个
         盖住灯箱：标题、灯泡全被吃掉（实测灯箱正面 200.2k0→134.9k0 这一整段
         都在横梁顶面的 226.1k0→134.9k0 之内）。
         横梁本来就只是柜顶**前沿**的一条型材，铺满柜深是画错了 —— 现在只画
         z=0 那一小条，不再往后铺，也就不再抢灯箱的正面。 */
    var beam = { x: 0, y: b.marquee.h, w: rx, h: Math.max(3, b.h * 0.018) };
    var bp = [this.proj(beam.x, beam.y, 0), this.proj(beam.x + beam.w, beam.y, 0),
              this.proj(beam.x + beam.w, beam.y + beam.h, 0), this.proj(beam.x, beam.y + beam.h, 0)];
    var bb = this.bbox(bp);
    var bg = ctx.createLinearGradient(0, bb.y, 0, bb.y + bb.h);
    bg.addColorStop(0, '#8C9CBE'); bg.addColorStop(0.5, '#5A6889'); bg.addColorStop(1, '#33405C');
    ctx.fillStyle = bg;
    this.pathPts(ctx, bp); ctx.fill();

    /* 内腔暗底 */
    ctx.fillStyle = 'rgba(6,8,22,0.55)';
    this.pathPts(ctx, [this.proj(0, b.marquee.h, 0), this.proj(rx, b.marquee.h, 0),
                       this.proj(rx, this.pc, 0), this.proj(0, this.pc, 0)]);
    ctx.fill();
  };
/** 内腔：真三维的柜子 —— 背板 + 梯形地板 + 两侧斜壁 + 顶板 + 朝消失点收的网格 */
  Machine.prototype.drawInterior = function (ctx) {
    var w = CAB.w, h = CAB.h, d = CAB.d;

    /* 顶板内面（先画，被后面的背板/地板盖住一部分） */
    this.pathPts(ctx, [this.pw(0, h, 0), this.pw(w, h, 0), this.pw(w, h, d), this.pw(0, h, d)]);
    ctx.fillStyle = 'rgba(16,10,44,0.92)'; ctx.fill();

    /* 两侧壁：左亮右暗，一眼就分得出哪边是近的 */
    this.pathPts(ctx, [this.pw(0, h, d), this.pw(0, 0, d), this.pw(0, 0, 0), this.pw(0, h, 0)]);
    ctx.fillStyle = 'rgba(78,54,168,0.55)'; ctx.fill();
    this.pathPts(ctx, [this.pw(w, h, d), this.pw(w, 0, d), this.pw(w, 0, 0), this.pw(w, h, 0)]);
    ctx.fillStyle = 'rgba(10,7,30,0.66)'; ctx.fill();

    /* 背板：比前口窄、并且因为偏航而偏向一侧 —— 这就是"这是个盒子"的第一眼依据 */
    var bq = [this.pw(0, h, d), this.pw(w, h, d), this.pw(w, 0, d), this.pw(0, 0, d)];
    var bb = this.bbox(bq);
    var bg = ctx.createLinearGradient(0, bb.y, 0, bb.y + bb.h);
    bg.addColorStop(0, '#120C42');
    bg.addColorStop(0.55, '#2C1C72');
    bg.addColorStop(1, '#5029A8');
    ctx.fillStyle = bg;
    this.pathPts(ctx, bq); ctx.fill();

    /* 地板：后壁下沿 → 前口下沿，一个梯形 */
    var fq = [this.pw(0, 0, d), this.pw(w, 0, d), this.pw(w, 0, 0), this.pw(0, 0, 0)];
    var fb = this.bbox(fq);
    var fg = ctx.createLinearGradient(0, fb.y, 0, fb.y + fb.h);
    fg.addColorStop(0, 'rgba(150,90,255,0.45)');
    fg.addColorStop(1, 'rgba(24,13,68,0.82)');
    ctx.fillStyle = fg;
    this.pathPts(ctx, fq); ctx.fill();

    /* 地板网格：横线等分纵深，纵线朝消失点收 —— 纵深全靠它 */
    ctx.strokeStyle = 'rgba(165,205,255,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    var i, gx, zz, a, b;
    for (i = 0; i <= 5; i++) {
      zz = d * i / 5;
      a = this.pw(0, 0, zz); b = this.pw(w, 0, zz);
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    }
    for (i = 0; i <= 6; i++) {
      gx = w * i / 6;
      a = this.pw(gx, 0, 0); b = this.pw(gx, 0, d);
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();

    /* 顶灯光锥 */
    var oq = this.rectPts(this.body.cavity, 0);
    var ob = this.bbox(oq);
    var lg = ctx.createLinearGradient(0, ob.y, 0, ob.y + ob.h * 0.6);
    lg.addColorStop(0, 'rgba(255,244,214,0.20)');
    lg.addColorStop(1, 'rgba(255,244,214,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(ob.x, ob.y, ob.w, ob.h * 0.6);

    /* ★ 第 2 条：机箱内壁上的**纵向轨道槽**。画在顶灯光锥**之后** ——
       别让那层暖光把它冲淡：这道槽是横梁唯一的支撑交代，必须读得出来。 */
    this.drawRailSlots(ctx);
  };
  /** 机箱内壁左右各一条纵向轨道槽：从柜口一直通到背板。
      ★ 为什么是"沿 z 的横向长槽"而不是竖槽：龙门架整体是沿**纵深**推拉进柜子的
        （爪机一推，横梁/滑座/钢缆一起往里走），滑座要跑的轨道必须与 z 同向。
        竖槽对应的是"架子沿 x 横移"，那不是这台机器的运动方式。 */
  Machine.prototype.drawRailSlots = function (ctx) {
    var sY = CAB.railY, hh = this.slotH * 0.5, d = CAB.d, li;
    ctx.lineJoin = 'round';
    for (li = 0; li < 2; li++) {
      var wx = li === 0 ? 0 : CAB.w;
      /* 槽体：比侧壁更深的一块凹陷。侧壁本身是半透明的紫，这块要压得下去。 */
      this.pathPts(ctx, [this.pw(wx, sY + hh, 0), this.pw(wx, sY - hh, 0),
                         this.pw(wx, sY - hh, d), this.pw(wx, sY + hh, d)]);
      var b = this.bbox([this.pw(wx, sY + hh, 0), this.pw(wx, sY - hh, 0),
                         this.pw(wx, sY - hh, d), this.pw(wx, sY + hh, d)]);
      var g = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
      g.addColorStop(0, 'rgba(30,38,74,0.92)');
      g.addColorStop(0.42, 'rgba(10,14,34,0.92)');
      g.addColorStop(1, 'rgba(6,8,22,0.92)');
      ctx.fillStyle = g; ctx.fill();
      /* 上下两条唇边：槽口被铣出来的那道亮边。没有它，深色带只是墙上的一块污渍。 */
      var s0 = this.pw(wx, sY, 0).s;
      ctx.strokeStyle = 'rgba(176,212,255,0.62)';
      ctx.lineWidth = Math.max(1.2, 1.6 * s0);
      this.pathPts(ctx, [this.pw(wx, sY + hh, 0), this.pw(wx, sY + hh, d)]);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(138,178,244,0.38)';
      ctx.lineWidth = Math.max(1, 1.2 * s0);
      this.pathPts(ctx, [this.pw(wx, sY - hh, 0), this.pw(wx, sY - hh, d)]);
      ctx.stroke();
      /* 槽底那条细轨条 —— 滑座真正咬住的就是它 */
      ctx.strokeStyle = li === 0 ? 'rgba(224,240,255,0.85)' : 'rgba(160,190,238,0.62)';
      ctx.lineWidth = Math.max(1.2, 2.0 * s0);
      this.pathPts(ctx, [this.pw(wx, sY, 0), this.pw(wx, sY, d)]);
      ctx.stroke();
    }
  };
/** 取物口：柜底左前角开的一个方井，公仔就是从这里掉出去的。
     物理里 x∈(x0,x1) 是无底洞，没有娃娃会停在那儿 —— 所以这块地方本来会空成
     一块说不清的黑洞。画成一口带荧光边的井，读起来就"这儿是机关"而不是"这儿缺货"。 */
  Machine.prototype.drawChuteWell = function (ctx) {
    var ch = CAB.chute, dz = CAB.d * 0.46;
    var q = [this.pw(ch.x0, 0, 0), this.pw(ch.x1, 0, 0),
             this.pw(ch.x1, 0, dz), this.pw(ch.x0, 0, dz)];
    var bb = this.bbox(q);
    var rim = Math.max(1, this.w(0.7, 0));

    ctx.save();
    this.pathPts(ctx, q);
    var g = ctx.createLinearGradient(0, bb.y, 0, bb.y + bb.h);
    /* ★ 这口井原来是从 #000109 起步的纯黑渐变，渲染出来就是一块**实心黑方块** ——
         读成"这儿缺了一块画"，而不是"这儿是个机关"。整体抬到深蓝一档，
         再靠口沿和井底的冷光把边界交代出来。 */
    g.addColorStop(0, '#0A0B20');
    g.addColorStop(0.55, '#111C3C');
    g.addColorStop(1, '#1D3466');
    ctx.fillStyle = g;
    ctx.fill();
    /* 井壁：两道朝里收的暗带，让方井读成有纵深的竖井而不是平铺的黑块 */
    for (var hi = 1; hi <= 2; hi++) {
      var ix = (ch.x1 - ch.x0) * 0.14 * hi, iz = dz * (1 - 0.16 * hi);
      var w0 = this.pw(ch.x0 + ix, 0, 0), w1 = this.pw(ch.x1 - ix, 0, 0);
      var b0 = this.pw(ch.x0 + ix, 0, iz), b1 = this.pw(ch.x1 - ix, 0, iz);
      ctx.beginPath();
      ctx.moveTo(w0.x, w0.y); ctx.lineTo(w1.x, w1.y);
      ctx.lineTo(b1.x, b1.y); ctx.lineTo(b0.x, b0.y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(4,6,18,' + (0.34 - 0.04 * hi).toFixed(2) + ')';
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(120,225,255,0.55)';
    ctx.lineWidth = rim * 1.4;
    ctx.stroke();
    /* 前沿的荧光口沿 —— 最靠近观众的一条边，最亮 */
    var lip = ctx.createLinearGradient(q[0].x, 0, q[1].x, 0);
    lip.addColorStop(0, 'rgba(90,230,255,0.15)');
    lip.addColorStop(0.5, 'rgba(150,245,255,0.85)');
    lip.addColorStop(1, 'rgba(90,230,255,0.15)');
    ctx.fillStyle = lip;
    ctx.beginPath();
    ctx.moveTo(q[0].x, q[0].y); ctx.lineTo(q[1].x, q[1].y);
    ctx.lineTo(q[1].x, q[1].y + rim); ctx.lineTo(q[0].x, q[0].y + rim);
    ctx.closePath(); ctx.fill();
    /* 井口洒在柜底上的一圈冷光 */
    var spill = ctx.createLinearGradient(0, bb.y + bb.h - this.w(6, 0), 0, bb.y + bb.h + this.w(2, 0));
    spill.addColorStop(0, 'rgba(80,200,255,0)');
    spill.addColorStop(1, 'rgba(80,200,255,0.18)');
    ctx.fillStyle = spill;
    ctx.fillRect(bb.x - this.w(2, 0), bb.y + bb.h - this.w(6, 0), bb.w + this.w(4, 0), this.w(8, 0));
    ctx.restore();
  };
/** 柜内世界 z → 空气透视的亮度系数（1 = 不压暗，越靠后越暗） */
  Machine.prototype.depthOf = function (z) {
    /* ★ 两排之间必须有一段**死区**，前排才算得出正好 1。
       排距收到 1.0 step（26.5）之后，±0.35 的随机抖动会算出 u ≈ 0.013，
       连续式的话 depth = 1 − 0.45×0.013 = 0.994，而 solid.js 的空气透视层
       判据是 dim < 0.995 —— 前排于是也盖上一层冷暗，判据"空气透视只盖后排"
       数到 42 只而不是 21 只（旧版三层；两层对应 28 / 14）。死区取 0.30/0.70：前排恒为 1、后排恒为
       1−depthDim，中间那 40% 留给被夹着拖拽中的公仔平滑过渡。 */
    var r = this.pileZ;
    var u = U.clamp((z - r.z0) / Math.max(1, r.z1 - r.z0), 0, 1);
    if (u < 0.30) return 1;
    if (u > 0.70) return 1 - this.depthDim;
    return 1 - this.depthDim * 0.5 * ((u - 0.30) / 0.40);
  };
  /** ★★ 第十一轮第 3/4 条：柜内该画的东西**按 z 由远及近混排**。
      早先是"整堆公仔画完，再画爪"，爪因此永远压在所有公仔之上 ——
      用户原话「没有遮住视线」：后排的爪被前排公仔挡住才是对的，
      那才是"爪在柜子里往后走了一格"唯一的证据。
      ★ 排序键：公仔用它自己的 z；爪用它自己的 z，抓着东西时往前挪 0.5，
        好让爪爪仍然盖在自己抓的那只上面（爪爪是包着它的）。
      ★ 托盘里"还在井里"那只的过滤规则必须和 drawToys 完全一致（那边有源码级判据）。 */
  Machine.prototype.drawPile = function (ctx, t) {
    var cl = this.claw, i;
    var items = this.toys.filter(function (x) { return !x.gone; })
      .map(function (toy) { return { z: toy.z, toy: toy }; });
    for (i = 0; i < this.tray.length; i++) {
      if (this.tray[i].phase === 'well') items.push({ z: this.tray[i].z, tray: this.tray[i] });
    }
    items.push({ z: cl.heldToy ? cl.z - 0.5 : cl.z, claw: true });
    items.sort(function (a, b) { return b.z - a.z; });
    for (i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.claw) this.drawClawBody(ctx, t);
      else if (it.tray) this.drawToy(ctx, it.tray.toy, it.tray.x, it.tray.y, it.tray.z, t);
      else this.drawToy(ctx, it.toy, it.toy.x, it.toy.y, it.toy.z, t);
    }
  };

  /** 公仔：由远及近
      ★★★ order 只收**还在井里**的那只（phase 'well'）。这条是第 1 条的正身：
        已经在竖管里 / 窗口里的（phase 'tube' / 'win'）由 drawTrayToys 在机身上画。
        早先这里 concat 了**整个** this.tray，内层的 e2 只筛出 phase==='well'，
        已经在窗口里的公仔 e2 找不到、就退回 toy.x/y/z —— 而那三个数是松爪那一刻
        的陈旧值（取物口正上方那个点）。于是窗口里的公仔在柜内世界坐标上
        **又画了一份**，看上去就是"掉落的位置一直存在"。
        只改内层不改 order，等于什么都没修。 */
  Machine.prototype.drawToys = function (ctx, t) {
    var order = this.toys.filter(function (x) { return !x.gone; })
      .concat(this.tray.filter(function (e) { return e.phase === 'well'; })
                .map(function (e) { return e.toy; }))
      .sort(function (a, b) { return b.z - a.z; });
    for (var i = 0; i < order.length; i++) {
      var toy = order[i], x = toy.x, y = toy.y, z = toy.z;
      for (var j = 0; j < this.tray.length; j++) {
        if (this.tray[j].toy === toy && this.tray[j].phase === 'well') {
          x = this.tray[j].x; y = this.tray[j].y; z = this.tray[j].z; break;
        }
      }
      this.drawToy(ctx, toy, x, y, z, t);
    }
  };
  /** 一只在井里 / 竖管里 / 窗口里的公仔该画在哪（局部坐标 + 局部尺寸）。
      井里那只不走这里 —— 它还在柜内世界坐标里，由 drawToys 画。 */
  Machine.prototype.trayPos = function (e) {
    var w = this.win, tb = this.tube, full = CAB.toySize * this.ppu, hw = this.winU * 0.5;
    if (e.phase === 'win') {
      var kk = U.Ease.outCubic(U.clamp(e.t / 420, 0, 1));
      return { lx: U.lerp((tb.x0 + tb.x1) / 2, e.toX, kk),
               ly: U.lerp(tb.y1, w.y1 - hw, kk),
               lz: w.z + this.winRec * 0.42,
               u: U.lerp(full, this.winU, kk) };
    }
    var q = U.clamp(e.t / TUBE_MS, 0, 1), p = q * q;
    return { lx: (tb.x0 + tb.x1) / 2, ly: U.lerp(tb.y0, tb.y1, p),
             lz: U.lerp(tb.z0, tb.z1, p), u: full };
  };
  /** 在任意局部坐标画一只公仔（竖管 / 取奖窗口用，不走柜内世界映射） */
  Machine.prototype.drawToyLocal = function (ctx, toy, lx, ly, lz, sizeU) {
    var v = this.view;
    v.ctx = ctx;
    var p = this.proj(lx, ly, lz);
    v.setViewport(p.x, p.y, sizeU * p.s / 1.1547);
    v.setQ(SO.qNorm(SO.qMul(toy.q, SO.qAxis(SO.AXIS_Z, toy.tilt))));
    v.updateLight();
    SO.drawToy(v, toy, { detail: 'simple' });
  };
  Machine.prototype.drawTrayToys = function (ctx, t) {
    var w = this.win, i, e, p, clipped = false;
    for (i = 0; i < this.tray.length; i++) {
      e = this.tray[i];
      if (e.phase === 'well') continue;      // 井里那只由 drawToys 画（在内腔裁剪里）
      p = this.trayPos(e);
      /* ★ 窗口里那只必须**裁到窗口开口里**再画。不裁的话，它从竖管口一路滑到
         自己的槽位这段正好横穿操作台前脸和摇杆 —— 可它在纵深上是**在台面后面**
         的（lz≈-15.5 vs 台面前脸 -21.7），被台面盖住才是对的。裁完之后读起来
         就是"它从窗口上方钻进了盒子里"，而不是"一块方块从台面上飘过去"。 */
      if (e.phase === 'win' && !clipped) {
        ctx.save();
        this.pathPts(ctx, this.rectPts({ x: w.x0, y: w.y0, w: w.x1 - w.x0, h: w.y1 - w.y0 }, w.z));
        ctx.clip();
        clipped = true;
      } else if (e.phase !== 'win' && clipped) {
        ctx.restore(); clipped = false;
      }
      this.drawToyLocal(ctx, e.toy, p.lx, p.ly, p.lz, p.u);
    }
    if (clipped) ctx.restore();
  };
  /** 取奖窗口：inner=true 画内腔（公仔之前），false 画玻璃和窗框（公仔之后） */
  Machine.prototype.drawPrizeWindow = function (ctx, t, inner) {
    var w = this.win, mh = this.body.h, z = w.z, zb = z + this.winRec;
    var x0 = w.x0, x1 = w.x1, y0 = w.y0, y1 = w.y1, wW = x1 - x0, wH = y1 - y0;
    if (inner) {
      var bb = this.bbox(this.rectPts({ x: x0, y: y0, w: wW, h: wH }, zb));
      var g = ctx.createLinearGradient(0, bb.y, 0, bb.y + bb.h);
      g.addColorStop(0, '#31427A'); g.addColorStop(0.5, '#1C2550'); g.addColorStop(1, '#0D1330');
      this.pathPts(ctx, this.rectPts({ x: x0, y: y0, w: wW, h: wH }, zb));
      ctx.fillStyle = g; ctx.fill();
      /* 顶棚：往里收的斜面，20° 俯视下这一条是"这是个盒子"的主要线索 */
      this.pathPts(ctx, [this.proj(x0, y0, z), this.proj(x1, y0, z),
                         this.proj(x1, y0, zb), this.proj(x0, y0, zb)]);
      ctx.fillStyle = '#3B4C82'; ctx.fill();
      /* 窗口顶沿的一条灯带：没有它，内腔就是一块纯暗，读成"机身缺了一块" */
      this.pathPts(ctx, [this.proj(x0 + wW * 0.03, y0 + wH * 0.10, z),
                         this.proj(x1 - wW * 0.03, y0 + wH * 0.10, z),
                         this.proj(x1 - wW * 0.03, y0 + wH * 0.10, zb * 0.5 + z * 0.5),
                         this.proj(x0 + wW * 0.03, y0 + wH * 0.10, zb * 0.5 + z * 0.5)]);
      ctx.fillStyle = 'rgba(190,225,255,0.30)'; ctx.fill();
      this.pathPts(ctx, [this.proj(x0, y0, z), this.proj(x0, y0, zb),
                         this.proj(x0, y1, zb), this.proj(x0, y1, z)]);
      ctx.fillStyle = 'rgba(96,124,206,0.50)'; ctx.fill();
      this.pathPts(ctx, [this.proj(x1, y0, z), this.proj(x1, y0, zb),
                         this.proj(x1, y1, zb), this.proj(x1, y1, z)]);
      ctx.fillStyle = 'rgba(10,14,34,0.72)'; ctx.fill();
      /* 窗台 */
      this.pathPts(ctx, [this.proj(x0, y1, z), this.proj(x1, y1, z),
                         this.proj(x1, y1, zb), this.proj(x0, y1, zb)]);
      ctx.fillStyle = '#3A4878'; ctx.fill();
      var lg = ctx.createLinearGradient(0, bb.y, 0, bb.y + bb.h);
      lg.addColorStop(0, 'rgba(255,238,196,0.17)');
      lg.addColorStop(1, 'rgba(255,238,196,0)');
      ctx.fillStyle = lg; ctx.fillRect(bb.x, bb.y, bb.w, bb.h);
      return;
    }
    /* 玻璃：只留一点点，别把里面的公仔吃掉 */
    var q = this.rectPts({ x: x0, y: y0, w: wW, h: wH }, z);
    var gb = this.bbox(q);
    this.pathPts(ctx, q);
    ctx.fillStyle = 'rgba(150,205,255,0.10)'; ctx.fill();
    ctx.save();
    this.pathPts(ctx, q); ctx.clip();
    ctx.strokeStyle = 'rgba(200,232,255,0.15)';
    ctx.lineWidth = Math.max(2, wH * 0.16);
    ctx.beginPath();
    ctx.moveTo(this.proj(x0 + wW * 0.08, y1, z).x, this.proj(x0 + wW * 0.08, y1, z).y);
    ctx.lineTo(this.proj(x0 + wW * 0.40, y0, z).x, this.proj(x0 + wW * 0.40, y0, z).y);
    ctx.moveTo(this.proj(x0 + wW * 0.28, y1, z).x, this.proj(x0 + wW * 0.28, y1, z).y);
    ctx.lineTo(this.proj(x0 + wW * 0.60, y0, z).x, this.proj(x0 + wW * 0.60, y0, z).y);
    ctx.stroke();
    ctx.restore();
    /* 窗框 */
    var bw = mh * 0.011;
    var fg = ctx.createLinearGradient(0, gb.y - bw, 0, gb.y + gb.h + bw);
    fg.addColorStop(0, '#7E90BC'); fg.addColorStop(0.5, '#4A5A88'); fg.addColorStop(1, '#26314F');
    ctx.fillStyle = fg;
    this.pathPts(ctx, this.rectPts({ x: x0 - bw, y: y0 - bw, w: wW + bw * 2, h: bw }, z)); ctx.fill();
    this.pathPts(ctx, this.rectPts({ x: x0 - bw, y: y1, w: wW + bw * 2, h: bw }, z)); ctx.fill();
    this.pathPts(ctx, this.rectPts({ x: x0 - bw, y: y0 - bw, w: bw, h: wH + bw * 2 }, z)); ctx.fill();
    this.pathPts(ctx, this.rectPts({ x: x1, y: y0 - bw, w: bw, h: wH + bw * 2 }, z)); ctx.fill();
    /* 口沿只留一丝冷光。早先给 0.75 的实心青边 + 踢脚上另一道青边，
       机器下半截就变成三道平行的亮线 —— 比窗口本身还抢眼。 */
    ctx.strokeStyle = 'rgba(150,215,255,0.34)';
    ctx.lineWidth = Math.max(1, bw * 0.24);
    this.pathPts(ctx, q); ctx.stroke();
  };
  /** 取物竖管：从柜底井口斜着往前下方伸到取奖窗口顶。
      back=true 画后半（管身 / 两侧内壁 / 管口），false 画前半（亮轨 / 横肋 / 玻璃）。 */
  Machine.prototype.drawChuteTube = function (ctx, back) {
    var tb = this.tube, mh = this.body.h, rec = this.tubeRec;
    var x0 = tb.x0, x1 = tb.x1, y0 = tb.y0, y1 = tb.y1, z0 = tb.z0, z1 = tb.z1;
    var p = this;
    function quad(a, b, c, d) {
      p.pathPts(ctx, [p.proj(a[0], a[1], a[2]), p.proj(b[0], b[1], b[2]),
                       p.proj(c[0], c[1], c[2]), p.proj(d[0], d[1], d[2])]);
    }
    function rib(q) { return [y0 + (y1 - y0) * q, z0 + (z1 - z0) * q]; }
    if (back) {
      quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z1], [x0, y1, z1]);
      var bb = this.bbox([this.proj(x0, y0, z0), this.proj(x1, y0, z0),
                          this.proj(x1, y1, z1), this.proj(x0, y1, z1)]);
      var g = ctx.createLinearGradient(0, bb.y, 0, bb.y + bb.h);
      /* 半透明压到 0.55 以下时这根管子在 20° 下读成"一块斜靠在机身上的玻璃板"：
         它的左边界比台面还靠左，又横穿整块操作台。压暗、只留亮轨，才像一根管子。 */
      g.addColorStop(0, 'rgba(9,18,40,0.86)');
      g.addColorStop(0.55, 'rgba(15,30,62,0.80)');
      g.addColorStop(1, 'rgba(26,58,112,0.74)');
      ctx.fillStyle = g; ctx.fill();
      /* 两侧内壁：没有壁厚就只是一块深色贴纸 */
      quad([x0, y0, z0], [x0, y0, z0 + rec], [x0, y1, z1 + rec], [x0, y1, z1]);
      ctx.fillStyle = 'rgba(70,150,220,0.30)'; ctx.fill();
      quad([x1, y0, z0], [x1, y0, z0 + rec], [x1, y1, z1 + rec], [x1, y1, z1]);
      ctx.fillStyle = 'rgba(6,12,30,0.45)'; ctx.fill();
      /* 管口 */
      quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z0 + rec], [x0, y0, z0 + rec]);
      ctx.fillStyle = 'rgba(96,150,220,0.55)'; ctx.fill();
      return;
    }
    quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z1], [x0, y1, z1]);
    ctx.fillStyle = 'rgba(140,210,255,0.09)'; ctx.fill();
    ctx.strokeStyle = 'rgba(140,225,255,0.80)';
    ctx.lineWidth = Math.max(1.5, mh * 0.0038);
    this.pathPts(ctx, [this.proj(x0, y0, z0), this.proj(x0, y1, z1)]); ctx.stroke();
    this.pathPts(ctx, [this.proj(x1, y0, z0), this.proj(x1, y1, z1)]); ctx.stroke();
    ctx.strokeStyle = 'rgba(120,200,255,0.22)';
    ctx.lineWidth = Math.max(1, mh * 0.0022);
    for (var i = 1; i <= 4; i++) {
      var r = rib(i / 5);
      this.pathPts(ctx, [this.proj(x0, r[0], r[1]), this.proj(x1, r[0], r[1])]); ctx.stroke();
    }
    /* 出口洒在窗口上沿的一层冷光 */
    var rA = rib(0.74);
    quad([x0, rA[0], rA[1]], [x1, rA[0], rA[1]], [x1, y1, z1], [x0, y1, z1]);
    var gb = this.bbox([this.proj(x0, rA[0], rA[1]), this.proj(x1, y1, z1)]);
    var gg = ctx.createLinearGradient(0, gb.y, 0, gb.y + gb.h);
    gg.addColorStop(0, 'rgba(120,215,255,0)');
    gg.addColorStop(1, 'rgba(120,215,255,0.30)');
    ctx.fillStyle = gg; ctx.fill();
  };
  /** 点在取奖窗口里某只公仔上？—— 点它可以进点格成灯 */
  Machine.prototype.hitWindow = function (px, py) {
    for (var i = this.tray.length - 1; i >= 0; i--) {
      var e = this.tray[i];
      if (e.phase === 'well') continue;
      var p = this.trayPos(e);
      var c = this.proj(p.lx, p.ly, p.lz);
      if (Math.hypot(px - c.x, py - c.y) <= p.u * 0.62 * c.s) return e;
    }
    return null;
  };
/** 铝框压在最上层，把玻璃柜"扣"出来。偏航之后框也是斜的梯形环 */
  Machine.prototype.drawCaseFrame = function (ctx) {
    var outer = this.rectPts({ x: 0, y: this.mq, w: this.body.w * 0.972, h: this.pc - this.mq }, 0);
    var inner = this.rectPts(this.body.cavity, 0);
    /* 外圈减内圈：用 evenodd 一次画出那圈铝型材 */
    ctx.beginPath();
    ctx.moveTo(outer[0].x, outer[0].y);
    for (var i = 1; i < 4; i++) ctx.lineTo(outer[i].x, outer[i].y);
    ctx.closePath();
    ctx.moveTo(inner[3].x, inner[3].y);
    for (var j = 2; j >= 0; j--) ctx.lineTo(inner[j].x, inner[j].y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(58,74,106,0.94)';
    ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = Math.max(1, this.body.w * 0.004);
    this.pathPts(ctx, inner);
    ctx.stroke();
  };
/** 灯箱：真实娃娃机最显眼的那块。顶面和右侧板跟着一起转 */
  Machine.prototype.drawMarquee = function (ctx, t) {
    var M = this.body.marquee, md = this.mqD;
    /* ★ 渐变的坐标必须是**屏幕坐标**，不能拿局部坐标（M.y…）直接喂给
       createLinearGradient。局部 y=0 在机身顶部，跟画布 y 差着一整套 k0/cyp。
       早先按 M.y…M.y+M.h*2.4 建渐变，正面实际落在 t=0.53…1.0 这一段 ——
       也就是渐变最暗的两档，灯箱正面渲染出来是块深蓝灰，只剩顶面和两侧亮，
       读成一个"П"形的空框。 */
    var mb = this.bbox(this.rectPts(M, 0));
    var g = ctx.createLinearGradient(0, mb.y, 0, mb.y + mb.h);
    g.addColorStop(0, '#D885F6'); g.addColorStop(0.5, '#9A3FC8'); g.addColorStop(1, '#5A1A90');
    this.box3(ctx, M, md, g, '#A855D6', '#3A1060');

    /* 走马灯：一圈彩色灯泡，沿前脸排两行 */
    var ip = M.w * 0.022;
    var a0 = this.proj(M.x + ip, M.y + M.h * 0.22, 0), a1 = this.proj(M.x + M.w - ip, M.y + M.h * 0.22, 0);
    var bulbR = Math.max(1.6, M.h * 0.05 * a0.s);
    var cols = 13, rows = 2, i, total = cols * rows;
    for (i = 0; i < total; i++) {
      var row = i % rows, col = (i / rows) | 0;
      var u = (col / (cols - 1));
      var by = (row === 0 ? M.y + M.h * 0.20 : M.y + M.h * 0.80);
      var lx = M.x + ip + (M.w - ip * 2) * u;
      var bp = this.proj(lx, by, 0);
      var phase = (t * 0.004 + i * 0.37) % 3;
      var lit = phase < 1 ? 1 : (phase < 1.9 ? 0.45 : 0.16);
      ctx.beginPath();
      ctx.arc(bp.x, bp.y, bulbR, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,240,170,' + (0.18 + lit * 0.6) + ')';
      ctx.fill();
      if (lit > 0.8) {
        ctx.beginPath();
        ctx.arc(bp.x, bp.y, bulbR * 2.4, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,225,130,0.16)';
        ctx.fill();
      }
    }

    /* 标题 */
    var c = this.proj(M.x + M.w / 2, M.y + M.h * 0.50, 0);
    var fs = Math.max(10, M.h * 0.30 * c.s);
    ctx.font = '700 ' + fs.toFixed(0) + 'px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillText('抓娃娃机 · 点格成灯', c.x, c.y + fs * 0.06);
    ctx.fillStyle = '#FFF4C8';
    ctx.fillText('抓娃娃机 · 点格成灯', c.x, c.y);
  };
/** 操作台：一块朝观众探出来的**水平板** + 底座。摇杆和抓取按钮都是落在
 *  台面上表面上的圆盘（投影成椭圆），不是贴在前脸上的图案。
 *  ★ 早先 pd 取正值、盒子从 z=0 往后长，于是台面是一条几乎看不见的窄边，
 *    摇杆和按钮读起来像"画在机器正面的两个圆"—— 用户要的是台面，不是正面。 */
  Machine.prototype.drawControlPanel = function (ctx, t) {
    var P = this.body.panel, D = this.deckD, u = this.ui;

    /* ★★ 45° 俯视下这块顶面是整台机最大的一块**可见水平面**（屏幕面积比玻璃柜
       的正面还大），所以整台机器的立体感其实全压在这一块上。
       早先它给的是 #54659C —— 全场最亮的一块，把视觉重心整个压到机器脚下，
       柜体和灯箱反而退到后面去了。改成中间调的深蓝，立体感靠"前缘亮唇 +
       一圈内凹槽 + 侧板"三样交代边界，而不是靠亮度。 */
    var fasciaH = this.body.h * 0.024;            // 台面前脸的厚度
    var deck = { x: P.x, y: P.y, w: P.w, h: fasciaH };
    /* ★ 顶面沿进深做光照渐变，不是均匀色块。
       45° 俯视下这块面是全场最大的一块可见平面，填成单一颜色时整台机器
       的下半身就是一块平板 —— 隔离渲染 drawControlPanel 时一眼就能看出来：
       台面 / 前脸 / 底座 / 踢脚四层糊成同一个蓝。渐变坐标按**屏幕**算
       （早先灯箱那次就是拿局部坐标建渐变，正面永远采到最暗那档）。 */
    var dkb = this.bbox(this.rectPts(deck, 0));
    var dg = ctx.createLinearGradient(0, dkb.y, 0, dkb.y + dkb.h);
    dg.addColorStop(0, '#44579A');                  // 后沿：正对顶灯
    dg.addColorStop(0.62, '#35447A');
    dg.addColorStop(1, '#232E56');                  // 前沿：落进机器的影子里
    this.box3(ctx, deck, D, '#1B2542', dg, '#121930', -D);

    /* 台面上一圈内凹槽：给这块大平面一个"被加工过"的边界，
       顺带把摇杆和按钮圈在中间，两侧留出手指的落点。 */
    var gi = P.w * 0.045;
    this.pathPts(ctx, this.rectPts({ x: P.x + gi, y: P.y, w: P.w - gi * 2, h: fasciaH * 0.5 },
                                   -D * 0.78, -D * 0.16));
    ctx.fillStyle = 'rgba(14,20,42,0.55)'; ctx.fill();
    ctx.strokeStyle = 'rgba(150,185,255,0.28)';
    ctx.lineWidth = Math.max(1, 1.1 * this.proj(0, 0, -D).s);
    ctx.stroke();

    /* 台面前沿的荧光唇边：既交代板的厚度，也告诉玩家"这块板可以按" */
    this.pathPts(ctx, [this.proj(P.x, P.y, -D), this.proj(P.x + P.w, P.y, -D)]);
    ctx.strokeStyle = 'rgba(120,215,255,0.85)';
    ctx.lineWidth = Math.max(1.6, 2.4 * this.proj(0, 0, -D).s);
    ctx.stroke();

    /* 机身下段：从台面底接到踢脚顶。**全竖直**的一段机身。
       ★ 这段的顶面是看不见的 —— 它正好被台面板盖在正上方（算过：从它顶面
         引一条 45° 的视线出去，整条都还落在台面板的 y 区间和 z 区间之内）。
         所以想给下半身加立体感，只能靠"踢脚往前探出去"让它自己的顶面露出来，
         不能指望在这一层做台阶。 */
    var ph = this.plH, flare = this.plFlare;
    var base = { x: P.x, y: deck.y + fasciaH, w: P.w, h: (this.pb - ph) - (deck.y + fasciaH) };
    var bb = this.bbox(this.rectPts(base, -D));
    var bg = ctx.createLinearGradient(0, bb.y, 0, bb.y + bb.h);
    bg.addColorStop(0, '#1B2447'); bg.addColorStop(0.40, '#121A38'); bg.addColorStop(1, '#070B1C');
    this.box3(ctx, base, D, bg, '#2B3760', '#111730', -D);
    /* 台面底沿投在机身上的一道阴影，把两层分开 */
    this.pathPts(ctx, [this.proj(P.x, base.y, -D), this.proj(P.x + P.w, base.y, -D)]);
    ctx.strokeStyle = 'rgba(6,9,24,0.75)';
    ctx.lineWidth = Math.max(1.5, 2.6 * this.proj(0, 0, -D).s);
    ctx.stroke();

    /* 踢脚：底座最下面一道**外凸**的台。
       ★ 直筒的底座在任何视角下都读成一块平面 —— 45° 俯视时尤其明显，
         整台机器的下半身会塌成两条深色横带（用户说的"底部不立体"）。
       ★★ 它必须是**整段机身里唯一顶面可见**的一层：它比机身矮得多，
         从它顶面引的 45° 视线早就从台面板上方越过去了，不会被盖。
         所以它同时往前探（-D*1.4）、往两边张（flare），亮顶面 + 暗前脸
         一交替，"这是个立在地上的柜子"就出来了。 */
    var plinth = { x: P.x - flare, y: this.pb - ph, w: P.w + flare * 2, h: ph };
    this.box3(ctx, plinth, -this.plZ, '#1E2750', '#3B4A84', '#0A0F22', this.plZ);
    ctx.strokeStyle = 'rgba(165,200,255,0.55)';
    ctx.lineWidth = Math.max(1, 1.4 * this.proj(0, 0, -D).s);
    this.pathPts(ctx, [this.proj(plinth.x, plinth.y, this.plZ),
                       this.proj(plinth.x + plinth.w, plinth.y, this.plZ),
                       this.proj(plinth.x + plinth.w, plinth.y, 0),
                       this.proj(plinth.x, plinth.y, 0)]);
    ctx.stroke();

    /* ---- 摇杆：底座圆盘 + 杆 + 球头，全部落在台面上 ---- */
    var jx = u.joy.wx, jr = u.joy.wr, jz = u.joy.wz;
    var jc = this.proj(jx, P.y, jz);
    this.pathPts(ctx, this.discPtsH(jx, P.y, jr, jz, 20));
    /* 底座：45° 俯视下这只圆盘被压成很扁的椭圆。
       ★★ 早先这里是"外圈亮描边 + 径向渐变往中心暗"，而中心又被球头盖住，
         渲染出来就只剩**一圈灰甜甜圈**—— 读成台面上的一个洞，不是摇杆。
         底座得反过来：盘面本身是**中间亮的凸台**，暗收在边缘，
         杆窝另画成一个小而明确的暗椭圆，球头站在它上面。 */
    var jg = ctx.createRadialGradient(jc.x - jr * jc.s * 0.32, jc.y - jr * jc.s * 0.45,
                                      jr * jc.s * 0.04, jc.x, jc.y, jr * jc.s);
    jg.addColorStop(0, '#93A9DE'); jg.addColorStop(0.55, '#5D6FA8'); jg.addColorStop(1, '#2C3966');
    ctx.fillStyle = jg; ctx.fill();
    ctx.strokeStyle = 'rgba(198,220,255,0.75)';
    ctx.lineWidth = Math.max(1.2, jr * jc.s * 0.11); ctx.stroke();
    this.pathPts(ctx, this.discPtsH(jx, P.y, jr * 0.40, jz, 16));
    ctx.fillStyle = 'rgba(24,32,62,0.92)'; ctx.fill();
    ctx.strokeStyle = 'rgba(150,185,255,0.45)';
    ctx.lineWidth = Math.max(1, jr * jc.s * 0.07); ctx.stroke();

    /* 杆子朝爪机所在方向偏 —— 台面和机内状态是联动的。
       台面是水平板，"往后" = z 变大，也就是屏幕上方，所以 wz 往 + 走。 */
    var cl = this.claw;
    var midX = (CAB.clawMinX + CAB.clawMaxX) / 2, halfX = (CAB.clawMaxX - CAB.clawMinX) / 2;
    var leanX = U.clamp((cl.x - midX) / halfX, -1, 1);
    var leanZ = U.clamp((cl.z - CAB.clawMinZ) / (CAB.clawMaxZ - CAB.clawMinZ), -1, 1);
    var kx = jx + leanX * jr * 0.50, kz = jz + leanZ * jr * 0.50;
    var tip = this.proj(kx, P.y, kz);
    var lift = jr * jc.s * 0.55;                    // 球头抬起来一点（不是贴面）
    /* 杆身：45° 下底座被压成很扁的椭圆，杆子只剩短短一截还压在大片深色上，
       用原来的灰蓝细线几乎看不见，渲染出来"红球悬空飘着"。加亮加粗。 */
    ctx.strokeStyle = '#B9C8E8'; ctx.lineWidth = Math.max(3, jr * jc.s * 0.28); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(jc.x, jc.y); ctx.lineTo(tip.x, tip.y - lift); ctx.stroke();
    ctx.beginPath(); ctx.arc(tip.x, tip.y - lift, jr * tip.s * 0.40, 0, Math.PI * 2);
    var kg = ctx.createRadialGradient(tip.x - jr * tip.s * 0.15, tip.y - lift - jr * tip.s * 0.15,
                                      jr * tip.s * 0.05, tip.x, tip.y - lift, jr * tip.s * 0.40);
    kg.addColorStop(0, '#FF6B8A'); kg.addColorStop(1, '#8E1B36');
    ctx.fillStyle = kg; ctx.fill();

    /* ---- 抓取按钮：台面上一只**立起来的**实体，可抓时亮红、抓取中灭 ----
       ★★ 用户原话：「你只是增加了高度，一点都不立体」。查下来有两个实打实的原因：
         ① 侧壁**只画了右下四分之一**。早先取弧用的是索引算术
              for (q = seg*3/4; q < seg; q++) band.push(eBot[q])
            discPtsH 的第 3/4 段是"屏幕正下方"，从它走到 seg−1 只覆盖了右下那一段
            —— 渲染图里按钮左边整片是裙边的暗红，"立起来的那一圈"压根不存在。
            看上去就只剩"一个矮胖的饼 + 右边一条歪边"，这正是"只加了高度"的观感。
            现在不靠索引：把底/顶两个椭圆里 y ≥ 圆心的点（整个下半圈）挑出来按 x
            排序，下半圈左→右、上半圈右→左，闭合成一条完整的环带。10° 俯视下
            圆锥台的可见侧壁正是这条下半圈之间的区域。
         ② 顶盖是一个**平涂的椭圆 + 几圈同心环**，读成靶子而不是球。
       ★ 立体感靠四样与"高度"无关的东西：
         ① **沉孔**：按钮不是放在台面上，是**嵌**在台面里 —— 两道同心椭圆
            （最外最暗 = 孔口落影，内圈稍亮 = 沉孔壁反光），本体压在它们上面。
            一圈内暗的环立刻交代"这里是凹的"。
         ② **锥度**：上窄下宽的**锥台**（顶半径 = 底半径 × TAPER）。直筒的左右
            两条轮廓线平行，锥台上轮廓窄一圈，这个"收进去"是 2.5D 里最强的
            体积线索，而且完全不依赖俯角。
         ③ **侧壁按左右分明暗**：光源在左上（solid.js 的 LIGHT），所以带子
            左半亮、右半暗。用**横向**渐变；早先用的是竖直渐变，只画出了
            "上亮下暗"，读成一根柱子。
         ④ **顶盖是球冠不是圆盘**：10 环同心椭圆，颜色在"边缘色 → 中间调 →
            高光色"之间**连续插值**（硬叠 6 级色阶会露出一圈圈台阶=靶子），
            外圈往左上偏 0.16br（偏的是光源方向，不是正上）。 */
    var bx = u.grab.wx, br = u.grab.wr, bz = u.grab.wz;
    /* ★★★ 第十一轮第 1 条：按钮要有**按下去**这一下。
       早先是 pointerdown 里直接 self.grab()，画面上按下去和没按下去完全一样 ——
       只剩那圈 0.005 rad/ms 的呼吸环，读成"按了没反应"。
       现在按压量是一条连续曲线 pr∈[0,1]（update() 里指数趋近，按下 30/s、
       松手 13/s —— 机械按钮的回弹本来就比按下迟钝），它同时驱动四样东西：
         ① 按钮真的**沉进台面**（高度掉 30%）
         ② 顶盖压一层暗影
         ③ 接触阴影收紧加深（压下去 = 贴得更死）
         ④ 一圈亮环从钮底荡开
       dn 是"没对准目标"的拒绝提示：红圈外扩 + 按钮左右抖两下。
       ★ 这两个量都存在实例上（this.grabPress / this.grabDeny），
         判据能改坏它们做反向对照。 */
    var pr = U.clamp(this.grabPress || 0, 0, 1);
    var dn = U.clamp(this.grabDeny || 0, 0, 1);
    if (dn > 0) bx += Math.sin(dn * 52) * dn * br * 0.34;
    var cc = this.proj(bx, P.y, bz);
    var bH = this.grabH * (1 - 0.30 * pr), seg = 28, q, w;
    var armed = cl.state === 'ready';
    var pulse = armed ? 0.5 + 0.5 * Math.sin(t * 0.005) : 0;
    if (armed && pulse > 0.2) {
      this.pathPts(ctx, this.discPtsH(bx, P.y, br * (1.0 + pulse * 0.40), bz, 20));
      ctx.strokeStyle = 'rgba(255,80,110,' + ((1 - pulse) * 0.5).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1, br * cc.s * 0.10); ctx.stroke();
    }
    /* 按压亮环 */
    if (pr > 0.02) {
      this.pathPts(ctx, this.discPtsH(bx, P.y, br * (1.12 + (1 - pr) * 0.50), bz, seg));
      ctx.strokeStyle = 'rgba(255,168,186,' + (pr * 0.60).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1.2, br * cc.s * 0.13 * pr); ctx.stroke();
    }
    /* 拒绝环：红闪一圈外扩 */
    if (dn > 0.02) {
      this.pathPts(ctx, this.discPtsH(bx, P.y, br * (1.14 + (1 - dn) * 1.05), bz, seg));
      ctx.strokeStyle = 'rgba(255,72,92,' + (dn * 0.85).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1.4, br * cc.s * 0.17 * dn); ctx.stroke();
    }
    var TAPER = 0.78;                     // 锥度：顶半径 / 底半径

    /* 台面上的接触阴影：光源在左上后（solid.js 的 LIGHT），影子往右下。
       按下时收紧 25% 并加深 —— 沉下去的钮贴得更死。 */
    this.pathPts(ctx, this.discPtsH(bx + br * (0.26 - 0.14 * pr), P.y,
                                    br * (1.34 - 0.34 * pr), bz + br * (0.28 - 0.16 * pr), seg));
    ctx.fillStyle = 'rgba(4,6,20,' + (0.32 + 0.22 * pr).toFixed(3) + ')'; ctx.fill();
    /* ① 沉孔：孔口落影（最外）→ 沉孔壁（内一圈稍亮） */
    this.pathPts(ctx, this.discPtsH(bx, P.y, br * 1.46, bz, seg));
    ctx.fillStyle = 'rgba(5,8,20,0.66)'; ctx.fill();
    this.pathPts(ctx, this.discPtsH(bx, P.y, br * 1.28, bz, seg));
    var cg = ctx.createLinearGradient(0, cc.y - br * cc.s, 0, cc.y + br * cc.s * 0.55);
    cg.addColorStop(0, 'rgba(126,156,214,0.42)');         // 孔壁后半受光
    cg.addColorStop(1, 'rgba(14,20,42,0.88)');            // 前半落影
    ctx.fillStyle = cg; ctx.fill();
    /* ② 底座裙边：坐在沉孔里、比本体宽的一圈外凸环 */
    this.pathPts(ctx, this.discPtsH(bx, P.y, br * 1.12, bz, seg));
    ctx.fillStyle = armed ? '#4A1220' : '#1B0A11'; ctx.fill();
    ctx.strokeStyle = 'rgba(172,198,248,0.40)';
    ctx.lineWidth = Math.max(1.1, br * cc.s * 0.085); ctx.stroke();

    /* ③ 锥台侧壁 —— 取两个椭圆的**整个下半圈**，不靠索引 */
    var eBot = this.discPtsH(bx, P.y, br, bz, seg);
    var eTop = this.discPtsH(bx, P.y - bH, br * TAPER, bz, seg);
    function lowerHalf(e, cy) {
      return e.filter(function (p) { return p.y >= cy - 0.01; })
              .sort(function (a, b) { return a.x - b.x; });
    }
    var cyBot = cc.y, cyTop = this.proj(bx, P.y - bH, bz).y;
    var lB = lowerHalf(eBot, cyBot), lT = lowerHalf(eTop, cyTop);
    var band = lB.concat(lT.slice().reverse());
    this.pathPts(ctx, band);
    var wb = this.bbox(band);
    var wg = ctx.createLinearGradient(wb.x, 0, wb.x + wb.w, 0);
    if (armed) {
      wg.addColorStop(0.00, '#FF9EAE');                  // 左缘：正对光源
      wg.addColorStop(0.20, '#EE4A64');
      wg.addColorStop(0.55, '#B80F32');
      wg.addColorStop(1.00, '#4A0919');                  // 右缘：落进影子里
    } else {
      wg.addColorStop(0.00, '#7E3644');
      wg.addColorStop(0.20, '#5A1F2A');
      wg.addColorStop(0.55, '#380F18');
      wg.addColorStop(1.00, '#150508');
    }
    ctx.fillStyle = wg; ctx.fill();
    ctx.strokeStyle = 'rgba(10,4,10,0.50)';
    ctx.lineWidth = 1; ctx.stroke();
    /* 锥台左棱上的一道竖高光 —— "这里有个棱"的关键 */
    if (lB.length && lT.length) {
      ctx.strokeStyle = armed ? 'rgba(255,220,228,0.80)' : 'rgba(150,96,108,0.50)';
      ctx.lineWidth = Math.max(1.2, br * cc.s * 0.07);
      this.pathPts(ctx, [lB[0], lT[0]]);
      ctx.stroke();
    }

    /* ④ 球冠顶盖：10 环同心椭圆连续插值，外圈往左上偏 0.16br */
    function mix3(a, b, f) {
      return 'rgb(' + Math.round(a[0] + (b[0] - a[0]) * f) + ',' +
                       Math.round(a[1] + (b[1] - a[1]) * f) + ',' +
                       Math.round(a[2] + (b[2] - a[2]) * f) + ')';
    }
    var RINGS = 10;
    var rimC = armed ? [0x46, 0x06, 0x14] : [0x10, 0x04, 0x07];
    var midC = armed ? [0xDE, 0x33, 0x52] : [0x50, 0x18, 0x21];
    var hiC  = armed ? [0xFF, 0x9E, 0xB0] : [0x8C, 0x3B, 0x48];
    for (w = 0; w < RINGS; w++) {
      var tt = (w + 1) / RINGS;                            // 0 = 最外圈, 1 = 圆心
      var f = Math.pow(tt, 0.88);                          // 边缘暗得快，中心才鼓
      var rr = br * TAPER * (0.14 + 0.86 * tt);
      var off = br * 0.22 * (1 - tt);
      this.pathPts(ctx, this.discPtsH(bx - off * 0.62, P.y - bH + off * 0.92,
                                      rr, bz - off * 0.34, seg));
      ctx.fillStyle = f < 0.62 ? mix3(rimC, midC, f / 0.62) : mix3(midC, hiC, (f - 0.62) / 0.38);
      ctx.fill();
    }
    /* 球冠外缘：一圈亮边把"顶"圈出来 */
    this.pathPts(ctx, eTop);
    ctx.strokeStyle = armed ? 'rgba(255,186,200,0.90)' : 'rgba(132,72,82,0.62)';
    ctx.lineWidth = Math.max(1.3, br * cc.s * 0.085); ctx.stroke();
    /* 球冠上的高光斑：偏左上的一小块亮面 */
    this.pathPts(ctx, this.discPtsH(bx - br * TAPER * 0.36, P.y - bH + br * 0.11,
                                    br * TAPER * 0.30, bz - br * TAPER * 0.15, 16));
    ctx.fillStyle = armed ? 'rgba(255,226,234,0.30)' : 'rgba(150,96,108,0.22)';
    ctx.fill();

    /* 按下时整颗钮压一层暗影：读成"沉进台面"，而不只是矮了一点 */
    if (pr > 0.02) {
      this.pathPts(ctx, this.discPtsH(bx, P.y - bH, br * TAPER, bz, seg));
      ctx.fillStyle = 'rgba(12,6,16,' + (0.36 * pr).toFixed(3) + ')';
      ctx.fill();
    }

    /* ★★★ 第十四轮 1：球冠上的"抓取"两个字**去掉**（用户原话「抓取按钮，
       去掉抓取两个字」）。球冠、高光斑、按压暗影全都留着 —— 按下去整颗钮会
       沉进台面，反馈已经足够，字是多余的一层；而且这颗钮旁边就是摇杆，
       本来就该长得像同一族控件。DOM 上那个大按钮仍写着「🦾 开始抓取」，
       那里没有图形可看，得靠字认。 */
  };
/** 取物口的小门（贴在柜体前脸左下角，跟着一起转） */
  Machine.prototype.drawChuteDoor = function (ctx) {
    var b = this.body, d = CAB.d;
    var dw = b.w * 0.13, dh = b.h * 0.042;
    var r = { x: b.w * 0.035, y: this.pc - dh - b.h * 0.008, w: dw, h: dh };
    this.box3(ctx, r, 0, '#10182E', '#1A2440', null);
    var p0 = this.proj(r.x, r.y, 0), p1 = this.proj(r.x + r.w, r.y + r.h, 0);
    ctx.strokeStyle = 'rgba(160,190,240,0.45)';
    ctx.lineWidth = Math.max(1, 1.4 * p0.s);
    this.pathPts(ctx, this.rectPts(r, 0));
    ctx.stroke();
    ctx.fillStyle = 'rgba(63,232,255,0.60)';
    var c = this.proj(r.x + r.w / 2, r.y + dh / 2, 0);
    ctx.font = '600 ' + Math.max(7, dh * 0.52 * c.s).toFixed(0) + 'px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('取物', c.x, c.y);
  };
/** 环境：机房里的一束光 + 两侧的邻机 */
  Machine.prototype.drawRoom = function (ctx, W, H) {
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0B0818'); g.addColorStop(0.6, '#120C24'); g.addColorStop(1, '#05040C');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    var halo = ctx.createRadialGradient(W / 2, H * 0.46, 0, W / 2, H * 0.46, Math.max(W, H) * 0.62);
    halo.addColorStop(0, 'rgba(120,70,220,0.22)');
    halo.addColorStop(1, 'rgba(120,70,220,0)');
    ctx.fillStyle = halo; ctx.fillRect(0, 0, W, H);

    /* 邻机：并排摆在走廊里的另外两台没开灯的机器。
       偏航之后它们也得跟着转，否则中间这台是斜的、旁边两台是正的，一眼假。 */
    var b = this.body, mh = b.h, mw = b.w;
    var nq = mh * 0.13, np = mh * 0.76;
    [-1, 1].forEach(function (dir) {
      var ox = dir * (mw * 0.60 + mw * 0.86);
      var self = this;
      var all = { x: ox, y: mh * 0.02, w: mw * 0.86, h: mh };
      self.box3(ctx, all, CAB.d, 'rgba(22,16,48,0.92)', 'rgba(30,20,60,0.92)', 'rgba(14,10,34,0.92)');
      self.box3(ctx, { x: ox, y: all.y, w: mw * 0.86, h: nq }, CAB.d * 0.7,
                'rgba(96,40,150,0.55)', null, null);
      self.box3(ctx, { x: ox, y: all.y + nq, w: mw * 0.86, h: np - nq }, CAB.d,
                'rgba(26,34,74,0.75)', null, null);
    }, this);

    /* 接地阴影：铺在地面平面 y = pb 上的一块软影，四角一起投影，
       所以它跟着偏航一起歪，和机器脚下那块踢脚严丝合缝。
       ★ 少了它，机器下半身的踢脚是"最后一条横带"，看不出它站在哪儿 ——
         这正是"底部不立体"里最容易被忽略的那一半：不是形状，是**接地**。 */
    var sq = [this.proj(-mw * 0.12, this.pb, -this.deckD * 2.4),
              this.proj(mw * 1.12, this.pb, -this.deckD * 2.4),
              this.proj(mw * 1.12, this.pb, CAB.d * 0.26),
              this.proj(-mw * 0.12, this.pb, CAB.d * 0.26)];
    var sb = this.bbox(sq), scx = sb.x + sb.w / 2, scy = sb.y + sb.h / 2;
    var sh = ctx.createRadialGradient(scx, scy, 0, scx, scy, Math.max(sb.w, sb.h) * 0.5);
    sh.addColorStop(0, 'rgba(3,2,10,0.78)');
    sh.addColorStop(0.55, 'rgba(3,2,10,0.45)');
    sh.addColorStop(1, 'rgba(3,2,10,0)');
    this.pathPts(ctx, sq);
    ctx.fillStyle = sh; ctx.fill();
  };
Machine.prototype.drawToy = function (ctx, toy, cxw, cyw, czw, t, opt) {
    var v = this.view;
    v.ctx = ctx;
    var p = this.pw(cxw, cyw, czw);
    var sizePx = CAB.toySize * p.s * this.ppu;
    v.setViewport(p.x, p.y, sizePx / 1.1547);
    v.setQ(SO.qNorm(SO.qMul(toy.q, SO.qAxis(SO.AXIS_Z, toy.tilt))));
    v.updateLight();

    /* ★ 第 4 条：前后关系靠三件事叠出来 —— (1) 投在身后那排 / 背板上的接触阴影，
       (2) 后排按纵深压暗（空气透视），(3) 两排之间露出的那条柜底。
       少任何一件都不够：只靠透视缩放（后排小 12%）在这个视角下根本读不出来。
       ★ 影子方向跟着 solid.js 的 LIGHT = (-0.46, 0.80, 0.40)（左上后），
         所以偏移要往**右下** —— 往左上就成了"物体自己在发光"。
       ★ 影子必须在本体**之前**画：画在之后就是一层脏膜贴在公仔正面，
         整柜会糊成一片深色，判据看着全绿、渲染图却不能看。 */
    var sk = this.shadowK;
    if ((opt === undefined || opt.shadow !== false) && sk.a > 0) {
      var sh = SO.silhouette(v, sk.s, sizePx * sk.dx, sizePx * sk.dy);
      SO.pathSil(ctx, sh);
      ctx.fillStyle = 'rgba(4,4,18,' + sk.a + ')';
      ctx.fill();
    }
    SO.drawToy(v, toy, { detail: 'simple', dim: this.depthOf(czw) });

    /* 抓握预览：正对着的那个公仔描一圈提示环 —— 抓的就是它。
       ★★ 第十一轮第 4 条：空闲（ready）时也要画，而且画得更重。
         早先这圈只在**降下去之后**才出现（candidate() 在堆顶之上返回 null），
         于是"我瞄的是哪一只"这件事在按下去之前根本无从知道 ——
         配合每帧刷新的抓握力读数，玩家终于能在按下之前判断这一把值不值。 */
    var cl = this.claw;
    if (cl.gripToy === toy && cl.grip > 0.02) {
      var aim = cl.state === 'ready';
      ctx.save();
      ctx.lineWidth = aim ? 2.0 : 1.6;
      ctx.strokeStyle = 'rgba(255,228,92,' + (aim ? 0.92 : 0.25 + cl.grip * 0.5).toFixed(2) + ')';
      ctx.beginPath();
      ctx.arc(p.x, p.y, sizePx * (aim ? 0.80 : 0.72), 0, Math.PI * 2);
      ctx.stroke();
      /* 四角卡尺：公仔彼此紧贴，单靠一圈线分不出"圈住的是哪一只" */
      if (aim) {
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = 'rgba(255,255,255,0.60)';
        for (var q4 = 0; q4 < 4; q4++) {
          var a4 = Math.PI / 4 + q4 * Math.PI / 2, r4;
          for (r4 = 0; r4 < 2; r4++) {
            ctx.beginPath();
            ctx.moveTo(p.x + Math.cos(a4) * sizePx * (r4 ? 1.16 : 0.94),
                       p.y + Math.sin(a4) * sizePx * (r4 ? 1.16 : 0.94));
            ctx.lineTo(p.x + Math.cos(a4) * sizePx * (r4 ? 1.26 : 1.06),
                       p.y + Math.sin(a4) * sizePx * (r4 ? 1.26 : 1.06));
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }
  };
/* 导轨画在爪机当前所在的纵深上：横移时不抖，前后推时整条导轨跟着往里收，
     钢缆因此永远是竖直的（视觉上也读得出"桥架往柜子里走了一格"）。 */
  Machine.prototype.drawRail = function (ctx, z) {
    var zz = z || 0, self = this, li, q;

    /* ★★★ 第 2 条：横梁两端不再立**金属立柱**，改成骑在机箱内壁轨道槽上的**滑座**。
       立柱读成"两根棍子插在柜子里"，占了导轨以上 110→172 那一大段净空，
       观众看不出机器是怎么被架着的；滑座咬在内壁的槽里才是真的。
       ★ 横梁因此拉到**整个柜宽**（0 → CAB.w）：滑座骑在槽上，梁从它中间穿过去。
         只画到 clawMinX/clawMaxX 的话，梁和滑座之间会空出一截，读成断开的。
       ★ 滑座跟着爪机的纵深走：爪机往柜子里推，整条梁连着两只滑座一起往里收。 */
    var ch = this.carH, cw = this.carHW, cz = this.carZ;
    for (li = 0; li < 2; li++) {
      var wx = li === 0 ? 0 : CAB.w;
      var ax = li === 0 ? wx + cw * 0.30 : wx - cw * 0.30;   // 滑座中心骑在槽上
      var a0 = ax - cw * 0.70, a1 = ax + cw * 0.70;
      var zF = zz - cz, zB = zz + cz;
      /* 顶面：一道朝上的窄高光，给滑座一个"上表面" */
      this.pathPts(ctx, [this.pw(a0, CAB.railY + ch, zF), this.pw(a1, CAB.railY + ch, zF),
                         this.pw(a1, CAB.railY + ch, zB), this.pw(a0, CAB.railY + ch, zB)]);
      ctx.fillStyle = METAL_LT; ctx.fill();
      /* 正面：镜头看得到的唯一一大面 */
      var fq = [this.pw(a0, CAB.railY + ch, zF), this.pw(a1, CAB.railY + ch, zF),
                this.pw(a1, CAB.railY - ch, zF), this.pw(a0, CAB.railY - ch, zF)];
      var fb = this.bbox(fq);
      var fg = ctx.createLinearGradient(0, fb.y, 0, fb.y + fb.h);
      fg.addColorStop(0, li === 0 ? METAL : METAL_DK);
      fg.addColorStop(0.55, METAL);
      fg.addColorStop(1, METAL_DK);
      ctx.fillStyle = fg;
      this.pathPts(ctx, fq); ctx.fill();
      /* 咬在槽里的那一道：滑座下缘正压着侧壁的轨条 */
      ctx.strokeStyle = 'rgba(226,240,255,0.60)';
      ctx.lineWidth = Math.max(0.8, 0.9 * this.pw(ax, CAB.railY, zz).s);
      this.pathPts(ctx, [this.pw(a0, CAB.railY - ch, zF), this.pw(a1, CAB.railY - ch, zF)]);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(8,11,26,0.55)';
      ctx.lineWidth = Math.max(0.6, 0.5 * this.pw(ax, CAB.railY, zz).s);
      this.pathPts(ctx, fq); ctx.stroke();
    }

    var top = [self.pw(0, CAB.railY + this.railDrop, zz), self.pw(CAB.w, CAB.railY + this.railDrop, zz),
               self.pw(CAB.clawMaxX + 4, CAB.railY - this.railDrop, zz), self.pw(CAB.clawMinX - 4, CAB.railY - this.railDrop, zz)];
    var bb = this.bbox(top);
    var g = ctx.createLinearGradient(0, bb.y, 0, bb.y + bb.h);
    g.addColorStop(0, METAL_LT); g.addColorStop(0.5, METAL); g.addColorStop(1, METAL_DK);
    ctx.fillStyle = g;
    this.pathPts(ctx, top);
    ctx.fill();
    /* 导轨上的齿 */
    ctx.fillStyle = 'rgba(10,14,30,0.55)';
    for (var t = 3; t < CAB.w - 2; t += 4.5) {
      var p1 = this.pw(t, CAB.railY + 0.9, zz), p2 = this.pw(t, CAB.railY - 0.9, zz);
      ctx.fillRect(Math.min(p1.x, p2.x), Math.min(p1.y, p2.y), Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y));
    }
  };
/* 导轨 + 爪机本体。render 走的是 drawRail() + drawPile()，这里保留成
   一次性画完两者的入口（隔离渲染 / 回归判据用）。 */
Machine.prototype.drawClaw = function (ctx, t) {
  this.drawRail(ctx, this.claw.z);
  this.drawClawBody(ctx, t);
};
/** ★★ 第十一轮第 3 条：爪机本体（钢缆 / 滑块 / 爪爪）由 drawPile 按 z 插进堆里。 */
Machine.prototype.drawClawBody = function (ctx, t) {
    var cl = this.claw;
    var p = this.pw(cl.x, cl.y, cl.z);
    /* ★★★ 第十二条 4：这里的每一个"长度 × s"都要用 **cu = s × cyh**，
       不是 s —— 见 cu() 那段注释。漏掉 cyh 时爪子恒为 18.5px。 */
    var s = this.cu(p.s);
    var hx = p.x, hy = p.y;
    /* ★★★ 第十三轮 1：钢缆从横梁**真正画出来的**下沿起画。
       早先写的是 CAB.railY − this.carH，而 carH 是两侧滑座的半高 —— 贯通全柜宽的
       那道横梁只画到 railY ± 2.6，两者差 5.4 个柜内单位 ≈ 9px，缆的顶端就
       停在半空中（用户原话「抓手上面没连着横杆」）。
       ★ 必须用 this.railDrop，和 drawRail 里那道横梁是同一个常量。 */
    var railY = this.pw(cl.x, CAB.railY - this.railDrop, cl.z).y;

    /* 钢缆：竖直挂在同一条纵深的导轨下 */
    ctx.strokeStyle = '#C8D4E8';
    ctx.lineWidth = Math.max(1.2, CAB.cableR * s);
    ctx.beginPath();
    ctx.moveTo(hx, railY);
    ctx.lineTo(hx, hy);
    ctx.stroke();

    /* 滑块：骑在**横梁上表面**，不是横梁下沿 —— 它是导轨上的滑座，
       画在缆的起点上就成了"线从半空中开始"。 */
    var sY = this.pw(cl.x, CAB.railY, cl.z).y;
    var bw = 5.2 * s, bh = 3.4 * s;
    ctx.fillStyle = METAL;
    ctx.fillRect(hx - bw / 2, sY - bh, bw, bh);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(hx - bw / 2, sY - bh, bw, 0.8 * s);

    /* ★★★ 第十四轮 1：爪爪旁边那根抓握力竖条**删掉了**（用户原话「抓手旁边的
       体力去掉，太违和」）。抓握力读数还在顶栏 HUD 那一格，而且瞄准时爪机底下
       会亮一圈高亮（drawAimRing）—— 同一个信息已经有两处表达，挂在爪爪边上
       是第三套，还会压住爪爪自己的轮廓、让三根指看起来像多了一根。 */

    /* 爪爪：三根。爪尖低于公仔中心 cos(张开角) 个爪长 */
    var L = PRONG_L * s, hr = 2.2 * s;
    ctx.save();
    ctx.translate(hx, hy);
    /* ★★★ 第十三轮 1：爪爪形状 —— 用户原话「抓手反了」「下面太长了」。

       ① 朝向。画布里 y 朝下，历来的三根指是这样排的：
          a = −π/2 + i·120°  →  {−90°, 30°, 150°} = 1 根朝上 + 2 根朝下张开
          a =  π/2 + i·120°  →  { 90°, 210°, 330°} = 1 根朝下 + **2 根朝上**
          ★★ 第十二轮换到第二行，注释写的是"三根全部朝下" —— 那是照着自己以为
            写的：sin 实际是 +1 / −0.5 / −0.5，画出来是倒过来的 Psi，像天线。
            ★★ 教训：改相位/角度必须把 sin/cos 代进去算一遍，别信注释里的中文。

       ② 三根指**一样长**。第十二/十三轮用 tipY = sin(a)·L·cos(open)，外侧两根
          只伸到 0.5·L·cos = 6.56 个单位，中间那根伸到 L·cos = 13.12 —— 差一倍，
          画出来是"一根长矛配两片小翅膀"，底下那一截孤零零地戳出去（用户原话
          「下面太长了」）。
          现在改成**同一半径、不同方向**：三根爪尖都落在以 hub 为心、半径
          R = L·cos(open) 的圆上，方向是偏离竖直 ±PRONG_SPLAY。
            中间  →  ( 0,        R)          垂直朝下
            外侧  →  (±R·sin(splay), R·cos(splay))  朝外斜下
          ★★ 中间那根的 tipY = R = L·cos(openAng) 与 refY 的假设**逐项相等**，
            抓握判定与画出来的东西仍然一致（合拢时爪尖离公仔中心 0.6 个单位）。
          ★★ splay 要跟着开合缩放，否则闭合之后三根指还是张着的。

          ★ 量过的数（爪爪几何只跟柜内单位走，1280×525 / 1600×700 / 1920×1080 逐位相同）：
            R = 26×0.55×cos(0.62) = 11.64 → 爪尖 (0, 11.64) / (±9.53, 6.68)，爪高 11.64+2.2 = 13.84 单位
            爪口宽 19.07 单位（中心线），加两端爪尖小球 0.95×2 = 21.0；公仔边长 26 → 73%（算小球 81%）
          · PRONG_L 从 0.62 收到 0.55 是用户那句「下面太长了」的前半段：收之前爪高 15.3、爪口宽 21.5，
            确实是"下面拖一截"；idleDrop 17→9 是后半段（缆那一段太长）。
          · 再往前一版（第十二轮那个两指朝上的 Ψ）爪口宽度压根不成立，拿它当指标只会误导人。 */
    var open = cl.openAng;
    var R = L * Math.cos(open);                      // 三根指共用的半径
    var splay = PRONG_SPLAY * U.clamp(open / CLAW.openAng, 0, 1);
    var dirX = [splay, 0, -splay];
    for (var i = 0; i < 3; i++) {
      var tipX = Math.sin(dirX[i]) * R;
      var tipY = Math.cos(dirX[i]) * R;
      var midX = tipX * 0.92, midY = tipY * 0.46;
      ctx.beginPath();
      ctx.moveTo(Math.sin(dirX[i]) * hr, Math.cos(dirX[i]) * hr);
      ctx.quadraticCurveTo(midX, midY, tipX, tipY);
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(2, 1.7 * s);
      ctx.strokeStyle = METAL_DK; ctx.stroke();
      ctx.lineWidth = Math.max(1, 1.0 * s);
      ctx.strokeStyle = METAL_LT; ctx.stroke();
      ctx.beginPath();
      ctx.arc(tipX, tipY, Math.max(1.4, 0.95 * s), 0, Math.PI * 2);
      ctx.fillStyle = METAL_LT; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(0, 0, hr, 0, Math.PI * 2);
    var hg = ctx.createLinearGradient(-hr, -hr, hr, hr);
    hg.addColorStop(0, METAL_LT); hg.addColorStop(1, METAL_DK);
    ctx.fillStyle = hg; ctx.fill();
    ctx.restore();
  };
Machine.prototype.drawGlass = function (ctx, W, H) {
    /* 玻璃反光贴在前口这一面，不跟着纵深缩 */
    var o = this.rectPts(this.body.cavity, 0);
    var bb = this.bbox(o);
    ctx.save();
    this.pathPts(ctx, o);
    ctx.clip();
    ctx.globalAlpha = 0.055; ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(bb.x + bb.w * 0.08, bb.y + bb.h);
    ctx.lineTo(bb.x + bb.w * 0.26, bb.y + bb.h);
    ctx.lineTo(bb.x + bb.w * 0.70, bb.y);
    ctx.lineTo(bb.x + bb.w * 0.52, bb.y);
    ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 0.035;
    ctx.beginPath();
    ctx.moveTo(bb.x + bb.w * 0.76, bb.y + bb.h);
    ctx.lineTo(bb.x + bb.w * 0.82, bb.y + bb.h);
    ctx.lineTo(bb.x + bb.w * 1.04, bb.y);
    ctx.lineTo(bb.x + bb.w * 0.98, bb.y);
    ctx.closePath(); ctx.fill();
    ctx.restore();

    var v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.30, W / 2, H / 2, Math.max(W, H) * 0.78);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  };

  global.ClawMachine = { Machine: Machine, PRONG_L: PRONG_L };
})(typeof window !== 'undefined' ? window : this);
