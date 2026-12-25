# #903 t1：`#/records`「导出存档」按钮 Before / After

本目录是「战绩册接入导出存档按钮」这一子任务的视觉证据。Before 是导出模块已合入、
但战绩册还没有接线的构建 `da8ceedb`；After 是产品代码
`b805f57e130a2b80e31f837c6147058b728a3db1`（PR #912 的 squash 合并提交，
`origin/main` 可达；产品树与历史 PR 分支提交 `5e1221fca82763fb351b15874ffbf3294bd04a79`
逐字节一致）。两版都从各自固定提交的 `git archive` 树构建，使用同一条 URL、同一组
Playwright 上下文、同一视口、主题、预置战绩与等待条件，只是产品构建不同。

本目录的 4 张 PNG 都是固定 Playwright 容器内真实 Chromium headless 的视口截图，
不是 mockup，也不是手工拼接或替换过的替代图。PNG、采集脚本、产品树清单与来源
说明都留在 `evidence/plan-903/`。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `da8ceedb74fde6efcf0b6468401b1b383ce2553b`（#909 合入导出模块后的提交；战绩册操作区没有导出按钮） | `b805f57e130a2b80e31f837c6147058b728a3db1`（视觉 After；PR #912 的 main 可达 squash 合并提交，产品树与历史 `5e1221fc` 一致） |
| 构建来源 | `.plan/plan-903-before`，由 `git archive da8ceedb` 展开的固定产品树 | `.plan/plan-903-after`，由 `git archive b805f57e` 展开的固定产品树 |
| 产品树 digest | `ed69c009061a6b478543b1db1f36acd7f99bea3f69e15967edf153ed4e46438c`（`before-product-tree.json`，130 个文件） | `d493c45a06291312ececbdcced489303fed85d02a61f5865285cb605d398d47b`（`after-product-tree.json`，131 个文件） |
| 页面场景 | `/#/records` | 同左 |
| 预置数据 | `localStorage` 键 `playground:v1:report.history` 中 2 条真实战绩（snake / tetris） | 同左 |
| 视口 | 1440×1000、320×640（DPR 1） | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN` | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览 | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-903/capture-records-export.mjs` | 同左 |

## 产品树 provenance（Issue #972）

两版都不再构建当前 checkout，而是构建固定提交的归档树：Before 用
`.plan/plan-903-before`（`git archive da8ceedb`），After 用
`.plan/plan-903-after`（`git archive b805f57e`）。`evidence/plan-903/provenance.mjs`
重导出共享的 `scripts/lib/product-tree-provenance.mjs`，并固定两个产品 commit、
各自的产品树 digest 与逐文件清单：

- `before-product-tree.json`：`da8ceedb` 的产品树清单，聚合 digest
  `ed69c009061a6b478543b1db1f36acd7f99bea3f69e15967edf153ed4e46438c`，130 个文件。
- `after-product-tree.json`：`b805f57e` 的产品树清单，聚合 digest
  `d493c45a06291312ececbdcced489303fed85d02a61f5865285cb605d398d47b`，131 个文件。
- `b805f57e` 是 PR #912 的 squash 合并提交，已在 `origin/main` 历史中；历史 PR
  分支提交 `5e1221fca82763fb351b15874ffbf3294bd04a79` 与其产品树逐字节一致，但
  squash 后不再是 `origin/main` 的祖先，只作为 provenance 说明保留，不再用于
  `git archive` / `--after-commit` 复采。

共享 `PRODUCT_TREE_ROOTS` 还包含这些固定归档中存在的受控 `scripts/` 构建输入
（`scripts/generate-pwa.mjs`、`scripts/lib/pwa-build.mjs`、`scripts/pwa/`；两棵归档
早于 `scripts/lib/pages-deploy.mjs`，缺失的构建脚本根跳过），其它 `scripts/`
截图 / CI / 工具脚本不计入。

采集脚本在**任何 `vite build` 之前**对两棵树执行 `assertProductTrees`：任一归档
漂移（包括根级 `.env*` 构建输入）都会拒绝采集，并按 `added` / `removed` /
`modified` 列出差异文件与恢复命令。显式传入的 `--after-commit` 也必须等于固定的
After commit，否则在准备/构建树之前就失败；脚本不再读取 `git rev-parse HEAD` 或
`.plan/plan-903-after-commit`，避免「构建一棵树、报告写另一个 commit」。

`capture-report.json` 用两个字段区分事实：

- `provenance`：证据对应的 Before / After 产品 commit、两棵树的产品树 digest 与
  文件数，以及参与指纹的 `productTreeRoots`。
- `afterBuildTree`：本次实际构建的 After 树（`root`、`productTreeSha256`、
  `fileCount`），必须与 `provenance.after` 的 digest 一致。

报告里的 `captureCommand` 记录容器的基础入口；复现时按「复现」追加
`--after-commit b805f57e130a2b80e31f837c6147058b728a3db1`。顶层
`baselineCommit` / `afterCommit` 保留为证据所描述的产品 commit，与原报告字段
兼容。需要单独复核某棵树时：

```sh
node evidence/plan-903/provenance.mjs .plan/plan-903-before --lane before
node evidence/plan-903/provenance.mjs .plan/plan-903-after --lane after
```

命令打印实际的 `{ root, productTreeSha256, fileCount, files }`；与固定清单不一致时
以非零码退出并列出差异。加 `--manifest` 可去掉 `root`，逐字节复现提交的清单。

等待条件对 4 张图完全一致：`page.goto(..., { waitUntil: 'networkidle' })`、
`document.fonts.ready`、页面唯一 `h1` 可见，再等 300 ms 让绘制稳定。

## 预置的 2 条真实战绩

脚本在页面启动前写入与 `src/share/report-history.ts` 相同的版本化结构，卡片字段
与游戏保存的真实战报卡一致（新在前）：

| 顺序 | 游戏 | 结果 | 主数字 | 附加数字 | 时间 |
| --- | --- | --- | --- | --- | --- |
| 1（最新） | 贪食蛇 | 胜利 | 42 | 12.5、3 | 2026-12-05 21:30 |
| 2 | 俄罗斯方块 | 结束 | 1280 | 8 | 2026-12-04 19:05 |

Before 也写入同一份数据，因此记录页 Before 与 After 的差异只来自构建：Before 的
操作区只有「清空战绩」「返回大厅」；After 在同一操作区多出「导出存档」。

## 截图

| 文件 | 版本 | CSS 视口 / PNG 尺寸 | DPR | 导出按钮数量 | 按钮盒（x, y, 宽×高） | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| `before-records-1440x1000.png` | Before | 1440×1000 / 1440×1000 | 1 | 0 | — | `e24c3535c7665896101f55764ee3c5e6379977ebd26dae21cc7b24ce47de8497` |
| `after-records-1440x1000.png` | After | 1440×1000 / 1440×1000 | 1 | 1 | 340, 523.23, 96.88×45.55 | `b31c001f5aca7adb9ebd588337e8d0d3f5a98be6896df5bf7c0294c4082c1ccf` |
| `before-records-320x640.png` | Before | 320×640 / 320×640 | 1 | 0 | — | `8c234ef7d8067974cd2dc4573578e1ec659ad797c9dd70bcf3b533c32f05a248` |
| `after-records-320x640.png` | After | 320×640 / 320×640 | 1 | 1 | 12, 508.59, 296×45.55 | `df29c1d47943169158521a25a4ba934de76e4a4bccc6238f002ef48696138725` |

桌面 1440×1000：

![Before 记录页 1440x1000](before-records-1440x1000.png)

![After 记录页 1440x1000](after-records-1440x1000.png)

窄屏 320×640：

![Before 记录页 320x640](before-records-320x640.png)

![After 记录页 320x640](after-records-320x640.png)

## 采集断言

采集脚本把每张 PNG 先写到 `<最终名>.tmp`，只有全部 4 张图的断言都通过后才一次性
rename 为最终名；任何断言失败都会删除临时文件，不会覆盖仓库里已有的证据。断言：

- Before / After 共同：唯一 `h1` 为「战绩册」，`document.title` 为
  `战绩册 · Playground Arcade`；2 条预置战绩按顺序渲染，每条都是 `#/report/...`
  深链且文本含游戏名、结果、主数字与时间；清空按钮存在、空态不存在；无
  `pageerror`、reduced-motion 生效、`scrollY === 0`、
  `scrollWidth === clientWidth`、PNG IHDR 尺寸等于 CSS 视口。
- Before `#/records`：`[data-testid="save-export"]` 数量为 0，页面文本不出现
  「导出存档」。
- After `#/records`：恰好一个 `<button>`「导出存档」，未 `disabled`，没有
  `aria-describedby`；按钮计算高度 45.55px（≥44px），在 1440×1000 与 320×640
  首屏内完整可见且不横向溢出；`role="status"` 与 `role="alert"` 两个 live region
  各一个；预置的 `playground:v1:` 键仍在。

## 复现

两棵产品树都用 `git archive` 展开，不要在同一棵树里切分支；依赖复用共享缓存：

```sh
mkdir -p .plan/plan-903-before .plan/plan-903-after
git archive da8ceedb | tar -x -C .plan/plan-903-before
git archive b805f57e | tar -x -C .plan/plan-903-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-903/capture-records-export.mjs \
  --after-commit b805f57e130a2b80e31f837c6147058b728a3db1
```

After 归档必须先展开：容器内 `.git` 指向挂载外，脚本无法在容器里执行
`git archive`，缺失归档时会报出上面两条展开命令。宿主有 git 时脚本会尝试自动
展开缺失的归档，但容器复现仍应以显式 `git archive` 为准。

采集脚本在容器内分别构建 Before 与 After 归档树的 `dist/`，用 `vite preview`
先后托管 4209（Before）与 4208（After），再抓取 2 个视口。脚本把每张图的尺寸、
sha256、按钮数量与按钮盒以 JSON 打印到 stdout；`capture-report.json` 记录产品
commit、两棵产品树 digest、实际构建的 After 树、镜像 digest、预置战绩和每张图的
完整状态断言。采集时 `PREVIEW_PORT` 可覆盖 After 端口（Before 自动用 +1）。
`--after-commit` 可省略（默认使用固定的 `b805f57e`），传入时必须是同一个固定
commit。

## 实测重采记录（2026-12-10）

在固定 Playwright 容器（镜像 digest
`sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，
Chromium `156.0.8078.80`）内按上面的复现步骤重采：分别构建
`.plan/plan-903-before`（`da8ceedb`）与 `.plan/plan-903-after`（当时固定的历史
PR 分支提交 `5e1221fc`，其产品树与现在固定的 `b805f57e` 逐字节一致），再抓取
2 个视口。4 张 PNG 的 IHDR 尺寸（1440×1000 / 320×640）和 sha256 与提交值
逐字节一致，断言全部通过，`capture-report.json` 重新生成。报告中的
`provenance.before.productTreeSha256` 与 `provenance.after.productTreeSha256`
分别是 `ed69c009…4e46438c` 与 `d493c45a…d398d47b`，`afterBuildTree` 的 digest 与
After 固定清单一致，`afterBuildTree.root` 为 `.plan/plan-903-after`。
