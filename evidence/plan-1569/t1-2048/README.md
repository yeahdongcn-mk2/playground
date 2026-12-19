# 2048 续玩入口 Before / After 真实视觉证据（Issue #1569 t1）

本目录是 Issue #1569 t1「2048 续玩：引擎快照/恢复、run-save 接入与开始前续玩
入口」新增的开始前续玩入口（`data-testid="run-resume"` 与
`data-testid="run-discard"`）的真实浏览器 Before / After 证据。所有 PNG 都由
固定 Playwright 容器中的真实 Chromium headless 对两棵固定产品树构建后的页面
拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71`（`2cbf6dae`，
  本任务起点 main 基线）。该提交尚未接入续玩存档：同一普通 debug 局完成一次
  有效移动后刷新，页面回到普通待开始棋盘，主按钮仍是「开始游戏」，
  `localStorage` 中不存在 `playground:v1:2048.run`。
- **After 产品源码 commit（本任务 2048 改动）**：
  `90a5aa616285127dde0f0b454deef9d1685fcd50`（`90a5aa61`，仅包含
  `src/games/2048/` 的引擎快照、视图读写与单测实现）。第一次有效移动后立即
  写入 `playground:v1:2048.run`，刷新后待开始遮罩的主按钮变为「继续上一局」，
  旁边出现可点的「重新开始」，两者均带对应 `data-testid`。
- **证据提交 revision**：本目录作为任务分支
  `agent/plan-1569-implement-0-a224ba63a929` 上的独立证据提交，与产品源码提交
  分离；下游创建 PR 时，描述中的 Before / After 证据链接固定到本目录所在提交的
  完整 commit SHA 或 `main`。源码固定 revision：
  [Before `view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/2048/view.ts) ·
  [After `view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/90a5aa616285127dde0f0b454deef9d1685fcd50/src/games/2048/view.ts)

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
  仍保留普通模式（`mode: "normal"`，普通模式不含 `daily` 字段；
  `capture-report.json` 探针把缺省值归一化成 `null` 输出）的未完成局：难度 `normal`、
  `seed: 135`、引擎状态 `playing`、分数 60、最大方块 32、`rngState` 进度与
  合并后的棋盘均随快照保存。截图前不会触发续玩，因此画面是开始前入口本身。
- 两棵树分别由固定归档展开后 `vite build` + PWA 生成，再由 `vite preview` 提供；
  不使用 mock 页面或静态 HTML。固定归档树与产品树 digest 记录在
  [`capture-report.json`](./capture-report.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 |
| --- | --- | --- | --- |
| Before | `2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71` | `1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480` | 161 |
| After | `90a5aa616285127dde0f0b454deef9d1685fcd50` | `ea3ce780e1a33ce27a6d40ddc16983b0143b5ad40d59e33602e31db20dbc78d9` | 165 |

## 结果与断言

`capture-report.json` 中每次截图均已断言通过（无 `console.error` / `pageerror`）：

- Before 桌面与手机：待开始遮罩（`data-status="ready"`、状态 `准备开始`、标题
  「合并出 2048」），主按钮文案「开始游戏」且没有 `data-testid`，不存在
  `data-testid="run-resume"` / `data-testid="run-discard"`，
  `playground:v1:2048.run` 不存在；无横向滚动。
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
  （`x=424..557` 与 `x=565..698`，`y=478.47..524.02`），无重叠、无横向滚动；
  Before 桌面与手机的主按钮分别为 `274×45.55px` 与 `228×45.55px`。
- 存档：After 重载后 `2048.run` 存在且为普通模式未完成局（见上，棋盘
  `[[4,8,null,2],[16,32,null,null],[null,null,null,null],[null,null,null,null]]`）；
  Before 基线尚无续玩存档实现，因此没有 `2048.run` —— 这正是两组截图要展示的
  产品差异。

## 复现

先在宿主展开两棵固定归档树，再经固定容器入口采集（脚本只校验固定归档树，不读取
当前工作树产品源码）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1569-t1-before
git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1569-t1-before
mkdir -p .plan/plan-1569-t1-after
git archive 90a5aa616285127dde0f0b454deef9d1685fcd50 | tar -x -C .plan/plan-1569-t1-after
npm run screenshots:container -- evidence/plan-1569/t1-2048/capture.mjs
```

本目录只新增证据文件；不改产品源码、e2e、文档或生成计数，文档/预算/score 同步与
既有 e2e 收口由依赖本任务的 t3 负责。
