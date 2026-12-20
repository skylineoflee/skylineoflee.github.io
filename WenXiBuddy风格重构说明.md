# 首页风格重构说明（当前实现）

## 更新时间
2026-12-20

## 状态
✅ 已随站点构建：上一轮「窄屏首页侧栏顺序 / 去除毛玻璃 / 新增 SMART 文章」已提交并推送（`7333fd7`）；本轮移动端全量适配改动已在工作区构建验证，尚未提交。本文件记录**当前**实现；早期 v2 方案里的 3D 扇形 hero 已移除，不再存在。

## 1. 双栏布局
```
┌──────────────────────┬──────────────────────────────┐
│ home-side（320px）    │ home-main（模块内容流）        │
│ · 名片（含数据统计）   │ · 博客 / 项目 / 视频 / 游戏 / 友链 │
│ · 标签云（前 8 个）    │ · 2 列紧凑卡片网格             │
└──────────────────────┴──────────────────────────────┘
```
- `.home-layout`：`grid-template-columns: 320px minmax(0, 1fr)`，`gap: 32px`
- DOM 顺序即显示顺序：`.home-side` 写在 `.home-main` 之前，**不使用 CSS `order`**
  - 桌面端侧栏自然占左列；窄屏单列时自然落在正文上方（手机版个人信息在页面顶部）
  - `npm run check:home`（已接入 `npm run build`）校验模板 DOM 顺序并禁止样式里用 `order` 反转
- 侧栏 `.home-side` 桌面端 `position: sticky; top: 84px`
  - 精简为两张卡后高度约 450px；视口高度 ≤580px 时退化为静态定位，避免裁切内容
- 主区 `.home-main`，`min-width: 0`
- ≤1080px 单列：侧栏（名片 + 标签云，两张卡 2 列网格）在正文上方；≤640px 侧栏单列
- 首页不渲染 banner：`themes/fluid/layout/_partials/header/banner.ejs` 中 `if (is_home()) return ''`，并由样式把 `.header-inner` 高度压为 0

## 2. 侧栏两张卡
- **名片**：头像（`theme.about.avatar`）+ 名字 + 简介 + 社交图标（二维码图标悬停显示浮层）+ 紧凑统计条（文章数 / 分类数 / 标签数，位于名片底部）
- **标签云**：按文章数排序前 8 个标签

## 3. 主区模块
- 数据来源：`_config.fluid.yml` 的 `home.modules`
- 模块类型：`posts`（自动拉取文章）、`projects`、`videos`、`games`、`links`
- 卡片网格 2 列紧凑排布（`.module-grid`），窄屏自适应
- 字号层级：模块标题 21px、卡片标题 17px（最多 2 行）、摘要 14px、标签/元信息 ≥12px；文章卡片标签最多展示 2 个 + 数量
- 锚点 id：`posts` 模块对外为 `blog`，其余为 `projects` / `videos` / `games` / `links`（关于页图标跳转依赖这些锚点）
- 抓娃娃机卡片公仔数与 `source/games/claw-machine/js/config.js` 的 `TOY_COUNT` 保持一致（当前 28）

## 4. 全站外观
- 永久深色：导航栏的明暗切换按钮已移除，`themes/fluid/source/js/color-schema.js` 强制 `dark`
- 背景：纯静态深色渐变（`source/_styl/custom-home.styl` 顶部）；已移除全部 `backdrop-filter` 毛玻璃、固定定位的光晕/星点伪元素、无限动画与 `background-attachment: fixed`，卡片改为高不透明度深色渐变，滚动只做合成，避免卡顿
- 文章页：≥992px 时隐藏左侧空列，正文（最大 788px）与右侧目录（252px，目录主体最大高度 `calc(100vh - 196px)`）作为一组在 1120px 容器内居中（左右各留 24px）；<992px 两列侧栏均隐藏，正文单栏，并在正文上方提供可折叠移动目录（见第 5 节）
- 返回顶部按钮：固定距视口右侧 24px（≤768px 为 16px），目录主体高度预留按钮位置，滚动时目录底边始终在按钮上方 ≥20px，不会叠压；窄屏下也会在滚动后显示（44×44 触控热区）
- 二维码浮层：`source/css/links-qr.css` + `source/js/links-qr.js`

## 5. 移动端适配
样式集中在 `source/_styl/custom-home.styl` 末尾「移动端适配」段，断点分三档：≤991.98px（移动目录、导航菜单按钮 44×44）、≤767px（手机布局与排版）、≤575px（极窄屏 banner 再收一档）。

- **文章页卡片与排版（≤767px）**：`.post-content` 左右各留 8px 边距、`padding: 1.25rem 1rem`、圆角 16px；正文 `p/li/a` 长链接与长单词可折行；图片 `max-width: 100%`；`h2` 1.3rem、`h3` 1.12rem、`blockquote` 收紧；`.license-box` 内边距与字号收紧
- **宽表格**：`.markdown-body table` 改为 `display: block; width: 100%; overflow-x: auto`，在卡片内横向滚动（不再被 `.post-content` 的 `overflow: hidden` 裁切，也不再被压成超窄条）；单元格 `padding: 8px 10px`、字号 14px、行高 1.6；≥5 列的密集表格单元格 `min-width: 6.5em` 避免中文被压成 3 字/行；表头不折行
- **代码块**：`figure.highlight table` 支持横向滚动；覆盖全局 `pre`/`td` 的内边距，行号列收窄到约 33px；行号与代码统一 `font-size: 13px`、`line-height: 1.6` 保证逐行对齐；`.code-widget` 缩小并固定在右上角
- **移动端目录**：`themes/fluid/layout/post.ejs` 非加密文章用服务端 `toc(page.content, { min_depth: 2, max_depth: 3 })` 渲染 `<details class="mobile-toc">`（摘要「目录」+ N 节），≤991.98px 显示、桌面 `display: none`，无需 JS；展开后 `max-height: 55vh` 内部滚动；点击条目走原生锚点，Fluid 的标题锚点偏移可让标题落在导航栏下方
- **列表与子页**：非文章页 banner 压到 180px（`min-height: 150px; max-height: 36vh`），关于页头像上拉 -4rem；归档/分类标题允许 2 行截断；分类卡片、标签云、关于页卡片内边距与圆角收紧
- **关于页**：`.about-content.page-content` 增加 `position: relative`，使顶部高光条与右下光弧以卡片自身为定位基准（修复名字后灰带与 390px 下的横向溢出）；图标锚点用左右对称 `padding: 10px 4px` 把点击区扩到约 32×46（不改变 inline 排布，触屏静态二维码布局不受影响）；窄屏 hover 设备二维码浮层改为贴图标右侧展开（`@media (max-width: 767px) and (hover: hover)`），避免 320px 下居中的 10rem 浮层横向溢出，触屏仍走 `links-qr.css` 的静态展开
- **首页侧栏**：`.side-social a` 在手机端由 32×32 放大到 40×40，触控更易点中
- **banner 标题**：全局 28px 的 `#subtitle` 在手机端改为 24px（≤575px 为 21px），`.banner-text` 宽度 92%、≤575px 内边距收紧，320px 长标题多行也不再溢出 240px banner
- **交互修复（`themes/fluid/source/js/events.js`）**：
  - 返回顶部按钮原判断 `right >= 50`，手机端 `#board` 满宽时永远不显示；改为 `right >= 50 || window.innerWidth < 992`，窄屏滚动后显示，right 由样式固定 16px，按钮 44×44
  - 移动网格菜单关闭选择器由 `a[href]:not([href="javascript:;"])` 改为 `a[href]`，点击搜索按钮后菜单也会关闭，避免 `.show` 与 `body.mobile-menu-open` 锁滚动残留

## 6. 相关文件
| 文件 | 说明 |
|---|---|
| `themes/fluid/layout/index.ejs` | 首页模板：双栏布局 + 模块流 + 侧栏 |
| `source/_styl/custom-home.styl` | 首页与全站定制样式源文件；修改后需运行 `compile-css.bat` 重新编译 |
| `source/css/custom-home.css` | 编译产物（`_config.fluid.yml` 的 `custom_css` 引用） |
| `themes/fluid/layout/layout.ejs` | 非文章页容器布局 |
| `themes/fluid/layout/_partials/header/banner.ejs` | 首页跳过 banner；文章页顶部信息对齐 |
| `themes/fluid/layout/_partials/header/navigation.ejs` | 移除明暗切换；新增移动端网格菜单 |
| `themes/fluid/source/js/color-schema.js` | 强制永久深色 |
| `themes/fluid/layout/post.ejs` | 文章页模板；插入服务端渲染的移动端目录 `<details class="mobile-toc">` |
| `themes/fluid/source/js/events.js` | 返回顶部按钮窄屏显示、移动网格菜单关闭选择器修复 |
| `themes/fluid/layout/about.ejs` | 关于页图标二维码浮层 |
| `source/css/links-qr.css` / `source/js/links-qr.js` | 二维码浮层样式与交互 |
| `scripts-private/check-home-order.js` | 窄屏首页顺序守卫（`npm run check:home`，`npm run build` 前自动执行） |

## 7. 本地预览
```bash
npm run server      # http://localhost:4000
# Windows 也可双击 restart-hexo.bat（自动清理 4000 端口并重启）
```
> 修改 `source/_styl/custom-home.styl` 后先运行 `compile-css.bat`（或 `npx hexo render source/_styl/custom-home.styl --silent > source/css/custom-home.css`），再刷新页面。
