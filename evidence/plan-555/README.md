# #555 证据索引：系列比分 UI 与双浏览器 e2e

本目录是 Issue #555「把三局两胜写进 README 与设计文档，并跑通计数与证据」的证据索引。
这里只登记仓库里真实存在、可复核的内容；**系列比分 UI 的 Before/After 截图与双浏览器
系列赛 e2e 输出目前都不存在，没有可链接的图片或测试输出**。本目录只有这份 README，
不含截图或 e2e 日志；缺口由 #579 跟踪，补齐后再追加真实产物，不得新建或伪造。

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
- 客户端展示文案契约在 [`series.ts`](../../src/games/minesweeper/online/client/series.ts) 固定，
  但它是纯展示函数，尚未接进房间视图。

这些单测证明的是契约与状态机，不是视觉证据。

## 缺失：房间页系列比分 UI（#556）

#556 的房间页系列比分 UI **未合入 main**，所以没有系列比分的 Before/After 截图可链接：

- [`room-view.ts`](../../src/games/minesweeper/online/client/room-view.ts) 没有
  `series-score`、`series-round` 或 `series-status` DOM；`series.ts` 的展示函数没有被
  房间视图调用；
- 设计文档也明确写着房间页接入尚缺、当前不显示系列比分；
- 因此本索引不提供系列比分 Before/After 截图，也不拿其他 UI 的截图冒充。

## 缺失：双浏览器系列赛 e2e（#554）

#554 的双浏览器系列赛 e2e **未合入 main**，所以没有 e2e 输出可链接：

- `tests/e2e/online-series.spec.ts` 不存在，系列赛没有专属的双浏览器 e2e spec；
- 因此本索引不提供 e2e 日志或截图，也不伪造运行结果。

## 缺口归属

以上两项缺失由 #579「联机系列赛交付链未闭合：房间页比分 UI 与双浏览器 e2e 没有合入 main」
跟踪。等 #579 补齐并合入后，再在本索引追加真实截图、e2e 输出与对应提交，同时更新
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
```

前两条用于确认缺失仍然成立：第一条当前无输出，第二条失败。若它们已经能命中/通过，
说明 #579 已补齐，应更新本索引与 `tests/unit/evidence-plan-555.test.ts`，不要保留过时的
「缺失」声明。

## 声明边界

本索引只声明契约与单测覆盖、以及 UI 与 e2e 证据缺失；它不声称联机扫雷或系列比分 UI
已经发布、已经过真人试玩或公网可访问，也不声称双浏览器系列赛已有运行输出。
