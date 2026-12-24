# 扫雷续玩提示 Before / After 真实视觉证据（Issue #1570 t1）

本目录是 Issue #1570 t1「重落并修复扫雷续玩」新增的续玩提示界面
（`showResumePrompt`、继续 / 重新开始按钮）的真实浏览器 Before / After 证据。
所有 PNG 都由固定 Playwright 容器中的真实 Chromium headless 对两棵固定产品树
构建后的页面拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71`（`2cbf6dae`，
  本任务起点 main 基线）。该提交尚未接入续玩存档：同一普通 debug 局翻开安全格、
  等待计时后刷新，页面回到普通待开始棋盘，没有续玩提示，
  `localStorage` 中不存在 `playground:v1:minesweeper.run`。
- **After 产品提交**：main 可达基线
  `cb25300881df7e468f3745a9c59cb4a58e0f2ed3`（`cb253008`）+ 仓库内补丁
  [`after-product.patch`](./after-product.patch)（sha256
  `9b3c3f4f065cad8e97d9d416a7821977635a0de69ab379c313e19c2b90665f64`）。补丁
  重建历史 PR 分支提交 `7574ebdbb905ab6147eb35c4d2641fb50612bb0f`（`7574ebdb`，
  本任务的产品与测试改动 commit）的同一产品树。开局后立即写入
  `playground:v1:minesweeper.run`，刷新后待开始棋盘上出现续玩提示「继续上一局？」
  与「继续上一局」/「重新开始」两个 ≥44px 触控按钮。历史分支提交仅作 provenance
  说明，不出现在复现命令中。
- **证据提交 revision**：`723e3c6cbded1390d6470d550cd834857941de40`（`723e3c6c`，
  main 可达的扫雷续玩采集提交，包含本目录证据文件）；PR 描述中的 Before / After
  链接固定到本目录所在提交的完整 commit SHA 或 `main`。源码固定 revision：
  [Before `view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/minesweeper/view.ts) ·
  [After `view.ts`（main 合并提交）](https://github.com/yeahdongcn-mk2/playground/blob/c8cb7e0f5f79a7a8a06cfdc79e9052a516b9f910/src/games/minesweeper/view.ts)

## 同一场景与采集环境

两阶段使用同一固定容器镜像、同一真实 Chromium `156.0.8078.80`、同一场景、主题、
语言与时区：

- 视口：桌面 `1440×1000`、手机 `320×640`，`deviceScaleFactor: 1`，桌面上下文。
- 主题与环境：`colorScheme: dark`（深色）、`reducedMotion: reduce`、`locale: zh-CN`、
  `timezone: UTC`；截图为视口截图（`fullPage: false`）。
- 场景：打开
  `#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8`，
  等待真实 `ready`；点击安全格 `(7, 4)` 进入 `playing` 并让时钟走过 1 秒；随后
  `page.reload()` 重载，等待真实 `ready` 态稳定后截图，**不点击**任一续玩按钮。
- 存档状态：Before 没有 `minesweeper.run`；After 重载后
  `playground:v1:minesweeper.run` 仍保留普通模式（`mode: "normal"`）的未完成局，
  棋盘配置为 `9×9 · 10 雷`、状态 `playing`、已用时约 1 秒、已翻开 36 格且
  `(7, 4)` 已翻开。截图前不会触发续玩，因此画面是开始前入口本身。
- 两棵树分别由固定归档展开后 `vite build` + PWA 生成，再由 `vite preview` 提供；
  不使用 mock 页面或静态 HTML。固定归档树与产品树 digest 记录在
  [`capture-report.json`](./capture-report.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 |
| --- | --- | --- | --- |
| Before | `2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71` | `1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480` | 161 |
| After | `cb25300881df7e468f3745a9c59cb4a58e0f2ed3` + `after-product.patch` | `a42034573c17738e240c450b1261a6916ee751e89cb705e5bb55ba3ac16b1bf1` | 163 |

## 结果与断言

`capture-report.json` 中每次截图均已断言通过（无 `console.error` / `pageerror`）：

- Before 桌面与手机：待开始棋盘（`data-status="ready"`、计时 `0:00`、状态
  `待开始`、棋盘摘要 `9 × 9 · 10 雷`），没有续玩提示，也没有
  `data-testid="run-resume"` / `data-testid="run-discard"`；
  `playground:v1:minesweeper.run` 不存在；无横向滚动。
- After 桌面与手机：待开始棋盘上出现
  `data-testid="run-resume-prompt"`，标题「继续上一局？」、正文
  「上一局 9 × 9 · 10 雷，已用时 0:01。」；存在「继续上一局」
  `data-testid="run-resume"` 与「重新开始」`data-testid="run-discard"`；画面底层
  仍为 `data-status="ready"`、计时 `0:00`、状态 `待开始`，未点选前不开始。
- 真实渲染几何（`320×640` 手机）：两个按钮均为 `252×45.55px`
  （`x=34..286`，在视口内），纵向位于 `y=365.42..410.97` 与
  `y=420.97..466.52`，重叠面积 `0`，高度 ≥44px，无横向滚动；
  桌面 `1440×1000` 为 `254×45.55px`，同样无重叠、无横向滚动。
- 存档：After 重载后 `minesweeper.run` 存在且为普通模式未完成局（见上）；Before
  基线尚无续玩存档实现，因此没有 `minesweeper.run` —— 这正是两组截图要展示的
  产品差异。

## 复现

先在宿主展开两棵固定归档树，再经固定容器入口采集（脚本只校验固定归档树，不读取
当前工作树产品源码）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1570-t1-before
git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1570-t1-before
mkdir -p .plan/plan-1570-t1-after
git archive cb25300881df7e468f3745a9c59cb4a58e0f2ed3 | tar -x -C .plan/plan-1570-t1-after
git apply --unidiff-zero --directory=.plan/plan-1570-t1-after evidence/plan-1570/t1-minesweeper/after-product.patch
npm run screenshots:container -- evidence/plan-1570/t1-minesweeper/capture.mjs
```

本目录随任务一起提交；不改产品源码、e2e 或生成计数。
