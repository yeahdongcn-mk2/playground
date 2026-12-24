# 打砖块续玩开始前入口 Before / After 真实视觉证据（Issue #1569 第三轮）

本目录是 Issue #1569 第三轮「补齐打砖块续玩开始前入口的 Before/After 真实视觉证据并加守卫」（取代旧 PR #1655）重新落地的打砖块续玩入口真实浏览器 Before / After 证据。所有 PNG 都由固定 Playwright
容器中的真实 Chromium headless 对两棵固定产品树构建后的页面拍摄，不是 mockup，没有裁切
或拼接。

- **Before 基线**：`2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71`（`2cbf6dae`，
  本程起点 main 基线）。该提交的视图尚未接入续玩存档：同一普通 debug 局开始发球、让球
  运行 700ms 后刷新，页面回到普通待开始界面，只有「开始游戏」按钮，没有续玩入口，
  重载前后 `localStorage` 中都不存在 `playground:v1:breakout.run`。
- **After 产品 commit**：`d96bed0a6860c2c581b462905cdbc0ef80c06b72`（`d96bed0a`，
  当前 main 提交；已包含合并的 #1585 / #1636 / #1650，产品树与打砖块续玩落地的
  `7db3de53` 逐字节一致；打砖块引擎快照/恢复、视图 run-save 接入与开始前续玩/重开
  入口已落地）。本任务只新增本目录证据与 `tests/unit/evidence-plan-1569-breakout.test.ts`
  守卫，不改 `src/` 产品源码、玩法、计分、存储格式或路由；因此最终 head 的产品树与
  `d96bed0a` 逐字节一致，产品树 digest 记录在 [`capture-report.json`](./capture-report.json)。
- **证据提交 revision**：本目录证据提交为
  `4d48e1ea015cadbfc0678f9faeeeedf436313520`（`4d48e1ea`），后续提交只把下方 PR
  证据链接固定到该完整 commit SHA；PR 描述中的证据链接固定到该 commit SHA 或 `main`，
  禁止指向任务分支的链接。`capture.mjs` 的
  `prepareTree` 在构建前把实际产品树 digest 与固定 Before/After digest 断言一致，
  固定树不符时采集阶段即失败。产品源码固定 revision：
  [Before `view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/breakout/view.ts) ·
  [After `view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/d96bed0a6860c2c581b462905cdbc0ef80c06b72/src/games/breakout/view.ts)

## 截图清单

| 视口 | Before（基线 `2cbf6dae`） | After（当前 main `d96bed0a`） |
| --- | --- | --- |
| 桌面 1440×1000 | [before-breakout-resume-1440x1000.png](./before-breakout-resume-1440x1000.png) | [after-breakout-resume-1440x1000.png](./after-breakout-resume-1440x1000.png) |
| 手机 320×640 | [before-breakout-resume-320x640.png](./before-breakout-resume-320x640.png) | [after-breakout-resume-320x640.png](./after-breakout-resume-320x640.png) |

| 文件 | 视口 | 字节数 | sha256 |
| --- | --- | --- | --- |
| `before-breakout-resume-1440x1000.png` | `1440×1000` | 357622 | `59d8d1bbf81a160cfdb2f56763eee8058c1284abfff31830fc9be730284ba5f1` |
| `before-breakout-resume-320x640.png` | `320×640` | 136297 | `bdffbcb8421c533e79b2b70b7ae9462e5c1555b7c1fed30da7f25a8c1ba846f2` |
| `after-breakout-resume-1440x1000.png` | `1440×1000` | 360553 | `ac1411707322c972842a2f2f5d2a3a82d093a3864516affc2ae5f68ff3fd86ee` |
| `after-breakout-resume-320x640.png` | `320×640` | 136729 | `193212d2d4833534451e9c12db7b156b9429e08a354a14c5b1ad6100c19f53d2` |

## 同一场景与采集环境

两阶段使用同一固定容器镜像、同一真实 Chromium `156.0.8078.80`、同一场景、主题、语言
与时区：

- 视口：桌面 `1440×1000`、手机 `320×640`，`deviceScaleFactor: 1`，桌面上下文。
- 主题与环境：`colorScheme: dark`（深色）、`reducedMotion: reduce`、`locale: zh-CN`、
  `timezone: UTC`；截图为视口截图（`fullPage: false`）。
- 固定采集环境：`mcr.microsoft.com/playwright:v1.64.1-noble`，镜像 digest
  `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，
  `linux/amd64` 平台；经 `npm run screenshots:container -- evidence/plan-1569/breakout/capture.mjs`
  在容器内真实构建（`vite build` + PWA 生成）并用 `vite preview` 提供服务；不使用 mock
  页面或静态 HTML。
- 场景：打开 `#/games/breakout?debug=1&seed=99`，等待真实 `ready`；点击主按钮
  「开始游戏」发球，等待 `data-status="running"` 并让运行中的球前进 700ms；随后
  `page.reload()` 重载，等待真实 `ready` 态稳定后截图，**不点击**任一续玩或重开按钮。
- 存档状态：Before 基线尚无续玩存档实现，重载前没有 `breakout.run`，重载后也没有。
  After 重载前已写入普通模式（`mode: "normal"`，无 `daily`）的未完成局：`version: 1`、
  `gameId: "breakout"`、`state.version: 1`、`difficulty: "normal"`、`seed: 99`、
  `engine.status: "running"`、`ball.attached: false`、球已离开挡板并带速度、砖块剩
  40 块、`rngState: 1831565912`、挡板 `paddleX: 240`、`config` 为 `480×720`、
  `lives: 3`、`ballSpeed: 320`、`paddleWidth: 96`、`ballSpeedGain: 40`、
  `maxBallSpeed: 680`；重载后同一存档仍保留，且在截图前不会被点击消耗。各视口的精确
  球坐标与 `accumulatorMs` 逐项记录在 [`capture-report.json`](./capture-report.json)。
- 两棵树分别由固定归档展开后 `vite build` + PWA 生成，再由 `vite preview` 提供；
  固定归档树与产品树 digest 记录在 [`capture-report.json`](./capture-report.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 | 归档根目录 |
| --- | --- | --- | --- | --- |
| Before | `2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71` | `1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480` | 161 | `.plan/plan-1569-breakout-before` |
| After | `d96bed0a6860c2c581b462905cdbc0ef80c06b72` | `9d1b7370d31d341120c08ce3759fac52bf883b900584c41d52f843750c5223d3` | 165 | `.plan/plan-1569-breakout-after` |

## 结果与断言

`capture-report.json` 中每次截图均记录并通过逐项断言（无 `console.error` /
`pageerror`）：

- Before 桌面与手机（各 16 条断言）：待开始界面 `data-status="ready"`、遮罩可见、
  状态 `待开始`；唯一主按钮文案「开始游戏」且没有 `data-testid`，不存在
  `data-testid="run-resume"` 与 `data-testid="run-discard"`，`data-run-save` 不存在；
  重载前后均没有 `playground:v1:breakout.run`；无横向滚动
  （`scrollWidth === clientWidth`）。
- After 桌面与手机（各 30 条断言）：`data-status="ready"`、遮罩可见、状态 `待开始`；
  主按钮保留 `[data-testid="overlay-actions"]` 与 `[data-action="primary"]` 结构，
  文案「继续上一局」且带 `data-testid="run-resume"`；相邻按钮文案「重新开始」、
  `data-testid="run-discard"`、`data-action="run-discard"`，可见且未禁用（可点击）；
  `data-run-save="resume"`；`run-resume` 紧邻 `run-discard` 之前；两个按钮均可见、
  在视口内、无重叠且高度 ≥44px；无横向滚动；重载后 `playground:v1:breakout.run`
  仍为同一普通模式未完成局（见上）。
- 真实渲染几何（`320×640` 手机，来自 report 的 `probe.buttons` 与 `probe.pairs`）：
  主按钮 `run-resume` 为 `226.39×45.55px`（`x=46.8..273.19`，
  `y=490.61..536.16`），`run-discard` 为 `226.39×45.55px`（`x=46.8..273.19`，
  `y=546.16..591.7`）；两者纵向排列、不重叠，重叠面积 `0`，高度 ≥44px；
  `scrollWidth=320` 等于 `clientWidth=320`，无横向滚动。
- 真实渲染几何（`1440×1000` 桌面）：两个按钮均为 `274×45.55px`（`x=424..698`，
  `run-resume` 的 `y=533.2..578.75`，`run-discard` 的 `y=588.75..634.3`），
  重叠面积 `0`，无横向滚动（`scrollWidth=1440` 等于 `clientWidth=1440`）。
- Before 断言集合：`no-console-or-page-errors`、`viewport-matches`、
  `png-matches-viewport`、`ready-status`、`ready-overlay-visible`、
  `ready-status-label`、`dark-reduced-motion`、`locale-timezone`、
  `no-horizontal-scroll`、`overlay-actions-structure`、`before-primary-label`、
  `no-resume-entry`、`no-discard-visible`、`no-run-save-state`、`no-run-save`、
  `no-saved-round-before-reload`。
- After 断言集合：同上基础项加 `run-save-state`、`resume-entry-present`、
  `resume-primary-label`、`discard-present`、`resume-before-discard`、`resume-label`、
  `discard-label`、`resume-action`、`discard-action`、`exists-run-resume`、
  `touch-run-resume`、`visible-run-resume`、`in-viewport-run-resume`、
  `exists-run-discard`、`touch-run-discard`、`visible-run-discard`、
  `in-viewport-run-discard`、`no-overlap-run-resume-run-discard`、`run-save-written`、
  `saved-round-survives-reload`。

## 复现

先在宿主展开两棵固定归档树，再经固定容器入口采集（脚本只校验固定归档树，不读取当前
工作树产品源码，只写本目录四张 PNG 与 `capture-report.json`）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1569-breakout-before
git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1569-breakout-before
mkdir -p .plan/plan-1569-breakout-after
git archive d96bed0a6860c2c581b462905cdbc0ef80c06b72 | tar -x -C .plan/plan-1569-breakout-after
npm run screenshots:container -- evidence/plan-1569/breakout/capture.mjs
```

[`tests/unit/evidence-plan-1569-breakout.test.ts`](../../../tests/unit/evidence-plan-1569-breakout.test.ts)
守卫四张 PNG 的存在、尺寸与 sha256、report 与 README 的一致性、`capture.mjs` 的截图目标
声明、固定容器复现命令、`prepareTree` 的固定产品树 digest 断言与完整的 After 续玩/重开
入口检查表达式，以及 README 链接只固定到 commit SHA 或 `main`。本目录随任务一起提交；
不改产品源码、e2e、路由、存储格式或生成计数。

## PR 证据链接（供收口使用）

以下链接固定到包含本目录证据的提交 `4d48e1ea015cadbfc0678f9faeeeedf436313520`（不可变
revision；合并后可直接用于 PR 描述；合并后也可改用 `main`）：

- Before：
  [桌面 1440×1000](https://github.com/yeahdongcn-mk2/playground/blob/4d48e1ea015cadbfc0678f9faeeeedf436313520/evidence/plan-1569/breakout/before-breakout-resume-1440x1000.png) /
  [手机 320×640](https://github.com/yeahdongcn-mk2/playground/blob/4d48e1ea015cadbfc0678f9faeeeedf436313520/evidence/plan-1569/breakout/before-breakout-resume-320x640.png)
- After：
  [桌面 1440×1000](https://github.com/yeahdongcn-mk2/playground/blob/4d48e1ea015cadbfc0678f9faeeeedf436313520/evidence/plan-1569/breakout/after-breakout-resume-1440x1000.png) /
  [手机 320×640](https://github.com/yeahdongcn-mk2/playground/blob/4d48e1ea015cadbfc0678f9faeeeedf436313520/evidence/plan-1569/breakout/after-breakout-resume-320x640.png)
- 报告：
  [`capture-report.json`](https://github.com/yeahdongcn-mk2/playground/blob/4d48e1ea015cadbfc0678f9faeeeedf436313520/evidence/plan-1569/breakout/capture-report.json) ·
  说明：
  [`README.md`](https://github.com/yeahdongcn-mk2/playground/blob/4d48e1ea015cadbfc0678f9faeeeedf436313520/evidence/plan-1569/breakout/README.md)

2048 的 Before / After 证据见
[`evidence/plan-1569/2048/README.md`](../2048/README.md)（同样固定到 `main` 或 commit SHA）。
