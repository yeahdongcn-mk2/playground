# reduced-motion CSS 根属性镜像 Before / After 证据（Issue #2029 / PR #2060）

本目录是 Issue #2029 第 0 条子任务（t1）为 PR #2060 补齐的真实、可复核
Before / After 证据。PR #2060 的产品改动在 7 个现有
`@media (prefers-reduced-motion: reduce)` 样式块后追加等价的
`html[data-motion="reduce"]` 镜像：原媒体查询保留，系统未开启减弱时选「始终
减弱」也命中同一套动画 / 过渡关闭规则，非减弱状态的视觉、布局与选择器语义
不变。本证据不修改 `src/` 功能、不改门禁策略、不改六款游戏规则。

## 固定产品树与源码锁定

两棵产品树都在构建前由 `capture.mjs` 调用
`scripts/lib/product-tree-provenance.mjs` 的 `computeProductTreeDigest` 校验整体
产品树 digest 与文件数，不一致会在构建前失败。

| 阶段 | 提交 | 简短 | 产品树 digest | 文件数 |
| --- | --- | --- | --- | --- |
| Before | `6d626366e00b60a62e4c5dc9b9733e88d6c75aff` | `6d626366` | `688ac36da818808e58d824e52f9655c1139db2c699e268cb99554d992227f712` | 180 |
| After | `215d04e536776af67feeba41542d35a1c0f41196` | `215d04e5` | `9eaf3c6999bb89c751ffba07e76e83fdac211f97dc11c128d666681ca6de3c82` | 180 |

Before 是 PR #2060 的基线 `main`；After 是 PR #2060 并入 `main` 的可达 squash
提交 `215d04e536776af67feeba41542d35a1c0f41196`，其产品树与历史 PR 分支头
`909e3285d6e6d3cf28b1430f29988bb1270011a7`（仅作 provenance 说明，不再用于
复现命令）逐字节一致。证据来自按上述固定 commit 展开并在固定 Playwright 容器内
真实构建的产品树，不是当前工作树的近似值。Before 基线与 After 合并提交都在
`origin/main` 历史内，守卫同时校验两个复现 pin 均可从 `origin/main` 到达。

## 采集环境

- 固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内真实 Chromium headless `156.0.8078.80`；
  `source=container`、`target=desktop`、`engine=chromium`、DPR 1、
  `theme=dark`、`zh-CN`、UTC、视口 1440×1000。
- 每个组合创建全新浏览器上下文，在页面脚本运行前把
  `localStorage['playground:v1:settings.motion']` 设为 `system` 或 `reduce`，
  并用 Playwright 的 `reducedMotion` 把系统 `matchMedia` 设为 `no-preference`
  或 `reduce`；随后打开真实应用路由并读取 `getComputedStyle`。
- 采集报告：`capture-report.json`（30 行计算样式矩阵、6 张截图元数据、sha256
  与全部断言）；采集脚本：`capture.mjs`。

## 计算样式矩阵（真实应用路由）

每行在 Before 与 After 各跑三种动画条件；`normal` / `reduced` 为实际计算值判定：

| 路由 | 探针（对应样式块） | 条件 | Before | After |
| --- | --- | --- | --- | --- |
| `#/about` | `.nav-link`（`app.css` 全局镜像） | `settings.motion=reduce` + 系统 `no-preference` | `normal`（`transition-duration: 0.14s`） | `reduced`（`1e-06s`） |
| `#/about` | `.about-page .game-card`（`about-page.css`） | 同上 | `normal`（`0.18s`） | `reduced`（`0s`） |
| `#/achievements` | `.achievements-page .button`（`achievements-page.css`） | 同上 | `normal`（`0.14s`） | `reduced`（`0s`） |
| `#/ghosts` | `.ghosts-page .button`（`ghosts-page.css`） | 同上 | `normal`（`0.14s`） | `reduced`（`0s`） |
| `#/games/minesweeper` | `.minesweeper-cell`（`minesweeper.css`） | 同上 | `normal`（`0.12s`） | `reduced`（`1e-06s`） |
| `#/games/zhen-sha?debug=1` | `.zhen-sha-stage::before`（`zhen-sha.css`） | 同上 | `normal`（`zhen-sha-ink-mist, zhen-sha-scanlines`） | `reduced`（`none`） |
| `#/games/zhen-sha?debug=1` | `.zhen-sha-stage::after`（`zhen-sha.css`） | 同上 | `normal`（`zhen-sha-jitter`） | `reduced`（`none`） |
| `#/games/zhen-sha?debug=1` | `.zhen-sha-stage` 的 `--fx-scan`（`zhen-sha.css`） | 同上 | `normal`（非 `transparent`） | `reduced`（`transparent`） |

同一组探针在 `settings.motion=system` + 系统 `no-preference` 下 Before/After
均为 `normal`；在 `settings.motion=system` + 系统 `reduce` 下均为 `reduced`
（原媒体查询仍保留并生效）。完整的 30 行实测值与逐项断言见
`capture-report.json`。

`src/games/minesweeper/online/client/board.css` 的 `html[data-motion="reduce"] .online-board__cell`
镜像由 `tests/unit/motion-css.test.ts` 逐条断言；在线棋盘单元格只在进入在线房间后
出现，本运行时证据不含该路由。

## Before / After 实际应用截图

六张截图均来自上述固定 commit 的真实构建，同场景、同视口 1440×1000、深色主题、
`zh-CN`、UTC、同一存储种子，且都处于
`settings.motion=reduce` + 系统 `prefers-reduced-motion: no-preference`：

| 场景 | 路由 | Before | After | 结果 |
| --- | --- | --- | --- | --- |
| 关于页 | `#/about` | `before-about-1440x1000.png` | `after-about-1440x1000.png` | 逐字节一致（298,208 字节，sha256 `40bc62dd94e1…`）：静态视觉不变，差异只在过渡时长 |
| 扫雷 | `#/games/minesweeper` | `before-minesweeper-1440x1000.png` | `after-minesweeper-1440x1000.png` | 逐字节一致（270,478 字节，sha256 `f83b9bb9745f…`）：静态视觉不变，差异只在单元格过渡时长 |
| 镇煞 | `#/games/zhen-sha?debug=1` | `before-zhen-sha-1440x1000.png` | `after-zhen-sha-1440x1000.png` | 不同（569,439 / 548,522 字节）：两侧都把装饰动画暂停在同一相位，After 在「始终减弱」下按约定停止墨雾 / 扫描线 / 抖动层，静态设计与布局不变 |

镇煞截图的 Before / After 差异只来自 `zhen-sha-stage::before` / `::after` 的装饰
动画层与 `--fx-scan`；画布、HUD 与静态纸面保持一致。**没有使用 mockup，也没有
伪造视觉差异。** 关于页与扫雷的静态截图均在「始终减弱」下拍摄，逐字节一致
说明该状态下静态视觉与布局未发生设计改变；非减弱状态（`settings.motion=system`
+ 系统 `no-preference`）在 Before/After 均为 `normal`，由上面的计算样式矩阵
证明。

## 复核命令

在仓库根目录（生成工作树先复用共享依赖缓存，不重复 `npm ci`）：

```sh
npm run deps:worktree
mkdir -p .plan/plan-2029-before .plan/plan-2029-after
git archive 6d626366e00b60a62e4c5dc9b9733e88d6c75aff | tar -x -C .plan/plan-2029-before
git archive 215d04e536776af67feeba41542d35a1c0f41196 | tar -x -C .plan/plan-2029-after
npm run screenshots:container -- evidence/plan-2029/capture.mjs
```

`.plan/` 是流程产物目录，已在 `.gitignore` 中，不提交。`capture.mjs` 只从这两个
固定归档树真实构建（`vite build` + `generate-pwa.mjs`）并用 `vite preview` 服务，
然后写出本目录的 6 张 PNG 与 `capture-report.json`；重复采集要求产品树 digest、
计算样式矩阵与全部断言通过。
