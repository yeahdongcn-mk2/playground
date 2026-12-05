# #579 t1：房间页系列比分 UI 与 rematch 文案 Before / After

本目录是“房间页接入系列比分 UI 与 rematch 文案”这一子任务的视觉证据。
Before 是任务基线 main，After 是本分支的产品提交；两版使用同一个证据页、同一组
Playwright 上下文、同一视口与主题，构造相同的房间状态。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `dd80f3e7`（任务开始时 `origin/main`） | `beb1470e`（本分支产品提交） |
| 场景 | 联机扫雷房间页（真实 `App` 外壳 + 生产 `mountOnlineRoom`） | 同左 |
| 房间状态 | 进行中 1:0 / 进行中 1:1 / 结算 2:1 决胜 / 结算 1:0 点击 rematch 后 | 同左 |
| 视口 | 1440×1000（DPR 1）；390×844（DPR 2） | 同左 |
| 主题 | 深色（`colorScheme: dark`），`reducedMotion: reduce` | 同左 |
| 渲染 | Vite dev server + Chromium headless，整页截图 | 同左 |
| 系列比分区块 | 不存在（`room-view.ts` 无 `series-*` DOM） | 进行中/结算共用一块，显示比分、当前局、状态 |
| rematch 文案 | 未申请「再来一局」；申请后「已申请重开，等待对手」 | 未决胜「下一局」、决胜「再来一轮系列赛」；申请后「已申请下一局，等待对手」并禁用 |

Before/After 的差异只来自两棵树的 `src/` 产品代码；证据页、假 WebSocket 消息、
视口、主题与等待条件完全相同。`before-playing-1-0-*` 与 `before-playing-1-1-*`
逐字节相同是预期的：Before 不渲染系列比分，两种房间状态的可见 DOM 一致。

## 为什么用证据页

真实 `#/online/minesweeper` 路由仍在未合并的入口 PR #607 上，任务基线 main 的站点
无法进入房间页。`harness.html` / `harness.ts` 构造真实 `App`（页头、`#view`、页脚、
全局样式），把生产组合根 `mountOnlineRoom` 挂到入口路由使用的
`.view.view--game` 容器里。唯一替身是入口本来就允许注入的 WebSocket 工厂：
它按查询参数回放固定的 `room_state` / `snapshot` / `end`，因此比分区块、CSS、棋盘
渲染与按钮行为都来自生产代码，不是 mockup。入口 PR 合并后可改走真实路由复核。

状态由查询参数选择：

| `state` | 房间状态 | 系列赛数据（host 视角） |
| --- | --- | --- |
| `playing-1-0` | 进行中，第 2 局 | 1 : 0，未决胜 |
| `playing-1-1` | 进行中，第 3 局 | 1 : 1，未决胜 |
| `finished-2-1` | 已结算，第 3 局 | 2 : 1，决胜，host 胜 |
| `finished-1-0` + `rematch=pending` | 已结算，第 1 局 | 1 : 0，未决胜；加载后点击 rematch |

## 截图

Before（`dd80f3e7`，无系列比分区块）：

| 文件 | 状态 | CSS 视口 / PNG 尺寸 | DPR | sha256 |
| --- | --- | --- | --- | --- |
| `before-playing-1-0-desktop.png` | playing-1-0 | 1440×1000 / 1440×2107 | 1 | `0635333031092ff8ed74635d0b1c99d556c824b1710d5e18d52d69c695e9954b` |
| `before-playing-1-1-desktop.png` | playing-1-1 | 1440×1000 / 1440×2107 | 1 | `0635333031092ff8ed74635d0b1c99d556c824b1710d5e18d52d69c695e9954b` |
| `before-finished-2-1-desktop.png` | finished-2-1 | 1440×1000 / 1440×1000 | 1 | `e29797f9fed721af1dac8d82f6976c9c9fbffecc493ab47ae5a84a1557074f18` |
| `before-finished-1-0-pending-desktop.png` | finished-1-0（pending） | 1440×1000 / 1440×1000 | 1 | `88fcc68fa1c6f3dd7839d9ec4d3b270a5bf7edd0b7259a3e479253ea9def1960` |
| `before-playing-1-0-mobile.png` | playing-1-0 | 390×844 / 780×2452 | 2 | `1cc598d0199e52514e371de3a10018a6c6a10a696e2771f6128732dbb3d82313` |
| `before-playing-1-1-mobile.png` | playing-1-1 | 390×844 / 780×2452 | 2 | `1cc598d0199e52514e371de3a10018a6c6a10a696e2771f6128732dbb3d82313` |
| `before-finished-2-1-mobile.png` | finished-2-1 | 390×844 / 780×1688 | 2 | `3a82f30aa8cb101108945350633ab35a6d011a72ac55264addc6489b42490811` |
| `before-finished-1-0-pending-mobile.png` | finished-1-0（pending） | 390×844 / 780×1688 | 2 | `0115d4784c4287ed9db1e1162c2c1a19cc4b7ff3384136fc4157eb57c6f75ebf` |

After（`beb1470e`，系列比分区块与新的 rematch 文案）：

| 文件 | 状态 | CSS 视口 / PNG 尺寸 | DPR | sha256 |
| --- | --- | --- | --- | --- |
| `after-playing-1-0-desktop.png` | playing-1-0 | 1440×1000 / 1440×2227 | 1 | `bced0675444606150494412999150884a1fb63a517060ddd74c2b24112c678b4` |
| `after-playing-1-1-desktop.png` | playing-1-1 | 1440×1000 / 1440×2227 | 1 | `9414266690ef38493f14ba8c325c472f372b657bdb8272054ebdab857751f589` |
| `after-finished-2-1-desktop.png` | finished-2-1 | 1440×1000 / 1440×1000 | 1 | `66f6fe62e4f5071f39b13a8833e1f745d3444327eb5467b9e1d37421fc570c14` |
| `after-finished-1-0-pending-desktop.png` | finished-1-0（pending） | 1440×1000 / 1440×1000 | 1 | `31148e13fa96a2d6ed0d5e9474ae43588db4b56772fb5a34c75fb1ed39719cf3` |
| `after-playing-1-0-mobile.png` | playing-1-0 | 390×844 / 780×2708 | 2 | `1b2176c6fd38dd0217e393aee1ad5407de55a39f18f9ead91c9543f266bc9e80` |
| `after-playing-1-1-mobile.png` | playing-1-1 | 390×844 / 780×2708 | 2 | `a0ba4fbf9ca2789c32aa86d601678af5c906a1808690b31135793bd5c46f81d7` |
| `after-finished-2-1-mobile.png` | finished-2-1 | 390×844 / 780×1850 | 2 | `8cc1a6bfbc88cfcf87a8434b50a04577c1d713b98f23f0cc26f3e853cb8cfeb8` |
| `after-finished-1-0-pending-mobile.png` | finished-1-0（pending） | 390×844 / 780×1898 | 2 | `c9f767dece170542e66048701d7701928bf3128811989d597928ff2fbabd725a` |

### 关键 Before / After

进行中 1:0（上 Before，下 After）：

![Before playing 1:0 desktop](before-playing-1-0-desktop.png)

![After playing 1:0 desktop](after-playing-1-0-desktop.png)

结算 2:1 决胜（上 Before，下 After）：

![Before finished 2:1 desktop](before-finished-2-1-desktop.png)

![After finished 2:1 desktop](after-finished-2-1-desktop.png)

结算 1:0 点击 rematch 后的等待态（上 Before，下 After）：

![Before rematch pending desktop](before-finished-1-0-pending-desktop.png)

![After rematch pending desktop](after-finished-1-0-pending-desktop.png)

窄屏 390×844 的结算决胜与 pending 态可直接查看
`before-finished-2-1-mobile.png` / `after-finished-2-1-mobile.png` 与
`before-finished-1-0-pending-mobile.png` / `after-finished-1-0-pending-mobile.png`。

## 实测与判别

- After 的 1:0 与 1:1 两张桌面图像只在系列比分文本区域有差异：像素差分包围盒为
  `(80, 230) – (200, 285)`，即 `series-score` / `series-round` / `series-status`
  所在的区块；其余像素一致。这说明两张图的差异来自系列赛数据，而不是随机抖动。
- 每张截图采集前都断言 `document.documentElement.scrollWidth <= clientWidth`。
  16 张图全部通过，宽度记录见 [`capture-report.json`](capture-report.json)
  （`scrollWidth` / `clientWidth` / `scrollHeight` / `seriesVisible`）。窄屏
  After 的 pending 文案变长时只增加纵向高度（1850 → 1898 PNG 像素），没有横向溢出。
- `capture-report.json` 由采集脚本生成，记录每张图的引擎、视口、DPR、主题、
  滚动尺寸与系列比分区块是否可见；PNG 哈希以本 README 的表格为准。
- Vitest 侧另有 jsdom 断言覆盖 1:0、1:1、2:1 决胜、decline 恢复、进入新一局恢复、
  重连/刷新恢复与无 `series` 回退，并断言 pending 文案与禁用态。

## 采集环境

- 2026-12-05（UTC 2026-12-04T21:41）用新入口
  `npm run screenshots:container -- evidence/plan-579-series-ui/capture-series.mjs`
  在固定容器内连续重采两次本目录 16 张 PNG 与 `capture-report.json`。入口接受
  仓库相对的脚本路径，按脚本的 `--print-capture-targets` 声明注入
  `CAPTURE_TARGET=desktop,mobile` / `CAPTURE_TARGET_DPR=1,2` 与默认
  `PREVIEW_PORT=4195`，并把产物经挂载写回本目录；不依赖临时 `screenshots:*`
  target。两次采集时 HEAD 为 `ee509906`（当前 main，含已合入的 #696 冻结时钟
  提交），After 树即该提交，Before 仍为任务基线 `dd80f3e7`。
- 本次连续两次重采日志（均未提交）：
  `test-results/capture-container/evidence-plan-579-series-ui-capture-series.mjs-2026-12-04T21-41-03-125Z.log`
  与
  `test-results/capture-container/evidence-plan-579-series-ui-capture-series.mjs-2026-12-04T21-41-27-131Z.log`。
  两份日志各含两行
  `capture-env: source=container target=desktop dpr=1 ...` /
  `... target=mobile dpr=2 ...` 与 pinned 镜像 digest。
- 两次采集的 16 张 PNG 与 `capture-report.json` 的 sha256 逐文件一致，也与已提交
  字节 16/16 一致；`capture-report.json` 的 sha256 为
  `5437d4cc80aaeb80a49dba7ea09688a8ba47b4cfbd92e20329dd941164a3de8b`。
- 镜像 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`），Playwright `1.64.1`，Chromium `156.0.8078.80`，Node `26.13.0`。
- 字体：`fonts-freefont-ttf` / `fonts-ipafont-gothic` / `fonts-liberation` /
  `fonts-noto-color-emoji` / `fonts-tlwg-loma-otf` / `fonts-unifont` /
  `fonts-wqy-zenhei`，与仓库固定捕获环境一致。
- 采集脚本依赖仓库根 `node_modules` 里的 `@playwright/test`；容器内运行时使用
  镜像自带的同版本 Chromium。宿主直接运行只用于视觉复核，`imageDigest` 记为
  `host`；提交的 PNG 字节以固定容器为准。

### 本次重采与已提交 PNG 的逐字节差异

连续两次重采（同一 pinned 镜像、同一固定容器入口）得到的 16 张 PNG 与
`capture-report.json` 逐字节一致，也与已提交字节 16/16 一致。这不是墙钟相位的
偶然命中，而是证据页把时钟固定住了：

- `harness.ts` 在生成 `snapshot.deadlineAt` / `matchDeadlineAt`
  （`NOW + 30s` / `NOW + 600s`）之前，以及调用生产 `mountOnlineRoom` 之前，
  就把全局 `Date.now` 冻结到 `1_700_000_000_000`（`const NOW = FROZEN_NOW`）。
  进行中 HUD 的 `turn-countdown` / `match-countdown` 因此恒为 `0:30` / `10:00`。
- `capture-series.mjs` 在写每张 playing PNG 之前断言这两个文本值，任一不满足就
  拒绝出图；finished 场景没有倒计时，不参与该断言。
- 因此桌面 1440×1000 DPR 1 与移动端 390×844 DPR 2 共 16 张 playing/finished
  截图都能逐字节复现，包括移动端 4 张 playing 图
  （`before-playing-1-0-mobile.png`、`before-playing-1-1-mobile.png`、
  `after-playing-1-0-mobile.png`、`after-playing-1-1-mobile.png`；覆盖上一轮
  评论指出的移动端 playing 截图）。上表两张各 8 行的 sha256 保持不变。

## 复现

```bash
# 1) 准备 Before 基线树（任务基线 commit）
rm -rf .plan/plan-579-before
mkdir -p .plan/plan-579-before
git archive dd80f3e7 | tar -x -C .plan/plan-579-before

# 2) 复用依赖缓存，避免每个工作树重复安装
npm run deps:worktree

# 3) 在固定 Playwright 镜像内重采（入口读取脚本声明并写回本目录）
npm run screenshots:container -- evidence/plan-579-series-ui/capture-series.mjs
```

脚本 `evidence/plan-579-series-ui/capture-series.mjs` 自己启动两棵树的 Vite dev
server（After 用 `PREVIEW_PORT`，默认 4195；Before 用其 +1），因此无需手工开服务器。
产物写回本目录，`capture-report.json` 与 PNG 会一起刷新；容器日志写到
`test-results/capture-container/evidence-plan-579-series-ui-capture-series.mjs-<timestamp>.log`。
入口以仓库相对脚本路径为 target 直接执行脚本；入口先从脚本的
`--print-capture-targets` 声明取得唯一来源的 target / DPR / 默认端口
（本脚本为 `targets=desktop,mobile`、`previewPort=4195`），该声明只打印一行
JSON，不启动 preview 或浏览器。不依赖临时 `screenshots:*` target。

## 声明边界

本证据只证明两棵提交在上述视口、主题与状态下渲染出的房间页差异，不声称入口路由
已合并、联机房间已在公网可玩或经过真人试玩；真实 `#/online/minesweeper` 路由仍由
入口 PR #607 跟踪。
