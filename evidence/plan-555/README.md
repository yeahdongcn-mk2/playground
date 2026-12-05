# #555 证据索引：系列比分 UI 与双浏览器 e2e

本目录是 Issue #555「把三局两胜写进 README 与设计文档，并跑通计数与证据」的证据索引。
这里只登记仓库里真实存在、可复核的内容；**系列比分 UI 已随 #640 合入 main，双浏览器
系列赛 e2e 已随 #579 t0（PR #607）补上，但它们的 Before/After 截图与 e2e 运行输出
仍未归档**。本目录只有这份 README，不含截图或 e2e 日志；剩余缺口由 #579 的 t2 跟踪，
补齐后再追加真实产物，不得新建或伪造。

## 已有证据：契约与单测

三局两胜与先手轮换由 [`design:series`](../../docs/minesweeper-online-design.md) 固定：
round 1 由 host 先手、之后每局轮换，先到 2 胜结束，最多打满 3 局，平局不计分，
决胜后 `rematch` 重置为新系列。服务端实现位于 `server/room/series.ts` 与房间层。

- [`online-series-contracts.test.ts`](../../tests/unit/online-series-contracts.test.ts)
  读取 `design:series`，断言三项参数为 3 / 2 / 3、firstMover 轮换、round 1 由 host
  先手、决胜后重置，并核对 `room_state.series` 在 `design:protocol` 与 `MESSAGE_SPECS`
  之间一致。
- [`online-room-series-state.test.ts`](../../tests/unit/online-room-series-state.test.ts)
  覆盖逐局记分（1:0、1:1、2:1）、先手轮换、平局只记 history 不加分、先到 2 胜即决胜、
  满三局平局以 `winnerId: null` 结束与重置。
- 客户端展示文案契约在 [`series.ts`](../../src/games/minesweeper/online/client/series.ts)
  固定，并已由 [`room-view.ts`](../../src/games/minesweeper/online/client/room-view.ts)
  接进房间页的系列比分区块。

这些单测证明的是契约、状态机与展示接线，不是视觉证据。

## 已交付：房间页系列比分 UI（#556）

#556 的房间页系列比分 UI 已随 #640 合入 main：

- [`room-view.ts`](../../src/games/minesweeper/online/client/room-view.ts) 渲染
  `series-score`、`series-round` 与 `series-status`，并调用 `series.ts` 的展示函数；
- 设计文档同步了系列比分的展示规则。

本索引仍**缺失**系列比分的 Before/After 截图：没有同视口、同主题的基线可链接，
也不拿其他 UI 的截图冒充。

## 已交付：双浏览器系列赛 e2e（#554）

#554 的双浏览器系列赛 e2e 已由
[`online-series.spec.ts`](../../tests/e2e/online-series.spec.ts) 补上（#579 t0，PR #607）：

- 两个独立 browser context 完成建房、加入、双方就绪与 host 开局；
- 用固定 e2e seed 预计算雷盘，确定性打完 host/guest/host 先手的三局；
- 每局断言 `end.winnerId`、`room_state.series.wins` 与页面 `series-score` 一致；
- 第 2 局 guest `page.reload()` 后经 `reconnectSeat` 恢复比分、局次与先手并继续；
- 2:1 后 `rematch` 重置为 0:0，且不再出现第 4 局。

本索引仍**缺失**该 spec 的 e2e 运行输出（日志或截图）：补齐前不伪造运行结果。

## 缺口归属

以上两项缺失（系列比分 UI 的 Before/After 截图、双浏览器 e2e 的运行输出）由 #579 的
t2 跟踪。等 t2 补齐真实产物后，再在本索引追加图片、输出与对应提交，同时更新
`tests/unit/evidence-plan-555.test.ts` 里对缺失状态的断言。

## 已交付的房间表单证据不是系列比分 UI

[`evidence/plan-540/`](../plan-540/README.md) 保存的是 #540 t2 建房表单的 Before/After
（三档预设与自定义棋盘），它证明房间表单已交付，**不包含系列比分、局数或先手轮换 UI**；
不能用它代替 #556 的系列比分证据。

## 复核方法

在仓库根目录执行：

```bash
rg -n "series-score|series-round|series-status" \
  src/games/minesweeper/online/client/room-view.ts
test -f tests/e2e/online-series.spec.ts
npx vitest run tests/unit/online-series-contracts.test.ts tests/unit/online-room-series-state.test.ts
npx playwright test tests/e2e/online-series.spec.ts
```

前两条用于确认系列比分 UI 与双浏览器 spec 已交付：第一条应命中三个 testid，第二条应
通过。若其中任一条失败，说明对应交付回退了，应先修复而不是声称证据存在。后两条分别
复核契约单测与双浏览器系列赛 e2e。

## 声明边界

本索引只声明契约、单测与已合入的 UI 和 e2e 代码；它不声称联机扫雷或系列比分 UI
已经发布、已经过真人试玩或公网可访问，也不声称双浏览器系列赛已有归档的 Before/After
截图或 e2e 运行输出。
