# 镇煞 large / xlarge 大字号 Before / After 证据（Issue #2399 / 子任务 t3）

本目录是 Issue #2399 子任务 t3 的真实应用 Before / After 视觉证据，覆盖镇煞（`src/games/zhen-sha/`）的游戏级大字号适配：手势与键位列表、状态卡、tutorial-hint、幽灵行、难度 / 结算动作组、覆盖层与 announcer。Before 与 After 都由宿主上的固定提交归档还原产品树，在同一个固定 Playwright 容器里重新构建并用真实 Chromium 截图；没有 mock、没有手工改图、没有伪造基线。

## 固定产品 revision

| 阶段 | 产品提交 | 产品树 sha256 | 产品文件数 |
| --- | --- | --- | --- |
| Before | `d11de418ed4fbd340b3dc2888e278b8d7804f26d` | `657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd` | 204 |
| After | `62ddcc839ffd90dd210a540f6d35352a88231ac7` | `9102526e503bb1c30c0bae4d6bbf49ea7be20ccd2415b93c38e2220545a06780` | 207 |

- **Before 基线**：`d11de418ed4fbd340b3dc2888e278b8d7804f26d`（`d11de418`，早于共享 `textScale` 设置契约的 #2399 系列基线提交，并非镇煞产品改动前的直接父提交；因此 Before / After 的差异不止包含镇煞自身的样式改动）。该基线还没有 `html[data-text-scale]` 规则与设置页的 `textScale` 契约；采集时正常打开页面后，在页面内把 `document.documentElement` 根字号设为 `24px`（xlarge 档根字号），不写入 `textScale` 设置，复现当前大字号下镇煞的横向溢出与结算层裁切。
- **After 产品提交**：`62ddcc839ffd90dd210a540f6d35352a88231ac7`（`62ddcc83`，当前 `main` 上合并旧 PR #2450 的提交）。它的产品树根包含镇煞 `html[data-text-scale="large" | "xlarge"]` CSS 适配规则与 `large-text-css-helpers.ts`（同产品树由旧 PR #2450 合入 main；#2456 的 CI 工具链改动不在产品树根内）。同一提交还包含 CSS 契约单测 `src/games/zhen-sha/large-text-css.test.ts` 与 `docs/zhen-sha-production-size.json` 尺寸快照；二者不在 `scripts/lib/product-tree-provenance.mjs` 定义的产品树摘要范围内（`*.test.ts` 被排除，`docs/` 不属于产品树根）。该适配不改变 canvas 逻辑尺寸、规则、计分、难度参数、存储键、键盘 / 手柄契约或文案；本任务 t3 只更新证据与守卫。采集时在页面初始化前写入 `localStorage['playground:v1:settings.textScale'] = 'xlarge'`，由共享设置契约在 `<html>` 上写入 `data-text-scale="xlarge"` 并保持根字号 `24px`。
- **最终 head 产品树**：本任务后续证据与守卫提交只改 `evidence/` 与 `tests/`，不触及 `scripts/lib/product-tree-provenance.mjs` 定义的产品树根（`index.html`、`package*.json`、`tsconfig.json`、`vite.config.ts`、`public`、`src` 与受控构建脚本），因此本任务最终 PR head 的产品树与 After 产品提交 `62ddcc83` 逐字节一致（`9102526e503bb1c30c0bae4d6bbf49ea7be20ccd2415b93c38e2220545a06780` / 207 个文件）。
- **证据提交**：本目录、采集报告与只读守卫在本任务的证据提交入库；证据提交不改变产品树，因此最终 PR head 产品树与 After 产品提交逐字节一致。PR 描述中的 Before / After 证据链接固定到本目录证据提交的完整 commit SHA 或 `main`，并验证返回 200。
- **当前报告来源**：当前 `capture-report.json` 与 20 张 PNG 由本 README 的复采命令从两棵固定归档树重新构建并采集（构建日志显示 `building before (d11de418)` 与 `building after (62ddcc83)`）；教程场景没有 debug seam，脚本在提示显示并完成首帧绘制后停止其墙钟 `requestAnimationFrame` 调度并用定时器等待稳定，再截图；该稳定性处理不改变应用 DOM、样式或状态。

## 采集环境与场景

- 固定 Playwright 容器镜像：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，平台 `linux/amd64`，Playwright `1.64.1`，Chromium `156.0.8078.80`，Node `v26.13.0`。
- 浏览器上下文：DPR `1`、`colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN`、`timezone: UTC`，固定时钟 `2026-12-28T12:00:00.000Z`。
- 同一场景、视口下 Before / After 使用完全相同的上下文、页面和状态；页面均停留在滚动位置顶部。After 使用 `settings.textScale='xlarge'`，Before 在页面把根字号设为 `24px`。

| 场景 id | 路由 | 说明 |
| --- | --- | --- |
| `playing` | `#/games/zhen-sha?debug=1` | 镇煞进行中（HUD、状态卡、手势与键位列表、操作表、侧栏说明与 announcer） |
| `tutorial` | `#/games/zhen-sha` | 镇煞首次进入（阶段内 tutorial-hint 提示环与文案） |
| `ghost` | `#/games/zhen-sha?debug=1&ghost=eyJ2ZXJzaW9uIjoxLCJzZWVkIjo3LCJmaXJzdFRlbGVncmFwa…` | 镇煞幽灵回放（状态卡内幽灵行与领先文案） |
| `settlement` | `#/games/zhen-sha?debug=1` | 镇煞结算覆盖层与动作组（再来一局、保存战绩符、返回大厅、挑战、幽灵、成就反馈） |
| `resume` | `#/games/zhen-sha?debug=1` | 镇煞继续上一局提示（覆盖层卡片与继续 / 重新开始按钮） |

## 截图清单

| 文件 | 阶段 | 场景 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | ---: | --- |
| [`before-playing-320x640.png`](before-playing-320x640.png) | Before | `playing` | 320×640 | 155990 | `259aa215b8993725617cf4a2406887dcf96ffc0c6957f350c99537e9ba33da12` |
| [`before-playing-1440x1000.png`](before-playing-1440x1000.png) | Before | `playing` | 1440×1000 | 650837 | `d1c97710db652546ab10c192899e2fadd6c02e662223dd0dab6de989c48eaf80` |
| [`before-tutorial-320x640.png`](before-tutorial-320x640.png) | Before | `tutorial` | 320×640 | 156307 | `da27debb19380e44c1303d47eebac67ebced98b7e011099746422cfe7794fc6f` |
| [`before-tutorial-1440x1000.png`](before-tutorial-1440x1000.png) | Before | `tutorial` | 1440×1000 | 690347 | `5b7fcd93bddea222c40e0178f5e1dd09101853ec76125544e1e859e7d19c4cf1` |
| [`before-ghost-320x640.png`](before-ghost-320x640.png) | Before | `ghost` | 320×640 | 156721 | `e21bbceb8d275e74a48cfbe70c8bcd6f1cf9d1cd4e58aab4f0c5844596568a1b` |
| [`before-ghost-1440x1000.png`](before-ghost-1440x1000.png) | Before | `ghost` | 1440×1000 | 650370 | `0037539e1eea9db5958ee5f6dd9d98f16bc3028d048f1cccacfa3c9e16811ddc` |
| [`before-settlement-320x640.png`](before-settlement-320x640.png) | Before | `settlement` | 320×640 | 70693 | `381bcad4095f601f6d272eae3f15b125025b105f5260b84c774f388c0d4b5f39` |
| [`before-settlement-1440x1000.png`](before-settlement-1440x1000.png) | Before | `settlement` | 1440×1000 | 417425 | `2685988eb129bd7de0bd6a079850474a4c4e077150171d951620b8a4b905a431` |
| [`before-resume-320x640.png`](before-resume-320x640.png) | Before | `resume` | 320×640 | 90642 | `f623a15211e721b6ed0608e2f74354804bd474b725f0965816c70c394fa1c69a` |
| [`before-resume-1440x1000.png`](before-resume-1440x1000.png) | Before | `resume` | 1440×1000 | 442670 | `b9787a7ac362860bf2c49c0739ac9c5af44347f7cf6661ca7b356dfe3d74c2b1` |
| [`after-playing-320x640.png`](after-playing-320x640.png) | After | `playing` | 320×640 | 154227 | `37a9f5d5e24abc49fce50f24a5f300c871f8c6e18d22770ef826326b07090ce8` |
| [`after-playing-1440x1000.png`](after-playing-1440x1000.png) | After | `playing` | 1440×1000 | 650496 | `970fa4a68716958a32325c88d2c0dee1ca03d5d27d10139a897a103106595e18` |
| [`after-tutorial-320x640.png`](after-tutorial-320x640.png) | After | `tutorial` | 320×640 | 157451 | `90eaf9122ae5eaebc6f2058367cd6025e3f231e5910edd983d17e379c0dc139a` |
| [`after-tutorial-1440x1000.png`](after-tutorial-1440x1000.png) | After | `tutorial` | 1440×1000 | 660271 | `c4dd69abe5215876e41f4c0cea54e74d68cf398eac7d6702835e8be283f317b7` |
| [`after-ghost-320x640.png`](after-ghost-320x640.png) | After | `ghost` | 320×640 | 147745 | `675b7a6f2f679138464749093e5e57147e6da7653b75b7e3fec4acfc0eba55f4` |
| [`after-ghost-1440x1000.png`](after-ghost-1440x1000.png) | After | `ghost` | 1440×1000 | 624150 | `8afe31f4796af7dfc8505a2ccc303257aaae9aedd6744b88fe176e760ed9ba1b` |
| [`after-settlement-320x640.png`](after-settlement-320x640.png) | After | `settlement` | 320×640 | 78270 | `504308dc4ff3a1381ed4bc47757b920389a8f3c74007a0d5412b714939ab6023` |
| [`after-settlement-1440x1000.png`](after-settlement-1440x1000.png) | After | `settlement` | 1440×1000 | 445470 | `187722069602cd7d5c27dbf0a840e61ad934d12fd1fcb2e05f1e1f8567c14eca` |
| [`after-resume-320x640.png`](after-resume-320x640.png) | After | `resume` | 320×640 | 67783 | `06fbec9c2d9e9af61181426e5d4313b23c064c56ff19198024fa8ea1e6e433c2` |
| [`after-resume-1440x1000.png`](after-resume-1440x1000.png) | After | `resume` | 1440×1000 | 438179 | `44fd3aeff299a8b635a4fbabba4720ba15a4f2c6f35f30bdf70e0a8cb2691ddd` |

全部 10 组同场景、同视口的 Before / After 截图字节都不同，且 canvas 后备尺寸在每组中保持不变（逻辑舞台始终为 360×560）：

| 场景 | 视口 | Before 文件 | After 文件 | 字节不同 | canvas 尺寸（Before = After） |
| --- | --- | --- | --- | --- | --- |
| `playing` | 320×640 | [`before-playing-320x640.png`](before-playing-320x640.png) | [`after-playing-320x640.png`](after-playing-320x640.png) | 是 | 360×560（Before = After） |
| `playing` | 1440×1000 | [`before-playing-1440x1000.png`](before-playing-1440x1000.png) | [`after-playing-1440x1000.png`](after-playing-1440x1000.png) | 是 | 360×560（Before = After） |
| `tutorial` | 320×640 | [`before-tutorial-320x640.png`](before-tutorial-320x640.png) | [`after-tutorial-320x640.png`](after-tutorial-320x640.png) | 是 | 360×560（Before = After） |
| `tutorial` | 1440×1000 | [`before-tutorial-1440x1000.png`](before-tutorial-1440x1000.png) | [`after-tutorial-1440x1000.png`](after-tutorial-1440x1000.png) | 是 | 360×560（Before = After） |
| `ghost` | 320×640 | [`before-ghost-320x640.png`](before-ghost-320x640.png) | [`after-ghost-320x640.png`](after-ghost-320x640.png) | 是 | 360×560（Before = After） |
| `ghost` | 1440×1000 | [`before-ghost-1440x1000.png`](before-ghost-1440x1000.png) | [`after-ghost-1440x1000.png`](after-ghost-1440x1000.png) | 是 | 360×560（Before = After） |
| `settlement` | 320×640 | [`before-settlement-320x640.png`](before-settlement-320x640.png) | [`after-settlement-320x640.png`](after-settlement-320x640.png) | 是 | 360×560（Before = After） |
| `settlement` | 1440×1000 | [`before-settlement-1440x1000.png`](before-settlement-1440x1000.png) | [`after-settlement-1440x1000.png`](after-settlement-1440x1000.png) | 是 | 360×560（Before = After） |
| `resume` | 320×640 | [`before-resume-320x640.png`](before-resume-320x640.png) | [`after-resume-320x640.png`](after-resume-320x640.png) | 是 | 360×560（Before = After） |
| `resume` | 1440×1000 | [`before-resume-1440x1000.png`](before-resume-1440x1000.png) | [`after-resume-1440x1000.png`](after-resume-1440x1000.png) | 是 | 360×560（Before = After） |

## 断言范围

- **每张截图**都断言：根字号为 `24px`；`html[data-text-scale]` 与 `localStorage` 档位符合阶段契约（Before 均为 `null`，After 均为 `xlarge`）；请求的场景标记符合预期（进行中无覆盖层且至少 3 行；教程显示包含“等它出手”的提示；幽灵场景断言幽灵行可见、行文案包含“幽灵”且状态文案非空；结算覆盖层可见且含 6 个动作与挑战 / 幽灵 / 成就入口；继续提示含 2 个选择）；页面没有 `pageerror`、没有 `console.error`、没有 fetch / XHR / WebSocket 请求；截图像素尺寸等于命名视口；announcer 仍是视觉隐藏的 `absolute` + `overflow: hidden`；canvas 后备尺寸始终为 360×560；报告同时记录 body 计算字号（Before `16px`、After 跟随共享设置契约的 `24px`，作为数据字段而非逐图断言）。
- **Before** 断言：320×640 下页面仍有横向溢出（根 `scrollWidth` 355 > `clientWidth` 320，进行中 / 教程 / 幽灵 / 结算 / 继续五类场景均复现）；进行中与幽灵场景的 HUD 与状态行仍是 `nowrap`；首次进入提示文案字号已随 24px 根字号变大（报告记录其 `overflow-wrap` 为 `normal`，After 断言才要求 `anywhere`）；结算层在 320×640 为 `position: fixed`、在 1440×1000 为 `position: absolute`，仍是旧的 `340px` 卡片 / `150px` 或 `260px` 印章 / 纵向堆叠的统计单元格 / 首行三个固定动作、后续整行的挑战 / 幽灵 / 成就动作；结算覆盖层存在内部纵向裁切（320×640 `scrollHeight` 824 > `clientHeight` 640，1440×1000 `scrollHeight` 1008 > `clientHeight` 651），动作按钮落在视口之外。
- **After** 断言：页面没有横向滚动（根 `scrollWidth` = `clientWidth`），`#view` 内没有元素横向溢出视口、没有元素有内部横向溢出；全部游戏按钮与链接高度 ≥ 44px，命中区在视口内且没有横向裁切；覆盖层在 320×640 提升为 `position: fixed` 全屏滚动层（`overflow-x: hidden`、`overflow-y: auto`、`overscroll-behavior: contain`、`z-index: 40`），在 1440×1000 保持 `position: absolute` 的 flex 滚动层；覆盖层滚动容器在两种视口都无内部纵向滚动（320×640 `scrollHeight` 640 = `clientHeight` 640，1440×1000 `651` = `651`），覆盖层卡片也完整位于视口内且无内部纵向滚动（结算卡片 `clientHeight` = `scrollHeight` 605 / 609，继续卡片 229 / 191），卡片与动作区使用 `overflow-wrap: anywhere`；结算印章缩小为 96px（320×640）/ 120px（1440×1000），统计区为两列 `minmax(0, 1fr)` 的横向可换行单元格（padding `3px 6px`、gap `4px 6px`），动作组 `gap: 5px`、`min-width: 0`、`max-width: 100%`（首行三个固定动作，后续动作整行或双列），全部 6 个动作按钮在视口内且 ≥44px；继续提示的 2 个选择也完整位于视口内且 ≥44px；手机视口的提示列表移到舞台下方（单列、三项，字号 >16px 且 `overflow-wrap: anywhere`），桌面视口显示完整舞台并把侧栏重排为 `minmax(0, 1fr) minmax(0, 20rem)` 网格；HUD、状态卡、提示、手势与键位列表、侧栏行、教程文案与说明文案都使用可换行布局，标题 / 舞台 / 提示 / 主栏 / 侧栏互不重叠。
- 报告中的 3 条汇总断言（20 张单图断言全部通过、每组 Before / After 字节不同、每组 canvas 尺寸不变）也必须通过。

## 复现

在仓库根的生成工作树中执行：

```sh
mkdir -p .plan/plan-2399-zhen-sha-before .plan/plan-2399-zhen-sha-after
git archive d11de418ed4fbd340b3dc2888e278b8d7804f26d | tar -x -C .plan/plan-2399-zhen-sha-before
git archive 62ddcc839ffd90dd210a540f6d35352a88231ac7 | tar -x -C .plan/plan-2399-zhen-sha-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2399-zhen-sha/capture.mjs
```

脚本先按固定 sha256 与文件数校验两棵树（Before `657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd` / 204 个文件，After `9102526e503bb1c30c0bae4d6bbf49ea7be20ccd2415b93c38e2220545a06780` / 207 个文件），再在容器中分别构建并启动本地 preview，按固定场景重新生成 20 张 PNG 与 `capture-report.json`。Before 基线提交与 After 产品提交都在 `main` 历史中，复现时直接从仓库对象库归档即可；守卫单测会重建两棵产品树核对 digest。

只读证据守卫单测：

```sh
npm run test:unit -- tests/unit/evidence-plan-2399-zhen-sha.test.ts
```

守卫只读取已提交的 PNG / JSON / README / 脚本与当前仓库对象库，不启动浏览器、不构建、不运行容器；它固定两棵产品树的提交、sha256 与文件数，固定 20 张 PNG 的字节数、尺寸与 sha256，固定场景 / 视口矩阵、canvas 尺寸、Before / After 布局断言、README 表格与复现 pins，在对象可用时从 git 归档重建两棵产品树核对 digest。

## 目录边界

本目录只包含 `capture.mjs`、`capture-report.json`、本 README 与 20 张应用截图；不向 `docs/screenshots/` 复制 PNG、不新增该目录的截图表格行，也不改 `capture-sha256-manifest*.json` 或历史 PNG。本任务不改 `docs/screenshots/README.md`（该文件的证据索引登记由 #2399 汇总索引任务统一承接），不提交 CI 生成的单测计数与预算文档片段；`docs/zhen-sha-production-size.json` 由 `npm run sync:zhen-sha-size` 同步。守卫单测位于 `tests/unit/evidence-plan-2399-zhen-sha.test.ts`，只断言本目录与固定产品 provenance，不断言 `docs/screenshots/README.md` 的索引章节。
