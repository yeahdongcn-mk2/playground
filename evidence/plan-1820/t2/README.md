# 双人俄罗斯方块响应式样式 Before / After 证据（Issue #1820 t2 / PR #1834）

本目录记录 Issue #1820 子任务 t2 的证据。该子任务在
`src/games/tetris/tetris.css` 新增双人模式入口、HUD、玩家列、结算层与动作按钮的
响应式样式，并在 `src/games/tetris/duel-view-css.test.ts` 中以 CSS 契约测试守卫
这些规则；修复评审 blocker 的提交补齐了 HUD / 玩家容器的 `display` 断言，并同步
由 CSS 体积变化影响的预算文档与基线字节。双人 DOM 尚未接线：
`src/games/tetris/tetris-view.ts` 在本任务前后都没有引用 `DUEL_CLASS_NAMES` /
`DUEL_TEST_IDS`，新增的 `.tetris-duel-*` 选择器不匹配任何 DOM 元素，因此应用界面
没有可见变化。

本目录沿用 [`evidence/plan-1716/t2/README.md`](../plan-1716/t2/README.md)
（Issue #1716 t2 同类 CSS 守卫任务，PR #1725 先例）与
[`evidence/plan-1833/README.md`](../plan-1833/README.md)
（Issue #1833 t1 未接线模块）的记录方式，只提供可核对的不可变源码对比，
**不伪造截图**：没有 PNG、`capture.mjs` 或 mockup。等后续接线任务把双人视图接入
真实入口后，再按真实浏览器采集补充 Before / After 截图。

## 对比口径

| 项 | Before（baseline） | After（changed revision） |
| --- | --- | --- |
| 产品提交 | `5fc4318aa953f78dccab09727f989c009952d2a5`（`main`） | `c31733296968d6ee866ca2fd4c650a3f9d1800af`（补齐评审 blocker 的提交） |
| 样式文件 | [tetris.css @ 5fc4318a](https://github.com/yeahdongcn-mk2/playground/blob/5fc4318aa953f78dccab09727f989c009952d2a5/src/games/tetris/tetris.css) 无 `.tetris-duel-*` 规则 | [tetris.css @ c3173329](https://github.com/yeahdongcn-mk2/playground/blob/c31733296968d6ee866ca2fd4c650a3f9d1800af/src/games/tetris/tetris.css) 含双人响应式样式（由 PR #1834 首个提交 `3488514e` 引入，AFTER 中保持不变） |
| CSS 契约测试 | 不存在 `duel-view-css.test.ts` | [duel-view-css.test.ts @ c3173329](https://github.com/yeahdongcn-mk2/playground/blob/c31733296968d6ee866ca2fd4c650a3f9d1800af/src/games/tetris/duel-view-css.test.ts) |
| 双人 DOM 接线 | [tetris-view.ts @ 5fc4318a](https://github.com/yeahdongcn-mk2/playground/blob/5fc4318aa953f78dccab09727f989c009952d2a5/src/games/tetris/tetris-view.ts) 无 `tetris-duel` 引用 | 同左（后续任务才接线） |
| 场景 | 单人俄罗斯方块 READY / 对局界面 | 同左 |
| 视口 / 主题 | 1440×1000 与 320×640，深色主题 | 同左 |

证据提交与守卫单测随 PR #1834 的 `agent/plan-1820-t1` 分支入库；本 README 的 After 链接固定到功能提交 `c31733296968d6ee866ca2fd4c650a3f9d1800af`，PR #1834 描述中的证据链接固定到完整 commit SHA 或 `main`。

Before 与 After 在相同场景、视口和主题下的渲染结果逐像素一致：新增的
`.tetris-duel-*` 与 `[data-testid="duel-*"]` 选择器在两版均未匹配任何 DOM 元素，
因此没有可拍摄的“After 新画面”，也不伪造 Before / After 截图。用户可见变化：无。

## Before

基线 `5fc4318aa953f78dccab09727f989c009952d2a5`（`main`）只有单人俄罗斯方块样式与视图，没有双人 CSS 规则或契约测试：

- [`src/games/tetris/tetris.css`](https://github.com/yeahdongcn-mk2/playground/blob/5fc4318aa953f78dccab09727f989c009952d2a5/src/games/tetris/tetris.css) — 只有单人样式，不存在 `.tetris-duel-*` 规则。
- [`src/games/tetris/tetris-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/5fc4318aa953f78dccab09727f989c009952d2a5/src/games/tetris/tetris-view.ts) — 单人视图，尚未接线双人 DOM。
- [`src/games/tetris/duel-view-contract.ts`](https://github.com/yeahdongcn-mk2/playground/blob/5fc4318aa953f78dccab09727f989c009952d2a5/src/games/tetris/duel-view-contract.ts) — 既有的双人 DOM 类名与 testid 契约。

## After

改动 revision `c31733296968d6ee866ca2fd4c650a3f9d1800af` 补齐 HUD / 玩家容器 `display` 的 CSS 契约断言并同步预算文档（双人响应式样式沿用 PR #1834 首个提交 `3488514ecb6a7630f371b12c49226fdb47119f48`；应用界面仍无可见变化）：

- [`src/games/tetris/tetris.css`](https://github.com/yeahdongcn-mk2/playground/blob/c31733296968d6ee866ca2fd4c650a3f9d1800af/src/games/tetris/tetris.css) — 含双人入口、HUD、玩家列、结算层、动作按钮样式与窄屏 / 粗指针隐藏规则；HUD `display: grid`，玩家列 `display: flex`。
- [`src/games/tetris/duel-view-css.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/c31733296968d6ee866ca2fd4c650a3f9d1800af/src/games/tetris/duel-view-css.test.ts) — 桌面 / 手机 / 粗指针媒体上下文求值的 CSS 契约测试，新增 HUD / 玩家容器 `display`、hidden 与有效 display 断言，并拒绝无法解析的 HUD / 玩家 display 选择器。
- [`README.md`](https://github.com/yeahdongcn-mk2/playground/blob/c31733296968d6ee866ca2fd4c650a3f9d1800af/README.md) — 同步 `check:budget` 实测输出（Entry JS 21.51 KB gzip、CSS 28.18 KB gzip、Zhen Sha chunk 名）。
- [`docs/framework.md`](https://github.com/yeahdongcn-mk2/playground/blob/c31733296968d6ee866ca2fd4c650a3f9d1800af/docs/framework.md) — 同步第 14 节预算数字与 Zhen Sha chunk 文件名。
- [`docs/score-baseline.json`](https://github.com/yeahdongcn-mk2/playground/blob/c31733296968d6ee866ca2fd4c650a3f9d1800af/docs/score-baseline.json) — 同步 `entryGzipBytes` / `totalJsGzipBytes` 精确字节。

守卫单测：[`tests/unit/evidence-plan-1820.test.ts`](../../tests/unit/evidence-plan-1820.test.ts)。

## 守卫与验证

`src/games/tetris/duel-view-css.test.ts` 读取 `tetris.css` 并在桌面 / 手机 / 粗指针媒体上下文求值，覆盖：

- 双人入口在桌面可见、在 320×640 与粗指针隐藏；
- HUD `display: grid` 与玩家列 `display: flex`（类名与 testid 双重断言，DESKTOP、PHONE 与粗指针上下文），并用 `effectiveDisplay` 覆盖运行中非 hidden 时 HUD 为 `grid`、hidden 时为 `none`；
- 入口、结算「再来一局 / 返回大厅」与暂停 / 重开按钮 `min-height ≥ 44px`；
- 玩家标签、分数与垃圾行不只靠颜色区分，窄屏可收缩且不横向溢出；
- 结算层沿用单人终局遮罩的 `position: fixed` 可滚动约定。

本分支在固定容器入口内通过 `npm run ci:container` 的 typecheck、lint、单测、构建与预算 / 基线门禁；单测计数行按仓库约定留给 CI 生成，未在本分支提交。

证据门禁把 `src/games/tetris/tetris.css` 判为需要 Before / After 证据的 UI 路径，因此 PR #1834 必须保留本目录的 Before / After 分组与不可变链接。
