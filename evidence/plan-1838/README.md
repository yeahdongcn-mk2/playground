# 俄罗斯方块双人视图真实 Before / After 证据（Issue #1838 / 子任务 t1）

本目录是 Issue #1838 子任务 t1 为 PR #1836 补充的真实视觉证据：桌面
1440×1000 的 Tetris 开始层 Before / After 对照（Before 没有
`tetris-duel-start` 双人入口，After 有可见的「双人对战」入口）、双人对局进行中
（`duel-hud` 显示「玩家 1」「玩家 2」与双方分数/消行/下一块）和双人结算层
（`tetris-duel-result` 标题「玩家 1 胜」），以及 320×640 窄视口的开始层对照。
全部 **6 张 PNG** 都由固定 Playwright 容器内的真实 Chromium headless 对两棵固定
产品树构建后的页面拍摄，**不是 mockup**；没有裁切、拼接、复制或手绘。

- **Before 基线（当前 `main`）**：`ba2d5b252e072a1cc2cd243b3c8847a8036c23ce`
  （`ba2d5b25`）。Tetris ready 层不存在 `tetris-duel-start` 入口、`duel-hud`
  或 `duel-overlay`；Before 的桌面与窄屏截图中都没有这些节点。双人纯规则、
  场景、契约与样式模块已经存在，但 DOM 视图还没有接到 ready 层。
- **After 改动 revision（PR #1836 产品树 head）**：
  `79f3e67e776679e94e0f174b1d1e8215cd3b9a73`（`79f3e67e`）。ready 层在桌面
  渲染可见的「双人对战」入口（高 45.55px ≥44px、在视口内），320×640 下节点
  存在但被 CSS 隐藏；点击入口进入双人局后 `duel-hud` 显示「玩家 1」「玩家 2」、
  双方分数/消行/下一块与「暂停」「重开」；结算层标题为「玩家 1 胜」并提供
  「再来一局」「返回大厅」（高 45.55px ≥44px、在视口内）。本证据目录的提交只
  新增证据与守卫单测，不改变产品树摘要。
- **证据提交 revision**：本目录随 PR #1836 的 head 分支
  `agent/plan-1820-t0` 的后续提交入库；PR #1836 描述中的证据链接固定到该证据
  提交的完整 commit SHA，源码链接固定到下面两个完整 commit SHA，不使用会随
  ticket 分支清理而 404 的分支链接。

## 固定产品树与 provenance

采集脚本在 `vite build` 之前用 `scripts/lib/product-tree-provenance.mjs` 校验两棵
固定归档树的聚合 sha256 与文件数，任何树漂移（错误提交、未重抽的旧 `.plan`
树、改动产品输入）都会在写出 PNG 之前失败。完整逐文件清单在
[`before-product-tree.json`](./before-product-tree.json) 与
[`after-product-tree.json`](./after-product-tree.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 | 归档根目录 |
| --- | --- | --- | --- | --- |
| Before | `ba2d5b252e072a1cc2cd243b3c8847a8036c23ce` | `737bfa31b00a0dd0486d864c78ee66c000cab09eecaf94ae77c7a8c69671f179` | 175 | `.plan/plan-1838-before` |
| After | `79f3e67e776679e94e0f174b1d1e8215cd3b9a73` | `25dbe803ef584b73d7c5900f5d5f5193c90b96ab9c2221ebea21378e4854abf5` | 175 | `.plan/plan-1838-after` |

两棵树都由宿主上的固定 `git archive` 展开，容器内只做真实 `vite build` +
`scripts/generate-pwa.mjs`，再用 `vite preview` 提供生产构建页面。关键源码在各
阶段的 sha256（与 `capture-report.json` 的 `provenance.*.sources` 一致）：

| 源码 | Before sha256 | After sha256 |
| --- | --- | --- |
| `src/games/tetris/tetris-view.ts` | `ae817e36cd89683d1c1518ff98853fe48857cc7b89b89eea2e14b75d045671ae` | `1635a85ed64bb0e5acc94674a2ef1724e5c6c66fdbee140fb7d2a9134a9e502d` |
| `src/games/tetris/tetris.css` | `0ae67d2b01df2790b57dd37a1c37f403dc6cc43a5fca41ea582aa4705580e9f1` | 同左 |
| `src/games/tetris/duel.ts` | `fd3ce0f01ecd2dbe61c52636534855f3902fa87110acc689674314e96a964d2d` | 同左 |
| `src/games/tetris/duel-scene.ts` | `3d960970470926471609fdfc7558eac539c5bb4daa2bbeb63d3d825899be67d0` | 同左 |
| `src/games/tetris/duel-view-contract.ts` | `f00244c00b60e79a58bb9782a3c5fd726ba0f60481b98aa82720db0605cc5196` | 同左 |
| `src/games/tetris/duel-view-copy.ts` | `bdad245c71e26477605cb8312e41554eeb8b566c4e2bc09a12766b0871dd72c4` | 同左 |

Before 与 After 的产品树差异只在 `src/games/tetris/tetris-view.ts`（以及不进构建
的测试文件 `tetris-view.test.ts`）：它把 `tetris-duel-start`、双人 HUD 与结算层
接入 ready 层并接入只读 `getDuelState()` 调试接缝。

## 同一采集场景与固定口径

- 页面：`#/games/tetris?debug=1&seed=37`（同一固定种子；debug 参数只在
  `?debug=1` 下生效）。
- 视口：桌面 `1440×1000`（视口截图，PNG `1440×1000`）与窄屏 `320×640`（视口
  截图，PNG `320×640`）。两档都走固定容器的 `desktop` 目标（DPR 1）。
- 主题 / 动效 / 语言 / 时区：`colorScheme: dark`、`reducedMotion: reduce`、
  `locale: zh-CN`、`timezoneId: UTC`；页面读回 `prefers-color-scheme: dark`、
  `prefers-reduced-motion: reduce`、`navigator.language === 'zh-CN'` 与 `Intl`
  时区 `UTC`。
- 固定时钟：ready 页用 `page.clock.setFixedTime(2026-12-23T12:00:00Z)`；对局
  进行中与结算页用 Playwright fake clock，在页面加载完成后暂停，再确定性推进：
  暂停目标是 `FIXED_CLOCK` + 10 分钟（`2026-12-23T12:10:00Z`，由共享
  `pauseCaptureClock` 计算），不读取页面内随真实时间前进的 `Date.now()`，
  避免 `pauseAt` 与伪时钟前进竞态（`Cannot fast-forward to the past`）。该
  偏移远大于有限的 goto / selector 等待（约 90 秒）；helper 要求传入的
  `fixedClock` 与 `page.clock.install` 的安装时间一致，且页面加载耗时不超过
  偏移。开始层点击入口后发送 `ArrowRight` ×4 与 `Space` 硬降消除底行，随后
  `runFor(50)` 推进一帧；结算层用 `p2Board` 满盘钉住玩家 2 开局顶出，点击
  入口后 `runFor(50)` 推进一帧。两页在截图时都停在确定性时钟，不依赖真实帧
  时序。
- 固定环境：固定 Playwright 镜像
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内的真实 Chromium `156.0.8078.80`；采集入口
  `npm run screenshots:container -- evidence/plan-1838/capture.mjs`。
- 断言（写入 `capture-report.json` 的 `captures[].assertions`）：无 console /
  pageerror；URL hash、视口、dark + reduced-motion、zh-CN + UTC 全部一致；无横向
  滚动；只写入 `playground:v1:tetris.lastPlayed`，没有写入
  `playground:v1:tetris.run` 或其他 `playground:v1:` 键（双人局不读写存储）。

## 复现步骤

```bash
mkdir -p .plan/plan-1838-before .plan/plan-1838-after
git archive ba2d5b252e072a1cc2cd243b3c8847a8036c23ce | tar -x -C .plan/plan-1838-before
git archive 79f3e67e776679e94e0f174b1d1e8215cd3b9a73 | tar -x -C .plan/plan-1838-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1838/capture.mjs
```

采集脚本会校验两棵树的聚合 sha256 与文件数，写出 6 张 PNG、
`capture-report.json`、`before-product-tree.json` 与 `after-product-tree.json`；
`.plan/` 只是流程产物，不入库。

## Before

基线 `ba2d5b252e072a1cc2cd243b3c8847a8036c23ce` 的 Tetris 开始层只有单人
READY 覆盖层，没有双人入口、双人 HUD 或结算层：

- [`src/games/tetris/tetris-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba2d5b252e072a1cc2cd243b3c8847a8036c23ce/src/games/tetris/tetris-view.ts) — 只有单人视图，尚无 `tetris-duel-start` / `duel-hud` / `tetris-duel-result` 接线。
- [`src/games/tetris/duel.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba2d5b252e072a1cc2cd243b3c8847a8036c23ce/src/games/tetris/duel.ts) — 双人纯规则与只读快照，已存在。
- [`src/games/tetris/duel-scene.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba2d5b252e072a1cc2cd243b3c8847a8036c23ce/src/games/tetris/duel-scene.ts) — Canvas 2D 双人场景，已存在。
- [`src/games/tetris/duel-view-contract.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba2d5b252e072a1cc2cd243b3c8847a8036c23ce/src/games/tetris/duel-view-contract.ts) — 键盘映射、焦点守卫与 test id / class 契约，已存在。
- [`src/games/tetris/duel-view-copy.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba2d5b252e072a1cc2cd243b3c8847a8036c23ce/src/games/tetris/duel-view-copy.ts) — 双人文案表，已存在。

同样打开 `#/games/tetris?debug=1&seed=37`，桌面 `1440×1000` 的 READY 层没有
「双人对战」入口，`duel-hud` / `duel-overlay` 节点不存在：

![Before 开始层 1440×1000：无「双人对战」入口](before-ready-1440x1000.png)

窄屏 `320×640` 同样没有双人入口：

![Before 开始层 320×640：无「双人对战」入口](before-ready-320x640.png)

## After

### After 改动 revision（`79f3e67e`）

- 源码固定链接：[`src/games/tetris/tetris-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/79f3e67e776679e94e0f174b1d1e8215cd3b9a73/src/games/tetris/tetris-view.ts)
- 单测固定链接：[`src/games/tetris/tetris-view.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/79f3e67e776679e94e0f174b1d1e8215cd3b9a73/src/games/tetris/tetris-view.test.ts)

同样打开 `#/games/tetris?debug=1&seed=37`、同样视口与主题，桌面 `1440×1000`
的 READY 层出现可见的「双人对战」入口（高 45.55px，≥44px 且在视口内），
`duel-hud` / `duel-overlay` 初始隐藏：

![After 开始层 1440×1000：可见「双人对战」入口](after-ready-1440x1000.png)

窄屏 `320×640` 保留同一开始层：入口节点存在但被 `max-width: 560px` 样式隐藏，
画面与 Before 相同（这是预期的响应式行为）：

![After 开始层 320×640：双人入口被窄屏样式隐藏](after-ready-320x640.png)

点击「双人对战」后向玩家 1 发送 `ArrowRight` ×4 与 `Space` 硬降，底行消行：
玩家 1 得分 `100`、消行 `1`，玩家 2 得分 `0`、消行 `0`；`duel-hud` 可见并
显示双方标签、分数、消行、下一块与「暂停」「重开」，结算层保持隐藏：

![After 双人对局进行中 1440×1000：双人 HUD 与玩家 1 得分 100 / 消行 1](after-duel-progress-1440x1000.png)

用满盘 `p2Board` 让玩家 2 开局顶出后，结算层 `tetris-duel-result` 显示
「玩家 1 胜」并提供「再来一局」「返回大厅」（高 45.55px，均在视口内），
`duel-hud` 仍在结算层后方显示双方 0 / 0：

![After 双人结算层 1440×1000：玩家 1 胜与再来一局 / 返回大厅](after-duel-result-1440x1000.png)
