# 扫雷与联机扫雷房间大字适配 Before / After 证据（Issue #2399 / 子任务 t3）

本目录是 Issue #2399 子任务 t3 的真实应用 Before / After 视觉证据。它覆盖单机扫雷（HUD、难度预设与自定义表单、状态文本、结算覆盖层、续玩提示覆盖层、触屏/长按提示）以及联机扫雷房间（入口、等待、对局、系列赛比分、结算）在 320×640 窄屏与 1440×1000 代表桌面的真实显示；每个场景至少提供 320×640 的 `xlarge` 对照（`minesweeper-ready` 与 `online-landing` 另含 `large`），`minesweeper-ready`、`minesweeper-resume` 与 `online-landing` 另提供 1440×1000 对照。Before 与 After 都由宿主上的 `git archive` 还原固定产品树，在同一固定 Playwright 容器里重新构建并用真实 Chromium 截图；没有 mock、没有手工改图、没有伪造基线。

## 固定产品 revision

- **Before 基线**：`d11de418ed4fbd340b3dc2888e278b8d7804f26d`（`d11de418`）。基线树没有 `settings.textScale` / `html[data-text-scale]` 契约，因此采集脚本保留产品原始样式，并在页面把根字号设为 `large` 20px / `xlarge` 24px 来复现大字档的裁切和溢出（Before 的 `body` 仍是固定的 16px）。
- **After 产品提交**：`378f6fb6b480194f461ea5390ecef284ce1ea2f6`（`378f6fb6`）。`src/games/minesweeper/minesweeper.css`、`online/client/board.css`、`online/client/room-view.css` 增加 `html[data-text-scale="large" | "xlarge"]` 作用域内的大字重排、换行、可滚动覆盖层和 ≥44px 命中区规则；After 由应用真实读取 `settings.textScale` 并写入 `html[data-text-scale]`。证据提交不改变产品树，因此最终 head 的产品树与 After 产品提交逐字节一致。
- **证据守卫**：本目录、采集报告与只读守卫 `tests/unit/evidence-plan-2399-minesweeper.test.ts`；静态 CSS 契约守卫为 `src/games/minesweeper/large-text-css.test.ts`。

| 阶段 | 产品提交 | 产品树 sha256 | 产品文件数 |
| --- | --- | --- | --- |
| Before | `d11de418ed4fbd340b3dc2888e278b8d7804f26d` | `657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd` | 204 |
| After | `378f6fb6b480194f461ea5390ecef284ce1ea2f6` | `3187d098feac35a10517e3ce640537a3d67d79ed886e764690aa22bc7ce06554` | 207 |

## 采集环境与场景

- 固定 Playwright 容器：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，平台 `linux/amd64`，Chromium `156.0.8078.80`，Playwright `1.64.1`，Node `v26.13.0`。
- 浏览器上下文：desktop target、DPR `1`、`colorScheme: dark`、`reducedMotion: reduce`（冻结画布脉冲与转场）、`locale: zh-CN`、`timezone: UTC`，固定时钟 `2026-12-28T12:00:00.000Z`。除触屏场景外 `hasTouch: false`；`minesweeper-touch` 在同一 desktop 320×640 上下文打开 `hasTouch: true`，让真实的 `touch hint` 与触屏重开按钮进入截图。
- Before / After 同场景、同档位、同视口使用相同的上下文、路由和滚动目标（脚本对可滚动页面把目标元素滚动到视口中央；固定/不可滚动覆盖层保留其真实位置）。截图前会记录根字号、控件矩形/高度、可见视口溢出、横向滚动容器、文本裁切、`elementFromPoint` 命中测试、可见控件两两重叠、关键动作可见性和棋盘几何，写入 `capture-report.json`。
- 联机房间使用真实 `#/online/minesweeper` 路由，通过 `page.routeWebSocket` 注入固定的 `room_state` / `snapshot` / `end` 协议帧（固定房间号 `room_2399_minesweeper`、玩家、棋局和截止时间），不依赖线上房间服务器、随机房间号或系统时钟；等待场景提交真实加入表单后渲染，对局与结算场景来自同一真实房间视图。

| 场景 id | 路由 | 说明 |
| --- | --- | --- |
| `minesweeper-ready` | `#/games/minesweeper?debug=1&seed=1&safeFirst=0&mines=0,0;0,1;0,2;0,3;0,4;0,5;0,6;0,7;0,8;1,0` | 扫雷 READY 页（HUD、棋盘、指针提示、难度预设/自定义表单、状态与记录面板） |
| `minesweeper-difficulty` | `#/games/minesweeper?debug=1&seed=1&safeFirst=0&mines=0,0;0,1;0,2;0,3;0,4;0,5;0,6;0,7;0,8;1,0` | 扫雷难度面板（三档预设按钮、自定义行/列/雷数输入与提交按钮） |
| `minesweeper-result` | `#/games/minesweeper?debug=1&seed=1&safeFirst=0&mines=0,0;0,1;0,2;0,3;0,4;0,5;0,6;0,7;0,8;1,0` | 扫雷结算覆盖层（结算标题、再来一局、保存战报与挑战动作） |
| `minesweeper-touch` | `#/games/minesweeper?debug=1&seed=1&safeFirst=0&mines=0,0;0,1;0,2;0,3;0,4;0,5;0,6;0,7;0,8;1,0` | 扫雷触屏提示与长按说明（touch hint 与触屏重开按钮） |
| `minesweeper-resume` | `#/games/minesweeper?debug=1&seed=1&safeFirst=0&mines=0,0;0,1;0,2;0,3;0,4;0,5;0,6;0,7;0,8;1,0` | 扫雷续玩提示覆盖层（先翻开安全格写入 `playground:v1:minesweeper.run`，重载后显示继续上一局/重新开始按钮） |
| `online-landing` | `#/online/minesweeper` | 联机扫雷入口（创建房间/加入房间表单与难度预设选择） |
| `online-waiting` | `#/online/minesweeper?room=room_2399_minesweeper` | 联机扫雷等待界面（房间号、邀请链接、玩家列表与准备/开始/离房） |
| `online-playing` | `#/online/minesweeper?room=room_2399_minesweeper` | 联机扫雷对局界面（回合提示、HUD、系列比分、棋盘、插旗模式） |
| `online-finished` | `#/online/minesweeper?room=room_2399_minesweeper` | 联机扫雷结算界面（胜负、统计、系列比分与再来一轮系列赛/返回大厅） |

## 截图清单

| 文件 | 阶段 | 场景 | 档位 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | --- | ---: | --- |
| [`before-minesweeper-ready-large-1440x1000.png`](before-minesweeper-ready-large-1440x1000.png) | Before | `minesweeper-ready` | `large` | 1440×1000 | 313969 | `0f6bd0641da2c07a2b66a9e4e1a0b5cd5d75937403d0aaf501601d3de3dfce0b` |
| [`before-minesweeper-ready-xlarge-1440x1000.png`](before-minesweeper-ready-xlarge-1440x1000.png) | Before | `minesweeper-ready` | `xlarge` | 1440×1000 | 359580 | `3ad530bb27a3fffb5d7f2ab1bcb3ae0cfa1ebdbe2ef122659c9853150811907d` |
| [`before-minesweeper-ready-large-320x640.png`](before-minesweeper-ready-large-320x640.png) | Before | `minesweeper-ready` | `large` | 320×640 | 108421 | `a8f2512cb460fa642623f42ecfb18ea993dd7890d0f73d5b4ee21d85fa36f479` |
| [`before-minesweeper-ready-xlarge-320x640.png`](before-minesweeper-ready-xlarge-320x640.png) | Before | `minesweeper-ready` | `xlarge` | 320×640 | 106288 | `728e5b8f7fd99722314c5d1d917ea645eab1a99c0ba80cd3624bb308a61b4401` |
| [`before-minesweeper-difficulty-xlarge-320x640.png`](before-minesweeper-difficulty-xlarge-320x640.png) | Before | `minesweeper-difficulty` | `xlarge` | 320×640 | 58040 | `8f96d87a14f092bd16f09cd0630f6185111bb34b4c1b8ccc6772df3b3bdd913a` |
| [`before-minesweeper-result-xlarge-320x640.png`](before-minesweeper-result-xlarge-320x640.png) | Before | `minesweeper-result` | `xlarge` | 320×640 | 131887 | `190d1325fb66291da725258c0c804f97df1e9460c6eccccd8dc12cdf39a01da6` |
| [`before-minesweeper-touch-xlarge-320x640.png`](before-minesweeper-touch-xlarge-320x640.png) | Before | `minesweeper-touch` | `xlarge` | 320×640 | 74628 | `b58d98a2174d727b601a49864d189014276225646230d5eb54553f004daf33f4` |
| [`before-minesweeper-resume-xlarge-1440x1000.png`](before-minesweeper-resume-xlarge-1440x1000.png) | Before | `minesweeper-resume` | `xlarge` | 1440×1000 | 466820 | `f191c0505547d6e91b2dfd3051314b87f5287382a1d95da1d1744937066f2b12` |
| [`before-minesweeper-resume-xlarge-320x640.png`](before-minesweeper-resume-xlarge-320x640.png) | Before | `minesweeper-resume` | `xlarge` | 320×640 | 147342 | `7a719b47c8295157bf961dde0bedb37c6f2bfa300e4652a5267cc763a8ff50cf` |
| [`before-online-landing-large-1440x1000.png`](before-online-landing-large-1440x1000.png) | Before | `online-landing` | `large` | 1440×1000 | 374068 | `9cb8d7ba852ccc2d8c28e5b399130fcb6b41872875f60c0c3972ca6fc21b1306` |
| [`before-online-landing-xlarge-1440x1000.png`](before-online-landing-xlarge-1440x1000.png) | Before | `online-landing` | `xlarge` | 1440×1000 | 398484 | `409cb8e30a4a1c43e0f5244844ab3d0c93e0d8cbf05589905878a0d664d3423b` |
| [`before-online-landing-large-320x640.png`](before-online-landing-large-320x640.png) | Before | `online-landing` | `large` | 320×640 | 66383 | `d5e1384d2b4c46de17755ed62f12520aba868e97b0b3a339c4572d9c8e38d727` |
| [`before-online-landing-xlarge-320x640.png`](before-online-landing-xlarge-320x640.png) | Before | `online-landing` | `xlarge` | 320×640 | 71564 | `7478f86e2c6f894f7959155666a121c5cda08f4e61067bc15c7628df99f4d897` |
| [`before-online-waiting-xlarge-320x640.png`](before-online-waiting-xlarge-320x640.png) | Before | `online-waiting` | `xlarge` | 320×640 | 71995 | `a79c365df30a4fc7a5b6cffc628008ed45724852cabd3a98d0d93c0d227b7039` |
| [`before-online-playing-xlarge-320x640.png`](before-online-playing-xlarge-320x640.png) | Before | `online-playing` | `xlarge` | 320×640 | 85445 | `602c74e2af66dcc3d1f5e70d7e0513f21297be9ae78992315bc385a8cc137856` |
| [`before-online-finished-xlarge-320x640.png`](before-online-finished-xlarge-320x640.png) | Before | `online-finished` | `xlarge` | 320×640 | 82359 | `683f229dcdb723825069e41220263598bb41b85d96565e39b6f8397894e3e803` |
| [`after-minesweeper-ready-large-1440x1000.png`](after-minesweeper-ready-large-1440x1000.png) | After | `minesweeper-ready` | `large` | 1440×1000 | 330616 | `232782efb444ff2ce00c56ab4c2d418af96d5cbf5d2042b29bbdb9bfb87021b7` |
| [`after-minesweeper-ready-xlarge-1440x1000.png`](after-minesweeper-ready-xlarge-1440x1000.png) | After | `minesweeper-ready` | `xlarge` | 1440×1000 | 381849 | `9198bc9f361ab4152b367858a3e20fccfa91095e4f822ab44331c21b5788f00a` |
| [`after-minesweeper-ready-large-320x640.png`](after-minesweeper-ready-large-320x640.png) | After | `minesweeper-ready` | `large` | 320×640 | 95078 | `fa1ef01b6bb36b0b7b0461c2008afe3bfe0147c3b8fe925762397083327fade8` |
| [`after-minesweeper-ready-xlarge-320x640.png`](after-minesweeper-ready-xlarge-320x640.png) | After | `minesweeper-ready` | `xlarge` | 320×640 | 100994 | `e99d0c8ccf880fcf340ef95c4e4346f8416d75a048133659d83f8c47ee3465bc` |
| [`after-minesweeper-difficulty-xlarge-320x640.png`](after-minesweeper-difficulty-xlarge-320x640.png) | After | `minesweeper-difficulty` | `xlarge` | 320×640 | 54069 | `274b7f0ef4a632f47d23e4bf4522bdbd936da9b7efc859d302a8e7666286bc59` |
| [`after-minesweeper-result-xlarge-320x640.png`](after-minesweeper-result-xlarge-320x640.png) | After | `minesweeper-result` | `xlarge` | 320×640 | 130196 | `87a07304d23605235c42015a15e8425a1d0db98dad2270c191da2e17d47ee9ba` |
| [`after-minesweeper-touch-xlarge-320x640.png`](after-minesweeper-touch-xlarge-320x640.png) | After | `minesweeper-touch` | `xlarge` | 320×640 | 70774 | `9385e3089c3e834099afc50dc9346ea8f9c506e6448bfe4d34e61a70cc486937` |
| [`after-minesweeper-resume-xlarge-1440x1000.png`](after-minesweeper-resume-xlarge-1440x1000.png) | After | `minesweeper-resume` | `xlarge` | 1440×1000 | 564924 | `e22bf6019a28e5046df8bbd9504d700e31ab8d24557783f95314588fd6eca8fd` |
| [`after-minesweeper-resume-xlarge-320x640.png`](after-minesweeper-resume-xlarge-320x640.png) | After | `minesweeper-resume` | `xlarge` | 320×640 | 131954 | `b75eeae4c8b6d1c4457fafc91031bf22b6a0d78a7b96da19d18e1692eb8da770` |
| [`after-online-landing-large-1440x1000.png`](after-online-landing-large-1440x1000.png) | After | `online-landing` | `large` | 1440×1000 | 372959 | `9959fd4652ac0708aa8d244968cb611fc5a65da730c8e5fb6c98994d3ad0226c` |
| [`after-online-landing-xlarge-1440x1000.png`](after-online-landing-xlarge-1440x1000.png) | After | `online-landing` | `xlarge` | 1440×1000 | 400090 | `97146617f7048312d428200b9df4dca124a7d020e95389b31b6b84847172b5f4` |
| [`after-online-landing-large-320x640.png`](after-online-landing-large-320x640.png) | After | `online-landing` | `large` | 320×640 | 62390 | `29db15619ace64f10530d9c35afd64edf5c7c87c5fa8ca26178a38accf072a71` |
| [`after-online-landing-xlarge-320x640.png`](after-online-landing-xlarge-320x640.png) | After | `online-landing` | `xlarge` | 320×640 | 69745 | `ba10489821436b71f717a8a1d2a9c7e678dcc183d4c56068fba3e0e90fb07778` |
| [`after-online-waiting-xlarge-320x640.png`](after-online-waiting-xlarge-320x640.png) | After | `online-waiting` | `xlarge` | 320×640 | 69455 | `bb774a5fa95ad74b351f89b8bcb454f7434868053380d23c6faa4e737bf78623` |
| [`after-online-playing-xlarge-320x640.png`](after-online-playing-xlarge-320x640.png) | After | `online-playing` | `xlarge` | 320×640 | 83511 | `a91b849071ceafa8ddf61a7aac680dc04f5d69f096820cb40ef5a7e6e2652c8f` |
| [`after-online-finished-xlarge-320x640.png`](after-online-finished-xlarge-320x640.png) | After | `online-finished` | `xlarge` | 320×640 | 82886 | `bc13593b92ed2679a3f936daf11a20c5343be9ceb50b96b2ca69bcdeeb4b3ce0` |

## Before 缺陷与 After 修复结论

- **Before 基线复现**：Before 的 320px 场景页面 `scrollWidth` 为 327（large）/355（xlarge），After 为 320。基线中共享游戏壳层的大字适配属于 Issue #2398 子任务 t1 并已在 After 主线合入；本任务范围内部还可直接读到这些缺陷：`minesweeper-ready` large 320×640 与 1440×1000 的 `custom-rows` / `custom-cols` / `custom-mines` 输入高度只有 42.8px；`online-waiting` xlarge 320×640 的 `[data-testid="room-share-link"]` 右边界达到 342px（视口宽 320），`viewOverflow` 为 1；`online-playing` xlarge 320×640 的 `online-board-flag-mode` 高度 43.9px；`minesweeper-resume` xlarge 320×640 的“重新开始”按钮底部到达 651.4px（超出 640 视口），After 对应按钮底部为 466.5px。After 对应值分别 ≥44px、视口溢出 0、按钮高度 44px。
- **After 全部通过**：16 张 After 截图（及 16 张 Before 对照）全部通过单图断言：`rootScrollWidth === rootClientWidth`（320 或 1440）；`#view` 内无横向溢出、无横向滚动容器（忽略 `sr-only` 的屏幕阅读器 announcer）、无被裁切文本；可见控件全部 ≥44×44px、水平完整位于视口内、未被祖先裁切；关键动作整体可见且 ≥44px（自定义难度提交、结算覆盖层按钮、续玩提示的继续上一局/重新开始、触屏重开、联机创建/加入、准备/开始/离房、插旗模式、再来一轮系列赛/返回大厅），且关键动作中心点通过 `elementFromPoint` 命中测试、命中测试控件之间无重叠；非覆盖层场景中完整位于视口的控件均通过命中测试。
- **几何不变**：16 组 Before / After 棋盘几何检查全部相等（仅比较宽高，不比较页面顶部偏移）：单机 320×640 xlarge 棋盘宽 316px、格子 34.2px，1440×1000 xlarge 棋盘宽 474px、格子 50px；联机 `online-playing` xlarge 320×640 棋盘 238px、格子 24.9px，81 个格子。没有改变棋盘逻辑尺寸、像素、规则、计分、难度参数、存储键或联机协议。
- **报告汇总断言**（全部通过）：
  - `all 32 screenshots pass their per-shot DOM, layout and state assertions`：通过（32 shots across 2 phases x 16 scene/tier/viewport combinations）
  - `every Before / After pair has different screenshot bytes`：通过（16 pairs bytes differ）
  - `the baseline reproduces clipping or overflow in the 320px scenes`：通过（narrow Before scenes record root overflow or an off-viewport/small hit target）
  - `the baseline reproduces a reported in-view hit target, overflow or clipping defect in the 320px scenes`：通过（narrow Before scenes record root overflow or an off-viewport/small hit target）
  - `board geometry is unchanged between Before and After`：通过（16 pairs identical）
- **范围差异说明**：Before 产品树早于 Issue #2398/t1 的外壳适配，所以 After 的 `body` 随主线变为 `1rem`（20/24px），Before 为固定 16px；两侧根字号都是 20/24px。该差异来自已合入的外壳适配，不是 t3 的棋盘/游戏逻辑改动，列出以便正确解读对照。

## 复现

在仓库根的生成工作树中执行：

```sh
mkdir -p .plan/plan-2399-minesweeper-before .plan/plan-2399-minesweeper-after
git archive d11de418ed4fbd340b3dc2888e278b8d7804f26d | tar -x -C .plan/plan-2399-minesweeper-before
git archive 378f6fb6b480194f461ea5390ecef284ce1ea2f6 | tar -x -C .plan/plan-2399-minesweeper-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2399-minesweeper/capture.mjs
```

脚本会先按固定 sha256 与文件数校验两棵树（Before `657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd` / 204 个文件，After `3187d098feac35a10517e3ce640537a3d67d79ed886e764690aa22bc7ce06554` / 207 个文件），再在容器中分别构建并启动本地 preview，按固定场景表重新生成 32 张 PNG 与 `capture-report.json`。After 产品提交尚未合入 `main`，因此复现 After 需要该提交对象在当前仓库对象库中可用（分支或合并后的历史均可）。

## 守卫测试

- 证据只读守卫：`tests/unit/evidence-plan-2399-minesweeper.test.ts`，校验目录清单、两个固定提交与产品树摘要、每张 PNG 的字节数/尺寸/sha256、README 表格、16 组对照字节差异、After 布局/命中/重叠断言、Before 缺陷值、棋盘几何不变以及两份产品树的 archive 摘要。
- 静态 CSS 契约守卫：`src/games/minesweeper/large-text-css.test.ts`，校验 `large` / `xlarge` 两档的单机与联机房间大字号规则、44px 命中区、响应式预设/自定义网格、无 `px` 的 `clamp()` 字号，以及 normal 16px 规则未被改动。

## 目录边界

本目录只包含 `capture.mjs`、`capture-report.json`、本 README 与 32 张应用截图；不改 `docs/screenshots/` 索引或截图 manifest，不改预算 / e2e 计数文档，也不覆盖 normal 16px 视觉断言。采集使用的 `.plan/` 临时树被 `.gitignore` 忽略，不提交。
