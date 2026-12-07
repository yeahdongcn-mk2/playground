# #836 t1：每日一局的 Before / After 视觉证据

本目录是 Issue #836 第 1 条子任务的视觉证据：同一 1280×800 视口、深色主题、
`reducedMotion: reduce`、UTC 与固定时钟下，大厅从「没有今日一局入口」变成
「今日一局入口 + `#/daily` 未打 / 已打」。

Before 取每日一局落地前的基线 `0f12a78f`（该大厅还没有 `enter-daily`，正文也
没有「今日一局」）。After 取本分支的产品代码 `dd48120a`（`origin/main`，大厅
入口与 `#/daily` 已经合入；本子任务之后只增加证据、文档与测试，不改
`src/`）。4 张 PNG 都是固定 Playwright 容器内真实 Chromium headless 的
1280×800 视口截图，不是 mockup，也没有裁切、拼接或替换。

`#/daily` 是新增页面，没有基线截图：Before 只对比同一场景（大厅）的「没有入口」，
After 再给出 `#/daily` 的未打与已打状态。没有用 mockup 或旧 `#/daily` 404 冒充
Before。

## 对照口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `0f12a78f50cdd976f816a3c137cba158f136d045`（每日一局落地前的 `origin/main`） | `dd48120a68d47e82fb1711cf9b65a76ddf6df588`（本分支产品代码；证据提交不改 `src/`） |
| 场景 | `/` 大厅 | `/` 大厅入口、`#/daily` 未打、固定胜利后 `#/daily` 已打 |
| 视口 / 主题 | `1280×800`，DPR 1，深色，`reducedMotion: reduce`，UTC | 同左 |
| 引擎 | 固定 Playwright 容器内 headless Chromium 156.0.8078.80 | 同左 |
| 时钟 | `2026-12-08T12:00:00Z`（本地正午；当天轮换到镇煞） | 同左 |
| 等待条件 | `goto` 等 `networkidle`；点击 / hash 切换后等目标状态可见；再等 `document.fonts.ready` → 400 ms（每张图的实际条件记在 `capture-report.json`） | 同左 |
| 截图 | 整视口截图（未裁切、未拼接） | 同左 |

Before 与 After 的大厅差异只来自产品代码；`2026-12-08` 是 `share/daily` 把镇煞
排进轮换的日期，已打状态由真实的固定胜利流程写入
`playground:v1:daily.history`，不是直接塞 localStorage。

## 实测状态

| 截图 | 版本 | 实测 |
| --- | --- | --- |
| `before-hub-1280x800.png` | Before | `#app[data-route="home"]`，大厅唯一 `h1`「一块画布，无限种玩法。」；没有 `[data-testid="enter-daily"]`，正文不含「今日一局」 |
| `after-hub-1280x800.png` | After | 入口文案「今日一局 镇煞」，`href="#/daily"` |
| `after-daily-unplayed-1280x800.png` | After | `data-game-id="zhen-sha"`、`data-date="2026-12-08"`，CTA `href="#/games/zhen-sha?daily=2026-12-08"`，标题「每日一局」 |
| `after-daily-played-1280x800.png` | After | 结果「胜利」、连续「连续 1 天」 |

## 文件与 sha256

| 文件 | 版本 | 场景 | CSS 视口 / PNG 尺寸 | DPR | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-hub-1280x800.png` | Before | 大厅无每日入口 | 1280×800 / 1280×800 | 1 | `028bff076c810b3c80e27fc483807e0bc2c73bb9e04e07fcf0845e70848f5044` |
| `after-hub-1280x800.png` | After | 大厅入口 | 1280×800 / 1280×800 | 1 | `f9f403e558ce21c91253ac14a02b91c0b53eba54f34891d0956e3ddd4378f907` |
| `after-daily-unplayed-1280x800.png` | After | `#/daily` 未打 | 1280×800 / 1280×800 | 1 | `7affd37974e3bf8a88e984de02b40593cb8338b55d2ee8448d26b2fdec1a0a57` |
| `after-daily-played-1280x800.png` | After | `#/daily` 已打 | 1280×800 / 1280×800 | 1 | `3044253f26aae440ef6b2ba4541afc72f2de8ae6069ed4e19446fbf43ecb8556` |

`capture-report.json` 记录了每张图的引擎、浏览器版本、镜像摘要、视口、主题、
时区、固定时钟、等待条件与实测状态。

![Before 1280×800：基线大厅没有「今日一局」](before-hub-1280x800.png)

![After 1280×800：大厅「今日一局」入口显示当天游戏镇煞](after-hub-1280x800.png)

![After 1280×800：`#/daily` 未打状态](after-daily-unplayed-1280x800.png)

![After 1280×800：固定胜利后 `#/daily` 已打状态](after-daily-played-1280x800.png)

## 复现

```sh
# 基线源码：每日一局落地前的 origin/main
mkdir -p .plan/plan-836-before
git archive 0f12a78f | tar -x -C .plan/plan-836-before

npm run screenshots:container -- evidence/plan-836/capture.mjs --phase before
npm run screenshots:container -- evidence/plan-836/capture.mjs --phase after
```

两个阶段都通过 `npm run screenshots:container` 使用固定的 Playwright 镜像与
Chromium 构建；脚本在截图前会断言目标状态（基线大厅没有 `enter-daily` 与
「今日一局」、入口 href 与游戏名、`data-game-id`/`data-date`、CTA 与已打结果 /
连续天数），断言不符时直接失败，不会写出该状态的误导性证据。After 的已打状态
使用镇煞现有的 `?debug=1` 固定输入序列（三次完美格挡后 charge / strike），
不是直接写存储。

结构守卫是 `tests/unit/evidence-plan-836.test.ts`：它校验 4 张 PNG 的清单、尺寸、
sha256、证据 README 的相对链接、`docs/screenshots/README.md` 的索引节，并确认
`docs/screenshots/` 没有新增 PNG、`capture-sha256-manifest*.json` 没有登记这些
文件。
