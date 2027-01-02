# 贪食蛇与打砖块 large / xlarge 大字号 Before / After 证据（Issue #2399 / 子任务 t1）

本目录是 Issue #2399 子任务 t1 的真实应用 Before / After 视觉证据，覆盖贪食蛇（`src/games/snake/`）与打砖块（`src/games/breakout/`）的游戏级大字号适配：HUD、侧栏、操作表、提示、开始 / 续玩层、暂停 / 结算覆盖层与动作组、难度选择器、手柄提示与 announcer。Before 与 After 都由宿主上的固定提交归档还原产品树，在同一个固定 Playwright 容器里重新构建并用真实 Chromium 截图；没有 mock、没有手工改图、没有伪造基线。

## 固定产品 revision

| 阶段 | 产品提交 | 产品树 sha256 | 产品文件数 |
| --- | --- | --- | --- |
| Before | `d11de418ed4fbd340b3dc2888e278b8d7804f26d` | `657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd` | 204 |
| After | `7d94bd1bce002911e14adafcc51f0ce16b380a77` | `96d2f7a26124c3753244c2b281af2fbb87e80cef3ea6c9fa04e47246e475999a` | 208 |

- **Before 基线**：`d11de418ed4fbd340b3dc2888e278b8d7804f26d`（`d11de418`）。该基线还没有 `html[data-text-scale]` 规则与设置页的 `textScale` 契约；采集时正常打开页面后，在页面内把 `document.documentElement` 根字号设为 `24px`（xlarge 档根字号），复现当前大字号下的裁切与溢出。
- **After 产品提交**：`7d94bd1bce002911e14adafcc51f0ce16b380a77`（`7d94bd1b`，基于当时最新 `main`（`d36ba5ff`，含 #2442 与镇煞大字号 #2450）的本任务产品提交，先于证据与守卫提交）。本任务在该提交中为 `src/games/snake/snake.css` 与 `src/games/breakout/breakout.css` 追加 `html[data-text-scale="large" | "xlarge"]` 适配规则，并新增两款游戏的 CSS 契约测试（含宽矮 1440×700 的 overlay / stage 分支断言）。采集时在页面初始化前写入 `localStorage['playground:v1:settings.textScale'] = 'xlarge'`，由共享设置契约在 `<html>` 上写入 `data-text-scale="xlarge"` 并保持根字号 `24px`。
- **后续分支 head**：本任务后续的证据、守卫与测试提交只改 `evidence/`、`tests/`（以及 `src/games/{snake,breakout}/` 下被产品树排除的 `*.test.ts`），不触及 `scripts/lib/product-tree-provenance.mjs` 定义的产品树根（`index.html`、`package*.json`、`tsconfig.json`、`vite.config.ts`、`public`、`src` 与受控构建脚本）。证据提交时的产品树与 After 产品提交逐字节一致（`96d2f7a26124c3753244c2b281af2fbb87e80cef3ea6c9fa04e47246e475999a` / 208 个文件）。随后分支合入最新 `main` 时带入了其他游戏的大字号样式（如扫雷 CSS），因此合入后的分支 head 产品树不再与 After 产品提交逐字节相同，但 `src/games/snake/` 与 `src/games/breakout/` 的产品文件未改变，本目录的证据与采集报告仍对应上表固定的两棵产品树；PR 不提交 CI 生成的单测计数行，`README.md`、`docs/framework.md` 的预算数字与 `docs/score-baseline.json` 的基线字节按本分支实测构建同步提交。
- **证据提交**：本目录、采集报告与只读守卫在后续证据提交入库；证据提交不改变产品树。PR 描述中的 Before / After 证据链接必须固定到包含本目录的完整 commit SHA 或 `main` 并验证返回 200。
- **重采审计**：本目录的 12 张截图、`capture-report.json` 与 `capture.mjs` 已在固定容器内按本 README 的复采命令从两棵固定归档树重新构建并采集（构建日志显示 `building before (d11de418)` 与 `building after (7d94bd1b)`）。`7d94bd1b` 基于 `d36ba5ff`（含俄罗斯方块与 2048 大字号提交 #2442 与镇煞大字号 #2450），产品树 digest 为 `96d2f7a26124c3753244c2b281af2fbb87e80cef3ea6c9fa04e47246e475999a` / 208 个文件。采集环境与场景完全固定；当前报告与截图来自 `7d94bd1b` 归档。

## 采集环境与场景

- 固定 Playwright 容器镜像：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，平台 `linux/amd64`，Playwright `1.64.1`，Chromium `156.0.8078.80`，Node `v26.13.0`。
- 浏览器上下文：DPR `1`、`colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN`、`timezone: UTC`，固定时钟 `2026-12-28T12:00:00.000Z`。
- 同一场景、视口下 Before / After 使用完全相同的上下文、页面和状态；页面均停留在滚动位置顶部。After 使用 `settings.textScale='xlarge'`，Before 在页面把根字号设为 `24px`。

| 场景 id | 路由 | 说明 |
| --- | --- | --- |
| `snake-ready` | `#/games/snake?debug=1&seed=1&food=0,0` | 贪食蛇开始层：HUD、侧栏、操作表、提示、难度选择器、开始覆盖层与 announcer |
| `snake-gameover` | `#/games/snake?debug=1&seed=1&food=0,0` | 贪食蛇结算覆盖层与动作组：点击开始后按 `ArrowUp` 撞墙，显示再来一局、保存战报、挑战、成就反馈 |
| `breakout-ready` | `#/games/breakout?debug=1&seed=99` | 打砖块开始层：HUD、侧栏、操作表、提示、难度选择器、开始覆盖层与 announcer |
| `breakout-gameover` | `#/games/breakout?debug=1&lives=1&ball=240,700,0,680` | 打砖块结算覆盖层与动作组：一条命且小球落在挡板下方，自动结算并显示共享动作 |

## 截图清单

| 文件 | 阶段 | 场景 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | ---: | --- |
| [`before-snake-ready-320x640.png`](before-snake-ready-320x640.png) | Before | `snake-ready` | 320×640 | 135877 | `345a204ce0130122eac44e5732945632cb36e9da7007045daccb59ef61e0e93f` |
| [`before-snake-gameover-320x640.png`](before-snake-gameover-320x640.png) | Before | `snake-gameover` | 320×640 | 125197 | `4ef3604528579652a0b2b924aef33ed1421ea1394968334936b190591fef4a03` |
| [`before-snake-ready-1440x1000.png`](before-snake-ready-1440x1000.png) | Before | `snake-ready` | 1440×1000 | 454200 | `b49452e46e2e3e97a7fca8d9688fdf19b3605b0b3009a4d27ed0630b737ae430` |
| [`before-breakout-ready-320x640.png`](before-breakout-ready-320x640.png) | Before | `breakout-ready` | 320×640 | 142201 | `5067ba5d9de6a6fc71b8f1af6cf03ec2c4091db8b7b54523dfb736b9ab2f47ac` |
| [`before-breakout-gameover-320x640.png`](before-breakout-gameover-320x640.png) | Before | `breakout-gameover` | 320×640 | 125133 | `ff0c36e8c9e691184ec3d29dd617a112542e03691587f38014ad7a02e1e78d6f` |
| [`before-breakout-ready-1440x1000.png`](before-breakout-ready-1440x1000.png) | Before | `breakout-ready` | 1440×1000 | 430001 | `2c3531a281e65ce0de9fafb4050873cc0fed358594d39a3408e6bfb7592e91fc` |
| [`after-snake-ready-320x640.png`](after-snake-ready-320x640.png) | After | `snake-ready` | 320×640 | 119787 | `0c4829869f2a9b55fa6e59377e7ef81fc424b220f78d259d27588b53736d4b39` |
| [`after-snake-gameover-320x640.png`](after-snake-gameover-320x640.png) | After | `snake-gameover` | 320×640 | 122708 | `32963118e4cc88750b9b0877c54ea87cb6a3522e72e8096cfe97b1bf14eac4c8` |
| [`after-snake-ready-1440x1000.png`](after-snake-ready-1440x1000.png) | After | `snake-ready` | 1440×1000 | 437307 | `75dbcfb6eadc35d4bee76c3e9e89dde31f0459f19308945c8f8ebc4f2439e2f6` |
| [`after-breakout-ready-320x640.png`](after-breakout-ready-320x640.png) | After | `breakout-ready` | 320×640 | 123074 | `f6bad665d771f0b486d0d3901d9f86b76538ed1651beff9c837570824ec86894` |
| [`after-breakout-gameover-320x640.png`](after-breakout-gameover-320x640.png) | After | `breakout-gameover` | 320×640 | 124680 | `1f461bf09ec0d99c48ff901ca1d1694a5c08a1d4b108ad5d6cd748eef16fcde9` |
| [`after-breakout-ready-1440x1000.png`](after-breakout-ready-1440x1000.png) | After | `breakout-ready` | 1440×1000 | 430594 | `83bb633f9f31437024e1ce62da223265be80008af8a6b3c1d81581b030d97b0b` |

全部 6 组同场景、同视口的 Before / After 截图字节都不同，且 canvas 逻辑尺寸与像素尺寸在每组中保持不变：

| 场景 | 视口 | Before 文件 | After 文件 | 字节不同 | canvas 尺寸（Before = After） |
| --- | --- | --- | --- | --- | --- |
| `snake-ready` | 320×640 | [`before-snake-ready-320x640.png`](before-snake-ready-320x640.png) | [`after-snake-ready-320x640.png`](after-snake-ready-320x640.png) | 是 | 294×294 |
| `snake-gameover` | 320×640 | [`before-snake-gameover-320x640.png`](before-snake-gameover-320x640.png) | [`after-snake-gameover-320x640.png`](after-snake-gameover-320x640.png) | 是 | 294×294 |
| `snake-ready` | 1440×1000 | [`before-snake-ready-1440x1000.png`](before-snake-ready-1440x1000.png) | [`after-snake-ready-1440x1000.png`](after-snake-ready-1440x1000.png) | 是 | 678×678 |
| `breakout-ready` | 320×640 | [`before-breakout-ready-320x640.png`](before-breakout-ready-320x640.png) | [`after-breakout-ready-320x640.png`](after-breakout-ready-320x640.png) | 是 | 292×440 |
| `breakout-gameover` | 320×640 | [`before-breakout-gameover-320x640.png`](before-breakout-gameover-320x640.png) | [`after-breakout-gameover-320x640.png`](after-breakout-gameover-320x640.png) | 是 | 292×440 |
| `breakout-ready` | 1440×1000 | [`before-breakout-ready-1440x1000.png`](before-breakout-ready-1440x1000.png) | [`after-breakout-ready-1440x1000.png`](after-breakout-ready-1440x1000.png) | 是 | 428×643 |

## 断言范围

- **每张截图**都断言：根字号为 `24px`；`html[data-text-scale]` 与 `localStorage` 档位符合阶段契约（Before 均为 `null`，After 均为 `xlarge`）；页面渲染了请求的场景（覆盖层可见、标题匹配、动作按钮数量足够）；页面没有 `pageerror`、没有 `console.error`、没有 fetch / XHR / WebSocket 请求；截图像素尺寸等于命名视口；announcer 仍是视觉隐藏的 `absolute` + `overflow: hidden`；canvas 后备尺寸与基线一致（贪食蛇 294×294 / 678×678，打砖块 292×440 / 428×643）；Before 页面 body 保持 `16px`，After 跟随共享设置契约的 `24px`。
- **Before** 断言：320×640 下页面仍有横向溢出（根 `scrollWidth` 355 > `clientWidth` 320）；开始层覆盖层仍是 `position: absolute` 的 grid、未做内部滚动，开始按钮落在 320×640 视口之外（贪食蛇 top 625.3 / bottom 682.6，打砖块 top 664.1 / bottom 721.4）；结算层仍是旧的 flex 布局，贪食蛇结算动作仍是两列（`127px 127px`）；`.control-list dd`、`.snake-hint` / `.breakout-hint` 与难度按钮仍是默认 `overflow-wrap: normal`。
- **After** 断言：页面没有横向滚动（根 `scrollWidth` = `clientWidth`），`#view` 内没有元素横向溢出视口；全部游戏按钮高度 ≥ 44px，横向在视口内且没有横向裁切（320px 视口下难度按钮可位于首屏下方；覆盖层动作按钮完整位于视口内）；覆盖层在 320×640 提升为 `position: fixed` 全屏滚动层（`inset: 0`、`overflow-y: auto`），在 1440×1000 保持 `position: absolute` 的 flex 滚动层；覆盖层卡片、动作区和全部动作按钮（开始 / 继续、再来一局、保存战报、发起挑战等）完整位于视口内，动作组为单列，卡片与动作区没有内部横向滚动；`heading`、主舞台、侧栏、触屏提示之间互不重叠；操作表、提示与难度按钮使用 `overflow-wrap: anywhere`，提示与难度按钮字号随根字号缩放（计算字号 > 16px）；难度按钮 3 个且全部 ≥ 44px。
- 报告中的 3 条汇总断言（12 张单图断言全部通过、每组 Before / After 字节不同、每组 canvas 尺寸不变）也必须通过。

## 复现

在仓库根的生成工作树中执行：

```sh
mkdir -p .plan/plan-2399-snake-breakout-before .plan/plan-2399-snake-breakout-after
git archive d11de418ed4fbd340b3dc2888e278b8d7804f26d | tar -x -C .plan/plan-2399-snake-breakout-before
git archive 7d94bd1bce002911e14adafcc51f0ce16b380a77 | tar -x -C .plan/plan-2399-snake-breakout-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2399-snake-breakout/capture.mjs
```

脚本先按固定 sha256 与文件数校验两棵树（Before `657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd` / 204 个文件，After `96d2f7a26124c3753244c2b281af2fbb87e80cef3ea6c9fa04e47246e475999a` / 208 个文件），再在容器中分别构建并启动本地 preview，按固定场景重新生成 12 张 PNG 与 `capture-report.json`。Before 基线提交已在 `main` 历史中；After 产品提交是本任务分支上的产品提交（当前 PR 分支历史保留该提交），复现时需要该提交对象在当前仓库对象库中可用。

只读证据守卫单测：

```sh
npm run test:unit -- tests/unit/evidence-plan-2399-snake-breakout.test.ts
```

守卫只读取已提交的 PNG / JSON / README / 脚本与当前仓库对象库，不启动浏览器、不构建、不运行容器；它固定两棵产品树的提交、sha256 与文件数，固定 12 张 PNG 的字节数、尺寸与 sha256，固定场景 / 视口矩阵、canvas 尺寸、Before / After 布局断言、README 表格与复现 pins，并在对象可用时从 git 归档重建两棵产品树核对 digest。

## 目录边界

本目录只包含 `capture.mjs`、`capture-report.json`、本 README 与 12 张应用截图；不向 `docs/screenshots/` 复制 PNG、不新增该目录的截图表格行，也不改 `capture-sha256-manifest*.json` 或历史 PNG。`docs/screenshots/README.md` 的索引登记由 t5 统一承接，本任务不改该文件，证据守卫也不断言该索引章节；本任务不提交 CI 生成的单测计数片段（`README.md`、`docs/framework.md`、`docs/snake-design.md`、`docs/score-baseline.json` 的计数行由 CI 生成并在工作树中校验）；`README.md`、`docs/framework.md` 的预算数字与 `docs/score-baseline.json` 的基线字节按本分支实测构建同步提交。守卫单测位于 `tests/unit/evidence-plan-2399-snake-breakout.test.ts`，只读校验本目录证据、固定产品树与复采命令。
