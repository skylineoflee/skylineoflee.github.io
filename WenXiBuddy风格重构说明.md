# 首页风格重构说明（当前实现）

## 更新时间
2026-12-20

## 状态
✅ 已提交并随站点构建。本文件记录**当前**首页实现；早期 v2 方案里的 3D 扇形 hero 已移除，不再存在。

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
- 文章页：≥992px 时隐藏左侧空列，正文（最大 788px）与右侧目录（252px，目录主体最大高度 `calc(100vh - 196px)`）作为一组在 1120px 容器内居中（左右各留 24px）；<992px 两列侧栏均隐藏，正文单栏
- 返回顶部按钮：固定距视口右侧 24px（≤768px 为 16px），目录主体高度预留按钮位置，滚动时目录底边始终在按钮上方 ≥20px，不会叠压
- 二维码浮层：`source/css/links-qr.css` + `source/js/links-qr.js`

## 5. 相关文件
| 文件 | 说明 |
|---|---|
| `themes/fluid/layout/index.ejs` | 首页模板：双栏布局 + 模块流 + 侧栏 |
| `source/_styl/custom-home.styl` | 首页与全站定制样式源文件；修改后需运行 `compile-css.bat` 重新编译 |
| `source/css/custom-home.css` | 编译产物（`_config.fluid.yml` 的 `custom_css` 引用） |
| `themes/fluid/layout/layout.ejs` | 非文章页容器布局 |
| `themes/fluid/layout/_partials/header/banner.ejs` | 首页跳过 banner；文章页顶部信息对齐 |
| `themes/fluid/layout/_partials/header/navigation.ejs` | 移除明暗切换；新增移动端网格菜单 |
| `themes/fluid/source/js/color-schema.js` | 强制永久深色 |
| `themes/fluid/layout/about.ejs` | 关于页图标二维码浮层 |
| `source/css/links-qr.css` / `source/js/links-qr.js` | 二维码浮层样式与交互 |
| `scripts-private/check-home-order.js` | 窄屏首页顺序守卫（`npm run check:home`，`npm run build` 前自动执行） |

## 6. 本地预览
```bash
npm run server      # http://localhost:4000
# Windows 也可双击 restart-hexo.bat（自动清理 4000 端口并重启）
```
> 修改 `source/_styl/custom-home.styl` 后先运行 `compile-css.bat`（或 `npx hexo render source/_styl/custom-home.styl --silent > source/css/custom-home.css`），再刷新页面。
