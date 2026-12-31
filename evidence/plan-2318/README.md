# PR #2390 轻量视图模板模块拆分 Before / After 非视觉证据（Issue #2318 子任务 t1）

本目录是 Issue #2318 子任务 t1 为 PR #2390 补充的 Before / After 证据说明。
PR #2390（分支 `agent/plan-2318-t0`）把 `src/games/game-view-shared.ts` 中的纯
HTML / DOM 模板辅助（`syncDifficultySelector`、`difficultyButtonsHtml`、
`gameHeadingHtml`、`panelCardHtml`、`gameOverlayHtml`、`announcerHtml`、
`gamePageShellHtml`）移到新建的轻量模块 `src/games/game-view-templates.ts`；
`game-view-shared.ts` 改为从轻量模块导入并重新导出这些辅助，六款完整游戏现有的
导入与行为保持不变。`src/games/view-runtime.ts` 移除顶部的副作用导入
`import './game-view-shared';`，`src/games/blank/view.ts` 的四个模板辅助改从
`../game-view-templates` 导入，`abortError` / `waitForReady` 仍从
`../view-runtime` 导入；同时同步更新相关单测与预算记录。这次拆分只改变模块
依赖与导入路径，渲染出的 DOM、样式、文案与交互保持不变，应用界面没有可见变化。
本目录沿用 [`evidence/plan-2211/README.md`](../plan-2211/README.md) 与
[`evidence/plan-2178/README.md`](../plan-2178/README.md) 的非视觉记录方式：只提供
可核对的不可变 commit 源码对比，如实说明应用界面没有可见变化，**不伪造截图**；
这里没有任何 PNG、`capture.mjs` 或 mockup。

- **Before 基线**：`7bde15271d3f497c6d28e1b6e9707bb5a180d819`（`main`，PR #2390 的
  merge-base 基线提交）。此时 7 个模板辅助仍内联在 `src/games/game-view-shared.ts`，
  `view-runtime.ts` 仍通过副作用导入带入 `game-view-shared`，`blank/view.ts` 仍从
  `../game-view-shared` 导入模板辅助。
- **After 改动 revision**：`f6b0e9df94c50bde37765b8485146d7ba39c488b`（PR #2390 的
  拆分提交）。新增 `src/games/game-view-templates.ts` 且只依赖 `../share/difficulty`，
  `game-view-shared.ts` 保留再导出，blank 视图静态依赖闭包不再包含
  `game-view-shared` 以及结算 / 报告模块；界面仍无可见变化。
- **证据提交 revision**：本目录与守卫单测随 PR #2390 的 head 分支
  `agent/plan-2318-t0` 入库；PR #2390 描述中的 Before / After 证据链接固定到上述
  完整 commit SHA 或 `main`，不使用会被清理的分支链接。

## 为什么没有界面截图

PR #2390 改的是内部模板辅助模块的拆分与导入路径：页面外壳、标题、卡片、结算
overlay、难度按钮与播报器的 HTML 结构、CSS 类名、文案和交互行为均保持不变，
六款完整游戏与 blank 示例在改动前后渲染出同样的应用界面。对它拍摄 Before / After
界面截图只会得到两张相同的应用界面，或者一张与实现无关的 mockup；两者都不是真实
证据。因此本目录以源码 revision 对比作为证据，并明确记录「非视觉内部模块拆分、
应用界面没有可见变化」这一限制。

改动路径 `src/games/game-view-shared.ts`、`src/games/game-view-templates.ts`、
`src/games/view-runtime.ts` 与 `src/games/blank/view.ts` 按
`scripts/lib/pr-evidence-links.mjs` 的分类规则仍被判为 `ui` 路径并触发 Before /
After 证据门禁。其中 `game-view-shared.ts`、`game-view-templates.ts` 与
`view-runtime.ts` 不在 `PURE_RULE_SRC_FILES` 或 `NON_VISUAL_SRC_TEST_PAIRS`
白名单内；`blank/view.ts` 虽在 `NON_VISUAL_SRC_TEST_PAIRS` 且本次也改了同目录
配对单测，但其余三个模块仍会被要求提供证据，因此整份 PR 仍需要 Before / After
分组。本次不修改分类规则、不删除或关闭检查，而是补齐真实的 Before / After
分组与不可变链接；这类非视觉模块的豁免缺口记录在既有后续单 #2370。

## Before

基线 `7bde15271d3f497c6d28e1b6e9707bb5a180d819` 的模板辅助仍内联在共享视图模块中，
blank 视图仍被拽入结算 / 报告依赖：

- [`src/games/game-view-shared.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/game-view-shared.ts) — 7 个模板辅助定义在此，同时依赖结算 / 报告模块。
- [`src/games/view-runtime.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/view-runtime.ts) — 顶部保留副作用导入 `import './game-view-shared';`。
- [`src/games/blank/view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/blank/view.ts) — 模板辅助从 `../game-view-shared` 导入。
- [`src/games/blank/view.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/blank/view.test.ts) — mock 与源码导入断言指向 `game-view-shared`，未覆盖 blank 静态依赖闭包。
- [`src/games/game-view-shared.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/game-view-shared.test.ts) — 未覆盖模板模块轻量边界与再导出同一性。
- [`src/games/view-runtime.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/view-runtime.test.ts) — 未覆盖无 `game-view-shared` 副作用导入的边界。
- [`README.md`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/README.md) 与 [`docs/framework.md`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/docs/framework.md) — 仍记录拆分前的 Entry JS / All JS chunks / Zhen Sha view JS 预算数字；[`docs/score-baseline.json`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/docs/score-baseline.json) — 仍记录拆分前的 `entryGzipBytes` / `totalJsGzipBytes`。

## After

改动 revision `f6b0e9df94c50bde37765b8485146d7ba39c488b` 拆分轻量视图模板模块并同步
测试与预算记录（应用界面仍无可见变化）：

- [`src/games/game-view-templates.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f6b0e9df94c50bde37765b8485146d7ba39c488b/src/games/game-view-templates.ts) — 新增轻量模板模块，只依赖 `../share/difficulty`。
- [`src/games/game-view-shared.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f6b0e9df94c50bde37765b8485146d7ba39c488b/src/games/game-view-shared.ts) — 从轻量模块导入并重新导出全部 7 个辅助，保留六款完整游戏的既有导入契约。
- [`src/games/view-runtime.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f6b0e9df94c50bde37765b8485146d7ba39c488b/src/games/view-runtime.ts) — 移除 `import './game-view-shared';`，只保留 `GameStart` 类型导入。
- [`src/games/blank/view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f6b0e9df94c50bde37765b8485146d7ba39c488b/src/games/blank/view.ts) — 模板辅助改从 `../game-view-templates` 导入，`abortError` / `waitForReady` 仍来自 `../view-runtime`。
- [`src/games/blank/view.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f6b0e9df94c50bde37765b8485146d7ba39c488b/src/games/blank/view.test.ts) — mock 与源码导入断言改到新模块，并新增 blank 静态依赖闭包断言：包含 `game-view-templates.ts` / `view-runtime.ts`，不包含 `game-view-shared.ts` 与结算 / 报告模块。
- [`src/games/game-view-shared.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f6b0e9df94c50bde37765b8485146d7ba39c488b/src/games/game-view-shared.test.ts) — 新增再导出同一性与模板模块只依赖 `../share/difficulty` 的断言。
- [`src/games/view-runtime.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f6b0e9df94c50bde37765b8485146d7ba39c488b/src/games/view-runtime.test.ts) — 新增源码不含 `game-view-shared` 副作用导入的断言。
- [`README.md`](https://github.com/yeahdongcn-mk2/playground/blob/f6b0e9df94c50bde37765b8485146d7ba39c488b/README.md) 与 [`docs/framework.md`](https://github.com/yeahdongcn-mk2/playground/blob/f6b0e9df94c50bde37765b8485146d7ba39c488b/docs/framework.md) — 同步拆分后的 Entry JS / All JS chunks / Zhen Sha view JS 实测值；[`docs/score-baseline.json`](https://github.com/yeahdongcn-mk2/playground/blob/f6b0e9df94c50bde37765b8485146d7ba39c488b/docs/score-baseline.json) — 同步 `entryGzipBytes` / `totalJsGzipBytes` 实测值。

其余界面、样式、文案与对外接口在改动 revision 中保持原样，未改变渲染结果。

守卫单测：[`tests/unit/evidence-plan-2318.test.ts`](../../tests/unit/evidence-plan-2318.test.ts)。

## 验证

本目录只包含说明文本，没有视觉截图需要重采。守卫单测只读校验本目录的
Before / After 分组、不可变 commit 链接、模块边界与路径，并复用 PR 证据门禁契约，
不启动浏览器或网络。按仓库规则，检查与完整门禁都通过固定容器入口执行：

```bash
npm run check:pr-evidence-links -- --body-file .plan/pr-body.md --changed-files .plan/pr-files.txt --check-urls
npm run ci:container
```
