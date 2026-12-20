#!/usr/bin/env node
/**
 * 首页窄屏顺序守卫：手机版首页，个人信息侧栏必须显示在正文上方。
 *
 * 约定：
 *   1) themes/fluid/layout/index.ejs 的 DOM 中，.home-side 必须写在 .home-main 之前
 *      —— 桌面端靠 grid 自然落左列，窄屏 ≤1080px 单列时自然排在正文上方；
 *   2) source/_styl/custom-home.styl 中 .home-main / .home-side 规则不得用 order 反转顺序。
 *
 * 运行：npm run check:home（npm run build 会先执行）
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const tplPath = path.join(root, 'themes', 'fluid', 'layout', 'index.ejs');
const stylPath = path.join(root, 'source', '_styl', 'custom-home.styl');
const errors = [];

// 1) 模板 DOM 顺序
const tpl = fs.readFileSync(tplPath, 'utf8');
const count = (re) => (tpl.match(re) || []).length;
const mainCount = count(/class="home-main"/g);
const sideCount = count(/class="home-side"/g);
if (mainCount !== 1 || sideCount !== 1) {
  errors.push(`index.ejs 中 .home-main / .home-side 应各出现一次（当前 ${mainCount} / ${sideCount}）`);
} else {
  const mainIdx = tpl.indexOf('class="home-main"');
  const sideIdx = tpl.indexOf('class="home-side"');
  if (sideIdx > mainIdx) {
    errors.push('index.ejs 中 .home-side 必须位于 .home-main 之前（否则窄屏时个人信息会掉到正文下方）');
  }
}

// 2) 样式不得用 order 反转 .home-main / .home-side
const stylLines = fs.readFileSync(stylPath, 'utf8').split(/\r?\n/);
for (let i = 0; i < stylLines.length; i++) {
  if (!/^\.(home-main|home-side)\b/.test(stylLines[i].trim())) continue;
  let j = i + 1;
  while (j < stylLines.length) {
    const line = stylLines[j];
    const trimmed = line.trim();
    if (trimmed && !/^\s/.test(line)) break; // 下一个顶层选择器/注释块
    if (/^order\s*:?\s+\S/.test(trimmed)) {
      errors.push(`custom-home.styl 第 ${j + 1} 行：.home-main / .home-side 不允许用 order 反转顺序`);
    }
    j++;
  }
}

if (errors.length) {
  console.error('check:home 失败：');
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}
console.log('check:home 通过：侧栏 DOM 位于正文之前，样式未用 order 反转窄屏顺序');
