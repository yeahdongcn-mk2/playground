# #852 子任务：无效挑战 + daily 合并为单条播报 Before / After

本目录保存 Issue #852 的视觉证据：`#/games/snake?daily=2026-12-09&challenge=not-a-code`
下，无效挑战参数与每日参数同现时，外壳如何提示。修复前会同时渲染两条
`role="status"` 提示（挑战提示 + 每日提示），读屏会把相近的普通随机开局结论播报
两次；修复后只保留一条挑战提示，并在同一次播报里说明每日参数已被忽略。

## 对照口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `a4011175`（任务开始时的 `origin/main`，含 #850 / #851） | `1d371970`（本分支产品提交：`src/app/app.ts` + `src/app/app.test.ts`） |
| 场景 | 贪食蛇，URL `#/games/snake?daily=2026-12-09&challenge=not-a-code` | 同左 |
| 视口 | `1280×800`，DPR 1，深色主题，`reducedMotion: reduce` | 同左 |
| 引擎 | 固定截图容器内的 Chromium 156.0.8078.80 headless | 同左 |
| 等待条件 | `goto` 等 `networkidle` → 等 `[data-testid="challenge-notice"]` → `document.fonts.ready` → 400 ms | 同左 |
| 截图 | 整页视口截图（未裁切、未拼接），游戏画布已挂载 | 同左 |

Before 与 After 的差异只来自两棵树的 `src/` 产品代码。`2026-12-09` 是贪食蛇的
每日日期，`challenge=not-a-code` 是损坏的挑战码，两个参数同时出现在 hash 中，
挑战参数优先但无法开局，因此实际走普通随机开局。

## 实测文案

| 版本 | `role="status"` 数量 | 挑战提示 | 每日提示 |
| --- | --- | --- | --- |
| Before（`a4011175`） | 2 | 挑战链接不可用挑战码已损坏，已按普通随机开局。 | 每日参数已忽略链接同时带有挑战参数，每日日期没有生效。 |
| After（`1d371970`） | 1 | 挑战链接不可用挑战码已损坏，每日参数已忽略，已按普通随机开局。 | 不存在 |

After 的挑战提示完整 `textContent` 同时包含「挑战链接不可用」「挑战码已损坏」
「每日参数已忽略」「已按普通随机开局」，不需要第二条 live region。有效挑战
（`挑战链接优先` 文案与挑战开局）和有效每日（每日 seed / 开局）的既有行为与文案
没有变化，由 `src/app/app.test.ts` 的既有用例继续钉住。

## 文件与 sha256

| 文件 | 版本 | CSS 视口 / PNG 尺寸 | sha256 |
| --- | --- | --- | --- |
| `before-1280x800.png` | Before（`a4011175`） | 1280×800 / 1280×800 | `78414494c49f9158ff472617dd7b43d365c831bebc2fa909714ee0e20cf7b383` |
| `after-1280x800.png` | After（`1d371970`） | 1280×800 / 1280×800 | `4c81915b1faba4080f8b039959e77b19d88b702823eda512def569374c8df236` |

`capture-report.json` 记录了两版的引擎、视口、等待条件、实测 `role="status"` 数量与
完整文案。

![Before 1280×800：无效挑战 + daily 同现，两条相邻的 role="status" 提示](before-1280x800.png)

![After 1280×800：合并为一条挑战提示，说明每日参数已忽略并按普通随机开局](after-1280x800.png)

## 复现

```sh
# 基线源码：任务开始时的 origin/main
mkdir -p .plan/plan-852-before
git archive a4011175 | tar -x -C .plan/plan-852-before

npm run screenshots:container -- evidence/plan-852/capture-plan-852.mjs --phase before
npm run screenshots:container -- evidence/plan-852/capture-plan-852.mjs --phase after
```

两个阶段都通过 `npm run screenshots:container` 使用固定的 Playwright 镜像与
Chromium 构建；脚本在截图前会断言该场景的 `role="status"` 数量与提示文案，数量或
文案不符时直接失败，不会写出误导性的证据。
