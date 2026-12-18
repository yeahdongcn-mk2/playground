# 扫雷结算成就反馈 Before / After 证据（Issue #1413 / 子任务 t1，PR #1493）

本目录是 Issue #1413 子任务 t1（扫雷结算页接入共享成就反馈，PR #1493）的
Before / After 视觉证据：扫雷（Minesweeper）结算遮罩各采集 1440×1000 桌面与
320×640 手机两个视口，共 4 张真实构建截图。Before 基线只有结算动作（再来一局、
保存战报、发起挑战），没有成就反馈块；After 在结算时显示本局新解锁的徽章与
「下一枚还差多少」。

- 采集脚本：[`capture.mjs`](./capture.mjs)
- 采集报告（含场景断言、几何数据、PNG 尺寸/字节/sha256 与两棵产品树 provenance）：[`capture-report.json`](./capture-report.json)
- 产品树清单：[`before-product-tree.json`](./before-product-tree.json)、[`after-product-tree.json`](./after-product-tree.json)
- provenance 模块：[`provenance.mjs`](./provenance.mjs)（类型声明：[`provenance.d.mts`](./provenance.d.mts)）

## 固定版本与产品树

| 阶段 | 产品提交 | 简短 | 产品树 digest | 文件数 |
| --- | --- | --- | --- | --- |
| Before | `9a4d61d5416d86e600fb17d0a9665491eb2cb27c` | `9a4d61d5` | `b4eb1bd707394196b94fffd3b84494ae6d62ec00b8faba8e6e7881aa28337e57` | 158 |
| After | `7959194771316221d5632b890bc60c34d25ad1f6` | `79591947` | `d3924349a826a86fc1f2a7641e5cb4846c03eb46040e8a0d5945d9867ce6c6cf` | 161 |

- Before 是 Issue #1413 指定的起点 main `9a4d61d5416d86e600fb17d0a9665491eb2cb27c`（`9a4d61d5`）：扫雷结算遮罩已有再来一局、保存战报与发起挑战动作，但还没有共享 `src/games/achievement-settlement.ts` / `src/share/achievement-feedback.ts`，结算动作组也没有成就反馈块。
- After 是 PR #1493 的产品提交 `7959194771316221d5632b890bc60c34d25ad1f6`（`79591947`，`feat(minesweeper): 结算页接入共享成就反馈`）：扫雷结算在既有写入前后读取成就进度，并把共享反馈块追加进结算动作组。#1493 随后被合入为 `ea4c326c`；合入后 main `ba82b0f4` 的产品树摘要同为 `d3924349…`（161 个文件），与本目录 `after-product-tree.json` 及采集报告 `provenance.workingTree` 一致。本补齐 PR 只追加这份证据与测试断言放宽（`view.test.ts`），不改产品源码。
- 共享产品树摘要覆盖 `index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`public/`、`src/` 与受控构建脚本；测试文件不参与构建也不计入摘要。
- 两棵树都在 `vite build` 之前由 `capture.mjs` 调用 `provenance.mjs` 校验固定 manifest、聚合 digest 与阶段源码标记：Before 不存在 `src/games/achievement-settlement.ts` / `src/share/achievement-feedback.ts`，扫雷视图不含 `createAchievementSettlement` / `readAchievementProgressSnapshot` / `hasRecordedAchievementProgress` / `achievementSettlement`；After 必须存在共享组件与契约，扫雷视图包含上述接入标记。任一漂移都会在构建前失败，不覆盖现有 PNG 与报告。

复核一棵已展开的固定归档（只读，不启动浏览器）：

```sh
node evidence/plan-1413/provenance.mjs .plan/plan-1413-before --lane before --manifest
node evidence/plan-1413/provenance.mjs .plan/plan-1413-after --lane after --manifest
```

输出应分别等于本目录的 `before-product-tree.json` / `after-product-tree.json`；归档漂移时命令以非 0 退出并列出 added / removed / modified。

## 场景与捕获环境

- 场景：`#/games/minesweeper?debug=1&mines=0%2C0%3B0%2C1%3B0%2C2%3B1%2C0%3B1%2C1%3B1%2C2%3B2%2C0%3B2%2C1%3B2%2C2%3B0%2C3`（与 `tests/e2e/minesweeper-helpers.ts` 的 `WIN_MINES` 相同的固定雷区：左上 3×3 加 `(0,3)`）；真实点击 `cell-8-8`，一次洪水展开翻开全部 71 个安全格并进入「扫雷成功」结算遮罩。
- 预置进度：只预置本机存储键 `playground:v1:achievement.progress`，`version: 1`、`dailyDays: 2`，`plays.minesweeper = 9`，其余五款游戏为 `0`。本局真实结算后 `plays.minesweeper` 写为 `10`，解锁 `minesweeper.ten`（`扫雷·十局`）与全局 `plays-10`（`十局成就`），下一枚为 `贪食蛇·首局`、`还差 1 局`。
- 采集环境：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`）内的真实 Chromium headless `156.0.8078.80`，`source=container`、`target=desktop`、DPR 1、深色主题、`reducedMotion: reduce`、`zh-CN`、UTC。Before / After 都由 `vite build` 真实构建并用 `vite preview` 提供，**不是 mockup**，没有裁切或拼接，也没有复用旧截图。
- 视口：1440×1000 与 320×640 各一张视口截图（`fullPage: false`）；两阶段的等待条件一致，截图前都等待真实结算遮罩、保存战报与发起挑战动作出现，并等待落定帧。

## 画面差异与断言

- Before（`9a4d61d5`）：两张截图都没有 `[data-testid="achievement-feedback"]`、没有新解锁徽章、也没有 `[data-testid="achievement-next"]`；结算动作区子项为 `overlay-primary / report-save-action / challenge-action`。
- After（`79591947`）：两张截图都只有 1 个 `data-testid="achievement-feedback"`，挂在 `data-testid="overlay-actions"` 内，子项顺序为 `overlay-primary / report-save-action / challenge-action / achievement-feedback`；反馈块显示「新解锁：扫雷·十局」「新解锁：十局成就」与「下一枚：贪食蛇·首局，还差 1 局」。
- 几何断言（两个视口都通过，数据见 `capture-report.json`）：
  - 桌面 1440×1000：反馈块 `x=583, y=613.5, width=274, height=55.16`，下一枚行 `y=648.97–668.66`；三个动作按钮 `y=446.86–603.5`、高度均 `45.55px`，与反馈块无重叠；页面与结算遮罩横向溢出均为 `0`。
  - 手机 320×640：反馈块 `x=17, y=410.33, width=286, height=55.16`，下一枚行 `y=445.8–465.48`；三个动作按钮 `y=258.69–405.33`、高度均 `45.55px`，与反馈块无重叠；页面与结算遮罩横向溢出均为 `0`。
  - 反馈块、两枚新解锁徽章与下一枚行都完整落在截图视口内（`feedback-in-frame` / `next-in-frame` / `unlocked-badges-in-frame` / `action-buttons-in-frame` 全部通过）。
- 每张截图都要求：页面无 console / page error；扫雷状态为 `won`（DOM `data-status` 与调试 API 状态一致）；遮罩可见且标题为「扫雷成功」；路由 hash 与场景一致；保存战报 / 发起挑战按钮存在；结算后存储中 `plays.minesweeper` 为 `10`；PNG 尺寸等于视口尺寸。

## Before / After 对比

| 视口 | Before（`9a4d61d5`） | After（`79591947`） |
| --- | --- | --- |
| 桌面 1440×1000 | ![Before 扫雷 1440×1000](./before-minesweeper-settlement-1440x1000.png) | ![After 扫雷 1440×1000](./after-minesweeper-settlement-1440x1000.png) |
| 手机 320×640 | ![Before 扫雷 320×640](./before-minesweeper-settlement-320x640.png) | ![After 扫雷 320×640](./after-minesweeper-settlement-320x640.png) |

## 文件与 sha256

文件均在 `evidence/plan-1413/`；PNG 尺寸为实际 IHDR 尺寸，sha256 为实际字节摘要，`capture-report.json` 的 `rows` 与下表逐项一致。

| 文件 | 阶段 / 视口 | 字节数 | sha256 |
| --- | --- | --- | --- |
| [`before-minesweeper-settlement-1440x1000.png`](./before-minesweeper-settlement-1440x1000.png) | Before · 1440×1000 | 442726 | `0bf7d757e173b47906e8cb6e1a3c776d5c93603bb48bd98d65d8e5c9c228995c` |
| [`before-minesweeper-settlement-320x640.png`](./before-minesweeper-settlement-320x640.png) | Before · 320×640 | 118021 | `3ac93040df1e52d850c93135d57c4e644188300f4f6f5ca5af122d15058414c5` |
| [`after-minesweeper-settlement-1440x1000.png`](./after-minesweeper-settlement-1440x1000.png) | After · 1440×1000 | 454101 | `4a66e2fb3c36eac203a1c5c2fb271132455cc85e0f4ee24cd3c07c407e7fa518` |
| [`after-minesweeper-settlement-320x640.png`](./after-minesweeper-settlement-320x640.png) | After · 320×640 | 123715 | `c3a4d38b2d9c80f5cfbece8ab8d3d4df057a1ca4bc0f9df78d19d54644d3a7e4` |

## 复现命令

采集容器内的脚本不会读取 git；先在宿主把两个固定提交归档展开到被忽略的 `.plan/` 目录，再通过仓库截图入口运行：

```sh
mkdir -p .plan/plan-1413-before .plan/plan-1413-after
git archive 9a4d61d5416d86e600fb17d0a9665491eb2cb27c | tar -x -C .plan/plan-1413-before
git archive 7959194771316221d5632b890bc60c34d25ad1f6 | tar -x -C .plan/plan-1413-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1413/capture.mjs
```

- 脚本默认使用 `127.0.0.1:4613`（Before）与 `4614`（After）预览端口，可用 `PREVIEW_PORT` 覆盖（After 使用 +1）；端口被占用时会在启动预览服务前报错，而不是连到别的服务。
- 脚本只为 `.plan/plan-1413-before` / `.plan/plan-1413-after` 建立指向本工作树 `node_modules` 的共享符号链接，不复制依赖；`.plan/` 被 `.gitignore` 忽略，任何临时文件都不提交。
- 四张图先写入 `.plan/plan-1413-captures/` 做 DOM 断言、尺寸与 sha256 校验；只有全部阶段、视口与断言通过后，才把四张 PNG 与 `capture-report.json` 逐个“先写 `.tmp` 再原子重命名”到本目录（逐文件原子，不是整组事务；任一采集 / 断言失败时不会发布任何文件）。
- 本目录仅用于 PR #1493 描述要求的 Before / After 视觉证据，不包含产品代码；不复制 PNG 到 `docs/screenshots/`，不改 `capture-sha256-manifest*.json` 或既有历史截图，也不改写预算 / score 基线生成产物。
