# #555 证据索引：系列比分 UI 与双浏览器 e2e

本目录是 Issue #555「把三局两胜写进 README 与设计文档，并跑通计数与证据」的证据索引。
这里只登记仓库里真实存在、可复核的内容：系列比分 UI 已随 #640 合入 main，双浏览器
系列赛 e2e 已随 #579 t0（PR #607）补上；同场景的 Before/After 截图归档在
[`evidence/plan-579-series-ui/`](../plan-579-series-ui/README.md)，双浏览器 e2e 的运行
输出归档为 [`e2e-online-series.log`](e2e-online-series.log)。本索引只链接这些真实产物，
不重新生成，也不手写或改写截图与运行结果。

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

该 UI 的 Before/After 视觉证据见下节。

## Before/After：系列比分 UI 截图

[`evidence/plan-579-series-ui/`](../plan-579-series-ui/README.md) 保存 16 张同场景
Before/After PNG：Before 为任务基线 `dd80f3e7`，After 为产品提交 `beb1470e`；桌面
1440×1000（DPR 1）与移动 390×844（DPR 2），深色主题、`reducedMotion`。对比口径、
状态构造、采集环境与逐图 sha256 见该目录 README 与
[`capture-report.json`](../plan-579-series-ui/capture-report.json)。

Before 基线 `dd80f3e7`（8 张）：

| 文件 | 场景 | 视口 / DPR |
| --- | --- | --- |
| [`before-playing-1-0-desktop.png`](../plan-579-series-ui/before-playing-1-0-desktop.png) | 进行中 1:0 | 1440×1000 / 1 |
| [`before-playing-1-1-desktop.png`](../plan-579-series-ui/before-playing-1-1-desktop.png) | 进行中 1:1 | 1440×1000 / 1 |
| [`before-finished-2-1-desktop.png`](../plan-579-series-ui/before-finished-2-1-desktop.png) | 结算 2:1 决胜 | 1440×1000 / 1 |
| [`before-finished-1-0-pending-desktop.png`](../plan-579-series-ui/before-finished-1-0-pending-desktop.png) | 结算 1:0 + rematch 等待态 | 1440×1000 / 1 |
| [`before-playing-1-0-mobile.png`](../plan-579-series-ui/before-playing-1-0-mobile.png) | 进行中 1:0 | 390×844 / 2 |
| [`before-playing-1-1-mobile.png`](../plan-579-series-ui/before-playing-1-1-mobile.png) | 进行中 1:1 | 390×844 / 2 |
| [`before-finished-2-1-mobile.png`](../plan-579-series-ui/before-finished-2-1-mobile.png) | 结算 2:1 决胜 | 390×844 / 2 |
| [`before-finished-1-0-pending-mobile.png`](../plan-579-series-ui/before-finished-1-0-pending-mobile.png) | 结算 1:0 + rematch 等待态 | 390×844 / 2 |

After 产品提交 `beb1470e`（8 张）：

| 文件 | 场景 | 视口 / DPR |
| --- | --- | --- |
| [`after-playing-1-0-desktop.png`](../plan-579-series-ui/after-playing-1-0-desktop.png) | 进行中 1:0 | 1440×1000 / 1 |
| [`after-playing-1-1-desktop.png`](../plan-579-series-ui/after-playing-1-1-desktop.png) | 进行中 1:1 | 1440×1000 / 1 |
| [`after-finished-2-1-desktop.png`](../plan-579-series-ui/after-finished-2-1-desktop.png) | 结算 2:1 决胜 | 1440×1000 / 1 |
| [`after-finished-1-0-pending-desktop.png`](../plan-579-series-ui/after-finished-1-0-pending-desktop.png) | 结算 1:0 + rematch 等待态 | 1440×1000 / 1 |
| [`after-playing-1-0-mobile.png`](../plan-579-series-ui/after-playing-1-0-mobile.png) | 进行中 1:0 | 390×844 / 2 |
| [`after-playing-1-1-mobile.png`](../plan-579-series-ui/after-playing-1-1-mobile.png) | 进行中 1:1 | 390×844 / 2 |
| [`after-finished-2-1-mobile.png`](../plan-579-series-ui/after-finished-2-1-mobile.png) | 结算 2:1 决胜 | 390×844 / 2 |
| [`after-finished-1-0-pending-mobile.png`](../plan-579-series-ui/after-finished-1-0-pending-mobile.png) | 结算 1:0 + rematch 等待态 | 390×844 / 2 |

## 已交付：双浏览器系列赛 e2e（#554）

#554 的双浏览器系列赛 e2e 已由
[`online-series.spec.ts`](../../tests/e2e/online-series.spec.ts) 补上（#579 t0，PR #607）：

- 两个独立 browser context 完成建房、加入、双方就绪与 host 开局；
- 用固定 e2e seed 预计算雷盘，确定性打完 host/guest/host 先手的三局；
- 每局断言 `end.winnerId`、`room_state.series.wins` 与页面 `series-score` 一致；
- 第 2 局 guest `page.reload()` 后经 `reconnectSeat` 恢复比分、局次与先手并继续；
- 2:1 后 `rematch` 重置为 0:0，且不再出现第 4 局。

真实运行输出归档为 [`e2e-online-series.log`](e2e-online-series.log)：PR #607 head
`9c658599` 的 run
[47486443040](https://github.com/yeahdongcn-mk2/playground/actions/runs/47486443040)
与 main `d63ea9cc` 的 run
[47488126732](https://github.com/yeahdongcn-mk2/playground/actions/runs/47488126732)
均为 `verify` success；日志含固定镜像、命令以及 `online-series.spec.ts` 的通过行。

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
test -f evidence/plan-555/e2e-online-series.log
npx vitest run tests/unit/evidence-plan-555.test.ts
npx vitest run tests/unit/online-series-contracts.test.ts tests/unit/online-room-series-state.test.ts
```

前三条确认系列比分 UI、双浏览器 spec 与归档日志都在仓库里。第四条校验本索引的
相对链接、16 张 PNG 的字节签名与 `capture-report.json` 的对应关系，以及 e2e 日志
记录的真实 run URL、head sha 与 `online-series.spec.ts` 通过行。最后一条复核契约单测。
若要重跑双浏览器系列赛 e2e，使用 `npx playwright test tests/e2e/online-series.spec.ts`
（先构建预览站点与房间服务，见 `playwright.config.ts`）。

## 声明边界

本索引只声明契约、单测与已合入的 UI 和 e2e 代码，并登记真实归档的 Before/After
截图与 e2e 运行输出；它不声称联机扫雷或系列比分 UI 已经发布、已经过真人试玩或
公网可访问。
