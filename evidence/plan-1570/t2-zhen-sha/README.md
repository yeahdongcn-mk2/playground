# 镇煞续玩提示 Before / After 真实视觉证据（Issue #1570 t2）

本目录是 Issue #1570 t2「补镇煞续玩开局前 Before/After 真实视觉证据与守卫单测」
新增的镇煞续玩提示界面（`showResumePrompt`、继续 / 重新开始按钮）的真实浏览器
Before / After 证据。所有 PNG 都由固定 Playwright 容器中的真实 Chromium headless
对两棵固定产品树构建后的页面拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71`（`2cbf6dae`，
  Issue 指定本程起点 main 基线）。该提交尚未接入续玩存档：同一普通 debug 局推进
  到第 561 tick（已用时 4 秒、势 3 / 3、黑煞破防）后刷新，页面回到全新对局，
  没有续玩提示，`localStorage` 中不存在 `playground:v1:zhen-sha.run`。
- **After 产品树基线**：`bcd7b903f6bd6410578ae674ddbe3f7e601eca49`（`bcd7b903`，
  本任务分支起点 main HEAD）。镇煞续玩产品改动由合并提交
  `15069218f65d38f9d2b51ff8e1082633a321b5ee`（PR #1587）引入；本任务只新增证据与
  守卫单测、不改产品源码，所以本任务最终 head 与 `bcd7b903` 的产品树一致。该树
  已接入续玩存档：对局写入 `playground:v1:zhen-sha.run`，刷新后开局前出现续玩
  提示「继续上一局？」与「继续上一局」/「重新开始」两个 ≥44px 触控按钮。
- **证据提交 revision**：本目录随本任务分支提交；PR 描述中的 Before / After 链接
  固定到本目录所在提交的完整 commit SHA 或 `main`。源码固定 revision：
  [Before `zhen-sha-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/zhen-sha/zhen-sha-view.ts) ·
  [After `zhen-sha-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/bcd7b903f6bd6410578ae674ddbe3f7e601eca49/src/games/zhen-sha/zhen-sha-view.ts)

## 同一场景与采集环境

两阶段使用同一固定容器镜像、同一真实 Chromium `156.0.8078.80`、同一场景、主题、
语言与时区：

- 视口：桌面 `1440×1000`、手机 `320×640`，`deviceScaleFactor: 1`，桌面上下文。
- 主题与环境：`colorScheme: dark`（深色）、`reducedMotion: reduce`、`locale: zh-CN`、
  `timezone: UTC`；截图为视口截图（`fullPage: false`）。
- 场景：打开 `#/games/zhen-sha?debug=1`（普通局：不是 challenge / ghost / daily，
  debug 仅提供固定 tick 驱动），在第 180、360、540 tick 各一次完美格挡破防，再推进
  20 tick 到第 561 tick；随后 `page.reload()` 重载，等待开局画面稳定后截图，
  **不点选**任一续玩按钮。两阶段执行同一脚本、步骤与状态推进。
- 存档状态：Before 没有 `zhen-sha.run`；After 重载后
  `playground:v1:zhen-sha.run` 保留普通模式（`mode: "normal"`，无 `daily`）的未完成局：
  `status: "playing"`、`stepIndex: 561`（已用时 `4675ms`）、`momentum: 3`、
  `perfects: 3`、`hits: 0`、`score: 900`、首领 黑煞 第 1 阶段破防
  （`breakUntilStep: 780 > stepIndex`，`lastJudgement: "perfect"`）、
  `events` 4 条（`perfect` × 3 与第 540 tick 的 `break`）。截图前不点选，提示等待期间
  存档原文不变，底层对局仍停在第 0 tick 的初始画面。
- 两棵树分别由固定归档展开后 `vite build` + PWA 生成，再由 `vite preview` 提供；
  不使用 mock 页面或静态 HTML。固定归档树与产品树 digest 记录在
  [`capture-report.json`](./capture-report.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 |
| --- | --- | --- | --- |
| Before | `2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71` | `1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480` | 161 |
| After | `bcd7b903f6bd6410578ae674ddbe3f7e601eca49` | `acc0e52b83a85ed52c51b1d4330b5eb265ebfcdc51e9dedda5b8dc48044b5012` | 165 |

## 结果与断言

`capture-report.json` 中每次截图均已断言通过（无 `console.error` / `pageerror`）：

- Before 桌面与手机：重载前同样推进到第 561 tick（用时 4 秒、势 3 / 3、黑煞破防），
  但 `localStorage` 没有 `playground:v1:zhen-sha.run`；重载后页面是全新对局
  （`data-status="playing"`、势 0、完美 0、得分 0、黑煞守势 `up`、状态「进行中」），
  没有续玩提示，也没有 `data-testid="run-resume"` / `data-testid="run-discard"`；
  无横向滚动。
- After 桌面与手机：重载前同样推进到第 561 tick 并写入存档；重载后开局前出现
  `data-testid="run-resume-prompt"`，标题「继续上一局？」、正文
  「上一局已进行 4 秒，势 3 / 3。」；存在「继续上一局」
  `data-testid="run-resume"` 与「重新开始」`data-testid="run-discard"`；提示等待期间
  对局停在第 0 tick，未点选前不推进 tick、不改写快照。
- 真实渲染几何（`320×640` 手机）：`run-resume` 为 `107.53×44px`
  （`x=49.45..156.98`、`y=347.58..391.58`），`run-discard` 为 `107.55×44px`
  （`x=162.98..270.53`、`y=347.58..391.58`）；两个按钮完整位于视口内，
  高度 ≥44px，互不重叠（重叠面积 `0`），页面 `scrollWidth = clientWidth = 320`，
  无横向滚动。桌面 `1440×1000` 为 `106.53×44px` 与 `106.55×44px`，同样完整可见、
  无重叠、无横向滚动。
- 存档：After 重载后 `zhen-sha.run` 存在且为普通模式未完成局（见上）；Before
  基线尚无续玩存档实现，因此没有 `zhen-sha.run` —— 这正是两组截图要展示的
  产品差异。

## 复现

先在宿主展开两棵固定归档树，再经固定容器入口采集（脚本只校验固定归档树，不读取
当前工作树产品源码）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1570-t2-before
git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1570-t2-before
mkdir -p .plan/plan-1570-t2-after
git archive bcd7b903f6bd6410578ae674ddbe3f7e601eca49 | tar -x -C .plan/plan-1570-t2-after
npm run screenshots:container -- evidence/plan-1570/t2-zhen-sha/capture.mjs
```

采集脚本只写 `evidence/plan-1570/t2-zhen-sha/` 下的 4 张 PNG 与
`capture-report.json`，不覆盖其它证据目录。本目录随任务一起提交；不改产品源码、
e2e、`docs/screenshots/` 清单或生成计数文档。

## PR 证据链接（供收口使用）

- 扫雷（main 已有，本任务不改）：[evidence/plan-1570/t1-minesweeper/README.md](https://github.com/yeahdongcn-mk2/playground/blob/c8cb7e0f5f79a7a8a06cfdc79e9052a516b9f910/evidence/plan-1570/t1-minesweeper/README.md)
  （Before 基线 `2cbf6dae`，After 产品提交 `7574ebdb`；固定 commit 链接
  [Before 桌面](https://github.com/yeahdongcn-mk2/playground/blob/c8cb7e0f5f79a7a8a06cfdc79e9052a516b9f910/evidence/plan-1570/t1-minesweeper/before-minesweeper-resume-1440x1000.png)、
  [Before 手机](https://github.com/yeahdongcn-mk2/playground/blob/c8cb7e0f5f79a7a8a06cfdc79e9052a516b9f910/evidence/plan-1570/t1-minesweeper/before-minesweeper-resume-320x640.png)、
  [After 桌面](https://github.com/yeahdongcn-mk2/playground/blob/c8cb7e0f5f79a7a8a06cfdc79e9052a516b9f910/evidence/plan-1570/t1-minesweeper/after-minesweeper-resume-1440x1000.png)、
  [After 手机](https://github.com/yeahdongcn-mk2/playground/blob/c8cb7e0f5f79a7a8a06cfdc79e9052a516b9f910/evidence/plan-1570/t1-minesweeper/after-minesweeper-resume-320x640.png)）。
- 镇煞（本 PR 新增）：Before
  [`before-zhen-sha-resume-1440x1000.png`](./before-zhen-sha-resume-1440x1000.png) /
  [`before-zhen-sha-resume-320x640.png`](./before-zhen-sha-resume-320x640.png)，
  After
  [`after-zhen-sha-resume-1440x1000.png`](./after-zhen-sha-resume-1440x1000.png) /
  [`after-zhen-sha-resume-320x640.png`](./after-zhen-sha-resume-320x640.png)。
  描述中固定到本目录所在提交的完整 commit SHA 或 `main`。
