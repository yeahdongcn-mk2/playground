# #850 评审修复 Before / After：无效挑战 + daily 同现

本目录保存 PR #850 评审 blocker 的 Before / After 截图：同一款游戏、同一 URL、同一视口。Before 是 #850 合入 `main` 后的状态；After 是本修复分支的状态。修复前，`?challenge=` 无效且 `?daily=` 同现时，每日提示仍声称「已按挑战链接开局」，与实际普通随机开局矛盾。

## 对照口径

- 场景：贪食蛇，URL `#/games/snake?daily=2026-12-09&challenge=not-a-code`。`2026-12-09` 是贪食蛇的每日日期；`challenge=not-a-code` 是无效挑战码，两参数同现。
- Before：`origin/main` 的 `3b6b3de0`（包含 #850 的合并提交 `39df71f3`，其 head 为 `cae2d4a5`）。
- After：本 PR 分支 `agent/plan-834-fix-0-5475bc8133f4` 的 head（提交见 PR 描述）。
- 采集：真实 Chromium headless；`1280×800` 视口、DPR 1、深色主题、`reducedMotion: reduce`、`locale: zh-CN`。`goto` 等 `networkidle`，等 `[data-testid="daily-notice"]` 出现后再等 400ms 截图。两版等待条件相同，均为 1280×800 整页视口截图，未裁切或拼接。
- 差异只在两条 notice 的文案；notice 的 DOM 结构、`role="status"`、`data-testid`、样式与布局均不变。两张图里游戏画布都已挂载。

## 实测文案

| 版本 | 挑战提示 | 每日提示 |
| --- | --- | --- |
| Before | 挑战链接不可用挑战码已损坏，已按普通随机开局。 | 挑战链接优先同时带有每日参数与挑战参数，已按挑战链接开局。 |
| After | 挑战链接不可用挑战码已损坏，已按普通随机开局。 | 每日参数已忽略链接同时带有挑战参数，每日日期没有生效。 |

Before 的每日提示与实际普通随机开局矛盾；After 不再声称已按挑战链接开局，只说明每日参数被忽略。

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | sha256 |
| --- | --- | --- | --- |
| `before-1280x800.png` | Before（`3b6b3de0`） | 1280×800 / 1280×800 | `73fa1b690a8101756edac2f64786e966a9e5a122b59755244d2a909de1ae1277` |
| `after-1280x800.png` | After（本分支 head） | 1280×800 / 1280×800 | `544f3d3d2f983c707d362817eac89954e1b7e20bd1b4e4923d079c73347c3e79` |

![Before 1280×800：无效挑战 + daily 同现，每日提示错误地声称已按挑战链接开局](before-1280x800.png)

![After 1280×800：每日提示改为说明每日参数被忽略](after-1280x800.png)
