# 打砖块视图续玩 Before / After 真实视觉证据（Issue #1569）

本目录是打砖块视图接入续玩存档与开始前续玩/重开入口（Issue #1569 / t3）的真实浏览器
Before / After 证据。所有 PNG 都由固定 Playwright 容器中的真实 Chromium headless
对两棵固定产品树构建后的页面拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71`（`2cbf6dae`，
  本任务起点 main 基线）。该提交的视图尚未接入续玩存档：同一普通 debug 局开始发球、
  让球运行 700ms 后刷新，页面回到普通待开始界面，只有「开始游戏」按钮，
  没有续玩入口，`localStorage` 中不存在 `playground:v1:breakout.run`。
- **After 改动 commit（产品与测试提交）**：
  `f820c2491c3509ffe28c7bf3f764d93af0265f9a`（`f820c249`，基于已合并的 #1607 引擎
  快照/恢复）。开始发球后立即写入 `playground:v1:breakout.run`，每次 tick 更新；
  刷新后待开始遮罩出现主按钮「继续上一局」（保留 `[data-action="primary"]` 与
  `data-testid="run-resume"`）以及相邻的「重新开始」（`data-testid="run-discard"`），
  两者触控高度均 ≥44px。
- **证据提交 revision**：本目录随任务分支提交；源码固定 revision：
  [Before `view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/breakout/view.ts) ·
  [After `view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f820c2491c3509ffe28c7bf3f764d93af0265f9a/src/games/breakout/view.ts)

## 截图清单

| 视口 | Before（基线 `2cbf6dae`） | After（改动 `f820c249`） |
| --- | --- | --- |
| 桌面 1440×1000 | [before-breakout-resume-1440x1000.png](./before-breakout-resume-1440x1000.png) | [after-breakout-resume-1440x1000.png](./after-breakout-resume-1440x1000.png) |
| 手机 320×640 | [before-breakout-resume-320x640.png](./before-breakout-resume-320x640.png) | [after-breakout-resume-320x640.png](./after-breakout-resume-320x640.png) |

## 同一场景与采集环境

两阶段使用同一固定容器镜像、同一真实 Chromium `156.0.8078.80`、同一场景、主题、
语言与时区：

- 视口：桌面 `1440×1000`、手机 `320×640`，`deviceScaleFactor: 1`，桌面上下文。
- 主题与环境：`colorScheme: dark`（深色）、`reducedMotion: reduce`、`locale: zh-CN`、
  `timezone: UTC`；截图为视口截图（`fullPage: false`）。
- 场景：打开 `#/games/breakout?debug=1&seed=99`，等待真实 `ready`；点击主按钮
  「开始游戏」发球，等待 `data-status="running"` 并让运行中的球前进 700ms；
  随后 `page.reload()` 重载，等待真实 `ready` 态稳定后截图，**不点击**任一续玩按钮。
- 存档状态：Before 基线尚无续玩存档实现，重载前没有 `breakout.run`，重载后也没有。
  After 重载前已写入普通模式（`mode: "normal"`，无 `daily`）的未完成局，快照使用
  #1607 的 `BreakoutEngineSnapshot`：`difficulty: "normal"`、`seed: 99`、
  `engine.status: "running"`、`ball.attached: false`、球已离开挡板并带速度、砖块剩
  40 块、`rngState: 1831565912`、挡板 `paddleX=240`、`config` 为 `480×720`、
  `lives: 3`、`ballSpeed: 320`、`paddleWidth: 96`；重载后同一快照仍保留，未点选前
  引擎与画面保持待开始界面。
- 两棵树分别由固定归档展开后 `vite build` + PWA 生成，再由 `vite preview` 提供；
  不使用 mock 页面或静态 HTML。固定归档树与产品树 digest 记录在
  [`capture-report.json`](./capture-report.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 |
| --- | --- | --- | --- |
| Before | `2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71` | `1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480` | 161 |
| After | `f820c2491c3509ffe28c7bf3f764d93af0265f9a` | `8dbc102cde0b7526b751abf6fa459cdd93750c8720f4a524492e5c110f161cd4` | 165 |

## 结果与断言

`capture-report.json` 中每次截图均已断言通过（无 `console.error` / `pageerror`）：

- Before 桌面与手机（各 16 条断言）：待开始界面 `data-status="ready"`、遮罩可见、
  状态 `待开始`；唯一主按钮文案「开始游戏」，没有 `data-testid="run-resume"`，
  `run-discard` 隐藏或不存在，`data-run-save` 不存在；重载前后均没有
  `playground:v1:breakout.run`；无横向滚动（`scrollWidth === clientWidth`）。
- After 桌面与手机（各 30 条断言）：`data-status="ready"`、遮罩可见、状态 `待开始`；
  主按钮文案「继续上一局」且带 `data-testid="run-resume"`、保留
  `data-action="primary"`；相邻按钮文案「重新开始」、`data-testid="run-discard"`、
  `data-action="run-discard"`；`data-run-save="resume"`；`run-resume` 紧邻
  `run-discard` 之前，两者均可见、可用、无重叠；重载后
  `playground:v1:breakout.run` 仍为同一普通模式未完成局（`version: 1`、
  `gameId: "breakout"`、`mode: "normal"`、无 `daily`、`state.version: 1`、
  `difficulty: "normal"`、`seed: 99`、`engine.status: "running"`，
  `config` 为 `480×720`、`lives: 3`、`ballSpeed: 320`、`paddleWidth: 96`、
  `ballSpeedGain: 40`、`maxBallSpeed: 680`、`paddleX: 240`）。
- 真实渲染几何（`320×640` 手机）：两个按钮均为 `226.39×45.55px`
  （`x=46.8..273.19`，在视口内），纵向位于 `y=490.61..536.16` 与
  `y=546.16..591.7`，重叠面积 `0`，高度 ≥44px，无横向滚动。
  桌面 `1440×1000` 为 `274×45.55px`（`x=424..698`），同样无重叠、无横向滚动。
- 布局与状态机由 `src/games/breakout/view.test.ts` 的 8 个续玩用例覆盖：
  保存→tick/暂停/隐藏/pagehide 刷新→重载续玩恢复精确快照；ready 漏球恢复并继续
  发球/结算；重新开始只删自己的键并新开一局；坏快照自愈不碰其它键；每日日期、
  模式不匹配不续玩且不删除；挑战模式全程不读写续玩键；结算（失败/过关）/重开/
  换档清理；最终 head 的 CSS 44px 触控与布局契约。既有断言与
  `tests/unit/capture-breakout-determinism.test.ts` 的静态守卫保持通过。

## 复现

先在宿主展开两棵固定归档树，再经固定容器入口采集（脚本只校验固定归档树，不读取
当前工作树产品源码）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1569-breakout-before
git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1569-breakout-before
mkdir -p .plan/plan-1569-breakout-after
git archive f820c2491c3509ffe28c7bf3f764d93af0265f9a | tar -x -C .plan/plan-1569-breakout-after
npm run screenshots:container -- evidence/plan-1569/breakout/capture.mjs
```

本目录随任务一起提交；不改产品源码、e2e 或生成计数。
