# #634 run2 work2：2048 结算遮罩接入共享「保存战报」Before / After

本目录是 `#634` 第 2 条子任务「2048 结算遮罩接入共享『保存战报』」的视觉与导出
证据。Before 是任务基线 `main`，After 是本分支的产品提交；两版使用同一个真实
2048 路由、同一局确定性结束场景、同一组 Playwright 上下文、同一视口与主题。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `b4d55eb96cf15a944fa85616067ed738c7eaffba`（任务开始时 `origin/main`，共享保存动作 #654 已合并，2048 尚未接线） | `cf68df774da30fe191a5a7a609119d0ecbb407ef`（本分支产品提交） |
| 场景 | `#/games/2048?debug=1&board=2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8&seed=135`，按一次 `ArrowLeft` 合并首行并结束 | 同左 |
| 结果数值 | 本局 4 分 · 最大方块 16，`无路可走` | 同左 |
| 视口 | 1440×1000（DPR 1）；320×640（DPR 2） | 同左 |
| 主题 / 动效 | 深色（`colorScheme: dark`），`reducedMotion: reduce` | 同左 |
| 渲染 | 生产构建产物（`vite build` + `vite preview`），固定 Playwright 容器内 Chromium headless | 同左 |
| 结算遮罩元素 | `overlay` + `overlay-card` + 单独的「再来一局」按钮 | 同左，外加共享动作生成的「保存战报」按钮 |
| 保存按钮 | 不存在（`data-testid="report-save-button"` 数量 0） | 恰好 1 个，位于「再来一局」右侧同一行 |
| 焦点 | gameover 后自动聚焦「再来一局」 | 同左；「保存战报」的可聚焦性只在截图前短暂探测，随后焦点还给「再来一局」 |

产品差异只来自 `src/games/2048/view.ts` 与 `src/games/2048/2048.css`；另有新增的
`src/games/2048/view.test.ts` 覆盖接线行为。引擎、最高分存储、重开逻辑和共享
`report-save-action.*` 均未改动。两张 After 图里的「保存战报」由共享
`createReportSaveAction` 创建，摘要由 `toReportSummary('2048', state, timeLabel)`
生成，结算时刻只在每局第一次进入 `gameover` 时读取一次。

## 截图

| 文件 | 阶段 | 场景 | CSS 视口 | PNG 尺寸 | DPR | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| `before-2048-gameover-1440x1000.png` | Before | 2048 结算，无保存按钮 | 1440×1000 | 1440×1000 | 1 | `469ff14e047877b98772c6a088e46dc65d4ef5d845c49c73aaa0dd7bc010684d` |
| `after-2048-gameover-1440x1000.png` | After | 同一局结算，「保存战报」在「再来一局」右侧 | 1440×1000 | 1440×1000 | 1 | `ced28463fca343916b03621010ada82454d57e838b534f1afd73c871085dad90` |
| `before-2048-gameover-320x640.png` | Before | 2048 结算，无保存按钮 | 320×640 | 640×1280 | 2 | `f351d6acb021e3e70cd2ab85b48c56b5db4b44eaaf234c5f7bed54b7e22f9485` |
| `after-2048-gameover-320x640.png` | After | 同一局结算，两个按钮都在首屏且不横向溢出 | 320×640 | 640×1280 | 2 | `c4b2457c94d83e3a0593dece9ff551f85545f4133c2ff0757f19da9f1c61a9c3` |
| `after-2048-save-report-1080x1440.png` | After | 点击「保存战报」实际下载的战报 PNG（采集时文件名 `report-card-2048-1796353494889.png`） | — | 1080×1440 | — | `25009e07ded3cba6d7a7d9dbe0bfcb8d85bf68a191e0126e021f0dc9f49a5b84` |

桌面（上 Before，下 After）：

![Before 2048 gameover desktop](before-2048-gameover-1440x1000.png)

![After 2048 gameover desktop](after-2048-gameover-1440x1000.png)

320×640 首屏（上 Before，下 After）：

![Before 2048 gameover narrow](before-2048-gameover-320x640.png)

![After 2048 gameover narrow](after-2048-gameover-320x640.png)

`after-2048-save-report-1080x1440.png` 是 After 里由按钮真实触发的下载文件，PNG
头尺寸正好 1080×1440；点击后现有 announcer 文本变为「战报已保存」，文件名符合
共享规则 `report-card-2048-<timestamp>.png`。文件名里的时间戳取自真实点击时刻，
重跑会产生新的时间戳和不同的字节，因此这张图的 sha256 只标识本次采集。

## 几何与溢出实测

数值取自 [`capture-report.json`](capture-report.json) 的 `metrics`；所有截图在采集
前由脚本断言一次，任一声明失败脚本会以非零退出且不写 `capture-report.json`。
截图前脚本只短暂聚焦「保存战报」验证 `saveButtonFocusable`，随后把焦点还给
「再来一局」，并把 `primaryFocused` 纳入采集前置断言，因此 Before/After 截图都被
锁定在主按钮上。目录里可能保留上一次成功采集的 PNG 与报告；只有一次完整成功的
采集才会被当作证据，重跑时以新的 `capture-report.json` 为准。

| 截图 | `scrollWidth / clientWidth` | 结算 stage | 保存按钮盒 | 再来一局按钮盒 | 保存按钮在 stage / 首屏内 | 可键盘聚焦 |
| --- | --- | --- | --- | --- | --- | --- |
| Before 1440 | 1440 / 1440 | 480×480 @ (321,192) | — | 274×45.5 | — | — |
| After 1440 | 1440 / 1440 | 480×480 @ (321,192) | 133×45.5 | 133×45.5 | 是 / 是 | 是（tabIndex 0） |
| Before 320 | 320 / 320 | 296×296 @ (12,235) | — | 228×45.5 | — | — |
| After 320 | 320 / 320 | 296×296 @ (12,235) | 110×45.5 | 110×45.5 | 是 / 是 | 是（tabIndex 0） |

- 两个按钮的最小边都大于 44px（桌面 133×45.5，窄屏 110×45.5），保存按钮的
  `aria-label` 为「保存战报：下载本局战报，生成 1080×1440 PNG 图片」。
- 320×640 下 stage 底边为 y=531.4，两个按钮底边为 y=491.5，均在 640 高的首屏内；
  `documentElement.scrollWidth === clientWidth === 320`，页面没有横向滚动。
- 320 宽时按钮排成两列（`grid-template-columns: repeat(2, minmax(0, 1fr))`），
  按钮文案保持单行，结算卡片仍在 stage 内，没有被 `overflow: hidden` 裁掉。

## 采集环境

- 镜像 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`），Playwright `1.64.1`，Chromium `156.0.8078.80`，Node `26.13.0`。
- 通过固定容器入口采集，`capture-report.json` 的 `imageDigest` 记录了上面的镜像
  摘要；Before 与 After 各自构建自己的 `dist` 并由脚本启动 `vite preview`。
- 容器运行留痕在 `test-results/capture-container/screenshots-plan-634-2048-*.log`
  （未提交）。截图字体、EGL 变量与仓库固定捕获环境一致。

## 复现

```bash
# 1) 准备 Before 基线树（任务基线 commit）
rm -rf .plan/plan-634-before
mkdir -p .plan/plan-634-before
git archive b4d55eb96cf15a944fa85616067ed738c7eaffba | tar -x -C .plan/plan-634-before

# 2) 复用共享依赖缓存，避免每个工作树重复安装
npm run deps:worktree

# 3) 采集（脚本把基线树的 node_modules 链到本树，构建两棵树的 dist，
#    自己启动 Before/After 两个 preview，并写出 PNG 与 capture-report.json）
node evidence/plan-634-2048/capture.mjs
```

容器入口复现时，把下面这行临时加入 `package.json` 的 `scripts`（采集完成后撤销，
不要提交；原因见「声明边界」）：

```json
"screenshots:plan-634-2048": "node evidence/plan-634-2048/capture.mjs"
```

然后执行：

```bash
# 容器内没有挂载主仓库 .git，采集脚本会回退读取这个流程标记；它记录本次要
# 构建/采集的提交，不提交到仓库。
git rev-parse HEAD > .plan/plan-634-after-commit
npm run screenshots:container -- screenshots:plan-634-2048
```

在已经包含证据/基线提交的分支 HEAD 上重跑时，标记会记录当时的 HEAD，
`capture-report.json` 的 `afterCommit` 也随之变化；被构建的 2048 产品代码仍是
上表的 `cf68df77`。

只打印容器入口需要的声明可用：

```bash
node evidence/plan-634-2048/capture.mjs --print-capture-targets
# {"script":"evidence/plan-634-2048/capture.mjs","targets":["desktop","mobile"],"previewPort":4196}
```

## 声明边界

- 本证据只证明 2048 在 gameover 遮罩上的保存入口接线，不涉及其他五款游戏、镇煞
  现有战绩符、共享动作实现或历史 `docs/screenshots/` 截图。
- 临时 `screenshots:plan-634-2048` target 在采集后已撤销，不提交：共享的
  `tests/unit/capture-targets.test.ts` 会把 `package.json` 里每个截图 target 与其
  `scripts/*.mjs` 声明逐一比对，新增永久 target 属于本子任务范围外的共享捕获
  工具链改动。README 因此给出直接运行脚本与临时 target 两种复现方式。
- 容器内没有挂载主仓库的 `.git` 目录，采集时 After commit 从
  `.plan/plan-634-after-commit`（流程产物，未提交）读取，记录的是本次采集的
  HEAD；被构建的 2048 产品代码仍是上表的 `cf68df77`。
