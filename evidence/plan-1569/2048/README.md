# 2048 续玩入口 Before / After 真实视觉证据（Issue #1569 t1）

本目录是 Issue #1569 t1「2048 续玩：视图接入 run-save、开始前续玩入口与既有 e2e
适配」新增的开始前续玩入口（`data-testid="run-resume"` 与
`data-testid="run-discard"`）的真实浏览器 Before / After 证据。所有 PNG 都由
固定 Playwright 容器中的真实 Chromium headless 对两棵固定产品树构建后的页面
拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71`（`2cbf6dae`，
  本程起点 main 基线）。该提交尚未接入续玩存档：同一普通 debug 局完成一次
  有效移动（得分 60）后刷新，页面回到普通待开始棋盘，主按钮仍是「开始游戏」，
  `localStorage` 中不存在 `playground:v1:2048.run`。
- **After 产品提交**：main 可达基线
  `88bf6bb4688bd6faa6d2c4e66d03d3b754badbbb`（`88bf6bb4`）+ 仓库内补丁
  [`after-product.patch`](./after-product.patch)（sha256
  `140ec6b9594684aaf52d577a50b2d0157261c38d8068694e8e507c984e7d54b4`）。补丁
  重建历史 PR 分支提交 `d03091ecd7bed1904b2bae01a97e9ceb5c3e0dd2`（`d03091ec`，
  包含 `src/games/2048/` 视图与单测、既有 e2e 适配、README / framework 预算与
  score 基线同步）的同一产品树。第一次有效移动后立即写入
  `playground:v1:2048.run`，刷新后待开始遮罩的主按钮变为「继续上一局」，旁边
  出现可点的「重新开始」，两者均带对应 `data-testid`。历史分支提交仅作
  provenance 说明，不出现在复现命令中。
- **证据提交 revision**：`9a5ff4ac7ad949a472f335c4bd93883cb1b600a7`（`9a5ff4ac`，
  main 可达的 2048 续玩合并提交，包含本目录证据文件）；下游创建 PR 时，描述中的
  Before / After 证据链接固定到本目录所在提交的完整 commit SHA 或 `main`。源码
  固定 revision：
  [Before `view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/2048/view.ts) ·
  [After `view.ts`（main 合并提交）](https://github.com/yeahdongcn-mk2/playground/blob/9a5ff4ac7ad949a472f335c4bd93883cb1b600a7/src/games/2048/view.ts)

## 同一场景与采集环境

两阶段使用同一固定容器镜像、同一真实 Chromium `156.0.8078.80`、同一场景、主题、
语言与时区：

- 视口：桌面 `1440×1000`、手机 `320×640`，`deviceScaleFactor: 1`，桌面上下文。
- 主题与环境：`colorScheme: dark`（深色）、`reducedMotion: reduce`、`locale: zh-CN`、
  `timezone: UTC`；截图为视口截图（`fullPage: false`）。
- 场景：打开
  `#/games/2048?debug=1&board=2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.&seed=135`，
  等待真实 `ready`；按一次 `ArrowLeft` 合并得分 60 并进入 `playing`；随后
  `page.reload()` 重载，等待真实 `ready` 态与 `[data-testid="2048-board"] canvas`
  稳定后截图，**不点击**任一续玩按钮。
- 存档状态：Before 没有 `2048.run`；After 重载后 `playground:v1:2048.run`
  仍保留普通模式（`mode: "normal"`、`daily: null`）的未完成局：难度 `normal`、
  `seed: 135`、引擎状态 `playing`、分数 60、`rngState: 3663131761`、合并后的棋盘
  `[[4,8,null,2],[16,32,null,null],[null,null,null,null],[null,null,null,null]]`。
  截图前不会触发续玩，因此截图拍的是开始前入口本身；此时遮罩下仍显示新开局的
  初始棋盘（`max-tile: 16`、本局得分 `0`、最高分 `60`），点击「继续上一局」才会
  恢复上述存档进度。
- 两棵树分别由固定归档展开后 `vite build` + PWA 生成，再由 `vite preview` 提供；
  不使用 mock 页面或静态 HTML。固定归档树与产品树 digest 记录在
  [`capture-report.json`](./capture-report.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 |
| --- | --- | --- | --- |
| Before | `2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71` | `1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480` | 161 |
| After | `88bf6bb4688bd6faa6d2c4e66d03d3b754badbbb` + `after-product.patch` | `656a28e939e526f9396d828af962b876b6b7cb97e7feab6c4e390d15cbda199f` | 165 |

## 截图文件

| 文件 | 视口 | 字节数 | sha256 |
| --- | --- | --- | --- |
| `before-2048-resume-1440x1000.png` | `1440×1000` | 377444 | `4d76719b2617ea36756c6dd4691c61f3288837221fae9473bb1e9dce377a03ec` |
| `before-2048-resume-320x640.png` | `320×640` | 135332 | `e208524b366b685c0dabd5b93bc97bcd251fe80296a000ae3c8f6fe488c92878` |
| `after-2048-resume-1440x1000.png` | `1440×1000` | 378787 | `6301ec243acb365222d19004038485befd0eb87c4b362d6846b537cfb574712d` |
| `after-2048-resume-320x640.png` | `320×640` | 135591 | `39c4e8bea28d13110599fdc9107c52c2728978f73b3a12ba8a942d3fdf956c3f` |

## 结果与断言

`capture-report.json` 中每次截图均记录并断言通过（无 `console.error` /
`pageerror`）：

- Before 桌面与手机：待开始遮罩（`data-status="ready"`、状态 `准备开始`、标题
  「合并出 2048」），主按钮文案「开始游戏」且没有 `data-testid`，不存在
  `data-testid="run-resume"` / `data-testid="run-discard"`，
  `playground:v1:2048.run` 不存在；无横向滚动。Before 桌面与手机的主按钮分别为
  `274×45.55px` 与 `228×45.55px`。
- After 桌面与手机：待开始遮罩仍在（`data-status="ready"`、`data-run-save="resume"`、
  状态 `准备开始`、标题「合并出 2048」），主按钮保留
  `[data-testid="overlay-actions"]` / `[data-action="primary"]` 结构，文案
  「继续上一局」并带 `data-testid="run-resume"`；旁边存在可点击的
  「重新开始」`data-testid="run-discard"`。两个按钮均可见、未禁用，
  `min-height: 44px`。
- 真实渲染几何（`320×640` 手机）：主按钮 `110×44px`（`x=46..156`），
  「重新开始」`110×44px`（`x=164..274`），两者纵向都位于
  `y=446.38..490.38`，在视口内且都在待开始遮罩中；重叠面积 `0`，高度 ≥44px，
  `scrollWidth=320` 等于 `clientWidth=320`，无横向滚动。
- 真实渲染几何（`1440×1000` 桌面）：两个按钮均为 `133×45.55px`
  （`x=424..557` 与 `x=565..698`，`y=478.47..524.02`），无重叠、无横向滚动。
- 存档：After 重载后 `2048.run` 存在且为普通模式未完成局（见上）；Before
  基线尚无续玩存档实现，因此没有 `2048.run` —— 这正是两组截图要展示的产品差异。
- 断言集合：Before 为 `no-console-or-page-errors`、`viewport-matches`、
  `png-matches-viewport`、`ready-status`、`ready-overlay-visible`、
  `ready-overlay-title`、`ready-status-label`、`ready-kicker`、
  `normal-difficulty`、`overlay-actions-structure`、`dark-reduced-motion`、
  `locale-timezone`、`no-horizontal-scroll`、`primary-start-label`、
  `primary-start-action`、`no-resume-entry`、`no-run-save-attribute`、
  `no-run-save`；After 为前 13 项加 `run-resume-present`、`run-resume-label`、
  `run-resume-keeps-primary-action`、`run-discard-present`、`run-discard-label`、
  `run-save-attribute`、`touch-run-resume`、`visible-run-resume`、
  `in-viewport-run-resume`、`touch-run-discard`、`visible-run-discard`、
  `in-viewport-run-discard`、`no-overlap-run-resume-run-discard`、
  `run-save-written`。

## 复现

先在宿主展开两棵固定归档树，再经固定容器入口采集（脚本只校验固定归档树，不读取
当前工作树产品源码）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1569-2048-before
git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1569-2048-before
mkdir -p .plan/plan-1569-2048-after
git archive 88bf6bb4688bd6faa6d2c4e66d03d3b754badbbb | tar -x -C .plan/plan-1569-2048-after
git apply --unidiff-zero --directory=.plan/plan-1569-2048-after evidence/plan-1569/2048/after-product.patch
npm run screenshots:container -- evidence/plan-1569/2048/capture.mjs
```

采集脚本只写 `evidence/plan-1569/2048/` 下的 4 张 PNG 与
`capture-report.json`，不覆盖其它证据目录。本目录随任务一起提交。

## PR 证据链接（供收口使用）

- Before：
  [`before-2048-resume-1440x1000.png`](./before-2048-resume-1440x1000.png) /
  [`before-2048-resume-320x640.png`](./before-2048-resume-320x640.png)
- After：
  [`after-2048-resume-1440x1000.png`](./after-2048-resume-1440x1000.png) /
  [`after-2048-resume-320x640.png`](./after-2048-resume-320x640.png)
- 报告：[`capture-report.json`](./capture-report.json) ·
  本说明：[`README.md`](./README.md)

描述中固定到本目录所在提交的完整 commit SHA 或 `main`。
