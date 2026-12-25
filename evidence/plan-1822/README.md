# 俄罗斯方块大厅卡片 controls 文案 Before / After 证据（Issue #1822 / t1）

本目录是 Issue #1822 子任务 t1 的真实浏览器视觉证据：产品提交在
`src/games/tetris/index.ts` 的 `meta.controls` 中补齐双人同屏操作提示后，
大厅「俄罗斯方块」游戏卡片（`[data-testid="game-card-tetris"]` 的
`.game-card-genre`）的 Before / After 对比。两棵产品树都由宿主
`git archive` 固定取出，在固定 Playwright 容器内各自执行真实
`vite build` + `generate-pwa.mjs`，再由 `vite preview` 提供页面；截图是
真实生产构建，不是 mockup。

- **Before 基线**：`cc2bd9e90da9578d7a02f84bc80d9543cc86f069`（`main`）。
  俄罗斯方块卡片只显示「方向键 / WASD 移动旋转 · 空格硬降 · P 暂停 · R 重开 · 触屏方向与硬降按钮」。
- **After 产品提交**：`9ab21db3f685c8bcf4d15fe7ed01607940bb081f`（`main` 上的 squash 合并提交，
  PR #1868）。卡片保留原有文案并追加
  「双人同屏（桌面键盘）：玩家 1 方向键 + 空格 / 玩家 2 WASD + Enter，P / Esc 暂停 / 继续，R 重开」。
  After 的产品树与历史 PR 分支提交 `820733e056e133eb4f53fa4218b34d5aeae5161b`（`820733e0`）
  逐字节一致（176 个产品文件，`scripts/lib/product-tree-provenance.mjs` 摘要
  `df4937ed32c0ead965a0a84092677c0116c45685c81a68a2128dfb23960cd1b8`）；历史分支提交只作
  provenance 说明，不再作为复现 pin。
- **不可变源码链接**：
  - Before [`src/games/tetris/index.ts`](https://github.com/yeahdongcn-mk2/playground/blob/cc2bd9e90da9578d7a02f84bc80d9543cc86f069/src/games/tetris/index.ts)
  - After [`src/games/tetris/index.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9ab21db3f685c8bcf4d15fe7ed01607940bb081f/src/games/tetris/index.ts)
  - 卡片渲染 [`src/app/hub.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9ab21db3f685c8bcf4d15fe7ed01607940bb081f/src/app/hub.ts)

## 固定产品树与 provenance

`capture.mjs` 在构建前按 `src/games/tetris/index.ts` 的 sha256 钉住两棵归档树，
漂移即拒绝采集：

| 阶段 | 产品 commit | 产品树 sha256（176 文件） | `src/games/tetris/index.ts` sha256 | 归档根目录 |
| --- | --- | --- | --- | --- |
| Before | `cc2bd9e90da9578d7a02f84bc80d9543cc86f069` | `033f2bed926989160e0ce9ce86ee7ef3909d08530a96a4960b2704f00f030d92` | `6a8456aadd7d66014d70d64f4e405f7c21378b861ad6dc5fc6e44238d43cc45c` | `.plan/plan-1822-before` |
| After | `9ab21db3f685c8bcf4d15fe7ed01607940bb081f` | `df4937ed32c0ead965a0a84092677c0116c45685c81a68a2128dfb23960cd1b8` | `75c36e6421a5db019d0b1e2b0a87047b87475e7df3d03d6dac003bccdd27e559` | `.plan/plan-1822-after` |

## 同一采集场景

- 页面：大厅 `#/`
- 场景：把 `[data-testid="game-card-tetris"]` 顶部滚动到视口顶部下方 96 CSS px
- 主题 / 动效 / 语言 / 时区：`colorScheme: dark`、`prefers-reduced-motion: reduce`、`locale: zh-CN`、`timezoneId: UTC`
- 视口：桌面 Chromium `1440×1000`（DPR 1，截取视口）
- 引擎：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` 的 Chromium `156.0.8078.80`
- 断言：卡片可见且完整位于视口内、`href="#/games/tetris"`、无横向溢出、0 个页面错误；Before 卡片不含「双人同屏」/「玩家 1 方向键」/「玩家 2 WASD」，After 包含全部四条 controls 文案；每张 PNG 的实际尺寸、字节数、sha256 与页面探测状态都写入 [`capture-report.json`](capture-report.json)。

## 截图清单

| 文件 | 阶段 | 场景 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-hub-tetris-card-desktop-1440x1000.png` | Before | 大厅俄罗斯方块卡片 | 1440×1000 | 517940 | `883962074c1e8d4a0846c7fffee7e7a521e240660d3179344d40f5a104ff5901` |
| `after-hub-tetris-card-desktop-1440x1000.png` | After | 大厅俄罗斯方块卡片 | 1440×1000 | 531852 | `cb0b161073799f8266f75bbc5730e01d8fbc41d648f02b6df54031a096275eff` |

## 复采步骤

`.plan/` 是流程产物（已在 `.gitignore` 中），不入库；容器看不到 git 元数据，
所以先在宿主展开两棵固定树：

```bash
rm -rf .plan/plan-1822-before .plan/plan-1822-after
mkdir -p .plan/plan-1822-before .plan/plan-1822-after
git archive cc2bd9e90da9578d7a02f84bc80d9543cc86f069 | tar -x -C .plan/plan-1822-before
git archive 9ab21db3f685c8bcf4d15fe7ed01607940bb081f | tar -x -C .plan/plan-1822-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1822/capture.mjs
```

守卫单测：[`tests/unit/evidence-plan-1822.test.ts`](../../tests/unit/evidence-plan-1822.test.ts)。

## 截图

Before（`cc2bd9e9`，旧 controls 文案）：

![Before hub tetris card 1440x1000](before-hub-tetris-card-desktop-1440x1000.png)

After（`9ab21db3`，追加双人同屏操作提示）：

![After hub tetris card 1440x1000](after-hub-tetris-card-desktop-1440x1000.png)
