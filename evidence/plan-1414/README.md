# 成就墙「下一枚徽章」Before / After 证据（Issue #1414 / 子任务 3）

本目录是 Issue #1414 子任务 3 的 Before/After 视觉证据：成就墙（`#/achievements`）顶部
新增「下一枚徽章」区块后，摘要（`data-testid="achievements-summary"`）与分组列表之间渲染
`data-testid="achievement-next"`。部分进度显示下一枚徽章的标题、条件与「还差 N 局」，
18 枚全部解锁时显示「18 枚徽章已全部解锁」且 `data-state="complete"`；Before 基线没有该区块。

- 证据目录索引：[`docs/screenshots/README.md`](../../docs/screenshots/README.md)
- 只读结构守卫：`tests/unit/evidence-plan-1414.test.ts`
- 采集脚本：[`capture.mjs`](./capture.mjs)
- 采集报告（含 DOM 断言、几何与 provenance）：[`capture-report.json`](./capture-report.json)
- 产品树清单：[`before-product-tree.json`](./before-product-tree.json)、[`after-product-tree.json`](./after-product-tree.json)
- provenance 模块：[`provenance.mjs`](./provenance.mjs)（类型声明：[`provenance.d.mts`](./provenance.d.mts)）

## 固定版本与产品树

| 阶段 | 产品提交 | 简短 | 产品树 digest | 文件数 |
| --- | --- | --- | --- | --- |
| Before | `9a4d61d5416d86e600fb17d0a9665491eb2cb27c` | `9a4d61d5` | `b4eb1bd707394196b94fffd3b84494ae6d62ec00b8faba8e6e7881aa28337e57` | 158 |
| After | `5e8c8b6bab393ef7e6849293c31301cbe1c3d8d5` | `5e8c8b6b` | `fbd0ee71b4549dcf67dafb0d449e4f7831263a917301ff8754b3c87dfea0a33c` | 161 |

- Before 是 Issue #1414 指定的起点 main `9a4d61d5416d86e600fb17d0a9665491eb2cb27c`（`9a4d61d5`）：成就墙已有摘要、六款游戏分组、全局分组与 18 枚徽章，但还没有共享 `src/share/achievement-feedback.ts`，页面也不渲染「下一枚徽章」区块。
- After 是包含 #1414 实现的固定产品提交 `5e8c8b6bab393ef7e6849293c31301cbe1c3d8d5`（`5e8c8b6b`，含 PR #1429 的共享 `nextAchievement` 与成就墙「下一枚徽章」区块）：部分进度显示 `贪食蛇·十局 / 还差 1 局`，全部解锁显示 `18 枚徽章已全部解锁`。本证据提交只改证据 / 文档 / 测试，不碰产品源码，因此 After 构建对应本分支最终 head 的产品树。
- 共享 `PRODUCT_TREE_ROOTS` 还包含受控的 `scripts/` 构建输入（`scripts/lib/pages-deploy.mjs`、`scripts/generate-pwa.mjs`、`scripts/lib/pwa-build.mjs`、`scripts/pwa/`），其它 `scripts/` 截图 / CI / 工具脚本不计入。
- 两棵树都在构建前通过 `evidence/plan-1414/provenance.mjs` 校验固定 manifest 与聚合 digest，并检查阶段源码标记：Before 不存在 `src/share/achievement-feedback.ts`，`src/app/achievements-page.ts` 不含 `achievement-next` / `nextAchievement` / `achievements-page__next` / `18 枚徽章已全部解锁` / `还差`，但保留 `achievements-page` / `achievements-summary` 与 `ACHIEVEMENT_CATALOG`；After 必须存在共享 `nextAchievement` / `achievementUnit` 契约，页面包含 `data-testid="achievement-next"`、`data-state="in-progress"`、`data-state="complete"`、`achievements-page__next`、`18 枚徽章已全部解锁` 与 `还差`。任一漂移都会在 `vite build` 之前失败，不会覆盖现有 PNG 或报告。
- 复核一棵已展开的固定归档（只读，不启动浏览器）：

```sh
node evidence/plan-1414/provenance.mjs .plan/plan-1414-before --lane before --manifest
node evidence/plan-1414/provenance.mjs .plan/plan-1414-after --lane after --manifest
```

输出应分别等于本目录的 `before-product-tree.json` / `after-product-tree.json`；归档漂移时命令以非 0 退出并列出 added / removed / modified。

## 场景与捕获环境

- 页面与初始状态：两种阶段都直接打开 `#/achievements`（`document.title = 成就墙 · Playground Arcade`），只预置一个本机存储键 `playground:v1:achievement.progress`，页面渲染期间不写存储、不清存储、不发起 fetch / XHR / WebSocket。
- 两组进度状态（两阶段、两视口各一张）：
  - **部分进度**（`partial`）：`plays = { snake: 9, tetris: 1, 2048: 0, breakout: 0, minesweeper: 0, "zhen-sha": 0 }`、`dailyDays = 2`，摘要 `已解锁 3 / 18`（解锁 `snake.first`、`tetris.first`、`plays-10`）。After 的「下一枚徽章」为 `贪食蛇·十局`，条件 `在「贪食蛇」完成 10 局`，`还差 1 局`，`data-state="in-progress"`，可访问名称 `下一枚徽章：贪食蛇·十局，在「贪食蛇」完成 10 局，还差 1 局`。
  - **全解锁**（`complete`）：六款游戏各 `plays = 10`、`dailyDays = 30`，摘要 `已解锁 18 / 18`。After 的「下一枚徽章」区块显示 `下一枚徽章` 与 `18 枚徽章已全部解锁`，`data-state="complete"`，可访问名称 `18 枚徽章已全部解锁`，不显示「还差」。
- 真实构建与截图：Before 和 After 都由固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内的真实 Chromium headless（`156.0.8078.80`）分别构建并截图；`source=container`、`target=desktop`、`engine=chromium`、DPR 1。**不是 mockup**，没有裁切、没有拼接，也没有复用旧截图。
- 视口与主题：1440×1000 与 320×640 CSS px 视口，两张都是页面顶部视口截图（`fullPage: false`）；深色主题、`reducedMotion: reduce`、`locale: zh-CN`、`timezoneId: UTC`；截图前等待 `networkidle`、成就墙挂载、18 枚徽章渲染、`document.title` 与共享落定帧序列，等待条件在两阶段完全一致。

## 画面差异与几何断言

- Before（`9a4d61d5`）：两种进度、两个视口都没有 `[data-testid="achievement-next"]`、`.achievements-page__next` 或任何「下一枚徽章」区块文本；只有摘要、18 枚徽章分组与返回大厅链接。
- After（`5e8c8b6b`）：`[data-testid="achievement-next"]` 位于摘要之后、`.achievements-page__groups` 之前，两种进度在 1440×1000 与 320×640 都完整位于首屏画面内（`inFrame: true`）。
  - 部分进度：桌面 1440×1000 中区块盒模型 `x=340, y=280.30, width=760, height=127.58`；手机 320×640 中 `x=12, y=229.47, width=296, height=111.42`。
  - 全解锁：桌面 1440×1000 中区块盒模型 `x=340, y=280.30, width=760, height=78.34`；手机 320×640 中 `x=12, y=229.47, width=296, height=62.19`。
- 两阶段、两状态在两个视口都断言 `scrollWidth === clientWidth`（320 下 `320`，无横向滚动）、`scrollY = 0`、18 枚徽章且 `data-progress <= data-target`、徽章解锁集合与种子进度一致、种子进度字节保持不变且渲染零写入、零 fetch / XHR / WebSocket、无 `console.error` / `pageerror`。
- Before / After 每一对同状态同视口的 PNG 字节均不同；After 部分进度与全解锁的 PNG 也因区块文案与徽章状态不同而字节不同。

## Before / After 截图

| 进度状态 | 阶段 | 1440×1000 | 320×640 |
| --- | --- | --- | --- |
| 部分进度 | Before（`9a4d61d5`） | ![成就墙部分进度 Before 1440×1000](./before-achievements-partial-1440x1000.png) | ![成就墙部分进度 Before 320×640](./before-achievements-partial-320x640.png) |
| 部分进度 | After（`5e8c8b6b`） | ![成就墙部分进度 After 1440×1000](./after-achievements-partial-1440x1000.png) | ![成就墙部分进度 After 320×640](./after-achievements-partial-320x640.png) |
| 全解锁 | Before（`9a4d61d5`） | ![成就墙全解锁 Before 1440×1000](./before-achievements-complete-1440x1000.png) | ![成就墙全解锁 Before 320×640](./before-achievements-complete-320x640.png) |
| 全解锁 | After（`5e8c8b6b`） | ![成就墙全解锁 After 1440×1000](./after-achievements-complete-1440x1000.png) | ![成就墙全解锁 After 320×640](./after-achievements-complete-320x640.png) |

## 文件与 sha256

文件均在 `evidence/plan-1414/`；PNG 尺寸为实际 IHDR 尺寸，sha256 为实际字节摘要，`capture-report.json` 的 `rows` 与下表逐项一致。

| 文件 | 阶段 / 进度 | 视口 / PNG 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- |
| [`before-achievements-partial-1440x1000.png`](./before-achievements-partial-1440x1000.png) | Before · 部分进度 | 1440x1000 / 1440×1000 | 258433 | `12925f5d4bbb4762243f3407787d225b9efd410e14834330df1b44e9ed3b740f` |
| [`before-achievements-partial-320x640.png`](./before-achievements-partial-320x640.png) | Before · 部分进度 | 320x640 / 320×640 | 129082 | `9a6f3d2417437309178a92193730f31066e1603e33bb4d7d98dd6c48e1f1c9da` |
| [`before-achievements-complete-1440x1000.png`](./before-achievements-complete-1440x1000.png) | Before · 全解锁 | 1440x1000 / 1440×1000 | 250792 | `5832f77838f605271e394d8179ccb54171a8e36ddeec686a4eaba3a3f0870540` |
| [`before-achievements-complete-320x640.png`](./before-achievements-complete-320x640.png) | Before · 全解锁 | 320x640 / 320×640 | 133125 | `608472ed92e7b28485758c81df107f1c7782ca65176f037998bd0d45e051dc83` |
| [`after-achievements-partial-1440x1000.png`](./after-achievements-partial-1440x1000.png) | After · 部分进度 | 1440x1000 / 1440×1000 | 239789 | `0fcefd03f37a57e80a0033f185c855d27e3a3d08362512356b2bbbdb1ddc79e2` |
| [`after-achievements-partial-320x640.png`](./after-achievements-partial-320x640.png) | After · 部分进度 | 320x640 / 320×640 | 113972 | `c44d38d40d3e85326c1470deabee70b66394ebaf53becbaade5fa719837dd3a8` |
| [`after-achievements-complete-1440x1000.png`](./after-achievements-complete-1440x1000.png) | After · 全解锁 | 1440x1000 / 1440×1000 | 234776 | `e12821efc3857a29d19fc35b4cc38d65ecc9fe47272713917b0c9aac7dd47164` |
| [`after-achievements-complete-320x640.png`](./after-achievements-complete-320x640.png) | After · 全解锁 | 320x640 / 320×640 | 130490 | `3b4cade2157a4ca5fe7d1152c800f5987f6777e7651361be3b6e539f376197dd` |

## 复现命令

采集容器内的脚本不会读取 git；先在宿主把两个固定提交归档展开到被忽略的 `.plan/` 目录，再通过仓库截图入口运行：

```sh
mkdir -p .plan/plan-1414-before .plan/plan-1414-after
git archive 9a4d61d5416d86e600fb17d0a9665491eb2cb27c | tar -x -C .plan/plan-1414-before
git archive 5e8c8b6bab393ef7e6849293c31301cbe1c3d8d5 | tar -x -C .plan/plan-1414-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1414/capture.mjs
```

- 脚本默认使用 `127.0.0.1:4600`（Before）与 `4601`（After）预览端口，可用 `PREVIEW_PORT` 覆盖（After 使用 +1）；端口被占用时会在启动预览服务前报错，而不是连到别的服务。
- 脚本只为 `.plan/plan-1414-before` / `.plan/plan-1414-after` 建立指向本工作树 `node_modules` 的共享符号链接，不复制依赖；`.plan/` 被 `.gitignore` 忽略，任何临时文件都不提交。
- 所有八张图先写入 `.plan/plan-1414-captures/` 做 DOM 断言、尺寸与 sha256 校验；只有全部阶段、状态、视口与断言通过后，才把八张 PNG 与 `capture-report.json` 逐个“先写 `.tmp` 再原子重命名”到本目录（逐文件原子，不是整组事务；任一采集 / 断言失败时不会发布任何文件）。
- 采集报告记录了固定 provenance、构建树、场景与两种进度状态、每行断言名称、DOM 状态、下一枚徽章几何、18 枚徽章状态、存储 / 网络探针、PNG 尺寸、字节数与 sha256。

## 守卫与边界

- `tests/unit/evidence-plan-1414.test.ts` 只读校验：目录文件清单（8 张 PNG + README + capture 脚本 + report + provenance 模块与类型声明 + 两份产品树清单）、PNG 签名 / IHDR 尺寸 / 实际 sha256 与报告和 README 一致、README 嵌入 8 张对比图且全部相对链接可解析、provenance 常量与 manifest 自洽、报告中的阶段 / 进度状态 / 视口 / 场景值 / 断言齐全、Before 无「下一枚徽章」区块、After 的区块在摘要与分组之间且完整入镜并显示正确文案 / 状态 / 可访问名称、18 枚徽章状态与种子进度通过共享 `evaluateAchievements` 计算一致、零存储写入与零网络调用、README 的「不是 mockup」声明，以及 [`docs/screenshots/README.md`](../../docs/screenshots/README.md) 的本节索引与复采命令（并确认未复制新 PNG、未在 `capture-sha256-manifest*.json` 登记本 lane、未新增本目录截图表格行）。它还调用真实的 `assertPhaseMarkers` / `assertProductTrees`，用系统临时目录里的 fixture 验证错误阶段 / 缺文件会被拒绝、两棵树同时漂移会同时报告；并运行 provenance CLI 对漂移树与缺失树验证非 0 退出和恢复提示。它不启动浏览器、不运行容器、不构建，也不写仓库文件（临时 fixture 在系统临时目录创建并清理）。
- 本子任务的视觉证据只补充真实构建的 Before/After 对照，不修改成就墙业务实现、共享契约、规则、存储键、e2e、预算 / 计数文档或冻结的历史截图证据；`docs/screenshots/` 只增加本证据目录的来源索引，不复制 PNG，不改 `capture-sha256-manifest*.json` 与历史 PNG。
