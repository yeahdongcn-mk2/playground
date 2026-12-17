# 贪食蛇与俄罗斯方块分档最高分 Before / After 证据（Issue #1314 / 收尾子任务）

本目录是 Issue #1314 收尾子任务的 Before/After 视觉证据：贪食蛇（Snake）与俄罗斯方块
（Tetris）在 READY 初始状态下按当前难度档显示最高分，HUD 数值节点为
`data-testid="best"`；贪食蛇普通档在分档新键缺失时回退旧单键 `snake.highscore`
（777），简单 / 困难档为 0；俄罗斯方块三档从 0 开始。两款游戏都保留难度选择器。

- 证据目录索引：[`docs/screenshots/README.md`](../../docs/screenshots/README.md)
- 只读结构守卫：`tests/unit/evidence-plan-1314.test.ts`
- 采集脚本：[`capture.mjs`](./capture.mjs)
- 采集报告（含 DOM 断言、几何与 provenance）：[`capture-report.json`](./capture-report.json)
- 产品树清单：[`before-product-tree.json`](./before-product-tree.json)、[`after-product-tree.json`](./after-product-tree.json)
- provenance 模块：[`provenance.mjs`](./provenance.mjs)（类型声明：[`provenance.d.mts`](./provenance.d.mts)）

## 固定版本与产品树

| 阶段 | 产品提交 | 简短 | 产品树 digest | 文件数 |
| --- | --- | --- | --- | --- |
| Before | `c304abcd9914dae5b18b99178b43da2b229076b7` | `c304abcd` | `4857972acc947b4f20af15b48150fca7ee0a33ea460b812cef31b167ee71b9df` | 156 |
| After | `34bc274505cd8a2423053661e43cc04b4f97c7aa` | `34bc2745` | `5cbcb87985274662b7a49697a881c1d7179d550b10176a353b12f5cc29032881` | 157 |

- Before 是 Issue #1314 指定的起点 main `c304abcd9914dae5b18b99178b43da2b229076b7`（`c304abcd`），尚无 `src/share/best-scores.ts` 与分档最高分：贪食蛇只读写单个旧键 `snake.highscore`，俄罗斯方块还没有「最高分」HUD。两款游戏此时都已经有难度选择器与本地难度偏好。
- After 是收尾时 main 的固定产品提交 `34bc274505cd8a2423053661e43cc04b4f97c7aa`（`34bc2745`）：包含贪食蛇（`325766f4` / 跨标签页修正 `0703b04b`）与俄罗斯方块（`fa786b86` / sync 修正 `e1638087`）的分档最高分实现、单测与三套浏览器断言，以及 2048 视图修正（`32ba0b2c`）；其后的本收尾提交只改证据 / 文档 / 测试，不碰产品源码，因此 After 构建对应最终 PR head 的产品树。
- 共享 `PRODUCT_TREE_ROOTS` 还包含受控的 `scripts/` 构建输入（`scripts/lib/pages-deploy.mjs`、`scripts/generate-pwa.mjs`、`scripts/lib/pwa-build.mjs`、`scripts/pwa/`），其它 `scripts/` 截图 / CI / 工具脚本不计入。
- 两棵树都在构建前通过 `evidence/plan-1314/provenance.mjs` 校验固定 manifest 与聚合 digest，并检查阶段源码标记：Before 不存在 `src/share/best-scores.ts`、`src/games/snake/snake-view.ts` 保留 `snake.highscore` 且不含 `readBestScore` / `recordBestScore`、`src/games/tetris/tetris-view.ts` 不含 `data-testid="best"` 与 HUD 的 `<dt>最高分</dt>`；After 必须存在共享 `readBestScore` / `recordBestScore` 契约，贪食蛇与俄罗斯方块视图都包含分档读写、`data-testid="best"` 与难度选择器，并保留「最高分」文案。任一漂移都会在 `vite build` 之前失败，不会覆盖现有 PNG 或报告。
- 复核一棵已展开的固定归档（只读，不启动浏览器）：

```sh
node evidence/plan-1314/provenance.mjs .plan/plan-1314-before --lane before --manifest
node evidence/plan-1314/provenance.mjs .plan/plan-1314-after --lane after --manifest
```

输出应分别等于本目录的 `before-product-tree.json` / `after-product-tree.json`；归档漂移时命令以非 0 退出并列出 added / removed / modified。

## 场景与捕获环境

- 页面与初始状态：两款游戏都打开 READY 画面（`#/games/snake?debug=1&seed=135` 与 `#/games/tetris?debug=1&seed=135`），并预置同一份本地存储：
  - 难度偏好：`playground:v1:snake.difficulty = hard`、`playground:v1:tetris.difficulty = hard`，两阶段难度选择器都选中「困难」。
  - 旧单键：`playground:v1:snake.highscore = 777`；不预置任何 `*.best.easy` / `*.best.normal` / `*.best.hard` 键，让两阶段都真实走「分档新键缺失」路径。
- 难度档探针：脚本在每个阶段、每款游戏、每个视口都实际点击难度选择器依次经过「简单 / 普通 / 困难」并回到「困难」，在 READY 状态下读取 `[data-testid="best"]`（无该元素记为 `null`），再截图：
  - Before 贪食蛇：三档都显示旧单键 `777`（旧实现不随难度档变化）。
  - Before 俄罗斯方块：三档都没有 `[data-testid="best"]`，HUD 也没有「最高分」标签（基线本来就没有最高分 HUD；页面上的「堆出你的最高分」只是基线既有 READY 标题，不是最高分 HUD）。
  - After 贪食蛇：简单 `0`、普通 `777`（旧键回退）、困难 `0`；旧键 `snake.highscore` 未被删除或改写。
  - After 俄罗斯方块：简单 / 普通 / 困难三档都是 `0`。
- 截图初始状态：两阶段最终都停在同一个「困难」档 READY 初始状态；页面加载后先只读最高分，难度档探针真实点击选择器时会把所选难度偏好写回同一值。截图前最终 tracked 存储值与预置一致：`snake.highscore` 与最终难度值保持不变，分档最高分新键保持缺失，只新增既有的 `.lastPlayed` 游玩元数据。两阶段均无 `console.error` / `pageerror`。
- 真实构建与截图：Before 和 After 都由固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内的真实 Chromium headless（`156.0.8078.80`）分别构建并截图；`source=container`、`target=desktop`、`engine=chromium`、DPR 1。**不是 mockup**，没有裁切、没有拼接，也没有复用旧截图。
- 视口与主题：1440×1000 与 320×640 CSS px 视口；深色主题、`reducedMotion: reduce`、`locale: zh-CN`、`timezoneId: UTC`；截图前等待 `networkidle`、页面挂载、`document.fonts.ready` 与共享的落定帧序列，等待条件在两阶段完全一致。贪食蛇桌面用 1440×1000 视口截图（最高分与难度选择器已在首屏内）；俄罗斯方块桌面在同一 1440×1000 视口下难度选择器位于 y≈1135、低于 1000px，因此该图用整页截图（PNG 1440×1445），保证最高分 HUD 与难度选择器出现在同一张真实图里；手机 320px 两款都用 320×640 视口整页截图（PNG 宽度 320，高度为页面实际滚动高度）。

## 画面差异与几何断言

- Before（`c304abcd`）：贪食蛇在困难档显示旧单键最高分 `777`（三档都是 `777`）；俄罗斯方块三档都没有最高分 HUD，只有难度选择器。两款的难度选择器都显示「简单 / 普通 / 困难」并选中「困难」，按钮高度均为 44px，无横向滚动且 `scrollY = 0`。
- After（`34bc2745`）：贪食蛇在困难档显示 `0`，普通档回退旧键 `777`、简单 / 困难 `0`；俄罗斯方块新增「最高分」HUD 并在困难档显示 `0`（三档都是 `0`）。两款的 `[data-testid="best"]` 与难度选择器都完整位于各自截图画面内且互不重叠。
- 1440×1000 的 After 几何（报告 `rows[].state` 保存完整盒模型）：两款游戏的 HUD 最高分位于 y≈129.39；贪食蛇为 1440×1000 视口截图，难度选择器从 y≈684.45 开始、`documentHeight = 1246`；俄罗斯方块为整页截图 1440×1445，难度选择器从 y≈1135.00 开始；`scrollWidth === clientWidth === 1440`。
- 320×640 的 After 几何：`scrollWidth === clientWidth === 320`，无横向滚动；贪食蛇整页 PNG 为 320×1864（HUD 最高分 y≈196.70，难度选择器 y≈1244.14），俄罗斯方块整页 PNG 为 320×2134（HUD 最高分 y≈196.70，难度选择器 y≈1762.34），均完整位于整页画面内且互不重叠。
- 320×640 的 Before 同样为整页截图：贪食蛇为 320×1864（显示旧值 `777`，选择器 y≈1244.14），俄罗斯方块为 320×2136（没有最高分 HUD，只有难度选择器，选择器 y≈1763.88）；与 After 使用同一视口、同一难度档、同一存储种子和同一 READY 状态。
- Before / After 每对同游戏同视口的 PNG 字节均不同：贪食蛇桌面与手机从 `777` 变为 `0`；俄罗斯方块桌面与手机从无最高分 HUD 变为「最高分 0」。

## Before / After 截图

| 游戏 | 阶段 | 1440×1000 | 320×640 |
| --- | --- | --- | --- |
| 贪食蛇 | Before（`c304abcd`） | ![贪食蛇 Before 1440×1000](./before-snake-best-1440x1000.png) | ![贪食蛇 Before 320×640 整页](./before-snake-best-320x640.png) |
| 贪食蛇 | After（`34bc2745`） | ![贪食蛇 After 1440×1000](./after-snake-best-1440x1000.png) | ![贪食蛇 After 320×640 整页](./after-snake-best-320x640.png) |
| 俄罗斯方块 | Before（`c304abcd`） | ![俄罗斯方块 Before 1440×1000 整页](./before-tetris-best-1440x1000.png) | ![俄罗斯方块 Before 320×640 整页](./before-tetris-best-320x640.png) |
| 俄罗斯方块 | After（`34bc2745`） | ![俄罗斯方块 After 1440×1000 整页](./after-tetris-best-1440x1000.png) | ![俄罗斯方块 After 320×640 整页](./after-tetris-best-320x640.png) |

## 文件与 sha256

文件均在 `evidence/plan-1314/`；PNG 尺寸为实际 IHDR 尺寸，sha256 为实际字节摘要，`capture-report.json` 的 `rows` 与下表逐项一致。

| 文件 | 阶段 / 游戏 | 视口 / PNG 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- |
| [`before-snake-best-1440x1000.png`](./before-snake-best-1440x1000.png) | Before · 贪食蛇 | 1440x1000 / 1440×1000 | 373361 | `18328089018fbfb54bb93c9dbd8d2a094d4a96c9e3ac3bc9c03669117bd25433` |
| [`before-snake-best-320x640.png`](./before-snake-best-320x640.png) | Before · 贪食蛇 | 320x640 / 320×1864 | 188901 | `106f6fbf67d55612376a24dc2dd6a3d2a50d64f51d1459eb5fd8c94f726a8bcc` |
| [`before-tetris-best-1440x1000.png`](./before-tetris-best-1440x1000.png) | Before · 俄罗斯方块 | 1440x1000 / 1440×1445 | 406047 | `203c04b9d343863ff4fca66ace5e642f9bacba825a55f922e4e68183a2a8d7d9` |
| [`before-tetris-best-320x640.png`](./before-tetris-best-320x640.png) | Before · 俄罗斯方块 | 320x640 / 320×2136 | 209322 | `e9114aa9eef8018225bff8b8bfae52187d787157894017a4eee0c0ed3c43a5b5` |
| [`after-snake-best-1440x1000.png`](./after-snake-best-1440x1000.png) | After · 贪食蛇 | 1440x1000 / 1440×1000 | 373410 | `7cdf31e3f3ed9d761e1c3bef098d5f3bebabe4ace7fd3f81995d140c8e44e6a3` |
| [`after-snake-best-320x640.png`](./after-snake-best-320x640.png) | After · 贪食蛇 | 320x640 / 320×1864 | 188647 | `0eabc7c8a1d60ae363f049ad230783e463414d877f9893865833b306ab89488a` |
| [`after-tetris-best-1440x1000.png`](./after-tetris-best-1440x1000.png) | After · 俄罗斯方块 | 1440x1000 / 1440×1445 | 406406 | `b107edfc3048a95fb3cd20fd1c4f3c811c0de8df4c89153ddab46a00888a2c49` |
| [`after-tetris-best-320x640.png`](./after-tetris-best-320x640.png) | After · 俄罗斯方块 | 320x640 / 320×2134 | 212445 | `6651ee2a5648f4d02d7d6ea7ecf1bf6b30794fbce32f736f974fcbed0b72290e` |

## 复现命令

采集容器内的脚本不会读取 git；先在宿主把两个固定提交归档展开到被忽略的 `.plan/` 目录，再通过仓库截图入口运行：

```sh
mkdir -p .plan/plan-1314-before .plan/plan-1314-after
git archive c304abcd9914dae5b18b99178b43da2b229076b7 | tar -x -C .plan/plan-1314-before
git archive 34bc274505cd8a2423053661e43cc04b4f97c7aa | tar -x -C .plan/plan-1314-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1314/capture.mjs
```

- 脚本默认使用 `127.0.0.1:4590`（Before）与 `4591`（After）预览端口，可用 `PREVIEW_PORT` 覆盖（After 使用 +1）；端口被占用时会在启动预览服务前报错，而不是连到别的服务。
- 脚本只为 `.plan/plan-1314-before` / `.plan/plan-1314-after` 建立指向本工作树 `node_modules` 的共享符号链接，不复制依赖；`.plan/` 被 `.gitignore` 忽略，任何临时文件都不提交。
- 所有八张图先写入 `.plan/plan-1314-captures/` 做 DOM 断言、尺寸与 sha256 校验；只有全部阶段、游戏、视口与断言通过后，才把八张 PNG 与 `capture-report.json` 逐个“先写 `.tmp` 再原子重命名”到本目录（逐文件原子，不是整组事务；任一采集 / 断言失败时不会发布任何文件）。
- 采集报告记录了固定 provenance、构建树、场景种子、难度档探针顺序与结果、每行断言名称、DOM 状态、盒模型、PNG 尺寸、字节数与 sha256。

## 守卫与边界

- `tests/unit/evidence-plan-1314.test.ts` 只读校验：目录文件清单（8 张 PNG + README + capture 脚本 + report + provenance 模块与类型声明 + 两份产品树清单）、PNG 签名 / IHDR 尺寸 / 实际 sha256 与报告和 README 一致、README 嵌入 8 张对比图与相对链接、provenance 常量与 manifest 自洽、报告中的阶段 / 游戏 / 视口 / 场景值 / 断言齐全、桌面 1440×1000（贪食蛇视口、俄罗斯方块整页）与手机 320×640 整页尺寸及 HUD / 难度选择器几何（无横向滚动、困难档选中、按钮 ≥44px、最高分与选择器完整位于画面内且不重叠、Before 俄罗斯方块无最高分 HUD）、README 的「不是 mockup」声明，以及 [`docs/screenshots/README.md`](../../docs/screenshots/README.md) 的本节索引与复采命令（并确认未复制新 PNG、未在 `capture-sha256-manifest*.json` 登记本 lane、未新增本目录截图表格行）。它还调用真实的 `assertPhaseMarkers` / `assertProductTrees`，用系统临时目录里的 fixture 验证错误阶段 / 缺文件会被拒绝、两棵树同时漂移会同时报告；并运行 provenance CLI 对漂移树与缺失树验证非 0 退出和恢复提示。它不启动浏览器、不运行容器、不构建，也不写仓库文件（临时 fixture 在系统临时目录创建并清理）。
- 本子任务的业务断言由既有 `src/games/snake/snake-view.test.ts`、`src/games/tetris/tetris-view.test.ts`、共享 `src/share/best-scores.test.ts` 与三套浏览器用例覆盖（按难度档读写、切档显示、刷新 / 重开保持、挑战 / 每日、旧值回退）；本证据 lane 只补充真实构建的视觉与几何对照，不修改游戏源码、共享契约、规则、计分、难度参数、seed、调试接缝、e2e、预算 / 计数文档或冻结的历史截图证据。
