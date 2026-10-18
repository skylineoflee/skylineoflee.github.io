// ============================================================
// 抓娃娃机 · 点格成灯  - 音效
// ------------------------------------------------------------
// 全部用 WebAudio 振荡器现场合成，不带任何音频文件。
// 浏览器自动播放策略：AudioContext 必须在用户手势里 resume，
// 所以 unlock() 挂在第一次 pointerdown / keydown 上。
// ============================================================
(function (global) {
  'use strict';

  function Sfx() {
    this.ctx = null;
    this.master = null;
    this.motorNode = null;
    this.enabled = true;
  }

  Sfx.prototype.unlock = function () {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) { this.enabled = false; return; }
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.22;
      this.master.connect(this.ctx.destination);
    } catch (e) { this.enabled = false; }
  };

  Sfx.prototype.tone = function (o) {
    if (!this.enabled || !this.ctx) return;
    var ctx = this.ctx, t0 = ctx.currentTime + (o.delay || 0);
    var osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t0);
    if (o.f1 && o.f1 !== o.f0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t0 + o.dur);
    }
    var vol = o.vol === undefined ? 0.3 : o.vol;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + (o.atk || 0.008));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    osc.connect(g); g.connect(this.master);
    osc.start(t0); osc.stop(t0 + o.dur + 0.02);
  };

  Sfx.prototype.noise = function (o) {
    if (!this.enabled || !this.ctx) return;
    var ctx = this.ctx, t0 = ctx.currentTime + (o.delay || 0);
    var len = Math.max(1, Math.floor(ctx.sampleRate * o.dur));
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = ctx.createBufferSource(); src.buffer = buf;
    var g = ctx.createGain();
    g.gain.value = o.vol === undefined ? 0.2 : o.vol;
    var f = ctx.createBiquadFilter();
    f.type = o.filter || 'bandpass';
    f.frequency.value = o.freq || 1200;
    f.Q.value = o.q || 1;
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t0);
  };

  /* 爪机电机：持续低频锯齿 + 轻微抖动，靠 start/stop 控制 */
  Sfx.prototype.motorStart = function () {
    if (!this.enabled || !this.ctx || this.motorNode) return;
    var ctx = this.ctx;
    var osc = ctx.createOscillator(), lfo = ctx.createOscillator(), lg = ctx.createGain(), g = ctx.createGain();
    osc.type = 'sawtooth'; osc.frequency.value = 78;
    lfo.type = 'square'; lfo.frequency.value = 21;
    lg.gain.value = 7;
    lfo.connect(lg); lg.connect(osc.frequency);
    var f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.10, ctx.currentTime + 0.08);
    osc.connect(f); f.connect(g); g.connect(this.master);
    osc.start(); lfo.start();
    this.motorNode = { osc: osc, lfo: lfo, g: g };
  };
  Sfx.prototype.motorStop = function () {
    if (!this.motorNode || !this.ctx) return;
    var m = this.motorNode; this.motorNode = null;
    try {
      m.g.gain.cancelScheduledValues(this.ctx.currentTime);
      m.g.gain.setValueAtTime(m.g.gain.value, this.ctx.currentTime);
      m.g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + 0.10);
      m.osc.stop(this.ctx.currentTime + 0.14);
      m.lfo.stop(this.ctx.currentTime + 0.14);
    } catch (e) { /* 已停止 */ }
  };

  /* 事件音 */
  Sfx.prototype.play = function (kind) {
    if (!this.enabled) return;
    switch (kind) {
      case 'motor':   this.motorStart(); break;
      case 'stop':    this.motorStop(); break;
      case 'grab':    this.noise({ freq: 2400, q: 2, dur: 0.10, vol: 0.30 });
                       this.tone({ type: 'square', f0: 420, f1: 240, dur: 0.10, vol: 0.16 }); break;
      case 'miss':    this.tone({ type: 'triangle', f0: 300, f1: 150, dur: 0.26, vol: 0.20 });
                       this.noise({ freq: 700, dur: 0.16, vol: 0.12 }); break;
      case 'slip':    this.tone({ type: 'sawtooth', f0: 520, f1: 120, dur: 0.34, vol: 0.18 }); break;
      case 'prize':   [523, 659, 784, 1047].forEach((f, i) =>
                         this.tone({ type: 'triangle', f0: f, dur: 0.20, vol: 0.20, delay: i * 0.07 })); break;
      case 'flip':    this.tone({ type: 'sine', f0: 760, f1: 980, dur: 0.07, vol: 0.13 }); break;
      case 'coin':    this.tone({ type: 'square', f0: 1180, dur: 0.06, vol: 0.16 });
                       this.tone({ type: 'square', f0: 1560, dur: 0.10, vol: 0.13, delay: 0.06 }); break;
      case 'win':     [523, 659, 784, 1047, 1319].forEach((f, i) =>
                         this.tone({ type: 'triangle', f0: f, dur: 0.30, vol: 0.22, delay: i * 0.10 })); break;
      case 'perfect': [659, 784, 988, 1319, 1568, 1976].forEach((f, i) =>
                         this.tone({ type: 'sine', f0: f, dur: 0.34, vol: 0.20, delay: i * 0.08 })); break;
      case 'over':    [440, 392, 330, 262].forEach((f, i) =>
                         this.tone({ type: 'sawtooth', f0: f, dur: 0.34, vol: 0.16, delay: i * 0.14 })); break;
    }
  };

  global.ClawSfx = { Sfx: Sfx };
})(typeof window !== 'undefined' ? window : this);
