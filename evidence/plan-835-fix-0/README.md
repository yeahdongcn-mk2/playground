# #835 t0 评审修复 Before / After：`#/daily` 外壳路由

本目录保存 PR #861 评审 blocker 的 Before / After 截图：同一视口、主题与时区下，
`#/daily` 从临时 404 变成可用的每日一局页面。Before（任务基线 `87cc4f39`）里
`src/app/app.ts` 的 `route.kind === 'daily'` 分支仍渲染「路由 #/daily 不存在。」
占位错误页；After（本 PR 分支 `agent/plan-835-t0`）里外壳懒加载真实页面，大厅
「今日一局」入口显示当天游戏，`#/daily` 能展示未打与已打两种状态。

## 对照口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `87cc4f39`（`origin/main`，PR #861 的基线） | 本 PR 分支 `agent/plan-835-t0` head（提交见 PR 描述） |
| 场景 | `#/daily` | `#/` 大厅入口、`#/daily` 未打、固定胜利后 `#/daily` 已打 |
| 视口 | `1280×800`，DPR 1，深色主题，`reducedMotion: reduce`，UTC | 同左 |
| 引擎 | 固定截图容器内的 Chromium 156.0.8078.80 headless | 同左 |
| 时钟 | `2026-12-08T12:00:00Z`（本地正午；当天轮换到镇煞） | 同左 |
| 等待条件 | `goto` 等 `networkidle`；点击 / hash 切换后等目标状态可见；再等 `document.fonts.ready` → 400 ms（每张图的实际条件记在 `capture-report.json`） | 同左 |
| 截图 | 整页视口截图（未裁切、未拼接） | 同左 |

Before 与 After 的差异只来自两棵树的 `src/` 产品代码。`2026-12-08` 是
`share/daily` 把镇煞排进轮换的日期；已打状态由真实的固定胜利流程写入
`playground:v1:daily.history`，不是直接塞 localStorage。

大厅「今日一局」入口本身由 #860 合入，Before 基线里已经存在；本 PR 改变的是它
指向的 `#/daily` 从临时 404 变成真实页面，所以 `after-hub-1280x800.png` 只作
入口存在的上下文证据。

## 实测状态

| 截图 | 版本 | 实测 |
| --- | --- | --- |
| `before-daily-404-1280x800.png` | Before | `#app[data-route="daily"]`，标题「没有找到这个页面」，正文含「路由 #/daily 不存在。」，无 `daily-page`，且 `#view` 不含 `view--daily` |
| `after-hub-1280x800.png` | After | 入口文案「今日一局 镇煞」，`href="#/daily"` |
| `after-daily-unplayed-1280x800.png` | After | `data-game-id="zhen-sha"`、`data-date="2026-12-08"`，CTA `href="#/games/zhen-sha?daily=2026-12-08"` |
| `after-daily-played-1280x800.png` | After | 结果「胜利」、连续「连续 1 天」、时间「2026-12-08 12:00」 |

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | sha256 |
| --- | --- | --- | --- |
| `before-daily-404-1280x800.png` | Before（`87cc4f39`） | 1280×800 / 1280×800 | `1c96e2eab1d6a11ae883b4fe0716c0ff581444a9cd552b64c361ec65a9390af5` |
| `after-hub-1280x800.png` | After | 1280×800 / 1280×800 | `f9f403e558ce21c91253ac14a02b91c0b53eba54f34891d0956e3ddd4378f907` |
| `after-daily-unplayed-1280x800.png` | After | 1280×800 / 1280×800 | `7affd37974e3bf8a88e984de02b40593cb8338b55d2ee8448d26b2fdec1a0a57` |
| `after-daily-played-1280x800.png` | After | 1280×800 / 1280×800 | `3044253f26aae440ef6b2ba4541afc72f2de8ae6069ed4e19446fbf43ecb8556` |

`capture-report.json` 记录了每张图的引擎、浏览器版本、视口、主题、时区、固定时钟、
等待条件与实测状态。

![Before 1280×800：`#/daily` 仍渲染临时 404](before-daily-404-1280x800.png)

![After 1280×800：大厅「今日一局」入口显示当天游戏镇煞](after-hub-1280x800.png)

![After 1280×800：`#/daily` 未打状态](after-daily-unplayed-1280x800.png)

![After 1280×800：固定胜利后 `#/daily` 已打状态](after-daily-played-1280x800.png)

## 复现

```sh
# 基线源码：PR #861 开始时的 origin/main
mkdir -p .plan/plan-835-before
git archive 87cc4f39 | tar -x -C .plan/plan-835-before

npm run screenshots:container -- evidence/plan-835-fix-0/capture-plan-835-fix-0.mjs --phase before
npm run screenshots:container -- evidence/plan-835-fix-0/capture-plan-835-fix-0.mjs --phase after
```

两个阶段都通过 `npm run screenshots:container` 使用固定的 Playwright 镜像与
Chromium 构建；脚本在截图前会断言目标状态（404 文案、入口 href 与游戏名、
`data-game-id`/`data-date`、已打结果与连续天数），断言不符时直接失败，不会写出
误导性的证据。
