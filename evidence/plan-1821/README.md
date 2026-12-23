# 俄罗斯方块双人视图真实 Before / After 证据（Issue #1821 / 子任务 t2）

本目录是 Issue #1821 子任务 t2「重采双人俄罗斯方块最终 Before/After 证据并登记守卫」的真实视觉证据：桌面 1440×1000 开始层 Before / After 对照（Before 无双人入口、After 有「双人对战」入口）、双人对局进行中（两块棋盘、两侧玩家标签与分数、玩家 2 底行 9 实心 + 1 空洞的垃圾行）、双人结算层（玩家 1 胜）以及 320×640 窄视口开始层对照。全部 **6 张 PNG** 都由固定 Playwright 容器内的真实 Chromium headless 对两棵固定产品树构建后的页面拍摄，**不是 mockup**；没有裁切、拼接、复制或手绘。

- **Before 基线（#1836 接入前）**：`b1883c982ffe52b93d087fa48c1b5eb57a013f84`（`b1883c98`）。此时 Tetris 只有单人视图：`tetris-duel-start`、`duel-hud`、`duel-overlay` 都不存在，双人引擎、场景、契约与文案模块也尚未入库（`src/games/tetris/duel.ts`、`duel-scene.ts`、`duel-view-contract.ts`、`duel-view-copy.ts` 在基线树中不存在）。
- **After 产品树（最终产品代码）**：`9c65177b6a26c4c1b54fccd2e3e6f16c955c4263`（`9c65177b`）。它是本证据提交所在 `main` 的产品代码：已包含 #1836 的双人 DOM 视图（桌面可见的「双人对战」入口、双人 HUD、`tetris-duel-result` 结算层）、#1834 的双人响应式 CSS 与 #1842 的共享双人 CSS 契约测试辅助模块。本证据目录的提交只新增证据、文档与守卫单测，不改变产品树摘要。
- **证据提交 revision**：本目录随本任务分支提交；`docs/screenshots/README.md` 中的证据入口链接固定到 `main`，源码链接固定到上述两个完整 commit SHA，不使用会随 ticket 分支清理而 404 的分支链接。
- **取代关系**：本证据以最终基线 / 最终产品树重采，取代并移除 PR #1836 期间遗留的 `evidence/plan-1838/` 与 `tests/unit/evidence-plan-1838.test.ts`（其 After `79f3e67e` 早于 #1834 的双人 CSS，且未包含垃圾行状态）。仓库中不再保留该旧目录、旧守卫或过期的 After 断言。

## 固定产品树与 provenance

采集脚本在 `vite build` 之前用 `scripts/lib/product-tree-provenance.mjs` 校验两棵固定归档树的聚合 sha256 与文件数，任何树漂移（错误提交、未重抽的旧 `.plan` 树、改动产品输入）都会在写出 PNG 之前失败。完整逐文件清单在 [`before-product-tree.json`](./before-product-tree.json) 与 [`after-product-tree.json`](./after-product-tree.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 | 归档根目录 |
| --- | --- | --- | --- | --- |
| Before | `b1883c982ffe52b93d087fa48c1b5eb57a013f84` | `f2a41757785c6f6bd9196ee63d3fad1ab0123f58e766cc232327dc6d117023aa` | 171 | `.plan/plan-1821-before` |
| After | `9c65177b6a26c4c1b54fccd2e3e6f16c955c4263` | `033f2bed926989160e0ce9ce86ee7ef3909d08530a96a4960b2704f00f030d92` | 176 | `.plan/plan-1821-after` |

两棵树都由宿主上的固定 `git archive` 展开，容器内只做真实 `vite build` + `scripts/generate-pwa.mjs`，再用 `vite preview` 提供生产构建页面。关键源码在各阶段的 sha256（与 `capture-report.json` 的 `provenance.*.sources` 一致）：

| 源码 | Before sha256 | After sha256 |
| --- | --- | --- |
| `src/games/tetris/tetris-view.ts` | `ae817e36cd89683d1c1518ff98853fe48857cc7b89b89eea2e14b75d045671ae` | `1635a85ed64bb0e5acc94674a2ef1724e5c6c66fdbee140fb7d2a9134a9e502d` |
| `src/games/tetris/tetris.css` | `20b00674f47646155ce84a68fc9bb12c91d14f26b6c1f9b436ba6048e8e60d05` | `0ae67d2b01df2790b57dd37a1c37f403dc6cc43a5fca41ea582aa4705580e9f1` |
| `src/games/tetris/duel.ts` | —（基线不存在） | `fd3ce0f01ecd2dbe61c52636534855f3902fa87110acc689674314e96a964d2d` |
| `src/games/tetris/duel-scene.ts` | —（基线不存在） | `3d960970470926471609fdfc7558eac539c5bb4daa2bbeb63d3d825899be67d0` |
| `src/games/tetris/duel-view-contract.ts` | —（基线不存在） | `f00244c00b60e79a58bb9782a3c5fd726ba0f60481b98aa82720db0605cc5196` |
| `src/games/tetris/duel-view-copy.ts` | —（基线不存在） | `bdad245c71e26477605cb8312e41554eeb8b566c4e2bc09a12766b0871dd72c4` |

两棵产品树的差异只涉及俄罗斯方块双人视图及其构建输入（`duel.ts`、`duel-scene.ts`、`duel-view-contract.ts`、`duel-view-copy.ts`、`tetris-view.ts`、`tetris.css`）与共享的 `src/games/duel-view-css-helpers.ts`；共 7 个产品文件，另有不进产品树的测试文件变化。`tetris-view.ts` 把 `tetris-duel-start`、双人 HUD 与结算层接入 ready 层，并提供只读 `getDuelState()` 调试接缝；`tetris.css` 提供双人 HUD / 结算层的响应式规则。

## 同一采集场景与固定口径

- 页面：`#/games/tetris?debug=1&seed=37`（同一固定种子；debug 参数只在 `?debug=1` 下生效）。
- 视口：桌面 `1440×1000`（视口截图，PNG `1440×1000`）与窄屏 `320×640`（视口截图，PNG `320×640`）。两档都走固定容器的 `desktop` 目标（DPR 1）。
- 主题 / 动效 / 语言 / 时区：`colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN`、`timezoneId: UTC`；页面读回 `prefers-color-scheme: dark`、`prefers-reduced-motion: reduce`、`navigator.language === 'zh-CN'` 与 `Intl` 时区 `UTC`。
- 固定时钟：ready 页用 `page.clock.setFixedTime(2026-12-24T12:00:00Z)`；对局进行中与结算页用 Playwright fake clock，在页面加载完成后暂停，再确定性推进：暂停目标是 `FIXED_CLOCK` + 10 分钟（`2026-12-24T12:10:00Z`，由共享 `pauseCaptureClock` 计算），不读取页面内随真实时间前进的 `Date.now()`，避免 `pauseAt` 与伪时钟前进竞态（`Cannot fast-forward to the past`）。该偏移远大于有限的 goto / selector 等待；helper 要求传入的 `fixedClock` 与 `page.clock.install` 的安装时间一致，且页面加载耗时不超过偏移。
- 开始层点击入口后发送 `ArrowRight` ×4 与 `Space` 硬降：玩家 1 的两行底行各有 8 个 `I` 格与 2 个空位，`O` 方块填入空位并同时消 2 行，得分 `300`、消行 `2`，按规则向玩家 2 发送 1 行垃圾行；随后 `runFor(50)` 推进一帧。垃圾行由共享种子 37 决定，落在玩家 2 底行的第 6 列空洞（`ggggg.gggg`：9 个实心垃圾格 + 1 个空洞）。结算层用满盘 `p2Board` 钉住玩家 2 开局顶出，点击入口后 `runFor(50)` 推进一帧。两页在截图时都停在确定性时钟，不依赖真实帧时序。
- 光栅重采样：对局进行中与结算层的两张桌面 PNG 目标 sha256 分别固定为
  `2498d6a2da08695aa3e9799092607a7b4d88cf43ec2f6db0bf358a97a36f3179` 与
  `4b3a3122864d25ce730c2a4b4df524737de67ee137ba630166b88fcaa6979738`
  （与已提交证据一致）。每个样本都新开独立 context / page，按固定时钟重放同一
  固定场景，并执行真实 probe；脚本比对样本 sha256 是否等于已提交值或已登记的
  字节稳定等价变体（对局进行中图在负载相关栅格路径下还会产出
  `9bc760fc20935c61c03c6fee25d6e7c3e441f159f4b29f8fde1f82fb13a97453`，与已提交
  字节只在单个圆角区域相差 14 像素，最大通道差 10）。命中已提交值才写入
  `.plan/plan-1821-captures` 临时目录；命中已登记等价变体则保留已提交的规范字节，
  不覆盖 PNG。最多 `MANIFEST_CAPTURE_ATTEMPTS`（20）个 fresh page，仍未命中则失败
  退出且不写入该 PNG 或任何 `evidence/plan-1821/` 文件；允许的 sha256 集合记录在 `capture-report.json` 的
  `rasterVariants` 字段（Issue #1848）。
- 固定环境：固定 Playwright 镜像 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`）内的真实 Chromium `156.0.8078.80`；采集入口 `npm run screenshots:container -- evidence/plan-1821/capture.mjs`。
- 断言（写入 `capture-report.json` 的 `captures[].assertions`）：无 console / pageerror；URL hash、视口、dark + reduced-motion、zh-CN + UTC 全部一致；无横向滚动；只写入 `playground:v1:tetris.lastPlayed`，没有写入 `playground:v1:tetris.run` 或其他 `playground:v1:` 键（双人局不读写存储）；Before 桌面与窄屏都没有 `tetris-duel-start` / `duel-hud` / `duel-overlay`；After 桌面入口可见且高 ≥44px、在视口内，窄屏入口被样式隐藏；双人进行中双方存活、玩家 1 得分 `300` / 消行 `2`、玩家 2 得分 `0` / 消行 `0`，玩家 2 底行恰好 9 个垃圾格与 1 个空洞（`garbageRows === 1`、`garbageCells === 9`），HUD 显示「玩家 1」「玩家 2」、双方分数/消行/下一块与「暂停」「重开」；结算态 `status: over`、`winner: player1`、玩家 2 已死亡、标题「玩家 1 胜」、两个按钮可见且高 ≥44px 并在视口内。

## 逐图标注

每张图的视口、主题 / 动效 / 语言 / 时区、状态、基线 commit 与最终 commit 如下：

| 文件 | 阶段（构建树） | 视口 | 主题 / 动效 / 语言 / 时区 | 状态 | 基线 commit | 最终 commit |
| --- | --- | --- | --- | --- | --- | --- |
| [`before-ready-1440x1000.png`](./before-ready-1440x1000.png) | Before | `1440×1000` | dark / reduce / zh-CN / UTC | ready 层，无双人入口 | `b1883c982ffe52b93d087fa48c1b5eb57a013f84` | `9c65177b6a26c4c1b54fccd2e3e6f16c955c4263` |
| [`after-ready-1440x1000.png`](./after-ready-1440x1000.png) | After | `1440×1000` | dark / reduce / zh-CN / UTC | ready 层，有可见的「双人对战」入口 | `b1883c982ffe52b93d087fa48c1b5eb57a013f84` | `9c65177b6a26c4c1b54fccd2e3e6f16c955c4263` |
| [`before-ready-320x640.png`](./before-ready-320x640.png) | Before | `320×640` | dark / reduce / zh-CN / UTC | ready 层窄屏，无双人入口（不变对照） | `b1883c982ffe52b93d087fa48c1b5eb57a013f84` | `9c65177b6a26c4c1b54fccd2e3e6f16c955c4263` |
| [`after-ready-320x640.png`](./after-ready-320x640.png) | After | `320×640` | dark / reduce / zh-CN / UTC | ready 层窄屏，入口节点被样式隐藏（与 Before 字节一致） | `b1883c982ffe52b93d087fa48c1b5eb57a013f84` | `9c65177b6a26c4c1b54fccd2e3e6f16c955c4263` |
| [`after-duel-progress-1440x1000.png`](./after-duel-progress-1440x1000.png) | After | `1440×1000` | dark / reduce / zh-CN / UTC | 双人对局进行中：两块棋盘、两侧玩家标签、分数 `300 / 0`、消行 `2 / 0`、玩家 2 垃圾行 `ggggg.gggg` | `b1883c982ffe52b93d087fa48c1b5eb57a013f84` | `9c65177b6a26c4c1b54fccd2e3e6f16c955c4263` |
| [`after-duel-result-1440x1000.png`](./after-duel-result-1440x1000.png) | After | `1440×1000` | dark / reduce / zh-CN / UTC | 双人结算层：玩家 1 胜，HUD `0 / 0` | `b1883c982ffe52b93d087fa48c1b5eb57a013f84` | `9c65177b6a26c4c1b54fccd2e3e6f16c955c4263` |

### 字节与 sha256

| 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- |
| `before-ready-1440x1000.png` | 1440×1000 | 318837 | `d3a15b781bf7e973cb23e9d2ac45b7f059acbcf7c8dc637a8a011d50fa22e08a` |
| `after-ready-1440x1000.png` | 1440×1000 | 323566 | `82550ed3308c0d48f5a961648c796df0c3dbe21ee80ca6b8aa76ff5ee4210082` |
| `before-ready-320x640.png` | 320×640 | 131876 | `04302ebdc2db721994e5efeb19bdb886b7d8f016ba131c5e6c0b04e13d57a2ef` |
| `after-ready-320x640.png` | 320×640 | 131876 | `04302ebdc2db721994e5efeb19bdb886b7d8f016ba131c5e6c0b04e13d57a2ef` |
| `after-duel-progress-1440x1000.png` | 1440×1000 | 240980 | `2498d6a2da08695aa3e9799092607a7b4d88cf43ec2f6db0bf358a97a36f3179` |
| `after-duel-result-1440x1000.png` | 1440×1000 | 419235 | `4b3a3122864d25ce730c2a4b4df524737de67ee137ba630166b88fcaa6979738` |

320×640 的 Before / After 字节完全相同（都是 `04302ebd…`），这是预期的「不变对照」：Before 没有入口节点，After 的入口节点被 `max-width: 560px` 规则隐藏；桌面 1440×1000 则从「无入口」变为「可见入口」。完整 DOM / debug 快照与逐项断言见 [`capture-report.json`](./capture-report.json)。

## 复采步骤

`.plan/` 是流程产物（已在 `.gitignore` 中），不入库；容器看不到 git 元数据，所以先在宿主展开两棵固定树：

```bash
mkdir -p .plan/plan-1821-before .plan/plan-1821-after
git archive b1883c982ffe52b93d087fa48c1b5eb57a013f84 | tar -x -C .plan/plan-1821-before
git archive 9c65177b6a26c4c1b54fccd2e3e6f16c955c4263 | tar -x -C .plan/plan-1821-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1821/capture.mjs
```

采集脚本会在构建前校验两棵树的产品树摘要与源文件哈希，漂移即拒绝采集；对局进行中与结算两张桌面 PNG 在写入前用 fresh-page 重采样比对已提交 sha256（或 `capture-report.json` 的 `rasterVariants` 中登记的字节稳定等价变体），达到尝试上限仍未命中会在发布前失败且不改动 `evidence/plan-1821/` 下任何已提交文件；命中等价变体时保留已提交的规范字节。全部通过后写出/保留 6 张 PNG、`capture-report.json` 与两份产品树清单；报告与清单仅在序列化字节变化时重写，内容一致时保留原文件。固定容器入口与固定依赖（生成工作树里通过 `npm run deps:worktree` 复用共享缓存）。

## 来源索引与守卫

本目录只登记来源索引，不复制 PNG 进 `docs/screenshots/`，不新增 `docs/screenshots/README.md` 的截图表格行，不改 `capture-sha256-manifest*.json`、既有 PNG 或产品源码 `src/`。来源索引位于 [`docs/screenshots/README.md`](../../docs/screenshots/README.md) 的「俄罗斯方块双人视图 Before/After 来源（Issue #1821 / 子任务 t2）」一节；守卫单测 [`tests/unit/evidence-plan-1821.test.ts`](../../tests/unit/evidence-plan-1821.test.ts) 校验文件清单、6 张 PNG 的签名 / 尺寸 / 字节 / sha256、报告契约与 `rasterVariants` 允许集合、Before / After commit 与产品树 provenance、capture.mjs 的固定 commit 与默认 fresh-page 重采样行为、README 的 Before / After 分组与 `pr-evidence-links` 契约、`docs/screenshots/README.md` 来源索引及不可变 GitHub 链接，并确认已被取代的 `evidence/plan-1838/` 与 `tests/unit/evidence-plan-1838.test.ts` 已移除；它不改动已提交 evidence，仅驱动真实默认路径并在 `.plan/plan-1821-captures` 写临时文件后清理，不启动真实浏览器或容器。

## Before

基线 `b1883c982ffe52b93d087fa48c1b5eb57a013f84` 的 Tetris 开始层只有单人 READY 覆盖层，没有双人入口、双人 HUD 或结算层，双人模块也尚未入库：

- [`src/games/tetris/tetris-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/b1883c982ffe52b93d087fa48c1b5eb57a013f84/src/games/tetris/tetris-view.ts) — 只有单人视图，尚无 `tetris-duel-start` / `duel-hud` / `tetris-duel-result` 接线。
- [`src/games/tetris/tetris.css`](https://github.com/yeahdongcn-mk2/playground/blob/b1883c982ffe52b93d087fa48c1b5eb57a013f84/src/games/tetris/tetris.css) — 尚无双人 HUD / 结算层的响应式规则。

同样打开 `#/games/tetris?debug=1&seed=37`，桌面 `1440×1000` 的 READY 层没有「双人对战」入口，`duel-hud` / `duel-overlay` 节点不存在：

![Before 开始层 1440×1000：无「双人对战」入口](before-ready-1440x1000.png)

窄屏 `320×640` 同样没有双人入口：

![Before 开始层 320×640：无「双人对战」入口](before-ready-320x640.png)

## After

### After 产品树（`9c65177b`）

- 源码固定链接：[`src/games/tetris/tetris-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9c65177b6a26c4c1b54fccd2e3e6f16c955c4263/src/games/tetris/tetris-view.ts)、[`src/games/tetris/tetris.css`](https://github.com/yeahdongcn-mk2/playground/blob/9c65177b6a26c4c1b54fccd2e3e6f16c955c4263/src/games/tetris/tetris.css)
- 双人规则 / 场景 / 契约 / 文案固定链接：[`src/games/tetris/duel.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9c65177b6a26c4c1b54fccd2e3e6f16c955c4263/src/games/tetris/duel.ts)、[`src/games/tetris/duel-scene.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9c65177b6a26c4c1b54fccd2e3e6f16c955c4263/src/games/tetris/duel-scene.ts)、[`src/games/tetris/duel-view-contract.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9c65177b6a26c4c1b54fccd2e3e6f16c955c4263/src/games/tetris/duel-view-contract.ts)、[`src/games/tetris/duel-view-copy.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9c65177b6a26c4c1b54fccd2e3e6f16c955c4263/src/games/tetris/duel-view-copy.ts)
- 单测固定链接：[`src/games/tetris/tetris-view.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9c65177b6a26c4c1b54fccd2e3e6f16c955c4263/src/games/tetris/tetris-view.test.ts)

同样打开 `#/games/tetris?debug=1&seed=37`、同样视口与主题，桌面 `1440×1000` 的 READY 层出现可见的「双人对战」入口（高 ≥44px 且在视口内），`duel-hud` / `duel-overlay` 初始隐藏：

![After 开始层 1440×1000：可见「双人对战」入口](after-ready-1440x1000.png)

窄屏 `320×640` 保留同一开始层：入口节点存在但被 `max-width: 560px` 样式隐藏，画面与 Before 相同（这是预期的响应式行为）：

![After 开始层 320×640：双人入口被窄屏样式隐藏](after-ready-320x640.png)

点击「双人对战」后向玩家 1 发送 `ArrowRight` ×4 与 `Space` 硬降，填满并同时消除底部两行：玩家 1 得分 `300`、消行 `2`，玩家 2 得分 `0`、消行 `0`；玩家 1 向玩家 2 发送 1 行垃圾行，玩家 2 底行恰好是 `ggggg.gggg`（9 个实心垃圾格 + 1 个空洞）。`duel-hud` 可见并显示双方标签、分数、消行、下一块与「暂停」「重开」，结算层保持隐藏：

![After 双人对局进行中 1440×1000：两块棋盘、双方分数 300 / 0 与玩家 2 垃圾行](after-duel-progress-1440x1000.png)

用满盘 `p2Board` 让玩家 2 开局顶出后，结算层 `tetris-duel-result` 显示「玩家 1 胜」并提供「再来一局」「返回大厅」（高 ≥44px，均在视口内），`duel-hud` 仍在结算层后方显示双方 0 / 0：

![After 双人结算层 1440×1000：玩家 1 胜与再来一局 / 返回大厅](after-duel-result-1440x1000.png)
