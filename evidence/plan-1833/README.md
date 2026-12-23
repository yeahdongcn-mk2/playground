# 俄罗斯方块双人场景模块 Before / After 证据（Issue #1833 t1 / PR #1832）

本目录是 Issue #1833 子任务 t1 为 PR #1832 补充的 Before / After 证据说明。
PR #1832 的产品改动只新增了尚未接线到应用入口的场景模块
`src/games/tetris/duel-scene.ts` 及其同目录单测
`src/games/tetris/duel-scene.test.ts`：模块还没有挂载到俄罗斯方块视图、路由或
任何游戏入口，应用界面没有可见变化。因此本目录沿用 Issue #1716 子任务 t1（PR
#1725）未接线双人场景模块的先例，并参考
[`evidence/plan-1716/t2/README.md`](../plan-1716/t2/README.md) 对「用户可见变化：
无」的记录方式，只提供可核对的不可变源码对比，如实说明尚未接线，
**不伪造截图**：这里没有任何 PNG、`capture.mjs` 或 mockup。等后续接线任务把场景
接入真实入口并产生可见界面变化后，再按真实浏览器采集补充 Before / After 截图。

- **Before 基线**：`bf12c00dd3b238e037c9542e048adba56153dac6`（`main`，PR #1832 的
  基线提交）。此时 `src/games/tetris/duel-scene.ts` 尚不存在；仓库只有单人场景
  `scene.ts`，以及已经落地的纯规则 `duel.ts`、输入 / 焦点契约
  `duel-view-contract.ts` 与文案表 `duel-view-copy.ts`。
- **After 改动 revision**：`6359522cbe8a7cae1f6e4262c0a7e4d41f1f93fd`（PR #1832
  引入场景模块的功能提交，即证据入库前的 head，
  `agent/plan-1819-implement-0-f31afe060d25`）。新增尚未接线的
  `src/games/tetris/duel-scene.ts` 与 `src/games/tetris/duel-scene.test.ts`，
  不改变单人 `scene.ts` 或现有应用界面。
- **证据提交 revision**：本目录随 PR #1832 的 head 分支入库；PR #1832 描述中的
  Before / After 证据链接固定到完整 commit SHA 或 `main`，不使用会被清理的分支
  链接。

## 为什么没有界面截图

`duel-scene.ts` 当前没有调用方，也没有新增路由、页面或 DOM 入口，运行应用看不到
任何由它产生的新界面。对它拍摄「Before / After 界面截图」只会得到两张相同的
俄罗斯方块界面，或者一张与实现无关的 mockup；两者都不是真实证据。因此本目录
以源码 revision 对比作为证据，并明确记录「尚未接线、应用界面无可见变化」这一
限制。

## Before

基线 `bf12c00dd3b238e037c9542e048adba56153dac6` 只有单人场景和双人纯规则 /
契约，没有双人场景模块：

- [`src/games/tetris/scene.ts`](https://github.com/yeahdongcn-mk2/playground/blob/bf12c00dd3b238e037c9542e048adba56153dac6/src/games/tetris/scene.ts) — 单人 Canvas 2D 场景；尚无双人场景实现。
- [`src/games/tetris/duel.ts`](https://github.com/yeahdongcn-mk2/playground/blob/bf12c00dd3b238e037c9542e048adba56153dac6/src/games/tetris/duel.ts) — 双人纯规则与只读快照，已存在。
- [`src/games/tetris/duel-view-contract.ts`](https://github.com/yeahdongcn-mk2/playground/blob/bf12c00dd3b238e037c9542e048adba56153dac6/src/games/tetris/duel-view-contract.ts) — 键盘映射与焦点守卫契约，已存在。
- [`src/games/tetris/duel-view-copy.ts`](https://github.com/yeahdongcn-mk2/playground/blob/bf12c00dd3b238e037c9542e048adba56153dac6/src/games/tetris/duel-view-copy.ts) — 双人文案表，已存在。

## After

改动 revision `6359522cbe8a7cae1f6e4262c0a7e4d41f1f93fd` 新增未接线的双人场景
模块与单测（应用界面仍无可见变化）：

- [`src/games/tetris/duel-scene.ts`](https://github.com/yeahdongcn-mk2/playground/blob/6359522cbe8a7cae1f6e4262c0a7e4d41f1f93fd/src/games/tetris/duel-scene.ts) — 新增双人 Canvas 2D 场景模块；尚未接线到任何应用入口。
- [`src/games/tetris/duel-scene.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/6359522cbe8a7cae1f6e4262c0a7e4d41f1f93fd/src/games/tetris/duel-scene.test.ts) — 场景模块的同目录只读单测。

守卫单测：[`tests/unit/evidence-plan-1833.test.ts`](../../tests/unit/evidence-plan-1833.test.ts)。

## 验证

本目录只包含说明文本，没有视觉截图需要重采。守卫单测只读校验下方文件与
PR 证据门禁，不启动浏览器；场景模块行为由同目录单测覆盖。按仓库规则，单测与
完整门禁都通过固定容器入口执行：

```bash
npm run ci:container -- --steps test:unit
npm run ci:container -- --e2e
```

证据门禁把 `src/games/tetris/duel-scene.ts` 判为需要 Before / After 证据的 UI
路径，因此 PR #1832 必须保留本目录的 Before / After 分组与不可变链接。
