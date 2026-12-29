# Issue #2197 t1 Before / After 非视觉证据：镇煞视图与在线扫雷房间接入共享骨架

本目录是 Issue #2197 子任务 t1 为「镇煞视图与在线扫雷房间接入共享骨架」补充的
Before / After 证据说明。该改动只把两处内部编排改接已合入的共享模块：
`src/games/zhen-sha/zhen-sha-view.ts` 改用 `game-view-shared` 的
`createSettlementActions`、`createGamepadView` 与 `createResumeController`（成就快照读取
由共享结算控制器内部复用 `readAchievementSnapshot`），`src/games/minesweeper/online/client/board.ts`
改用 `board-shared` 的 `onlineCellVisual`、`cellContent`、`cellLabel`、`createRovingFocus`
与 `createClickSuppressor`。两处都删除被共享模块覆盖的本地重复实现，保留原有 DOM、
样式、文案、布局、键位 / 手柄契约、存储键与线上协议，因此**用户可见行为、文案与布局
不变，应用界面没有可见变化**。本目录沿用 [`evidence/plan-2211/README.md`](../plan-2211/README.md)
与 [`evidence/plan-2178/README.md`](../plan-2178/README.md) 的非视觉记录方式：只提供可核对的
不可变 commit 源码对比，如实说明应用界面没有可见变化，**不伪造截图**；这里没有任何
PNG、`capture.mjs` 或 mockup。

- **Before 基线**：`e4fe86aa10a323ba69dd3173f1d96fb925eb6923`（`main`，本任务分支 `agent/plan-2197-t0` 起点）。
  此时镇煞视图仍手写结算 / 手柄 / 续玩 / 成就快照编排，在线扫雷棋盘仍手写格子视觉状态、
  文案、漫游焦点与点击抑制。
- **After 改动 revision**：`17aa9a95b5df17a19391a1198a81c53dca7ac89f`（接入共享骨架并同步
  接线测试、幽灵结算文档守卫与实测预算数字的改动提交）。本证据与守卫单测在后续证据提交
  入库；After 链接固定到该完整 commit SHA 或 `main`，不使用会被清理的分支链接。
- **旧 PR 关系**：本改动参考并取代开放 PR #2215 的镇煞迁移实现，按当前 main（含
  `#2206` / `#2212`）的共享 API 适配，并新增在线扫雷房间的 `board-shared` 接入；
  旧 PR 的关闭与收尾留给后续收口任务，不在本次范围内直接合并旧 PR。

## 为什么没有界面截图

两处迁移都是内部实现替换：镇煞视图的格挡 / 蓄势 / 出棍、幽灵同场、完美弹反、结算、
成就、每日与战报渲染不变；在线扫雷房间的格子视觉、`aria-label` 文案、漫游 tabindex /
焦点移动与触屏长按后的点击抑制结果不变。迁移前后的应用界面在同一场景、视口、主题与
状态下应当渲染出相同 DOM、样式与文案；对它拍摄 Before / After 截图只会得到两张相同的
应用界面，或者一张与实现无关的 mockup。两者都不是真实证据。因此本目录以源码 revision
对比作为证据，并明确记录「内部共享骨架接入、应用界面没有可见变化」这一限制。

`src/games/minesweeper/online/client/board.ts` 是非测试 `src/` 模块，按
`scripts/lib/pr-evidence-links.mjs` 的分类规则仍被判为 `ui` 路径，因此照常提供
Before / After 分组与不可变链接。`src/games/zhen-sha/zhen-sha-view.ts` 若按非视觉回调改动处理，必须同时改动同目录配对单测；
本次已同步更新 `src/games/zhen-sha/zhen-sha-view.test.ts`，并在 PR 描述中使用以下单独一行声明：

Non-visual change: src/games/zhen-sha/zhen-sha-view.ts — 仅把结算 / 手柄 / 续玩编排改接 game-view-shared 并同步配对单测，DOM 结构与文案不变

本次不修改分类规则、不删除或关闭检查。

## Before

基线 `e4fe86aa10a323ba69dd3173f1d96fb925eb6923` 仍保留两份本地重复实现：

- [`src/games/zhen-sha/zhen-sha-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/e4fe86aa10a323ba69dd3173f1d96fb925eb6923/src/games/zhen-sha/zhen-sha-view.ts) — 手写结算动作编排、成就快照读取、手柄提示 / 分发与续玩读写。
- [`src/games/minesweeper/online/client/board.ts`](https://github.com/yeahdongcn-mk2/playground/blob/e4fe86aa10a323ba69dd3173f1d96fb925eb6923/src/games/minesweeper/online/client/board.ts) — 本地 `CellVisual` / `visualFor`、`cellContent`、`cellLabel`、漫游 tabindex / 焦点辅助与点击抑制状态。
- [`src/games/zhen-sha/zhen-sha-view.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/e4fe86aa10a323ba69dd3173f1d96fb925eb6923/src/games/zhen-sha/zhen-sha-view.test.ts) — 迁移前的镇煞视图行为单测。
- [`tests/unit/online-room-board.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/e4fe86aa10a323ba69dd3173f1d96fb925eb6923/tests/unit/online-room-board.test.ts) — 迁移前的在线棋盘行为单测。

## After

改动 revision `17aa9a95b5df17a19391a1198a81c53dca7ac89f` 完成共享接入（应用界面仍无可见变化）：

- [`src/games/zhen-sha/zhen-sha-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/17aa9a95b5df17a19391a1198a81c53dca7ac89f/src/games/zhen-sha/zhen-sha-view.ts) — 改用 `game-view-shared` 的共享结算、手柄与续玩控制器，删除本地重复实现，保留结算、幽灵、完美弹反、成就、每日与战报行为。
- [`src/games/minesweeper/online/client/board.ts`](https://github.com/yeahdongcn-mk2/playground/blob/17aa9a95b5df17a19391a1198a81c53dca7ac89f/src/games/minesweeper/online/client/board.ts) — 改用 `board-shared` 的格子视觉状态（含终局 `finalSnapshot` 语义）、`cellContent` / `cellLabel`（含 exploded 与终局已插旗地雷措辞）、漫游焦点与点击抑制，删除本地重复实现，保留房间 / 回合 / 三局两胜 / 断线降级 / 焦点与播报行为。
- [`src/games/zhen-sha/zhen-sha-view.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/17aa9a95b5df17a19391a1198a81c53dca7ac89f/src/games/zhen-sha/zhen-sha-view.test.ts) — 更新共享骨架接入后的行为断言，新增共享接线与动作顺序测试。
- [`tests/unit/online-room-board.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/17aa9a95b5df17a19391a1198a81c53dca7ac89f/tests/unit/online-room-board.test.ts) — 新增终局 exploded / 已插旗地雷措辞断言与 `board-shared` 接线守卫。
- 同步更新 `tests/unit/evidence-plan-1877.test.ts`、`tests/unit/ghost-docs.test.ts` 的共享结算控制器守卫，以及 `README.md`、`docs/framework.md`、`docs/score-baseline.json`、`docs/zhen-sha-production-size.json` 的实测数字。

守卫单测：[`tests/unit/evidence-plan-2197.test.ts`](../../tests/unit/evidence-plan-2197.test.ts)。

## 验证

本目录只包含说明文本，没有视觉截图需要重采。守卫单测只读校验本目录的 Before / After
分组、不可变 commit 链接与路径，并复用 PR 证据门禁契约，不启动浏览器或网络。按仓库规则，
检查与完整门禁都通过固定容器入口执行：

```bash
npm run check:pr-evidence-links -- --body-file .plan/pr-body.md --changed-files .plan/pr-files.txt --check-urls
npm run ci:container
```
