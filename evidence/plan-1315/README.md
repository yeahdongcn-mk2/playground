# 2048 与打砖块分档最高分 Before / After 证据（Issue #1315 / 子任务 1）

本目录是 Issue #1315 子任务 1 的 Before/After 视觉证据：2048 与打砖块（Breakout）
在 READY 初始状态下按当前难度档显示最高分，HUD 数值节点为 `data-testid="best"`；
2048 在普通档保留旧 `2048.best` 回退，打砖块三档从 0 开始，两款游戏在困难档分别读取
`playground:v1:<game>.best.hard`。

- 证据目录索引：[`docs/screenshots/README.md`](../../docs/screenshots/README.md)
- 只读结构守卫：`tests/unit/evidence-plan-1315.test.ts`
- 采集脚本：[`capture.mjs`](./capture.mjs)
- 采集报告（含 DOM 断言、几何与 provenance）：[`capture-report.json`](./capture-report.json)
- 产品树清单：[`before-product-tree.json`](./before-product-tree.json)、[`after-product-tree.json`](./after-product-tree.json)
- provenance 模块：[`provenance.mjs`](./provenance.mjs)

## 固定版本与产品树

| 阶段 | 产品提交 | 简短 | 产品树 digest | 文件数 |
| --- | --- | --- | --- | --- |
| Before | `c304abcd9914dae5b18b99178b43da2b229076b7` | `c304abcd` | `4857972acc947b4f20af15b48150fca7ee0a33ea460b812cef31b167ee71b9df` | 156 |
| After | `4d3d90a5edbef3262ea876a11396220efab4a056` | `4d3d90a5` | `2ff0973ee87eaa82224a774f9c9408dd211b84fd184f1a8c088832ffa545f333` | 157 |

- Before 是 Issue #1315 指定的起点 main `c304abcd9914dae5b18b99178b43da2b229076b7`（`c304abcd`），尚无 `src/share/best-scores.ts` 与分档最高分：2048 只读写单个旧键 `2048.best`，打砖块还没有「最高分」HUD。两款游戏此时都已经有难度选择器与本地难度偏好。
- After 是包含 2048（PR #1322，`4d3d90a5`）与打砖块（PR #1325，`b52bea3d`）分档最高分实现、单测与三套浏览器断言的固定产品提交 `4d3d90a5edbef3262ea876a11396220efab4a056`；其后的 `1fe76bac` 只同步生成计数文档，产品树相同，本收尾的后续提交只改证据 / 文档 / 测试，因此 After 构建仍对应最终 PR head 的产品源码。
- 共享 `PRODUCT_TREE_ROOTS` 还包含受控的 `scripts/` 构建输入（`scripts/lib/pages-deploy.mjs`、`scripts/generate-pwa.mjs`、`scripts/lib/pwa-build.mjs`、`scripts/pwa/`），其它 `scripts/` 截图 / CI / 工具脚本不计入。
- 两棵树都在构建前通过 `evidence/plan-1315/provenance.mjs` 校验固定 manifest 与聚合 digest，并检查阶段源码标记：Before 不存在 `src/share/best-scores.ts`、`src/games/2048/view.ts` 保留 `BEST_SCORE_KEY = '2048.best'` 且不含 `readBestScore` / `recordBestScore`、`src/games/breakout/view.ts` 不含 `data-testid="best"` / `最高分`；After 必须存在共享 `readBestScore` / `recordBestScore` 契约，2048 与打砖块视图都包含分档读写、`data-testid="best"` 与难度选择器，打砖块 HUD 还包含「最高分」。任一漂移都会在 `vite build` 之前失败，不会覆盖现有 PNG 或报告。
- 复核一棵已展开的固定归档（只读，不启动浏览器）：

```sh
node evidence/plan-1315/provenance.mjs .plan/plan-1315-before --lane before --manifest
node evidence/plan-1315/provenance.mjs .plan/plan-1315-after --lane after --manifest
```

输出应分别等于本目录的 `before-product-tree.json` / `after-product-tree.json`；归档漂移时命令以非 0 退出并列出 added / removed / modified。

## 场景与捕获环境

- 页面与初始状态：两款游戏都打开 READY 画面（`#/games/2048?debug=1&seed=135` 与 `#/games/breakout?debug=1&seed=135`），并预置同一份本地存储：
  - 难度偏好：`playground:v1:2048.difficulty = hard`、`playground:v1:breakout.difficulty = hard`，两阶段难度选择器都选中「困难」。
  - 分档最高分（easy / normal / hard）：2048 为 `512 / 1024 / 4096`，打砖块为 `100 / 250 / 500`。
  - 2048 旧键：`playground:v1:2048.best = 777`（低于困难档新键 4096）。
- Before 的实际显示：2048 的 `[data-testid="best"]` 显示旧单键值 `777`（不随难度档变化）；打砖块没有 `[data-testid="best"]`，文案也不含「最高分」。
- After 的实际显示：2048 在困难档读取 `playground:v1:2048.best.hard` 并显示 `4096`（忽略 legacy 旧键 `777`），打砖块在困难档读取 `playground:v1:breakout.best.hard` 并显示 `500`；两款的「最高分」HUD 与难度选择器都可见。
- 真实构建与截图：Before 和 After 都由固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内的真实 Chromium headless（`156.0.8078.80`）分别构建并截图；`source=container`、`target=desktop`、`engine=chromium`、DPR 1。**不是 mockup**，没有裁切、没有拼接，也没有复用旧截图。
- 视口与主题：1440×1000 与 320×640 CSS px 视口；深色主题、`reducedMotion: reduce`、`locale: zh-CN`、`timezoneId: UTC`；截图前等待 `networkidle`、页面挂载、`document.fonts.ready` 与共享的落定帧序列，等待条件在两阶段完全一致。桌面使用 1440×1000 视口截图；320px 使用 320×640 视口整页截图（PNG 宽度 320，高度为页面实际滚动高度），以便同一张图里同时看到页首 HUD 与侧栏难度选择器。
- 页面只读性：加载完成后检查所有分档最高分键、2048 旧键与两个难度偏好键的值与种子完全一致，页面没有改写这些存储键（只新增既有的 `.lastPlayed` 游玩元数据）；两阶段均无 `console.error` / `pageerror`。

## 画面差异与几何断言

- Before（`c304abcd`）：2048 显示旧单键最高分 `777`，打砖块没有最高分 HUD；两款的难度选择器都显示「简单 / 普通 / 困难」并选中「困难」，按钮高度均为 44px，无横向滚动且 `scrollY = 0`。打砖块基线本来就缺少最高分元素，因此 Before 打砖块图里只能看到难度选择器，最高分 HUD 的缺失正是本次改动的视觉差异。
- After（`4d3d90a5`）：2048 的最高分 HUD 显示 `4096`，打砖块在得分 / 生命 / 关卡旁新增「最高分」HUD 并显示 `500`；两款都保留同一难度选择器与「困难」选中状态。两款的 `[data-testid="best"]` 与难度选择器都完整位于各自截图画面内且互不重叠。
- 1440×1000 的 After 几何（报告 `rows[].state` 保存完整盒模型）：两款游戏的 HUD 最高分位于 y≈129.39（完整位于视口内），难度选择器从 y≈695.63（2048）/ 625.00（打砖块）开始并完整位于 1440×1000 视口内；`scrollWidth === clientWidth === 1440`。
- 320×640 的 After 几何：`scrollWidth === clientWidth === 320`，无横向滚动；2048 整页 PNG 为 320×1544，打砖块为 320×1826，高度与报告 `state.documentHeight` 一致；HUD 最高分 y≈196.70，难度选择器从 y≈1095.28（2048）/ 1172.25（打砖块）开始，均完整位于整页画面内且互不重叠。
- 320×640 的 Before 同样为整页截图：2048 为 320×1544（显示旧键 `777`），打砖块为 320×1826（没有最高分 HUD，只有难度选择器）；与 After 使用同一视口、同一难度档、同一存储种子和同一 READY 状态。

## Before / After 截图

| 游戏 | 阶段 | 1440×1000 | 320×640 |
| --- | --- | --- | --- |
| 2048 | Before（`c304abcd`） | ![2048 Before 1440×1000](./before-2048-best-1440x1000.png) | ![2048 Before 320×640 整页](./before-2048-best-320x640.png) |
| 2048 | After（`4d3d90a5`） | ![2048 After 1440×1000](./after-2048-best-1440x1000.png) | ![2048 After 320×640 整页](./after-2048-best-320x640.png) |
| 打砖块 | Before（`c304abcd`） | ![打砖块 Before 1440×1000](./before-breakout-best-1440x1000.png) | ![打砖块 Before 320×640 整页](./before-breakout-best-320x640.png) |
| 打砖块 | After（`4d3d90a5`） | ![打砖块 After 1440×1000](./after-breakout-best-1440x1000.png) | ![打砖块 After 320×640 整页](./after-breakout-best-320x640.png) |

## 文件与 sha256

文件均在 `evidence/plan-1315/`；PNG 尺寸为实际 IHDR 尺寸，sha256 为实际字节摘要，`capture-report.json` 的 `rows` 与下表逐项一致。

| 文件 | 阶段 / 游戏 | 视口 / PNG 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- |
| [`before-2048-best-1440x1000.png`](./before-2048-best-1440x1000.png) | Before · 2048 | 1440x1000 / 1440×1000 | 371565 | `57ed9c892b137e4068997a1d0bde7433950252093663d9d036d496b9a5b0c026` |
| [`before-2048-best-320x640.png`](./before-2048-best-320x640.png) | Before · 2048 | 320x640 / 320×1544 | 189656 | `6d3ed7fc8d26e297faebda3cd39166f27b5055084064b111144aabfbe73d6e54` |
| [`before-breakout-best-1440x1000.png`](./before-breakout-best-1440x1000.png) | Before · 打砖块 | 1440x1000 / 1440×1000 | 357432 | `b0136ccb1f576bcfd5288fa6909b5361080fa110f090cdf9080069ffe4763045` |
| [`before-breakout-best-320x640.png`](./before-breakout-best-320x640.png) | Before · 打砖块 | 320x640 / 320×1826 | 212047 | `318b275694fd9c79cb7696da82b6780e0f3c5158157bce74b719d398e480014d` |
| [`after-2048-best-1440x1000.png`](./after-2048-best-1440x1000.png) | After · 2048 | 1440x1000 / 1440×1000 | 372755 | `58b8523054d5192c453ef2aee6bd55ffbc980bb50fdcaff5c25317f9fce61004` |
| [`after-2048-best-320x640.png`](./after-2048-best-320x640.png) | After · 2048 | 320x640 / 320×1544 | 190316 | `a3a5f61216378200c4ee77fff0e872c38b4249d2a8c27c0dd3ece91899138c3d` |
| [`after-breakout-best-1440x1000.png`](./after-breakout-best-1440x1000.png) | After · 打砖块 | 1440x1000 / 1440×1000 | 358514 | `c6d96df8c51efcf80c88a30b7a885b6febbb999ead25314bcfff6f83f2de6d62` |
| [`after-breakout-best-320x640.png`](./after-breakout-best-320x640.png) | After · 打砖块 | 320x640 / 320×1826 | 213780 | `e042a207241a5168558ba42b541dbc04be90c718badb1e838207becddd4cd642` |

## 复现命令

采集容器内的脚本不会读取 git；先在宿主把两个固定提交归档展开到被忽略的 `.plan/` 目录，再通过仓库截图入口运行：

```sh
mkdir -p .plan/plan-1315-before .plan/plan-1315-after
git archive c304abcd9914dae5b18b99178b43da2b229076b7 | tar -x -C .plan/plan-1315-before
git archive 4d3d90a5edbef3262ea876a11396220efab4a056 | tar -x -C .plan/plan-1315-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1315/capture.mjs
```

- 脚本默认使用 `127.0.0.1:4580`（Before）与 `4581`（After）预览端口，可用 `PREVIEW_PORT` 覆盖（After 使用 +1）；端口被占用时会在启动预览服务前报错，而不是连到别的服务。
- 脚本只为 `.plan/plan-1315-before` / `.plan/plan-1315-after` 建立指向本工作树 `node_modules` 的共享符号链接，不复制依赖；`.plan/` 被 `.gitignore` 忽略，任何临时文件都不提交。
- 所有八张图先写入 `.plan/plan-1315-captures/` 做 DOM 断言、尺寸与 sha256 校验；只有全部阶段、游戏、视口与断言通过后，才把八张 PNG 与 `capture-report.json` 逐个“先写 `.tmp` 再原子重命名”到本目录（逐文件原子，不是整组事务；任一采集 / 断言失败时不会发布任何文件）。
- 采集报告记录了固定 provenance、构建树、场景种子、每行断言名称、DOM 状态、盒模型、PNG 尺寸、字节数与 sha256。

## 守卫与边界

- `tests/unit/evidence-plan-1315.test.ts` 只读校验：目录文件清单（8 张 PNG + README + capture 脚本 + report + provenance 模块 + 两份产品树清单）、PNG 签名 / IHDR 尺寸 / 实际 sha256 与报告和 README 一致、README 嵌入 8 张对比图、provenance 常量与 manifest 自洽、报告中的阶段 / 游戏 / 视口 / 场景值 / 断言齐全、桌面 1440×1000 视口与手机 320×640 整页尺寸及 HUD / 难度选择器几何（无横向滚动、困难档选中、按钮 ≥44px、最高分与选择器完整位于画面内且不重叠、Before 打砖块无最高分 HUD）、README 的相对链接与「不是 mockup」声明，以及 [`docs/screenshots/README.md`](../../docs/screenshots/README.md) 的本节索引（并确认未复制新 PNG、未在 `capture-sha256-manifest*.json` 登记本 lane、未改动既有 PNG 与本目录截图表格）。它还调用真实的 `assertPhaseMarkers` / `assertProductTrees`，用系统临时目录里的 fixture 验证错误阶段 / 缺文件会被拒绝、两棵树同时漂移会同时报告；并运行 provenance CLI 对漂移树与缺失树验证非 0 退出和恢复提示。它不启动浏览器、不运行容器、不构建，也不写仓库文件（临时 fixture 在系统临时目录创建并清理）。
- 本子任务的业务断言由既有 `src/games/2048/view.test.ts`、`src/games/breakout/view.test.ts` 与三套浏览器用例覆盖（按难度档读写、切档显示、刷新 / 重开保持、挑战 / 每日、旧值回退）；本证据 lane 只补充真实构建的视觉与几何对照，不修改游戏源码、共享契约、e2e、预算 / 计数文档或 `docs/framework.md`。
