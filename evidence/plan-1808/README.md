# 贪食蛇大厅卡片 controls 文案 Before / After 证据（Issue #1808 / t1）

本目录是 Issue #1808 子任务 t1 的真实浏览器视觉证据：PR #1806 在
`src/games/snake/index.ts` 的 `meta.controls` 中补齐双人同屏操作提示后，
大厅「贪食蛇」游戏卡片（`[data-testid="game-card-snake"]` 的
`.game-card-genre`）的 Before / After 对比。两棵产品树都由宿主
`git archive` 固定取出，在固定 Playwright 容器内各自执行真实
`vite build` + `generate-pwa.mjs`，再由 `vite preview` 提供页面；截图是
真实生产构建，不是 mockup。

- **Before 基线**：`9dc73ec779a4b80cc7f59f660160fc88c41ab2b1`（`main`）。
  贪食蛇卡片只显示「方向键 / WASD 转向 · 空格 / P / Esc 暂停 · 触屏滑动或 D-pad 转向」。
- **After 产品提交**：`da941e2e2f5fad1ef3f883ab430a2111ce326b29`（`origin/main`
  上的 squash 合并提交，PR #1806）。卡片额外显示「空格 / Enter 开始 / 暂停」、
  「P / Esc 暂停 / 继续」、「R 重新开始」以及
  「双人同屏（桌面键盘「双人对战」）：玩家 1 方向键 / 玩家 2 WASD」。
  它的产品树与历史 PR 分支提交 `676f6ea5719a4f8ebdefc0d8b3e5ef86f3d7dc3a`
  逐字节一致；历史分支提交只作 provenance 说明，不再作为复现 pin。
- **不可变源码链接**：
  - Before [`src/games/snake/index.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9dc73ec779a4b80cc7f59f660160fc88c41ab2b1/src/games/snake/index.ts)
  - After [`src/games/snake/index.ts`](https://github.com/yeahdongcn-mk2/playground/blob/da941e2e2f5fad1ef3f883ab430a2111ce326b29/src/games/snake/index.ts)
  - 卡片渲染 [`src/app/hub.ts`](https://github.com/yeahdongcn-mk2/playground/blob/da941e2e2f5fad1ef3f883ab430a2111ce326b29/src/app/hub.ts)

## 固定产品树与 provenance

`capture.mjs` 在构建前按 `src/games/snake/index.ts` 的 sha256 钉住两棵归档树，
漂移即拒绝采集：

| 阶段 | 产品 commit | `src/games/snake/index.ts` sha256 | 归档根目录 |
| --- | --- | --- | --- |
| Before | `9dc73ec779a4b80cc7f59f660160fc88c41ab2b1` | `c30d2c947a6a9151d28b0fcbf180b64d15480242b7bbecd82e236628e666364d` | `.plan/plan-1808-before` |
| After | `da941e2e2f5fad1ef3f883ab430a2111ce326b29` | `054bc3662dc0e9e69e5e114aa9ea5622046da0a870df3a988ea78fc71da50805` | `.plan/plan-1808-after` |

两棵产品树的确定性摘要（`scripts/lib/product-tree-provenance.mjs`，171 个产品文件）：
Before `958d06a4532e70162d8d5dbddd1eb31a31c808fbe1f265b76ba701aa3c9905cd`，
After `14773b5d15bc6a12c87baa1063c6226ea666bd3b180ff10b0fc1c4e8756117ff`；
After 摘要与历史 PR 分支提交 `676f6ea5719a4f8ebdefc0d8b3e5ef86f3d7dc3a` 相同。

## 同一采集场景

- 页面：大厅 `#/`
- 场景：把 `[data-testid="game-card-snake"]` 顶部滚动到视口顶部下方 96 CSS px
- 主题 / 动效 / 语言 / 时区：`colorScheme: dark`、`prefers-reduced-motion: reduce`、`locale: zh-CN`、`timezoneId: UTC`
- 视口：桌面 Chromium `1440×1000`（DPR 1，截取视口）
- 引擎：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` 的 Chromium `156.0.8078.80`
- 断言：卡片可见且完整位于视口内、`href="#/games/snake"`、无横向溢出、0 个页面错误；Before 卡片不含「双人同屏」/「玩家 1 方向键」/「玩家 2 WASD」，After 包含全部六条 controls 文案；每张 PNG 的实际尺寸、字节数、sha256 与页面探测状态都写入 [`capture-report.json`](capture-report.json)。

## 截图清单

| 文件 | 阶段 | 场景 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-hub-snake-card-desktop-1440x1000.png` | Before | 大厅贪食蛇卡片 | 1440×1000 | 508101 | `b2d4cd9bc3db756047cb6aaa8f5a90d2e0eb80509c20d94275b6e0d6101c7d77` |
| `after-hub-snake-card-desktop-1440x1000.png` | After | 大厅贪食蛇卡片 | 1440×1000 | 517940 | `883962074c1e8d4a0846c7fffee7e7a521e240660d3179344d40f5a104ff5901` |

## 复采步骤

`.plan/` 是流程产物（已在 `.gitignore` 中），不入库；容器看不到 git 元数据，
所以先在宿主展开两棵固定树：

```bash
rm -rf .plan/plan-1808-before .plan/plan-1808-after
mkdir -p .plan/plan-1808-before .plan/plan-1808-after
git archive 9dc73ec779a4b80cc7f59f660160fc88c41ab2b1 | tar -x -C .plan/plan-1808-before
git archive da941e2e2f5fad1ef3f883ab430a2111ce326b29 | tar -x -C .plan/plan-1808-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1808/capture.mjs
```

守卫单测：[`tests/unit/evidence-plan-1808.test.ts`](../../tests/unit/evidence-plan-1808.test.ts)。

## 截图

Before（`9dc73ec7`，旧 controls 文案）：

![Before hub snake card 1440x1000](before-hub-snake-card-desktop-1440x1000.png)

After（`da941e2e`，补充空格 / Enter、P / Esc、R 与双人同屏文案）：

![After hub snake card 1440x1000](after-hub-snake-card-desktop-1440x1000.png)
