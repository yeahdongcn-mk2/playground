# Issue #2196 t1 Before / After 非视觉证据：共享视图骨架接口定稿与契约单测

本目录是 Issue #2196 子任务 t1 为 PR #2255「精简共享视图骨架并补齐打砖块与扫雷共用的通用视图辅助」
（head 分支 `agent/plan-2196-t0`）补充的 Before / After 证据说明。该改动只涉及纯内部的共享视图模块及其同目录单测：
`src/games/game-view-shared.ts` 定稿共享骨架的导出接口（收窄不再被外部引用的类型导出，
补齐共享难度按钮渲染辅助 `difficultyButtonsHtml`），`src/games/view-runtime.ts` 补齐
共享调试入口与开局种子辅助（`debugWindow`、`resolveDebugInt`、`resolveOpeningSeed`），
并分别在 `src/games/game-view-shared.test.ts` 与 `src/games/view-runtime.test.ts` 补齐
契约与边界单测。本次不改任何具体游戏视图、路由、页面、样式、文案、存储键或线上协议，
因此**用户可见行为、文案与布局不变，应用界面没有可见变化**。

本目录沿用 [`evidence/plan-2197/README.md`](../plan-2197/README.md) 的非视觉记录方式：
只提供可核对的不可变 commit 源码对比，如实说明应用界面没有可见变化，**不伪造截图**；
这里没有任何图片、`capture.mjs` 或 mockup。

- **Before 基线**：`cb61bfd01c01be2e860aad661ea995e3c0a34558`（PR #2255 分支起点时的 `main`）。
  此时共享视图骨架仍是上一版导出面，尚缺 `difficultyButtonsHtml`、`debugWindow`、
  `resolveDebugInt` 与 `resolveOpeningSeed` 的定稿契约。
- **After 改动 revision**：`fb521095397be4bbc611f7ba0c36db51620555ae`（PR #2255 当前 head，
  共享视图接口定稿与契约单测提交）。本证据与守卫单测在后续证据提交入库；Before / After
  链接固定到完整 commit SHA，不使用会被清理的分支链接。

## 为什么没有界面截图

改动只发生在共享视图骨架模块及其单元测试里，不修改任何游戏视图的 DOM 结构、样式、
文案、布局、键位 / 手柄契约、存储键或网络协议；对这些模块前后的应用界面拍摄截图只会
得到两张相同的界面，或者一张与实现无关的 mockup，两者都不是真实证据。因此本目录以源码
revision 对比作为证据，并明确记录「纯内部共享视图骨架重构、应用界面没有可见变化」这一
限制。

这些路径都是非测试 `src/` 模块，按 `scripts/lib/pr-evidence-links.mjs` 的分类规则
仍被判为 `ui` 路径，因此照常提供 Before / After 分组与不可变链接；本次不修改分类规则、
不删除或关闭检查、不修改预算或基线数字。

## Before

基线 `cb61bfd01c01be2e860aad661ea995e3c0a34558` 的共享视图模块与单测：

- [`src/games/game-view-shared.ts`](https://github.com/yeahdongcn-mk2/playground/blob/cb61bfd01c01be2e860aad661ea995e3c0a34558/src/games/game-view-shared.ts) — 尚未收窄冗余类型导出，也没有共享难度按钮渲染辅助。
- [`src/games/game-view-shared.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/cb61bfd01c01be2e860aad661ea995e3c0a34558/src/games/game-view-shared.test.ts) — 缺少难度按钮渲染与接口定稿的契约断言。
- [`src/games/view-runtime.ts`](https://github.com/yeahdongcn-mk2/playground/blob/cb61bfd01c01be2e860aad661ea995e3c0a34558/src/games/view-runtime.ts) — 调试整数解析仍是私有辅助，尚缺共享 `window.__playground` 类型入口与开局种子解析。
- [`src/games/view-runtime.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/cb61bfd01c01be2e860aad661ea995e3c0a34558/src/games/view-runtime.test.ts) — 缺少上述共享辅助的边界与优先级单测。

## After

改动 revision `fb521095397be4bbc611f7ba0c36db51620555ae` 完成共享视图骨架接口定稿
（应用界面仍无可见变化）：

- [`src/games/game-view-shared.ts`](https://github.com/yeahdongcn-mk2/playground/blob/fb521095397be4bbc611f7ba0c36db51620555ae/src/games/game-view-shared.ts) — 收窄 `SettlementGameId`、`SettlementActions` 等仅模块内部使用的类型导出，新增 `difficultyButtonsHtml` 渲染共享难度档位按钮，保留结算 / 最佳成绩 / 手柄 / 续玩行为。
- [`src/games/game-view-shared.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/fb521095397be4bbc611f7ba0c36db51620555ae/src/games/game-view-shared.test.ts) — 新增 `difficultyButtonsHtml` 的标签、顺序、`aria-pressed` 与自定义 class 契约断言。
- [`src/games/view-runtime.ts`](https://github.com/yeahdongcn-mk2/playground/blob/fb521095397be4bbc611f7ba0c36db51620555ae/src/games/view-runtime.ts) — 新增 `debugWindow`、公开定稿的 `resolveDebugInt` 与 `resolveOpeningSeed`，保留调试整数解析的边界语义。
- [`src/games/view-runtime.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/fb521095397be4bbc611f7ba0c36db51620555ae/src/games/view-runtime.test.ts) — 新增共享调试入口、整数边界与开局种子优先级单测。

守卫单测：[`tests/unit/evidence-plan-2196.test.ts`](../../tests/unit/evidence-plan-2196.test.ts)。

## 验证

本目录只包含说明文本，没有视觉截图需要重采。守卫单测只读校验本目录的 Before / After
分组、不可变 commit 链接与路径，并复用 PR 证据门禁契约，不启动浏览器或网络。按仓库规则，
检查与完整门禁都通过固定容器入口执行：

```bash
npm run check:pr-evidence-links -- --body-file .plan/pr-body.md --changed-files .plan/pr-files.txt --check-urls
npm run ci:container
```
