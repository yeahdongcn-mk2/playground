# 镇煞 large / xlarge 大字号 Before / After 证据（Issue #2399 / 子任务 t1）

本目录是 Issue #2399 子任务 t1 的真实应用 Before / After 视觉证据，覆盖镇煞（`src/games/zhen-sha/`）的游戏级大字号适配：手势与键位列表、状态卡、tutorial-hint、幽灵行、难度 / 结算动作组、覆盖层与 announcer。Before 与 After 都由宿主上的固定提交归档还原产品树，在同一个固定 Playwright 容器里重新构建并用真实 Chromium 截图；没有 mock、没有手工改图、没有伪造基线。

## 固定产品 revision

| 阶段 | 产品提交 | 产品树 sha256 | 产品文件数 |
| --- | --- | --- | --- |
| Before | `5dba1f3748054ff08e2c2bebb0c65608e2bd55c5` | `1ff50d5cfea59cf6716c140aa1342cd4dba7df89e277727b1111588e5a19e6cb` | 206 |
| After | `9b95cc3251436b8381a1244dd7572769d9fecd3f` | `9102526e503bb1c30c0bae4d6bbf49ea7be20ccd2415b93c38e2220545a06780` | 207 |

- **Before 基线**：`5dba1f3748054ff08e2c2bebb0c65608e2bd55c5`（`5dba1f37`，最新 `main` 基线，含 #2442 俄罗斯方块与 2048 的大字号适配）。该基线已有共享 `textScale` 设置契约与其它游戏的 `html[data-text-scale]` 规则，但镇煞尚无 large / xlarge 适配规则；采集时正常打开页面后，在页面内把 `document.documentElement` 根字号设为 `24px`（xlarge 档根字号），不写入 `textScale` 设置，复现当前大字号下镇煞的横向溢出与结算层裁切。
- **After 产品提交**：`9b95cc3251436b8381a1244dd7572769d9fecd3f`（`9b95cc32`，本任务 rebase 到最新 `main` 后的最终产品树提交，先于后续证据、守卫与预算文档提交）。它基于 `main` 的 `5dba1f37`（#2442 俄罗斯方块与 2048 large/xlarge 大字号排版、样式契约测试与证据），树内包含 rebase 后 `37cfef59` / `accc0dd1` 的 `html[data-text-scale="large" | "xlarge"]` CSS 适配、`src/games/zhen-sha/large-text-css.test.ts` 与 `large-text-css-helpers.ts`；`9b95cc32` 为 helper 补齐 `:has(...)` / `:not(...)` 评估与可证伪断言，不改变产品行为。该提交不改变 canvas 逻辑尺寸、规则、计分、难度参数、存储键、键盘 / 手柄契约或文案。采集时在页面初始化前写入 `localStorage['playground:v1:settings.textScale'] = 'xlarge'`，由共享设置契约在 `<html>` 上写入 `data-text-scale="xlarge"` 并保持根字号 `24px`。
- **最终 head 产品树**：本任务后续的证据、守卫与预算文档提交只改 `evidence/`、`tests/`、`docs/`、`README.md`，不触及 `scripts/lib/product-tree-provenance.mjs` 定义的产品树根（`index.html`、`package*.json`、`tsconfig.json`、`vite.config.ts`、`public`、`src` 与受控构建脚本），因此本任务最终 head 的产品树与 After 产品提交逐字节一致（`9102526e503bb1c30c0bae4d6bbf49ea7be20ccd2415b93c38e2220545a06780` / 207 个文件）。
- **证据提交**：本目录、采集报告与只读守卫在后续证据提交入库；证据提交不改变产品树，因此最终 head 产品树与 After 产品提交逐字节一致。PR 描述中的 Before / After 证据链接固定到本目录证据提交的完整 commit SHA 或 `main`，并验证返回 200。
- **当前报告来源**：当前 `capture-report.json` 与 20 张 PNG 由本 README 的复采命令从两棵固定归档树重新构建并采集（构建日志显示 `building before (5dba1f37)` 与 `building after (9b95cc32)`）；教程场景没有 debug seam，脚本在提示显示并完成首帧绘制后停止其墙钟 `requestAnimationFrame` 调度并用定时器等待稳定，再截图；该稳定性处理不改变应用 DOM、样式或状态。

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
| [`before-playing-320x640.png`](before-playing-320x640.png) | Before | `playing` | 320×640 | 155350 | `b236926450cec81cc7760a2bf233d304c556b5c32b783055abec7dceeb576bb6` |
| [`before-playing-1440x1000.png`](before-playing-1440x1000.png) | Before | `playing` | 1440×1000 | 651664 | `26d4fced3e56034b55866fa7d7fceb8e3bf829337b6ffa33388ef980dfeabe71` |
| [`before-tutorial-320x640.png`](before-tutorial-320x640.png) | Before | `tutorial` | 320×640 | 155598 | `e98cde71427cdbf0749040bde8874d16d9af1c0b93777f5608b3fcb0a09882f5` |
| [`before-tutorial-1440x1000.png`](before-tutorial-1440x1000.png) | Before | `tutorial` | 1440×1000 | 690965 | `78e110156e0816c90d729a91be747dcbfcb6f7360416b8c2c9de653e297a6546` |
| [`before-ghost-320x640.png`](before-ghost-320x640.png) | Before | `ghost` | 320×640 | 156035 | `85eafaa2807cb03b58f09f60142f462cfcc775ed94deb4b64d455a0567a2ca06` |
| [`before-ghost-1440x1000.png`](before-ghost-1440x1000.png) | Before | `ghost` | 1440×1000 | 651844 | `b2b22e30f54aa728e37742d7a2924cabbac8d3c2f0af1c50d7bf8be993aa9c04` |
| [`before-settlement-320x640.png`](before-settlement-320x640.png) | Before | `settlement` | 320×640 | 70421 | `3a7bdf78ad998bc89d0484bbba54591a4044fb481bfc7409b9cfd233bbff4e46` |
| [`before-settlement-1440x1000.png`](before-settlement-1440x1000.png) | Before | `settlement` | 1440×1000 | 418206 | `278b562b0035383afff030c5d6ad98b8c31d362050b952092a14bfd62b883a6f` |
| [`before-resume-320x640.png`](before-resume-320x640.png) | Before | `resume` | 320×640 | 85027 | `31561ed26ea1db92767ba99318f5b5962fd4cb63285b6486afab8ee275052ddb` |
| [`before-resume-1440x1000.png`](before-resume-1440x1000.png) | Before | `resume` | 1440×1000 | 437675 | `ea6c0f118695bb2d100c2a2eef4d83e7f1318115a7fb55fee3c2e1713fb280da` |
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

- **每张截图**都断言：根字号为 `24px`；`html[data-text-scale]` 与 `localStorage` 档位符合阶段契约（Before 均为 `null`，After 均为 `xlarge`）；页面渲染了请求的场景（覆盖层可见、标题匹配、动作按钮数量足够）；页面没有 `pageerror`、没有 `console.error`、没有 fetch / XHR / WebSocket 请求；截图像素尺寸等于命名视口；announcer 仍是视觉隐藏的 `absolute` + `overflow: hidden`；canvas 后备尺寸始终为 360×560；报告同时记录 body 计算字号（Before `16px`、After 跟随共享设置契约的 `24px`，作为数据字段而非逐图断言）；幽灵行可见且幽灵文案存在。
- **Before** 断言：320×640 下页面仍有横向溢出（根 `scrollWidth` 355 > `clientWidth` 320，进行中 / 教程 / 幽灵 / 结算 / 继续五类场景均复现）；进行中与幽灵场景的 HUD 与状态行仍是 `nowrap`；首次进入提示文案字号已随 24px 根字号变大但不换行（`overflow-wrap: normal`）；结算层在 320×640 为 `position: fixed`、在 1440×1000 为 `position: absolute`，仍是旧的 `340px` 卡片 / `150px` 或 `260px` 印章 / 纵向堆叠的统计单元格 / 两列动作组；结算覆盖层存在内部纵向裁切（320×640 `scrollHeight` 824 > `clientHeight` 640，1440×1000 `scrollHeight` 1008 > `clientHeight` 651），动作按钮落在视口之外。
- **After** 断言：页面没有横向滚动（根 `scrollWidth` = `clientWidth`），`#view` 内没有元素横向溢出视口、没有元素有内部横向溢出；全部游戏按钮与链接高度 ≥ 44px，命中区在视口内且没有横向裁切；覆盖层在 320×640 提升为 `position: fixed` 全屏滚动层（`overflow-x: hidden`、`overflow-y: auto`、`overscroll-behavior: contain`、`z-index: 40`），在 1440×1000 保持 `position: absolute` 的 flex 滚动层；覆盖层卡片在两种视口都完整位于视口内且无内部纵向滚动（320×640 `scrollHeight` 640 = `clientHeight` 640，1440×1000 `651` = `651`），卡片与动作区使用 `overflow-wrap: anywhere`；结算印章缩小为 96px（320×640）/ 120px（1440×1000），统计区为两列 `minmax(0, 1fr)` 的横向可换行单元格（padding `3px 6px`、gap `4px 6px`），动作组为单列 `5px` 间距，全部 6 个动作按钮在视口内且 ≥44px；继续提示的 2 个选择也完整位于视口内且 ≥44px；手机视口的提示列表移到舞台下方（单列、三项，字号 >16px 且 `overflow-wrap: anywhere`），桌面视口显示完整舞台并把侧栏重排为 `minmax(0, 1fr) minmax(0, 20rem)` 网格；HUD、状态卡、提示、手势与键位列表、侧栏行、教程文案与说明文案都使用可换行布局，标题 / 舞台 / 提示 / 主栏 / 侧栏互不重叠。
- 报告中的 3 条汇总断言（20 张单图断言全部通过、每组 Before / After 字节不同、每组 canvas 尺寸不变）也必须通过。

## 复现

在仓库根的生成工作树中执行：

```sh
mkdir -p .plan/plan-2399-zhen-sha-before .plan/plan-2399-zhen-sha-after
git archive 5dba1f3748054ff08e2c2bebb0c65608e2bd55c5 | tar -x -C .plan/plan-2399-zhen-sha-before
git archive 9b95cc3251436b8381a1244dd7572769d9fecd3f | tar -x -C .plan/plan-2399-zhen-sha-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2399-zhen-sha/capture.mjs
```

脚本先按固定 sha256 与文件数校验两棵树（Before `1ff50d5cfea59cf6716c140aa1342cd4dba7df89e277727b1111588e5a19e6cb` / 206 个文件，After `9102526e503bb1c30c0bae4d6bbf49ea7be20ccd2415b93c38e2220545a06780` / 207 个文件），再在容器中分别构建并启动本地 preview，按固定场景重新生成 20 张 PNG 与 `capture-report.json`。Before 基线提交已在 `main` 历史中；After 产品提交是分支上的产品提交（本任务合入后与最终 head 产品树等价），复现时需要该提交对象在当前仓库对象库中可用；若 squash 合并后默认 clone 不再包含该对象，守卫单测会自动跳过归档重建与可达性断言，只校验已提交的 PNG / 报告 / README。

只读证据守卫单测：

```sh
npm run test:unit -- tests/unit/evidence-plan-2399-zhen-sha.test.ts
```

守卫只读取已提交的 PNG / JSON / README / 脚本与当前仓库对象库，不启动浏览器、不构建、不运行容器；它固定两棵产品树的提交、sha256 与文件数，固定 20 张 PNG 的字节数、尺寸与 sha256，固定场景 / 视口矩阵、canvas 尺寸、Before / After 布局断言、README 表格与复现 pins，并在对象可用时从 git 归档重建两棵产品树核对 digest。

## 目录边界

本目录只包含 `capture.mjs`、`capture-report.json`、本 README 与 20 张应用截图；不向 `docs/screenshots/` 复制 PNG、不新增该目录的截图表格行，也不改 `capture-sha256-manifest*.json` 或历史 PNG。本任务另在 `docs/screenshots/README.md` 追加只读索引小节，并用 `npm run budget:docs:write` 同步 `README.md`、`docs/framework.md`、`docs/score-baseline.json` 的预算与基线字节（单测计数片段由 CI 生成、不提交）。守卫单测位于 `tests/unit/evidence-plan-2399-zhen-sha.test.ts`，同时断言 `docs/screenshots/README.md` 的本节索引。
