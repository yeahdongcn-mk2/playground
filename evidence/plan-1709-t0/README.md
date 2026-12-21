# PR #1713（#1709 / t1）评审修复 Before / After 证据

PR #1713 把成就单位文案从纯规则模块 `src/share/achievement-feedback.ts` 移到共享文案表
`src/share/achievement-copy.ts`，结算反馈 `src/games/achievement-settlement.ts` 与成就墙
`src/app/achievements-page.ts` 都改为经 `achievementUnitLabel` 渲染。改动只调整内部归属，
可见文案、`data-testid`、`aria-label`、布局与行为必须完全不变。

本目录保存同一场景、同一视口、同一主题、同一进度状态下的真实应用 Before / After 截图。
评审修复同时回退了 scope 外的 `scripts/lib/pr-evidence-links.mjs` 与
`tests/unit/pr-evidence-links.test.ts` 改动，并重新构建核对预算与基线字节。

## 对照口径

- **Before（基线）**：`main` 提交 `6ec95e3e231752214530f7ccc0e63ebf62c05753`
  （`6ec95e3e`），成就墙与结算反馈直接使用 `achievementUnit` 返回的单位文案。
- **After（改动后）**：PR #1713 分支 `agent/plan-1709-t0` head 的工作树；纯规则模块只返回
  稳定单位键 `rounds` / `days` / `games`，两个渲染入口经共享文案表渲染。
- **采集环境**：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内的真实 Chromium headless `156.0.8078.80`，`source=container`、
  `target=desktop`、`engine=chromium`、DPR 1、1280×800、深色主题、
  `reducedMotion: reduce`、`zh-CN`、UTC、固定时钟 `2026-12-21T12:00:00Z`。
- **真实应用**：两个阶段都由 Vite dev server 提供各自源码树，**不是 mockup**，没有裁切、
  拼接或复用旧截图。两阶段等待条件与 DOM 断言完全一致，每次截图前校验页面契约，源码漂移
  会失败而不是写出误导性 PNG。
- **状态注入**：仅通过 `addInitScript` 预置 `playground:v1:achievement.progress`；成就墙只读
  渲染，不写存储。

## 场景与断言

| 场景 | 路由 / 操作 | 种子进度 | 断言（两阶段相同） |
| --- | --- | --- | --- |
| `achievements-rounds` | `#/achievements` | snake 9、tetris 1、其余 0，`dailyDays 2` | 18 枚徽章；`achievement-next` 为 `in-progress`，aria-label `下一枚徽章：贪食蛇·十局，在「贪食蛇」完成 10 局，还差 1 局`，四段正文依次为 `下一枚徽章` / `贪食蛇·十局` / `在「贪食蛇」完成 10 局` / `还差 1 局` |
| `achievements-days` | `#/achievements` | 六款各 1 局，`dailyDays 2` | 18 枚徽章；`achievement-next` 为 `in-progress`，aria-label `下一枚徽章：三日打卡，每日一局累计打卡 3 天，还差 1 天`，四段正文依次为 `下一枚徽章` / `三日打卡` / `每日一局累计打卡 3 天` / `还差 1 天` |
| `snake-settlement-rounds` | `#/games/snake?debug=1&food=0,0`，真实开局并结算 | snake 9、其余 0，`dailyDays 2` | 结算反馈 aria-label `成就反馈`；解锁行 `新解锁：贪食蛇·十局`、`新解锁：十局成就`；下一枚行 `下一枚：俄罗斯方块·首局，还差 1 局` |
| `snake-settlement-days` | `#/games/snake?debug=1&food=0,0`，真实开局并结算 | 六款各 1 局，`dailyDays 2` | 结算反馈 aria-label `成就反馈`；无新解锁行；下一枚行 `下一枚：三日打卡，还差 1 天` |

## 画面结果

四组同场景同视口的 Before / After PNG **逐字节一致**（sha256 相同），证明文案从纯规则模块
移到共享文案表后没有改变任何可见像素、DOM 文本、aria-label 或布局。

| 场景 | Before 文件 / sha256 | After 文件 / sha256 | 字节一致 |
| --- | --- | --- | --- |
| 成就墙 · 还差 1 局 | `before-achievements-rounds-1280x800.png` / `b8c26f191d2f0276bac0a868bb36f62b26801479c07f00605ec758877eacedcc` | `after-achievements-rounds-1280x800.png` / `b8c26f191d2f0276bac0a868bb36f62b26801479c07f00605ec758877eacedcc` | 是 |
| 成就墙 · 还差 1 天 | `before-achievements-days-1280x800.png` / `e248203cd680ead045d06db9410d4faa28e9b78c3d263d767afa292f1ab87c52` | `after-achievements-days-1280x800.png` / `e248203cd680ead045d06db9410d4faa28e9b78c3d263d767afa292f1ab87c52` | 是 |
| 贪食蛇结算 · 还差 1 局 | `before-snake-settlement-rounds-1280x800.png` / `5cdd24150e25d43bbc7d6830d994b47ecce2a0e1b8d4b1d1f4b041044267d181` | `after-snake-settlement-rounds-1280x800.png` / `5cdd24150e25d43bbc7d6830d994b47ecce2a0e1b8d4b1d1f4b041044267d181` | 是 |
| 贪食蛇结算 · 还差 1 天 | `before-snake-settlement-days-1280x800.png` / `b83141e975bd3c6b42ce58e956e9d51b39a2c87514025eb814d58e9c24b8addb` | `after-snake-settlement-days-1280x800.png` / `b83141e975bd3c6b42ce58e956e9d51b39a2c87514025eb814d58e9c24b8addb` | 是 |

## Before / After 截图

| 场景 | Before（`6ec95e3e`） | After（PR #1713 head） |
| --- | --- | --- |
| 成就墙 · 还差 1 局 | ![成就墙还差 1 局 Before](./before-achievements-rounds-1280x800.png) | ![成就墙还差 1 局 After](./after-achievements-rounds-1280x800.png) |
| 成就墙 · 还差 1 天 | ![成就墙还差 1 天 Before](./before-achievements-days-1280x800.png) | ![成就墙还差 1 天 After](./after-achievements-days-1280x800.png) |
| 贪食蛇结算 · 还差 1 局 | ![贪食蛇结算还差 1 局 Before](./before-snake-settlement-rounds-1280x800.png) | ![贪食蛇结算还差 1 局 After](./after-snake-settlement-rounds-1280x800.png) |
| 贪食蛇结算 · 还差 1 天 | ![贪食蛇结算还差 1 天 Before](./before-snake-settlement-days-1280x800.png) | ![贪食蛇结算还差 1 天 After](./after-snake-settlement-days-1280x800.png) |

## 文件与 sha256

文件均在 `evidence/plan-1709-t0/`；PNG 尺寸为实际 IHDR 尺寸，sha256 为实际字节摘要，
`capture-report.json` 的 `shots` 与上表逐项一致。

| 文件 | 阶段 / 场景 | PNG 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- |
| [`before-achievements-rounds-1280x800.png`](./before-achievements-rounds-1280x800.png) | Before · 成就墙 还差 1 局 | 1280×800 | 215749 | `b8c26f191d2f0276bac0a868bb36f62b26801479c07f00605ec758877eacedcc` |
| [`after-achievements-rounds-1280x800.png`](./after-achievements-rounds-1280x800.png) | After · 成就墙 还差 1 局 | 1280×800 | 215749 | `b8c26f191d2f0276bac0a868bb36f62b26801479c07f00605ec758877eacedcc` |
| [`before-achievements-days-1280x800.png`](./before-achievements-days-1280x800.png) | Before · 成就墙 还差 1 天 | 1280×800 | 218331 | `e248203cd680ead045d06db9410d4faa28e9b78c3d263d767afa292f1ab87c52` |
| [`after-achievements-days-1280x800.png`](./after-achievements-days-1280x800.png) | After · 成就墙 还差 1 天 | 1280×800 | 218331 | `e248203cd680ead045d06db9410d4faa28e9b78c3d263d767afa292f1ab87c52` |
| [`before-snake-settlement-rounds-1280x800.png`](./before-snake-settlement-rounds-1280x800.png) | Before · 贪食蛇结算 还差 1 局 | 1280×800 | 321234 | `5cdd24150e25d43bbc7d6830d994b47ecce2a0e1b8d4b1d1f4b041044267d181` |
| [`after-snake-settlement-rounds-1280x800.png`](./after-snake-settlement-rounds-1280x800.png) | After · 贪食蛇结算 还差 1 局 | 1280×800 | 321234 | `5cdd24150e25d43bbc7d6830d994b47ecce2a0e1b8d4b1d1f4b041044267d181` |
| [`before-snake-settlement-days-1280x800.png`](./before-snake-settlement-days-1280x800.png) | Before · 贪食蛇结算 还差 1 天 | 1280×800 | 314073 | `b83141e975bd3c6b42ce58e956e9d51b39a2c87514025eb814d58e9c24b8addb` |
| [`after-snake-settlement-days-1280x800.png`](./after-snake-settlement-days-1280x800.png) | After · 贪食蛇结算 还差 1 天 | 1280×800 | 314073 | `b83141e975bd3c6b42ce58e956e9d51b39a2c87514025eb814d58e9c24b8addb` |

其余文件：采集脚本 [`capture.mjs`](./capture.mjs)、采集报告
[`capture-report.json`](./capture-report.json)。

## 复现命令

采集容器内不能读取链接工作树指向外部的 `.git`，先在宿主展开基线归档，再通过仓库固定入口运行：

```sh
mkdir -p .plan/plan-1709-t0-before
git archive 6ec95e3e231752214530f7ccc0e63ebf62c05753 | tar -x -C .plan/plan-1709-t0-before
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1709-t0/capture.mjs --phase before
npm run screenshots:container -- evidence/plan-1709-t0/capture.mjs --phase after
```

脚本默认使用 `127.0.0.1:4679`，可用 `PREVIEW_PORT` 覆盖；`.plan/` 被 `.gitignore` 忽略，
临时文件不提交。脚本只为基线归档建立指向本工作树 `node_modules` 的符号链接，不复制依赖。
