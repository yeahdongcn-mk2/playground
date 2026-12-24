# 2048 大厅卡片 controls 文案 Before / After 证据（Issue #1745）

本目录是 Issue #1745 的真实浏览器视觉证据：2048 大厅游戏卡片（`meta.controls`）补齐键位文案后的 Before / After 对比。Before 与 After 使用同一场景、视口、主题和采集参数，只有产品构建不同。

- **Before 基线**：`29300ba8bb822916e6c3936f66427b6db3882e20`（改动前 `origin/main`）。2048 卡片只显示「方向键 / WASD 滑动 · 触屏在棋盘上滑动 · R 开始 / 重新开始」。
- **After 变更**：`e4678f2b45ba92b1732444b2c28899794e6312ac`（本任务产品提交）。2048 卡片额外显示「Space / Enter 开始 / 继续」与「P / Esc 暂停 / 继续」，保留方向键 / WASD、触屏滑动与 R 开始 / 重新开始。

两棵产品树都由宿主 `git archive` 取出，在固定 Playwright 容器内各自执行真实 `vite build` + `generate-pwa.mjs`，再由 `vite preview` 提供页面。`capture.mjs` 在构建前按 `src/games/2048/index.ts` 的 sha256 钉住两棵树（Before `f989b5ce4f95299b4c799f0f758361e55a20dbf42b3ff3b3f751ab0e1de8aeed`，After `6629292aae0b2d3c879f8d9368f5c7ac698a42506a9487cbea92a5a6cae6de4f`），漂移即拒绝采集。

## 同一采集场景

- 页面：大厅 `#/`
- 主题 / 动效 / 语言 / 时区：dark / `prefers-reduced-motion: reduce` / `zh-CN` / `UTC`
- 视口：桌面 Chromium `1440×1000`（DPR 1，截取视口）；手机 Chromium `320×640`（DPR 2、mobile + touch 上下文，截取视口，PNG 为 `640×1280`）
- 页面滚动：把 `[data-testid="game-card-2048"]` 顶部固定到视口顶部下方 96 CSS px
- 引擎：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` 的 Chromium `156.0.8078.80`
- 断言：卡片可见且完整位于视口内、`href="#/games/2048"`、无横向溢出、0 个页面错误；Before 卡片不含 `Space / Enter` 与 `P / Esc`，After 包含全部要求文案；每张 PNG 的实际尺寸、字节数、sha256 与页面探测状态均写入 [`capture-report.json`](capture-report.json)

## Before（`29300ba8`）

| 场景 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| hub | desktop-1440x1000 | [`before-hub-2048-card-desktop-1440x1000.png`](before-hub-2048-card-desktop-1440x1000.png) | 1440×1000 | 510302 | `fa794c0787e9216cd7481fce175055630ca125225c25b97ac3bfd0b72a061942` |
| hub | mobile-320x640 | [`before-hub-2048-card-mobile-320x640.png`](before-hub-2048-card-mobile-320x640.png) | 640×1280 | 280108 | `36763906bdb653a6414efe2dbcc3449da17f283f04ceec1cf72a27e5d0a12b9f` |

## After（`e4678f2b`）

| 场景 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| hub | desktop-1440x1000 | [`after-hub-2048-card-desktop-1440x1000.png`](after-hub-2048-card-desktop-1440x1000.png) | 1440×1000 | 508101 | `b2d4cd9bc3db756047cb6aaa8f5a90d2e0eb80509c20d94275b6e0d6101c7d77` |
| hub | mobile-320x640 | [`after-hub-2048-card-mobile-320x640.png`](after-hub-2048-card-mobile-320x640.png) | 640×1280 | 263852 | `5b815c3ed03e61543bf11d1d129bf8eb864985d4bc092c8e3b4826ca406b5674` |

## 复现

在宿主准备两个提交的 archive 树（容器看不到 git 元数据）：

```bash
rm -rf .plan/plan-1745-before .plan/plan-1745-after
mkdir -p .plan/plan-1745-before .plan/plan-1745-after
git archive 29300ba8bb822916e6c3936f66427b6db3882e20 | tar -x -C .plan/plan-1745-before
git archive e4678f2b45ba92b1732444b2c28899794e6312ac | tar -x -C .plan/plan-1745-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1745/capture.mjs
```
