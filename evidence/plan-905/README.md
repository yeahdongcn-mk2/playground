# #905 work item 0：`#/records` 导入 / 导出入口落地前 Before / After

本目录是 Issue #905 第 0 条子任务的视觉证据：`#/records` 在「导入 / 导出入口
落地前」与「两个入口都在」两种产品构建下的同一列表态对比。

Before 是 `430469a064c8e35e8da8d4774897531cb3bbeee8`，即 #903 导出入口提交
`301de869` 的父提交，也早于 #904 导入入口；该构建的战绩册只有「清空战绩」
「返回大厅」，没有 `[data-testid="save-export"]`，也没有
`[data-testid="save-import"]`。After 是被采集的产品提交
`1607a6b7359be575ca92d3f74ac52138bd096bbe`，同一操作区同时渲染「导出存档」
「导入存档」与导入按钮的隐藏 file input。

4 张 PNG 都是固定 Playwright 容器内真实 Chromium headless 的视口截图，不是 mockup，
也不是手工拼接、替换或编辑过的替代图。PNG、采集脚本与
`capture-report.json` 都留在本目录；`capture-report.json` 记录了这两次构建的
commit、容器镜像 digest、浏览器版本、预置数据与每张图的尺寸、sha256、按钮几何
和状态断言。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `430469a064c8e35e8da8d4774897531cb3bbeee8`（#903 导出入口 `301de869` 的父提交，早于 #904 导入入口） | `1607a6b7359be575ca92d3f74ac52138bd096bbe`（被采集的产品提交；之后的证据提交不改变页面外观） |
| 页面场景 | `/#/records` 列表态 | 同左 |
| 预置数据 | `localStorage` 键 `playground:v1:report.history` 中同 2 条真实战绩（贪食蛇 42 / 俄罗斯方块 1280） | 同左，同一份预置 |
| 视口 | 1440×1000、320×640（DPR 1） | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN` | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览；镜像 digest `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-905/capture.mjs --after-commit 1607a6b7359be575ca92d3f74ac52138bd096bbe` | 同左 |

`capture-report.json` 的 `captureCommand` 记录容器的基础入口
`npm run screenshots:container -- evidence/plan-905/capture.mjs`；复现时必须在同一行
追加 `--after-commit 1607a6b7359be575ca92d3f74ac52138bd096bbe`（见「复现」），
不传且没有固定 marker 时脚本会直接报错退出，不会把当时的证据提交标成产品提交。

采集时间：2026-12-10 13:29:06（+08:00；`capture-report.json` 的 `capturedAt`
为 `2026-12-10T05:29:06.120Z`）。Chromium 版本 156.0.8078.80，Playwright
1.64.1，镜像 digest `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`。

等待条件对 4 张图完全一致：`page.goto(..., { waitUntil: 'networkidle' })`、
`document.fonts.ready`、页面唯一 `h1` 可见，再等 300 ms 让绘制稳定。Before 与
After 使用相同的 Playwright 上下文、预置数据与等待条件，差异只来自产品构建：
Before 操作区没有导出 / 导入入口，After 操作区两个入口都在。

## 预置的 2 条真实战绩

脚本在页面启动前写入与 `src/share/report-history.ts` 相同的版本化结构，卡片字段
与游戏保存的真实战报卡一致（新在前）：

| 顺序 | 游戏 | 结果 | 主数字 | 附加数字 | 时间 |
| --- | --- | --- | --- | --- | --- |
| 1（最新） | 贪食蛇 | 胜利 | 42 | 12.5、3 | 2026-12-05 21:30 |
| 2 | 俄罗斯方块 | 结束 | 1280 | 8 | 2026-12-04 19:05 |

## 截图

| 文件 | 版本 | CSS 视口 / PNG 尺寸 | DPR | 导出存档按钮数 | 导入存档按钮数 | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| `before-records-1440x1000.png` | Before | 1440×1000 / 1440×1000 | 1 | 0 | 0 | `e24c3535c7665896101f55764ee3c5e6379977ebd26dae21cc7b24ce47de8497` |
| `after-records-1440x1000.png` | After | 1440×1000 / 1440×1000 | 1 | 1 | 1 | `7543adea299aa60644907511f3199641f3a2a5626735e00894534a7cfc6f3ab5` |
| `before-records-320x640.png` | Before | 320×640 / 320×640 | 1 | 0 | 0 | `8c234ef7d8067974cd2dc4573578e1ec659ad797c9dd70bcf3b533c32f05a248` |
| `after-records-320x640.png` | After | 320×640 / 320×640 | 1 | 1 | 1 | `174f9b4f7888cd810cda80be5ebff99c85706fd719383cd09af2734af5f325dd` |

After 两个入口的实测按钮盒（x, y, 宽×高），高度 45.55px（≥44px），都完整位于
视口内且不横向溢出：

| 文件 | 导出存档 | 导入存档 |
| --- | --- | --- |
| `after-records-1440x1000.png` | 340.00, 523.23, 96.88×45.55 | 446.88, 523.23, 96.88×45.55 |
| `after-records-320x640.png` | 12.00, 508.59, 296.00×45.55 | 12.00, 564.14, 296.00×45.55 |

桌面 1440×1000：

![Before 战绩册 1440x1000](before-records-1440x1000.png)

![After 战绩册 1440x1000](after-records-1440x1000.png)

窄屏 320×640：

![Before 战绩册 320x640](before-records-320x640.png)

![After 战绩册 320x640](after-records-320x640.png)

## 采集断言

采集脚本把每张 PNG 先写成 `<最终名>.tmp`，只有全部 4 张图的断言都通过后才一次性
rename 为最终名；任何断言失败都会删除临时文件，不会覆盖仓库里已有的证据，也不会
写 `capture-report.json`。断言：

- 4 张共同：唯一 `h1` 为「战绩册」，`document.title` 为
  `战绩册 · Playground Arcade`，2 条预置战绩按 `snake`、`tetris` 顺序渲染且每条
  都是 `#/report/...` 深链、文本含游戏名 / 结果 / 主数字 / 时间；
  `scrollY === 0`、`scrollWidth === clientWidth`、无 `pageerror`、
  reduced-motion 生效、PNG 签名与 IHDR 尺寸等于 CSS 视口。
- Before `#/records`：`[data-testid="save-export"]` 与
  `[data-testid="save-import"]` 数量都为 0，页面文本不出现「导出存档」
  「导入存档」，也没有导入 file input。
- After `#/records`：导出、导入按钮恰好各 1 个，都是未 `disabled` 的 `<button>`，
  高度 ≥44px 且完整落在视口内；导入按钮紧邻隐藏的
  `<input type="file" accept=".json,application/json" data-testid="save-import-input" hidden>`；
  导出 / 导入各自的 `role="status"` 与 `role="alert"` live region 各 1 个；预置的
  `playground:v1:report.history` 仍在。

## 复现

Before 与 After 都先 `git archive` 展开成固定目录，不要在同一棵树里切分支；依赖
复用共享缓存。容器内的 `.git` 指向挂载外，`git archive` / `git rev-parse` 在那里
不可用，所以两棵树必须在宿主机准备好：

```sh
mkdir -p .plan/plan-905-before .plan/plan-905-after
git archive 430469a0 | tar -x -C .plan/plan-905-before
git archive 1607a6b7 | tar -x -C .plan/plan-905-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-905/capture.mjs --after-commit 1607a6b7359be575ca92d3f74ac52138bd096bbe
```

After 只构建固定的 `.plan/plan-905-after`，不会回退到当前 checkout：容器里的
`.git` 指向挂载外，脚本无法自己补树，因此只接受预先展开的固定目录；构建前
provenance 守卫会把该目录的产品输入与 `after-product-tree.json` 比对，树一旦漂移
（多、少或改了文件）就在 `vite build` 前被拒绝，不会把漂移源码标成 `1607a6b7`
采下来。`capture-report.json` 的 `captureCommand` 只是容器基础入口
`npm run screenshots:container -- evidence/plan-905/capture.mjs`；复现时必须在同一
行追加 `--after-commit 1607a6b7359be575ca92d3f74ac52138bd096bbe`。
`.plan/plan-905-after-commit` 只是容器里的便捷 marker，它的值同样要经固定提交
校验，不能把别的提交标成产品版本。

`afterCommit` 是证据所对应的产品提交；本目录的 `capture-report.json` 由固定容器
按「复现」重采生成，`afterBuildTree.root` 记录真正构建的树
（`.plan/plan-905-after`），`provenance.after.productTreeSha256` 固定为
`0851977909be02e2ebaeab8bb2321e90ea40d6a9bbc2da294d55e52ef0752704`。本目录
已提交的 4 张 PNG 来自 `1607a6b7` 的构建；合并后的 main 含 `2d69e43f`，它不改
入口外观，也不会进入 After 构建。如果将来的产品提交改变了入口外观，必须重新采集
并同步更新本目录与守卫常量，而不是只改报告里的 commit。

采集脚本在容器内分别构建 Before 与 After 固定目录的 `dist/`，用 `vite preview`
先后托管 4331（Before）与 4330（After），再抓取 2 个视口。`PREVIEW_PORT` 可覆盖
After 端口（Before 自动用 +1）。宿主直接运行且某个固定目录缺失时，脚本会尝试用
`git archive` 自己展开对应提交；容器内 `.git` 指向挂载外，因此容器运行前仍需先
完成上面的两条 `git archive` 步骤。

## 实测验收记录（2026-12-10）

本目录的 4 张 PNG 来自固定容器在 After 产品提交 `1607a6b7` 上的采集（证据经
#963 以 `1f07ec41` 合入 main）。采集与复用前（当时 main 仍为 `670c5af7`）复核了
产品构建输入：`src/`、`index.html`、`vite.config.ts`、`public/`、
`package-lock.json` 与受控 `scripts/` 构建输入（`scripts/generate-pwa.mjs`、
`scripts/lib/pwa-build.mjs`、`scripts/pwa/`；该归档早于
`scripts/lib/pages-deploy.mjs`）与 `1607a6b7` 完全一致，因此最初落地时复用这份采集，没有重采。main
随后合入的 `2d69e43f` 的构建输入只改 `src/app/records-page.ts` 的导入失败分支
（`keyCount` 校验），不改导出 / 导入入口与列表外观；按「复现」重采时 After 只构建
固定的 `.plan/plan-905-after` 目录，树一旦漂移会在 `vite build` 前被 provenance
守卫拒绝。

按「复现」在合并后的 main 上重采一次（2026-12-10）：4 张 PNG 的 sha256 与提交版本
完全一致，`capture-report.json` 更新为当前 schema，新增 `provenance` 与
`afterBuildTree` 两段（值见上）。本次重采没有改变产品构建，也没有改变任何截图字节。

PR #1001 修正复跑（历史快照：绑定 PR #1001 的提交
`d8c25ae7670f4ce6d13016092483e2c5ded31456` 与 CI run 48472514253）：

| 命令 | 退出码 | 关键输出 |
| --- | --- | --- |
| `git diff 1607a6b7 670c5af7 -- src index.html vite.config.ts public package-lock.json` | 0 | 输出为空：证据基线提交与 After 产品提交的构建输入一致 |
| `npm run ci:container -- --steps typecheck,lint,test:unit,build` | 0 | typecheck / lint / build 通过；248 个测试文件，4950 条测试（4947 passed + 3 skipped），其中 `evidence-plan-905` 的 26 条测试全部通过 |

上表的计数取自 PR #1001 head `d8c25ae7` 的 CI run 48472514253
（`Test Files 248 passed`、`Tests 4947 passed | 3 skipped (4950)`）。它是绑定该
PR / 提交与 run 的历史快照，不随 main 漂移；当前计数以 CI 生成的四份计数文件
（`README.md`、`docs/framework.md`、`docs/snake-design.md` 与
`docs/score-baseline.json` 的计数片段）为准，本节不再维护会随分支移动的对照数字。

以下是证据在 `670c5af7` 基线上落地时的完整验收记录，同为绑定该基线的历史快照；
PR #1001 的修正只新增一条守卫，产品代码未变，e2e / 预算 / 截图校验的结论不受
影响。表中 4758 是该次运行在 `670c5af7` 上的实测值，不随 main 漂移，也不代表当前
计数：

| 命令 | 退出码 | 关键输出 |
| --- | --- | --- |
| `npm run ci:container -- --e2e` | 0 | 331 passed：桌面 173 + Pixel 7 83 + WebKit 75；三套 `save-transfer*` 入口各 2 条共享用例，无 skip |
| `npx playwright test --list` | 0 | `Total: 331 tests in 39 files`（桌面 173 + Pixel 7 83 + WebKit 75） |
| `npx vitest run tests/unit/save-transfer-test-doc.test.ts tests/unit/browser-coverage-docs.test.ts` | 0 | 2 个文件 / 20 条测试全部通过 |
| `npm run docs:counts:write` | 0 | 四个计数文件同步为 4758 |
| `npm run verify:doc-counts` | 0 | 三个文档的单测计数均为 4758，与 Vitest `numTotalTests` 一致 |
| `npm run check:budget` | 0 | Entry JS 58.73 KB（18.06 KB gzip）；All JS chunks 431.02 KB gzip（2D 预算 480 KB）；CSS 22.29 KB gzip |
| `npm run check:budget-docs` | 0 | README.md 与 docs/framework.md 的预算数字与 dist 实测一致 |
| `npm run score` | 0 | 结论「与基线一致」：unitTests 4758、entryGzipBytes 18493、totalJsGzipBytes 441367，六项检查全部 pass |
| `npm run verify:screenshots:sha256` | 0 | `OK: 16 screenshot sha256 entries verified across 3 manifests` |
| `npm run verify:screenshots:doc-dims` | 0 | `OK: 检查了 30 个文件 / 30 行 README`，尺寸与 sha256 全部一致 |
| `npm run verify:screenshots:webkit` | 0 | `OK: 23 WebKit screenshot artifacts verified` |

`evidence/plan-905/` 与 `tests/unit/evidence-plan-905.test.ts` 是本子任务的唯一
改动；产品代码、游戏规则、存档格式与 docs 计数都没有修改。单测计数按仓库约定由
CI 生成、PR 不提交，`docs:counts:write` 生成后的计数文件在提交前已恢复。
