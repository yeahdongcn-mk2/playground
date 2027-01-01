# 俄罗斯方块与 2048 大字号 Before / After 证据（Issue #2399 / 子任务 t2）

本目录是 Issue #2399 子任务 t2 的真实应用 Before / After 视觉证据，覆盖 `src/games/tetris/` 与 `src/games/2048/` 在 `xlarge`（根字号 24px）下的 HUD、侧栏、操作表、提示、开始 / 暂停 / 结算覆盖层、动作组、难度选择器、手柄提示与 announcer 排版，视口为 320×640 窄屏与 1440×1000 桌面。Before 与 After 都由宿主上的 `git archive` 还原固定产品树，在同一固定 Playwright 容器里重新构建并用真实 Chromium 截图；没有 mock、没有手工改图。

## 固定产品 revision

- **Before 基线**：`d11de418ed4fbd340b3dc2888e278b8d7804f26d`（`d11de418`）。该提交早于 `settings.textScale` 三档设置，没有 `html[data-text-scale="xlarge"]` 适配规则；采集时在真实基线构建上把页面根字号设为 24px 复现当前大字号下 320×640 的横向溢出、文字裁切与主按钮越出视口。基线 `body` 在 `d11de418` 仍是固定 16px，因此 Before 的 `bodyFontSize` 为 16px、根字号为 24px。
- **After 产品提交**：`9df26acc9f6828d408795e557506bad7f0da8d76`（`9df26acc`，`agent/plan-2399-t1-work` 合并 `origin/main` 后的提交）。After 通过 `localStorage` 的 `playground:v1:settings.textScale` 设为 `xlarge` 触发真实的 `html[data-text-scale="xlarge"]` 路径；根字号 24px，`body` 随 1rem 契约变为 24px，normal 16px 布局与既有一致性由 CSS 契约单测固定。`src/games/tetris/tetris.css` 与 `src/games/2048/2048.css` 增加大字号适配规则，未改画布逻辑尺寸 / 像素、规则、计分、难度参数、存储键、键盘 / 手柄契约或文案。
- **证据提交**：本目录、采集报告与只读守卫在后续证据提交入库；证据提交不改变产品树，因此当前产品树与 After 产品提交逐字节一致。

| 阶段 | 产品提交 | 产品树 sha256 | 产品文件数 |
| --- | --- | --- | --- |
| Before | `d11de418ed4fbd340b3dc2888e278b8d7804f26d` | `657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd` | 204 |
| After | `9df26acc9f6828d408795e557506bad7f0da8d76` | `b0051f3699943d72c6fd86d3ed3d07ce60ba756f713ddb52c6c56be58a9ff01a` | 206 |

## 采集环境与场景

- 固定 Playwright 容器：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，平台 `linux/amd64`，Chromium `156.0.8078.80`，Playwright `1.64.1`，Node `v26.13.0`。
- 浏览器上下文：DPR `1`、`colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN`、`timezone: UTC`，固定时钟 `2026-12-28T12:00:00.000Z`。
- 每张截图都在对应阶段准备完成后设置根字号：Before 在真实 `d11de418` 构建上注入 `document.documentElement.style.fontSize = '24px'`（并设置 `localStorage` 档位为 `xlarge`）；After 直接使用 `settings.textScale = 'xlarge'` 的根字号 24px。两阶段共享完全相同的路由、视口、主题、时钟与场景交互；`2048-panel` / `tetris-panel` 会先真实开始一局并滚动到侧栏底部难度选择器与提示，覆盖层在真实进行中状态隐藏。

| 场景 id | 路由 | 期望状态 | 说明 |
| --- | --- | --- | --- |
| `2048-ready` | `#/games/2048?debug=1` | ready | 2048 待开始页（HUD / 棋盘 / 开始覆盖层 / 侧栏 / 难度选择器 / 提示） |
| `2048-panel` | `#/games/2048?debug=1` | playing | 2048 进行中页侧栏（状态动作 / 难度选择器 / 提示） |
| `2048-gameover` | `#/games/2048?debug=1&board=2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8&seed=135` | gameover | 2048 结算覆盖层与动作组（开始 / 重开 / 保存战报 / 发起挑战 / 成就） |
| `tetris-ready` | `#/games/tetris?debug=1` | ready | 俄罗斯方块待开始页（HUD / 棋盘 / 开始覆盖层 / 侧栏 / 难度选择器 / 提示） |
| `tetris-panel` | `#/games/tetris?debug=1` | running | 俄罗斯方块进行中页侧栏（状态动作 / 难度选择器 / 提示） |
| `tetris-gameover` | `#/games/tetris?debug=1&board=IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII/IIIIIIIIII` | gameover | 俄罗斯方块结算覆盖层与动作组（再来一局 / 保存战报 / 发起挑战 / 成就） |

## 截图清单

| 文件 | 阶段 | 场景 | 档位 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | --- | ---: | --- |
| [`before-2048-ready-1440x1000.png`](before-2048-ready-1440x1000.png) | Before | `2048-ready` | `xlarge` | 1440×1000 | 426946 | `db573e2053162dee02b9a90d04d388be323753bf56cae86d94dead8b7f6abcd8` |
| [`before-2048-ready-320x640.png`](before-2048-ready-320x640.png) | Before | `2048-ready` | `xlarge` | 320×640 | 140331 | `6e4ceab7fb379ecb8880d5f054e71d8593105e0c0ade7425817ebb0e0cb1305d` |
| [`before-2048-panel-320x640.png`](before-2048-panel-320x640.png) | Before | `2048-panel` | `xlarge` | 320×640 | 53043 | `4563723cba9d05497376ae24df3ee000914e4b0c7e34c3b4244b067b722a2029` |
| [`before-2048-gameover-1440x1000.png`](before-2048-gameover-1440x1000.png) | Before | `2048-gameover` | `xlarge` | 1440×1000 | 448225 | `25e3232be9e314ed50624d95abc2a18305c9ffb77e95027bfba403293d3ab197` |
| [`before-2048-gameover-320x640.png`](before-2048-gameover-320x640.png) | Before | `2048-gameover` | `xlarge` | 320×640 | 137536 | `ec8d67c8c25c232afa9bc98ddd58411252aaa46060c93e3a788e810c47f88a48` |
| [`before-tetris-ready-1440x1000.png`](before-tetris-ready-1440x1000.png) | Before | `tetris-ready` | `xlarge` | 1440×1000 | 430710 | `f8b76095072ae1a72bbde20873dab8dd3d9849f106a511fe5ee8ff3a7520edbb` |
| [`before-tetris-ready-320x640.png`](before-tetris-ready-320x640.png) | Before | `tetris-ready` | `xlarge` | 320×640 | 143435 | `377afa3d7fb2b0db99f563ba6c965da0e8fa19a712fc6f8f1eec4aa98a8c91e3` |
| [`before-tetris-panel-320x640.png`](before-tetris-panel-320x640.png) | Before | `tetris-panel` | `xlarge` | 320×640 | 56962 | `2d1ce3dba0450f6e57d455df5ab78f9028e0faba36b5da530fbbe122aacf6687` |
| [`before-tetris-gameover-1440x1000.png`](before-tetris-gameover-1440x1000.png) | Before | `tetris-gameover` | `xlarge` | 1440×1000 | 556972 | `3a8f041743d4891edfca9792a750a6337efbecc860eb490f699a9d4db0706da7` |
| [`before-tetris-gameover-320x640.png`](before-tetris-gameover-320x640.png) | Before | `tetris-gameover` | `xlarge` | 320×640 | 131880 | `8642d33641fdfac3dc4b7feee6b4b72efd8f307c73df4cd311497f73b6f5f909` |
| [`after-2048-ready-1440x1000.png`](after-2048-ready-1440x1000.png) | After | `2048-ready` | `xlarge` | 1440×1000 | 420598 | `b749623a21e8a6db079d78fa81d14804478b018da322ec23eba8939826f7c9db` |
| [`after-2048-ready-320x640.png`](after-2048-ready-320x640.png) | After | `2048-ready` | `xlarge` | 320×640 | 124089 | `f28a23a77549624a3ba3c0cbcebd6a720e2d7f82fca1bc5471b8d7223fd537f6` |
| [`after-2048-panel-320x640.png`](after-2048-panel-320x640.png) | After | `2048-panel` | `xlarge` | 320×640 | 54963 | `a93bb60fff36199a82422c2509e409bb1c34f611acd341ba2935855f675c168f` |
| [`after-2048-gameover-1440x1000.png`](after-2048-gameover-1440x1000.png) | After | `2048-gameover` | `xlarge` | 1440×1000 | 437189 | `826b7ff1c9549783b809280c776ce76fe5ea7156de52ed108eb8550f1aeab452` |
| [`after-2048-gameover-320x640.png`](after-2048-gameover-320x640.png) | After | `2048-gameover` | `xlarge` | 320×640 | 132166 | `66c94e8b3518ba2ef8def7670e7e76d0e1342381ffd1fbe799c568f957ec8b3f` |
| [`after-tetris-ready-1440x1000.png`](after-tetris-ready-1440x1000.png) | After | `tetris-ready` | `xlarge` | 1440×1000 | 429226 | `51cc8796817fc94377270b3724504c33ed68f71e50dc652f771bfa31c1c5fe7e` |
| [`after-tetris-ready-320x640.png`](after-tetris-ready-320x640.png) | After | `tetris-ready` | `xlarge` | 320×640 | 121924 | `9d1ba9f5632538ee6ec33f154fef744c602d8a386b74bb02484ab0c638434e0f` |
| [`after-tetris-panel-320x640.png`](after-tetris-panel-320x640.png) | After | `tetris-panel` | `xlarge` | 320×640 | 57661 | `721043e1b0293aaf960a1f19202ee2ff23fe75fca0d3ff77cef414b653b635a9` |
| [`after-tetris-gameover-1440x1000.png`](after-tetris-gameover-1440x1000.png) | After | `tetris-gameover` | `xlarge` | 1440×1000 | 554592 | `a47b7bbfaa64d38286bcf3fc53e54493dbba39e8476cba721273fbec8c4dad67` |
| [`after-tetris-gameover-320x640.png`](after-tetris-gameover-320x640.png) | After | `tetris-gameover` | `xlarge` | 320×640 | 132011 | `0a958eaa65e7236819b19aae44f9316664726a45530d1692657981dd51d5f78e` |

全部 10 组同场景、同档位、同视口的 Before / After 截图字节都不同：

| 场景 | 档位 | 视口 | Before 文件 | After 文件 | 字节不同 |
| --- | --- | --- | --- | --- | --- |
| `2048-ready` | `xlarge` | 1440×1000 | [`before-2048-ready-1440x1000.png`](before-2048-ready-1440x1000.png) | [`after-2048-ready-1440x1000.png`](after-2048-ready-1440x1000.png) | 是 |
| `2048-ready` | `xlarge` | 320×640 | [`before-2048-ready-320x640.png`](before-2048-ready-320x640.png) | [`after-2048-ready-320x640.png`](after-2048-ready-320x640.png) | 是 |
| `2048-panel` | `xlarge` | 320×640 | [`before-2048-panel-320x640.png`](before-2048-panel-320x640.png) | [`after-2048-panel-320x640.png`](after-2048-panel-320x640.png) | 是 |
| `2048-gameover` | `xlarge` | 1440×1000 | [`before-2048-gameover-1440x1000.png`](before-2048-gameover-1440x1000.png) | [`after-2048-gameover-1440x1000.png`](after-2048-gameover-1440x1000.png) | 是 |
| `2048-gameover` | `xlarge` | 320×640 | [`before-2048-gameover-320x640.png`](before-2048-gameover-320x640.png) | [`after-2048-gameover-320x640.png`](after-2048-gameover-320x640.png) | 是 |
| `tetris-ready` | `xlarge` | 1440×1000 | [`before-tetris-ready-1440x1000.png`](before-tetris-ready-1440x1000.png) | [`after-tetris-ready-1440x1000.png`](after-tetris-ready-1440x1000.png) | 是 |
| `tetris-ready` | `xlarge` | 320×640 | [`before-tetris-ready-320x640.png`](before-tetris-ready-320x640.png) | [`after-tetris-ready-320x640.png`](after-tetris-ready-320x640.png) | 是 |
| `tetris-panel` | `xlarge` | 320×640 | [`before-tetris-panel-320x640.png`](before-tetris-panel-320x640.png) | [`after-tetris-panel-320x640.png`](after-tetris-panel-320x640.png) | 是 |
| `tetris-gameover` | `xlarge` | 1440×1000 | [`before-tetris-gameover-1440x1000.png`](before-tetris-gameover-1440x1000.png) | [`after-tetris-gameover-1440x1000.png`](after-tetris-gameover-1440x1000.png) | 是 |
| `tetris-gameover` | `xlarge` | 320×640 | [`before-tetris-gameover-320x640.png`](before-tetris-gameover-320x640.png) | [`after-tetris-gameover-320x640.png`](after-tetris-gameover-320x640.png) | 是 |

## 断言范围

- 每张截图都断言：根字号为 `24px`；Before 的 `body` 固定 `16px`、After 的 `body` 随 1rem 为 `24px`；After 的 `html[data-text-scale]` 为 `xlarge`、Before 没有该属性；`localStorage` 的档位为 `xlarge`；`gameStatus` 与场景期望一致；画布逻辑尺寸（`width` / `height`）大于 0；页面没有 `pageerror`、没有 `console.error`、没有 fetch / XHR / WebSocket 请求；截图像素尺寸等于命名视口。
- **Before** 断言：320×640 的 `2048` 与俄罗斯方块场景在 24px 根字号下复现页面横向溢出，或出现溢出元素 / 文字裁切，或主操作按钮（开始游戏 / 再来一局）越出视口，证明基线缺陷真实存在。
- **After** 断言：所有视口无页面横向滚动（`rootScrollWidth <= rootClientWidth + 1`）、无溢出元素、无被裁切文字、无小于 44px 的控件、无控件重叠；320×640 侧栏场景的难度按钮与重开按钮完整落在视口内且命中区 ≥44px；非侧栏场景的开始 / 再来一局主按钮在视口内且可命中，结算动作组无横向滚动且结算按钮在视口内或覆盖层可纵向滚动；桌面与窄屏覆盖层动作组均不越出视口。
- 画布契约：10 组 Before / After 场景的 `canvas.width` / `canvas.height` 完全一致，仅 CSS 显示尺寸随大字号重排。
- 报告中的 3 条汇总断言（全部 20 张单图断言通过、10 组字节不同、画布逻辑尺寸一致）也都通过。
- 已知边界：Before 基线早于 `settings.textScale`，因此 Before 通过注入根字号 24px 复现 `xlarge` 布局；After 走真实 `settings.textScale='xlarge'` 路径。本目录逐像素证据覆盖最受约束的 `xlarge` 档；`large` 档与 normal 16px 不变性由 `src/games/tetris/large-text-css.test.ts` 与 `src/games/2048/large-text-css.test.ts` 的只读 CSS 契约断言覆盖。

## 复现

在仓库根的生成工作树中执行：

```sh
mkdir -p .plan/plan-2399-tetris-2048-before .plan/plan-2399-tetris-2048-after
git archive d11de418ed4fbd340b3dc2888e278b8d7804f26d | tar -x -C .plan/plan-2399-tetris-2048-before
git archive 9df26acc9f6828d408795e557506bad7f0da8d76 | tar -x -C .plan/plan-2399-tetris-2048-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2399-tetris-2048/capture.mjs
```

脚本会先按固定 sha256 与文件数校验两棵树（Before `657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd` / 204 个文件，After `b0051f3699943d72c6fd86d3ed3d07ce60ba756f713ddb52c6c56be58a9ff01a` / 206 个文件），再在容器中分别构建并启动本地 preview，按固定场景表重新生成 20 张 PNG 与 `capture-report.json`。After 产品提交尚未合入 `main`，因此复现 After 需要该提交对象在当前仓库对象库中可用（任务分支或合并后的历史都可）。只读守卫位于 `tests/unit/evidence-plan-2399-tetris-2048.test.ts`。

## 目录边界

本目录只包含 `capture.mjs`、`capture-report.json`、本 README 与 20 张应用截图；不改 `docs/screenshots/` 索引或截图 manifest，不改产品源码。上述 CSS 契约单测与证据守卫分别位于 `src/games/tetris/large-text-css.test.ts`、`src/games/2048/large-text-css.test.ts` 与 `tests/unit/evidence-plan-2399-tetris-2048.test.ts`。
