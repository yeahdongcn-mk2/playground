# Issue #2196 子任务 Before / After 非视觉证据：共享视图骨架接口定稿与通用页面模板辅助

本目录是 Issue #2196 子任务（分支 `agent/plan-2196-t1`）的 Before / After 证据说明。
该改动只涉及纯内部的共享视图模块及其同目录单测：`src/games/game-view-shared.ts`
收紧共享视图骨架导出面并补齐打砖块与扫雷共用的通用页面模板辅助
（`gameHeadingHtml` 游戏页头、`panelCardHtml` 面板卡片、`gameOverlayHtml`
结算 / 加载 overlay 结构、`announcerHtml` 读屏播报区、`gamePageShellHtml`
游戏页外壳），同时删除不再被外部引用的 `readAchievementSnapshot` 包装导出；
`src/games/game-view-shared.test.ts` 补齐 DOM 顺序、class、`data-testid`、文案与
overlay 初始隐藏 / 动作结构等可证伪契约测试，并保留既有 abort / 销毁语义测试。

本次不修改任何具体游戏视图（接入由后续子任务负责）、路由、页面、样式、文案、
存储键或线上协议，也不修改 Vite / 构建配置；因此**用户可见行为、文案与布局不变，
应用界面没有可见变化**。本子任务按计划不单独开 PR、不合并，由计划收口节点创建 PR。

本目录沿用 [`evidence/plan-2197/README.md`](../plan-2197/README.md) 的非视觉记录方式：
只提供可核对的不可变 commit 源码对比，如实说明应用界面没有可见变化，**不伪造截图**；
这里没有任何图片、`capture.mjs` 或 mockup。

- **Before 基线**：`328b3b15b2f71f36a882a1a8df713259e0c3e6a6`（本子任务分支起点时的 `main`）。
  此时共享视图骨架还没有游戏页头、面板卡片、overlay 与 announcer 的通用模板辅助，
  且仍导出仅模块内部使用的 `readAchievementSnapshot` 包装。
- **After 改动 revision**：`fea76482c94c1c140cd5585f604275d2ad6ef63d`（本子任务分支上的
  共享视图接口与契约测试提交）。Before / After 链接固定到完整 commit SHA，
  不使用会被清理的分支链接；本目录与守卫单测在后续证据提交入库。

## 为什么没有界面截图

改动只发生在共享视图骨架模块及其单元测试里，不修改任何游戏视图的 DOM 结构、样式、
文案、布局、键位 / 手柄契约、存储键或网络协议；对这些模块前后的应用界面拍摄截图只会
得到两张相同的界面，或者一张与实现无关的 mockup，两者都不是真实证据。因此本目录以源码
revision 对比作为证据，并明确记录「纯内部共享视图骨架接口定稿、应用界面没有可见变化」这一
限制。

这些路径都是非测试 `src/` 模块，按 `scripts/lib/pr-evidence-links.mjs` 的分类规则
仍被判为 `ui` 路径，因此照常提供 Before / After 分组与不可变链接；本次不修改分类规则、
不删除或关闭检查、不修改预算或基线数字、不新增运行时依赖或游戏专属规则。

## Before

基线 `328b3b15b2f71f36a882a1a8df713259e0c3e6a6` 的共享视图模块与单测：

- [`src/games/game-view-shared.ts`](https://github.com/yeahdongcn-mk2/playground/blob/328b3b15b2f71f36a882a1a8df713259e0c3e6a6/src/games/game-view-shared.ts) — 尚无通用游戏页头、面板卡片、overlay / announcer 页面模板辅助，且仍导出内部使用的 `readAchievementSnapshot`。
- [`src/games/game-view-shared.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/328b3b15b2f71f36a882a1a8df713259e0c3e6a6/src/games/game-view-shared.test.ts) — 缺少这些通用页面模板的 DOM 顺序、class、data-testid、初始隐藏与动作结构契约断言。

## After

改动 revision `fea76482c94c1c140cd5585f604275d2ad6ef63d` 完成共享视图骨架接口定稿
（应用界面仍无可见变化）：

- [`src/games/game-view-shared.ts`](https://github.com/yeahdongcn-mk2/playground/blob/fea76482c94c1c140cd5585f604275d2ad6ef63d/src/games/game-view-shared.ts) — 新增 `gameHeadingHtml`、`panelCardHtml`、`gameOverlayHtml`、`announcerHtml`、`gamePageShellHtml` 通用页面模板辅助；不再导出内部 `readAchievementSnapshot` 包装；保留并验证 `connectGamepadView`、`createSettlementActions`、`createBestScoreTracker`、`createResumeController`、`syncDifficultySelector` 等既有契约。
- [`src/games/game-view-shared.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/fea76482c94c1c140cd5585f604275d2ad6ef63d/src/games/game-view-shared.test.ts) — 新增游戏页壳、游戏页头、面板卡片、overlay 与 announcer 的 DOM 顺序 / class / `data-testid` / 文案契约断言，以及 breakout 可见带分数与 Minesweeper 初始隐藏无分数两种 overlay 形态；既有 abort / 销毁语义测试保留。

守卫单测：[`tests/unit/evidence-plan-2196.test.ts`](../../tests/unit/evidence-plan-2196.test.ts)。

## 构建字节变化

共享视图骨架 chunk（`dist/assets/game-view-shared-*.js`）在本子任务的构建测量中为
**3298 B → 3298 B（原始字节），1778 B → 1778 B（gzip），变化 0 B**；
`npm run check:budget` 的 `BUDGET_METRICS.totalJsGzipBytes` 仍为 182321 B。
原因是新增导出目前还没有被具体游戏视图引用，打包器会将其 tree-shake，直到后续子任务
把打砖块 / 扫雷视图接入这些辅助后才会体现在 chunk 字节中。

## 验证

本目录只包含说明文本，没有视觉截图需要重采。守卫单测只读校验本目录的 Before / After
分组、不可变 commit 链接与路径，并复用 PR 证据门禁契约，不启动浏览器或网络。按仓库规则，
检查与构建都通过固定容器入口执行：

```bash
npx vitest run src/games/game-view-shared.test.ts tests/unit/evidence-plan-2196.test.ts
npm run ci:container -- --steps typecheck,lint
npm run ci:container -- --steps build,check:budget
```
