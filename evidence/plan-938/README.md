# #938 t1：`#/records` 导入确认层的焦点、读屏与路由 teardown 证据

本目录是 Issue #938 第 1 条子任务「补 evidence/plan-938 的 Before/After 与键盘焦点证据及证据契约测试」的视觉与行为证据。本任务**不修改产品代码**：`src/`、`tests/e2e/` 与文档计数都保持原样，只新增本目录、`tests/unit/evidence-plan-938.test.ts` 与 `tests/unit/evidence-plan-938-temp-files.test.ts`。

24 张 PNG 全部是固定 Playwright 容器内真实 headless Chromium 对生产 `dist` 的视口截图，不是 mockup，也不是手工拼接、替换或编辑过的替代图。两次 Before 构建与 After 构建分别由 `git archive` 展开的真实提交构建；PNG、采集脚本、三棵产品树清单与 `capture-report.json` 都留在本目录，报告记录了构建 commit、产品树 digest、镜像 digest、预置数据、每张图的 sha256 与完整状态断言。

## 两个 Before 基线

一个 Before 无法同时展示两种缺陷，因为修复它们的是两个不同提交：

| 基线 | commit | 已包含与缺少的修复 | 用于演示 |
| --- | --- | --- | --- |
| `before-route` | `d3324d11d16d1c6fe3a9baf7b1b00b9c7e6c836c`（`d3324d11`） | `d3324d11` 已含 #942 与 #948，不含 #955 | 路由离开时确认层、`document` keydown、背景 `inert` 与未 settle 的导入 Promise 是否残留 |
| `before-focus` | `da847c977a4ba390db14747b201fb7b0edc0f4f3`（`da847c97`） | `da847c97` 已含 #942，不含 #948 | 成功导入后 live region 是否跨重绘保留、焦点是否回到导入按钮 |
| `after` | `1607a6b7359be575ca92d3f74ac52138bd096bbe`（`1607a6b7`） | 被采集的产品提交，含 #942、#948 与 #955 | 两个场景的修复后状态 |

- `d3324d11` 是 #955 之前的提交，已含 #942（确认层焦点陷阱、背景 `inert`、取消后焦点回归）与 #948（成功后 live region 跨重绘、焦点回到导入按钮），但**不含** #955（路由离开时取消确认层）。
- `da847c97` 是 #948 之前的提交，已含 #942，但**不含** #948 与 #955。
- After 使用产品提交 `1607a6b7359be575ca92d3f74ac52138bd096bbe`，从 `.plan/plan-938-after`（`git archive 1607a6b7`）展开后构建。合并后的 main 已经漂移过该产品提交，所以采集脚本**不再构建当前 checkout**；不同 checkout 或未提交修改无法再冒充这个 After。证据文件不改变页面外观，所以 PNG 仍对应 `1607a6b7359be575ca92d3f74ac52138bd096bbe` 的构建。

因此「焦点陷阱 / 背景 inert / Esc 取消后焦点回归」这三项在三个构建里都成立：`focus-trap` 在两张 Before 与 After 上逐字节相同，`cancel-escape` 在 `d3324d11` 与 After 上逐字节相同、`da847c97` 因 #948 的 live region 位置不同有细微排版差异但断言一致。它们不是 Before/After 的差异，只能作为共享行为的回归证据；真正的 Before/After 差异只出现在成功导入与路由变化两组场景。

## 对比口径

| 项 | Before（`d3324d11` / `da847c97`） | After（`1607a6b7`） |
| --- | --- | --- |
| 产品来源 | 仓库中真实存在、可构建的改前提交，`git archive` 展开到 `.plan/plan-938-before-route` / `.plan/plan-938-before-focus` 后用同一 lockfile 构建 | 被采集的产品提交 `1607a6b7`，`git archive` 展开到 `.plan/plan-938-after` 后同一 `vite build` |
| 页面场景 | `/#/records` 列表态（1 条预置战绩） | 同左 |
| 视口 | 1440×1000 与 320×640（DPR 1） | 同左 |
| 主题 / 动效 / 语言 | `dark`、`reducedMotion: reduce`、`zh-CN` | 同左 |
| 预置数据 | `report.history` 1 条真实战绩（贪食蛇 / 胜利 / 42），另有 `daily.history` 与 `snake.highscore = 42` | 同左 |
| 导入文件 | `playground-arcade-save` v1，3 个键（俄罗斯方块 / 失败 / 99、`daily.history`、`snake.highscore = 128`） | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` + `vite preview`；镜像 digest `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-938/capture.mjs --after-commit 1607a6b7359be575ca92d3f74ac52138bd096bbe` | 同左 |

`capture-report.json` 的 `captureCommand` 记录容器的基础入口 `npm run screenshots:container -- evidence/plan-938/capture.mjs`；复现时可以在同一行追加 `--after-commit 1607a6b7359be575ca92d3f74ac52138bd096bbe`（见「复现」）。省略该 flag 且没有 marker 时，脚本默认写入固定 After 提交 `1607a6b7`，`baselines.after.commit` 不会漂移；显式传入时必须是同一个提交，否则 `assertRecordedAfterCommit` 会在构建前拒绝。

## 产品树 provenance（Issue #972）

三棵产品树都由 `git archive` 展开的固定提交构建，构建前先按
`evidence/plan-938/provenance.mjs` 重导出的
`scripts/lib/product-tree-provenance.mjs` 校验（`PRODUCT_TREE_ROOTS` 含受控
`scripts/` 构建输入；这些归档早于 `scripts/lib/pages-deploy.mjs`，缺失根跳过）：

| 车道 | 产品 commit | 产品树清单 | productTreeSha256 | 文件数 |
| --- | --- | --- | --- | --- |
| `before-route` | `d3324d11d16d1c6fe3a9baf7b1b00b9c7e6c836c` | `before-route-product-tree.json` | `0ae1954b216a1c09ce8010f3d8ddfd3b24fd9e77fde7ca31575fe603d5ea959c` | 133 |
| `before-focus` | `da847c977a4ba390db14747b201fb7b0edc0f4f3` | `before-focus-product-tree.json` | `87c3cb646745aca572a40d3f00f3aecf726123c784864d0750a62f2d9c2707b9` | 133 |
| `after` | `1607a6b7359be575ca92d3f74ac52138bd096bbe` | `after-product-tree.json` | `0851977909be02e2ebaeab8bb2321e90ea40d6a9bbc2da294d55e52ef0752704` | 133 |

合并后的 main 已经漂移过 After 产品提交，所以三棵树都不能用当前 checkout 代替。
`capture.mjs` 在**任何 `vite build` 之前**对三棵树执行 `assertProductTrees`：任一
归档漂移（包括根级 `.env*` 构建输入）都会拒绝采集，并按 `added` / `removed` /
`modified` 列出差异文件与恢复命令。`--after-commit`（或 flag 缺省时读取的可选
`.plan/plan-938-after-commit` marker）必须经 `assertRecordedAfterCommit` 等于固定
After 提交 `1607a6b7`；脚本不再读取 `git rev-parse HEAD`，避免「构建一棵树、报告
写另一个 commit」。

`capture-report.json` 用两个独立字段区分事实：

- `provenance`：证据对应的三棵产品树（`before-route` / `before-focus` /
  `after`）各自的 `commit`、`productTreeSha256`、`fileCount`，以及参与指纹的
  `productTreeRoots`。
- `afterBuildTree`：本次实际构建的 After 归档（`root`、`productTreeSha256`、
  `fileCount`），必须与 `provenance.after.productTreeSha256` 一致。

单独复核任一归档：

```sh
node evidence/plan-938/provenance.mjs .plan/plan-938-before-route --lane before-route
node evidence/plan-938/provenance.mjs .plan/plan-938-before-focus --lane before-focus
node evidence/plan-938/provenance.mjs .plan/plan-938-after --lane after
```

`--manifest` 会去掉 `root` 字段，输出与提交的 `*-product-tree.json` 逐字节一致；
归档漂移时命令以非 0 退出，并列出 added / removed / modified。

## 场景与断言

| 场景 | before-route | before-focus | after | 断言 |
| --- | --- | --- | --- | --- |
| `focus-trap` | 有 | 有 | 有 | 确认层打开时默认焦点在「取消」；Tab → 确认导入 → Tab → 取消 → Shift+Tab → 确认导入 → Shift+Tab → 取消，焦点始终在对话框内；`#app` 与 `noscript` 都是 `inert`；两个动作 ≥44px 且完整在视口内 |
| `cancel-escape` | 有 | 有 | 有 | Escape 关闭确认层，`playground:v1:` 三个键逐字节不变；焦点回到「导入存档」；`role="status"` 显示「已取消导入，本机数据未改变。」 |
| `import-success` | — | 有 | 有 | 确认后 3 个键整份替换，列表重绘为导入记录；`role="status"` 文本为「已导入 3 个键」 |
| `route-hash` | 有 | — | 有 | 确认层打开时把地址栏 hash 改为 `#/`（返回大厅）：After 关闭确认层并恢复背景；Before 确认层与 `inert` 残留 |
| `route-back` | 有 | — | 有 | 确认层打开时点击浏览器后退：After 关闭确认层并恢复背景；Before 确认层与 `inert` 残留 |

## After-only 断言

- After-only：成功后「已导入 3 个键」所在 live region 是否跨重绘保留，以及焦点是否回到重绘后的「导入存档」按钮（读屏 / 焦点）。`before-focus` 的 PNG 里文案同样可见，但它来自重绘时新建的节点，`activeElement` 是 `<body>`；同一视口下 After 的节点仍是导入前那一个，`activeElement` 是新的导入按钮，因此这组图能看出焦点环的差异。
- After-only：路由变化后确认层是否被销毁、背景 `inert` 是否恢复（路由 teardown）。`before-route` 的两张图仍是压在大厅上的确认层与 `inert` 的 `#app`，After 的两张图是干净的大厅。
- 非 After-only：焦点陷阱、背景 `inert`、Esc / 取消后焦点回到「导入存档」在 `d3324d11`、`da847c97` 与 After 上都成立（`focus-trap` 三阶段 sha256 相同；`cancel-escape` 的 before-route 与 After sha256 相同，before-focus 因 live region 位置不同而排版不同，但断言一致），这里只作为共享行为的回归证据，绝不冒充改前缺陷。

## 截图

### 焦点陷阱与背景 inert（三阶段一致，共享 #942 行为）

![before-route focus-trap 1440x1000](before-route-focus-trap-1440x1000.png)

![before-route focus-trap 320x640](before-route-focus-trap-320x640.png)

![after focus-trap 1440x1000](after-focus-trap-1440x1000.png)

![after focus-trap 320x640](after-focus-trap-320x640.png)

### Esc / 取消后焦点回到「导入存档」（三阶段一致，共享 #942 行为）

![before-route cancel-escape 1440x1000](before-route-cancel-escape-1440x1000.png)

![after cancel-escape 1440x1000](after-cancel-escape-1440x1000.png)

### 成功导入：Before（`da847c97`）焦点掉到 `<body>`，After 回到导入按钮

![before-focus import-success 1440x1000](before-focus-import-success-1440x1000.png)

![after import-success 1440x1000](after-import-success-1440x1000.png)

![before-focus import-success 320x640](before-focus-import-success-320x640.png)

![after import-success 320x640](after-import-success-320x640.png)

### 路由变化：Before（`d3324d11`）确认层残留，After 干净返回大厅

返回大厅（hash 改为 `#/`）：

![before-route route-hash 1440x1000](before-route-route-hash-1440x1000.png)

![after route-hash 1440x1000](after-route-hash-1440x1000.png)

浏览器后退：

![before-route route-back 320x640](before-route-route-back-320x640.png)

![after route-back 320x640](after-route-back-320x640.png)

## 采集断言

采集脚本先把每张 PNG 写成 `<最终名>.tmp`；只有全部 24 张图的断言都通过后才发布。发布会先备份旧文件、最后移动报告，任一步失败都会回滚，因此断言失败或发布失败既不会覆盖旧证据，也不会留下这次的混合文件；崩溃遗留的 `.tmp` 会在下次运行开始时清掉。临时文件跟踪、断言失败清理与发布回滚抽在 `temp-files.mjs`，启动时对上一轮遗留 `.tmp` 的清扫由 `capture.mjs` 兜底；`tests/unit/evidence-plan-938-temp-files.test.ts` 用真实文件系统覆盖断言失败清理、发布成功、部分发布回滚与 ENOENT 容错（含「已有证据字节不变」）。断言：

- 24 张共同：无 `pageerror`、`prefers-reduced-motion: reduce` 与 `prefers-color-scheme: dark` 生效、`zh-CN` locale 与 DPR 1、`scrollY === 0`、无横向滚动、PNG IHDR 尺寸等于视口。
- 战绩册场景共同：唯一 `h1` 为「战绩册」、`document.title` 为 `战绩册 · Playground Arcade`、路由 hash 为 `#/records`。
- `focus-trap`：`role="alertdialog"` 可见且包含「将用存档里的 3 个键整份覆盖本机数据。」；默认焦点 `save-import-cancel` 且命中 `:focus-visible`；Tab / Shift+Tab 轨迹为 `save-import-confirm → save-import-cancel → save-import-confirm → save-import-cancel`，轨迹终点仍命中 `:focus-visible`，且全部在对话框内；`#app` 为 `inert`，除覆盖层外每个 body 顶层节点都为 `inert`；取消 / 确认导入高度 ≥44px 且在视口内。
- `cancel-escape`：按 Esc（「取消」按钮与 Esc 走同一个 `finish('cancel')`，点击取消的同路径由 `tests/unit/save-import.test.ts` 覆盖）；确认层移除、覆盖层数为 0；`activeElement` 是 `data-testid="save-import"` 的 `BUTTON`；status 文本为「已取消导入，本机数据未改变。」，alert 为空；`playground:v1:` 的三个键与预置值逐字节相同。
- `import-success`：确认层移除；`report.history` 变为导入的俄罗斯方块记录，`snake.highscore = 128`，`daily.history` 与文件一致，键数恰好 3；status 文本为「已导入 3 个键」，alert 为空。After 还断言 status 节点跨重绘保留、`activeElement` 是导入按钮且命中 `:focus-visible`（截图里能看到焦点环）；`before-focus` 断言该节点被重建、`activeElement` 是 `<body>` 且没有焦点环。
- `route-hash` / `route-back`：最终路由是 `home`、hash 为 `#/`、唯一 `h1` 为「一块画布，无限种玩法。」。After 断言确认层为 `null`、覆盖层数为 0、`#app` 不再是 `inert`；`before-route` 断言确认层仍在、覆盖层数为 1、`#app` 仍为 `inert`。

`tests/unit/evidence-plan-938.test.ts` 锁定目录文件清单（含 `provenance.mjs` / `provenance.d.mts`、三份 `*-product-tree.json` 与 `temp-files.mjs` 及其类型声明）、README 的 issue 与两个 Before / After commit、采集命令、README 里的每张 PNG sha256 清单、每张 PNG 的 sha256 与视口尺寸、报告里的 `provenance` / `afterBuildTree` 字段、采集脚本确实接上临时文件/发布契约与 provenance 守卫，以及上述场景状态（标题、路由、`inert`、焦点、live region、存储值）。provenance 守卫用例会真正启动采集脚本，但在任何 `vite build` 之前就因漂移树或错误 `--after-commit` 非 0 退出。`tests/unit/evidence-plan-938-temp-files.test.ts` 驱动真实文件系统验证失败清理与发布回滚。删除或篡改任一 PNG、报告里的 sha256/场景状态，或 README 的 issue/基线/采集命令/哈希清单，都会让该测试失败。

## 完整清单

| 文件 | 基线 | 场景 | 视口 | sha256 |
| --- | --- | --- | --- | --- |
| `before-route-focus-trap-1440x1000.png` | before-route | focus-trap | 1440x1000 | `86a6cd20edb758eb80ad1679a723cfdcb3db262481b1e8156a13549ce4cc2b2b` |
| `before-route-cancel-escape-1440x1000.png` | before-route | cancel-escape | 1440x1000 | `bc4d6e256f09792eeaff55cdc9cbc07b627d9673dea487ff38223d0d50971463` |
| `before-route-route-hash-1440x1000.png` | before-route | route-hash | 1440x1000 | `4b4103c17f1d474f61eb0ddf7de59af0d9c3ef5b375fed614807d43facd1db78` |
| `before-route-route-back-1440x1000.png` | before-route | route-back | 1440x1000 | `4b4103c17f1d474f61eb0ddf7de59af0d9c3ef5b375fed614807d43facd1db78` |
| `before-route-focus-trap-320x640.png` | before-route | focus-trap | 320x640 | `652c0c32715f10e5ab369d6b195c6312520b74a86c8168ab78ef00e521a956cd` |
| `before-route-cancel-escape-320x640.png` | before-route | cancel-escape | 320x640 | `c75b489d04d2593e3234518258567650f7e50531e6b6af8fcbecae12cc3f4b01` |
| `before-route-route-hash-320x640.png` | before-route | route-hash | 320x640 | `9a17356a103f55822db73a8d240858f30bd54d521ee45a2108b819de95e93dc1` |
| `before-route-route-back-320x640.png` | before-route | route-back | 320x640 | `9a17356a103f55822db73a8d240858f30bd54d521ee45a2108b819de95e93dc1` |
| `before-focus-focus-trap-1440x1000.png` | before-focus | focus-trap | 1440x1000 | `86a6cd20edb758eb80ad1679a723cfdcb3db262481b1e8156a13549ce4cc2b2b` |
| `before-focus-cancel-escape-1440x1000.png` | before-focus | cancel-escape | 1440x1000 | `b46ee655b87026d7ec64188b25ab1dd930a2356a79efe9d74d0f8914662c34bc` |
| `before-focus-import-success-1440x1000.png` | before-focus | import-success | 1440x1000 | `fe27df83636efe09c7d44428d8f06caf44b7aaf603f2f5b8f765add2bace7898` |
| `before-focus-focus-trap-320x640.png` | before-focus | focus-trap | 320x640 | `652c0c32715f10e5ab369d6b195c6312520b74a86c8168ab78ef00e521a956cd` |
| `before-focus-cancel-escape-320x640.png` | before-focus | cancel-escape | 320x640 | `d2966d0ad3c48f6843cd1b4e36da2e0991a11aba4421a4edc87997b0e6d3a034` |
| `before-focus-import-success-320x640.png` | before-focus | import-success | 320x640 | `f0f8096fed28a7749aed0f040d4143d7c996af28664d7c4ebf8f90ba51146945` |
| `after-focus-trap-1440x1000.png` | after | focus-trap | 1440x1000 | `86a6cd20edb758eb80ad1679a723cfdcb3db262481b1e8156a13549ce4cc2b2b` |
| `after-cancel-escape-1440x1000.png` | after | cancel-escape | 1440x1000 | `bc4d6e256f09792eeaff55cdc9cbc07b627d9673dea487ff38223d0d50971463` |
| `after-import-success-1440x1000.png` | after | import-success | 1440x1000 | `b1191b927fb23e897e66c08323d2de9f127ead66877005b2973b127d8606c868` |
| `after-route-hash-1440x1000.png` | after | route-hash | 1440x1000 | `1d7e1cea5b8ae5af4b3d2a1f7845f7d0410c55b3742fb46226781c9ca264c1d5` |
| `after-route-back-1440x1000.png` | after | route-back | 1440x1000 | `1d7e1cea5b8ae5af4b3d2a1f7845f7d0410c55b3742fb46226781c9ca264c1d5` |
| `after-focus-trap-320x640.png` | after | focus-trap | 320x640 | `652c0c32715f10e5ab369d6b195c6312520b74a86c8168ab78ef00e521a956cd` |
| `after-cancel-escape-320x640.png` | after | cancel-escape | 320x640 | `c75b489d04d2593e3234518258567650f7e50531e6b6af8fcbecae12cc3f4b01` |
| `after-import-success-320x640.png` | after | import-success | 320x640 | `f3411d4d5a4cce097fc55defe92c91105e3df674909b4bbef17b2205f0e2d512` |
| `after-route-hash-320x640.png` | after | route-hash | 320x640 | `526db36c33132cb6b203d9f11d9d04ac5d764dbfaec878ca50aae4b1403e9871` |
| `after-route-back-320x640.png` | after | route-back | 320x640 | `526db36c33132cb6b203d9f11d9d04ac5d764dbfaec878ca50aae4b1403e9871` |

## 复现

三棵产品树都用 `git archive` 展开，不要在同一棵树里切分支，也不要拿当前
checkout 当 After；依赖复用共享缓存：

```sh
mkdir -p .plan/plan-938-before-route .plan/plan-938-before-focus .plan/plan-938-after
git archive d3324d11d16d1c6fe3a9baf7b1b00b9c7e6c836c | tar -x -C .plan/plan-938-before-route
git archive da847c977a4ba390db14747b201fb7b0edc0f4f3 | tar -x -C .plan/plan-938-before-focus
git archive 1607a6b7359be575ca92d3f74ac52138bd096bbe | tar -x -C .plan/plan-938-after
npm run deps:worktree
node evidence/plan-938/provenance.mjs .plan/plan-938-before-route --lane before-route --manifest
node evidence/plan-938/provenance.mjs .plan/plan-938-before-focus --lane before-focus --manifest
node evidence/plan-938/provenance.mjs .plan/plan-938-after --lane after --manifest
npm run screenshots:container -- evidence/plan-938/capture.mjs --after-commit 1607a6b7359be575ca92d3f74ac52138bd096bbe
```

Before 与 After 的 commit 都必须显式展开；`--after-commit` 只用于给报告标签，传入时必须等于
固定的产品提交 `1607a6b7359be575ca92d3f74ac52138bd096bbe`。旧流程会在宿主机把
`git rev-parse HEAD` 写进 `.plan/plan-938-after-commit`，容器内没有 git 时再读该
marker，于是 `capture-report.json` 的 After 可能写成当时的证据提交而不是产品提交。
现在脚本不再读取 `git rev-parse HEAD`：`--after-commit` 或可选 marker 都会经
`assertRecordedAfterCommit` 校验，不匹配就在准备/构建树之前失败。

采集脚本在容器内分别构建 `before-route`、`before-focus` 与 After 固定归档的
`dist/`，并且总是从仓库根目录的 `node_modules` 链接三棵树的依赖。端口默认是 After
`4320`、before-route `4321`、before-focus `4322`，可用 `PREVIEW_PORT` 覆盖 After
端口。

跨日期重采时，大厅的「今日一局」按采集日期轮换，`route-hash` / `route-back` 的 PNG
可能与已提交版本不同；records 页场景与全部行为断言不受影响。#972 的实现验证中，
重采得到的 16/24 张 PNG 与已提交版本逐字节一致，其余 8 张只有大厅日期条目不同，
因此按验收要求保留已提交 PNG 与报告行，不重写这些截图。
