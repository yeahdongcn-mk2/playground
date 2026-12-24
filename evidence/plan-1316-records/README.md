# 战绩册「本机最高分」Before / After 证据（Issue #1316 / 子任务 1）

本目录是 Issue #1316 子任务 1 的 Before/After 视觉证据：战绩册 `#/records` 页面在
既有战绩列表与动作区之上，落地「本机最高分」分区（四款游戏 × 三档难度 = 12 个
非负整数，带稳定 `data-testid="records-best-<gameId>-<difficulty>"` 和可读的中文
游戏名 / 难度标签）。

- 证据目录索引：[`docs/screenshots/README.md`](../../docs/screenshots/README.md)
- 只读结构守卫：`tests/unit/evidence-plan-1316.test.ts`
- 采集脚本：[`capture.mjs`](./capture.mjs)
- 采集报告（含 DOM 断言、几何与 provenance）：[`capture-report.json`](./capture-report.json)
- 产品树清单：[`before-product-tree.json`](./before-product-tree.json)、[`after-product-tree.json`](./after-product-tree.json)
- provenance 模块：[`provenance.mjs`](./provenance.mjs)

## 固定版本与产品树

| 阶段 | 产品提交 | 简短 | 产品树 digest | 文件数 |
| --- | --- | --- | --- | --- |
| Before | `c304abcd9914dae5b18b99178b43da2b229076b7` | `c304abcd` | `4857972acc947b4f20af15b48150fca7ee0a33ea460b812cef31b167ee71b9df` | 156 |
| After | `ac1cc989767dbf79995e47720eb6e6388126989b` | `ac1cc989` | `d2bd77b9928781b15b10576fd3932bb4777f579369786a2081737a59fa52aa6b` | 157 |

- Before 是 Issue #1316 指定的起点 main `c304abcd`，尚无 `src/share/best-scores.ts`，战绩册也不渲染「本机最高分」。
- After 是 PR #1323 在 `origin/main` 上的 squash 合并提交 `ac1cc989`（包含本机最高分区与窄屏布局调整）；其产品树与历史 PR 分支提交 `c3e2b679` 逐字节一致，历史提交只作 provenance 说明，不再作为复现 pin。随后只新增证据、索引与守卫测试的提交不会改变产品树（共享 `PRODUCT_TREE_ROOTS`：`index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`public`、`src`，以及受控的 `scripts/` 构建输入 `scripts/lib/pages-deploy.mjs`、`scripts/generate-pwa.mjs`、`scripts/lib/pwa-build.mjs`、`scripts/pwa/`；共享哈希实现还会纳入根目录 `.env*`，本次两棵树均无该文件），因此 After 构建仍对应最终 PR head 的产品源码。
- 两棵树都在构建前通过 `evidence/plan-1316-records/provenance.mjs` 校验固定 manifest 与聚合 digest，并检查阶段源码标记：Before 不存在 `src/share/best-scores.ts`，`src/app/records-page.ts` 不含 `records-best` / `readBestScores` / `本机最高分`，`src/app/records-page.css` 不含 `.records-page__best`；After 必须存在 `src/share/best-scores.ts`，`src/app/records-page.ts` 包含 `records-best`、`readBestScores`、`本机最高分`，`src/app/records-page.css` 包含 `.records-page__best` 与窄屏 `@media (max-width: 560px)`。任一漂移都会在 `vite build` 之前失败，不会覆盖现有 PNG 或报告。
- 复核一棵已展开的固定归档（只读，不启动浏览器）：

```sh
node evidence/plan-1316-records/provenance.mjs .plan/plan-1316-records-before --lane before --manifest
node evidence/plan-1316-records/provenance.mjs .plan/plan-1316-records-after --lane after --manifest
```

输出应分别等于本目录的 `before-product-tree.json` / `after-product-tree.json`；归档漂移时命令以非 0 退出并列出 added / removed / modified。

## 场景与捕获环境

- 页面：`#/records`，两阶段使用同一份预先写入的本地存储：
  - `playground:v1:report.history`：两条有效战报（`snake` 胜、`tetris` 结束），与 `tests/e2e/records-page.ts` 的固定卡片一致；两阶段都显示战绩列表与五个动作控件。
  - 12 个分难度最高分：snake `12 / 120 / 2048`、tetris `640 / 1280 / 2560`、2048 `512 / 4096 / 8192`、breakout `100 / 250 / 500`（easy / normal / hard）。
  - 两条普通档旧键：`playground:v1:snake.highscore = 90`（低于新键 120，普通档仍显示 `120`）与 `playground:v1:2048.best = 65536`（高于新键 4096，普通档显示 `65536`），同时验证 legacy 回退与 `max(old, new)` 两种方向。

After 的 12 个实际渲染值（`capture-report.json` 的 `scenario.expectedBestScores`）：

| 游戏 | 简单 | 普通 | 困难 |
| --- | --- | --- | --- |
| 贪食蛇 | 12 | 120 | 2048 |
| 俄罗斯方块 | 640 | 1280 | 2560 |
| 2048 | 512 | 65536 | 8192 |
| 打砖块 | 100 | 250 | 500 |

- 真实构建与截图：Before 和 After 都由固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内的真实 Chromium headless（`156.0.8078.80`）分别构建并截图；`source=container`、`target=desktop`、`engine=chromium`、DPR 1。**不是 mockup**，没有裁切、没有拼接，也没有复用旧截图。
- 视口与主题：1440×1000 与 320×640 CSS px；深色主题、`reducedMotion: reduce`、`locale: zh-CN`、`timezoneId: UTC`；截图前等待 `networkidle`、页面挂载、`document.fonts.ready` 与共享的落定帧序列，等待条件在两阶段完全一致。
- 页面只读性：加载完成后检查 `report.history` 与所有最高分键（含两个 legacy 键）的值与种子完全一致，页面没有改写这些存储键；两阶段均无 `console.error` / `pageerror`。

## 画面差异与几何断言

- Before（`c304abcd`）：`#/records` 只有战绩列表 / 空状态与动作区，没有 `data-testid="records-best"` 分区，页面文案也不含「本机最高分」。320×640 下动作区位于战绩列表之后（「导出存档」从 y≈508.59 开始，「返回大厅」延伸至 y≈776.33，超出视口），没有 12 个最高分读数。
- After（`ac1cc989`）：动作区在战绩列表之前，随后是「本机最高分」分区（四款游戏各一行、每行三档难度），最后是战绩列表。12 个值的中文游戏名和难度标签分别为 贪食蛇 / 俄罗斯方块 / 2048 / 打砖块 与 简单 / 普通 / 困难；实际渲染值精确等于上表的 12 个预期值（其中 2048 普通档因 legacy 旧键取大显示 `65536`）。
- 320×640 的 After 几何（报告 `rows[].state` 保存完整盒模型）：
  - `document.documentElement` 的 `scrollWidth === clientWidth === 320`，无横向滚动；`scrollY = 0`。
  - 五个动作控件高度均约 `45.55px`（≥44px）：导出存档 / 导入存档 / 清空战绩 / 成就墙 / 返回大厅，全部完整位于 320×640 视口内。
  - 「本机最高分」分区盒为 `y=494.23..627.33`（高度约 133.09px），完整位于视口内；12 个值盒互相不重叠，且都完整位于分区与视口内。
  - 分区不与动作控件 / 动作容器 / 战绩列表重叠；战绩列表从 `y=641.33` 开始，位于分区下方。
- 1440×1000 的 After 同样满足 12 个值可见且位于分区和视口内、无横向滚动、不与动作区和战绩列表重叠；Before 则不存在任何最高分区。

## Before / After 截图

| 阶段 | 1440×1000 | 320×640 |
| --- | --- | --- |
| Before（`c304abcd`） | ![Before 1440×1000](./before-records-1440x1000.png) | ![Before 320×640](./before-records-320x640.png) |
| After（`ac1cc989`） | ![After 1440×1000](./after-records-1440x1000.png) | ![After 320×640](./after-records-320x640.png) |

## 文件与 sha256

文件均在 `evidence/plan-1316-records/`；PNG 尺寸为实际 IHDR 尺寸，sha256 为实际字节摘要，`capture-report.json` 的 `rows` 与下表逐项一致。

| 文件 | 阶段 | 视口 / PNG 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- |
| [`before-records-1440x1000.png`](./before-records-1440x1000.png) | Before | 1440×1000 / 1440×1000 | 301802 | `671ed5e5c639d0f961c5a5bc0aa3b6651e27ca0f9ce814f3b2106c3c187f4098` |
| [`before-records-320x640.png`](./before-records-320x640.png) | Before | 320×640 / 320×640 | 108091 | `4f19405267ca4e56862df4fa622bf97dd1407da19349427515387282d2440835` |
| [`after-records-1440x1000.png`](./after-records-1440x1000.png) | After | 1440×1000 / 1440×1000 | 245318 | `dfa8268ca9c514ef23b2e52c086b463365acaff1e013c55eb10358434c58918f` |
| [`after-records-320x640.png`](./after-records-320x640.png) | After | 320×640 / 320×640 | 115405 | `fc99fb908b5f7d5f3c15c59b69ea4cfb0a2e96acc3740ab2e5b3b97dc332d7e8` |

## 复现命令

采集容器内的脚本不会读取 git；先在宿主把两个固定提交归档展开到被忽略的 `.plan/` 目录，再通过仓库截图入口运行：

```sh
mkdir -p .plan/plan-1316-records-before .plan/plan-1316-records-after
git archive c304abcd9914dae5b18b99178b43da2b229076b7 | tar -x -C .plan/plan-1316-records-before
git archive ac1cc989767dbf79995e47720eb6e6388126989b | tar -x -C .plan/plan-1316-records-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1316-records/capture.mjs
```

- 脚本默认使用 `127.0.0.1:4560`（Before）与 `4561`（After）预览端口，可用 `PREVIEW_PORT` 覆盖（After 使用 +1）；端口被占用时会在启动预览服务前报错，而不是连到别的服务。
- 脚本只为 `.plan/plan-1316-records-before` / `.plan/plan-1316-records-after` 建立指向本工作树 `node_modules` 的共享符号链接，不复制依赖；`.plan/` 被 `.gitignore` 忽略，任何临时文件都不提交。
- 所有四张图先写入 `.plan/plan-1316-records-captures/` 做 DOM 断言、尺寸与 sha256 校验；只有全部阶段、视口与断言通过后，才把四张 PNG 与 `capture-report.json` 逐个“先写 `.tmp` 再原子重命名”到本目录（逐文件原子，不是整组事务；任一采集 / 断言失败时不会发布任何文件）。
- 采集报告记录了固定 provenance、构建树、场景种子、每行断言名称、DOM 状态、盒模型、PNG 尺寸、字节数与 sha256。

## 守卫与边界

- `tests/unit/evidence-plan-1316.test.ts` 只读校验：目录文件清单（4 张 PNG + README + capture 脚本 + report + provenance 模块 + 两份产品树清单）、PNG 签名 / IHDR 尺寸 / 实际 sha256 与报告和 README 一致、README 嵌入 4 张对比图、provenance 常量与 manifest 自洽、报告中的阶段 / 视口 / 场景值 / 断言齐全、320×640 几何（无横向滚动、12 个值可见且不与动作区或列表重叠、动作控件 ≥44px）、README 的相对链接与「不是 mockup」声明，以及 [`docs/screenshots/README.md`](../../docs/screenshots/README.md) 的本节索引（并确认未复制新 PNG、未在 `capture-sha256-manifest*.json` 登记本 lane）。它还调用真实的 `assertPhaseMarkers` / `assertProductTrees`，用系统临时目录里的 fixture 验证错误阶段 / 缺文件会被拒绝、两棵树同时漂移会同时报告；并运行 provenance CLI 对漂移树与缺失树验证非 0 退出和恢复提示。它不启动浏览器、不运行容器、不构建，也不写仓库文件（临时 fixture 在系统临时目录创建并清理）。
- 本子任务的业务断言由 `tests/unit/records-page.test.ts` 覆盖（空历史仍显示最高分、legacy 普通档回退、导入后重绘刷新、清空历史不影响最高分、不写最高分键 / 不读时钟 / 不联网）；本证据 lane 只补充真实构建的视觉与几何对照。
- 存档导出 / 导入单元测试已由 #1324 合入；本子任务只对 `tests/unit/save-file.test.ts`、`tests/unit/save-export.test.ts`、`tests/unit/save-import.test.ts` 做回归执行，不修改它们。
