# Issue #2196 第 2 条子任务（t3）Before / After 非视觉证据：扫雷单机模块行为等价瘦身

本目录是 PR #2359（分支 `agent/plan-2196-t2`）的 Before / After 证据说明。
该改动对扫雷单机模块做行为等价瘦身并修复评审阻塞项：`src/games/minesweeper/engine.ts`、
`difficulty.ts`、`report.ts`、`scores.ts`、`view.ts` 压缩冗余分支、包装与重复查询，保留
游戏规则、难度预设与自定义棋盘、首点安全、长按插旗、最高用时、续玩、成就结算、每日与
战报行为，也不修改文案、布局、键位 / 手柄契约与存储键；同目录单测补齐边界与等价契约，
`view.test.ts` 新增自定义表单与棋盘标记契约断言，`board-shared.test.ts` 新增点击抑制优先级
断言，`engine.test.ts` 新增非 plain-object 存档配置拒绝断言；同时同步 `README.md`、
`docs/framework.md` 与 `docs/score-baseline.json` 里的预算数字、Zhen Sha chunk 文件名与
精确字节。因此**用户可见行为、文案与布局不变，应用界面没有可见变化**。

本目录沿用 [`evidence/plan-2196/README.md`](../plan-2196/README.md) 的非视觉记录方式：
只提供可核对的不可变 commit 源码对比，如实说明应用界面没有可见变化，**不伪造截图**；
这里没有任何图片、`capture.mjs` 或 mockup。

- **Before 基线**：`09dcecdd97fd35ea8b9e37155796369c0edc4a49`（本子任务分支起点时的 `main`）。
- **After 改动 revision**：`f69ce6d9f3030571cb4c584a220616d1980f150a`（行为等价瘦身、评审阻塞项
  修复与预算文档同步提交）。本证据与 PR 描述中的声明在后续提交入库；Before / After 链接
  固定到完整 commit SHA，不使用会被清理的分支链接。

## 为什么没有界面截图

改动只发生在扫雷单机规则 / 视图 / 报告模块及其单元测试里，不修改任何游戏视图的 DOM 结构、
样式、文案、布局、键位 / 手柄契约、存储键或网络协议；对这些模块前后的应用界面拍摄截图只会
得到两张相同的界面，或者一张与实现无关的 mockup，两者都不是真实证据。因此本目录以源码
revision 对比作为证据，并明确记录「行为等价瘦身、应用界面没有可见变化」这一限制。

`src/games/minesweeper/difficulty.ts`、`report.ts`、`scores.ts` 与 `view.ts` 是非测试 `src/`
模块，按 `scripts/lib/pr-evidence-links.mjs` 的分类规则仍被判为 `ui` 路径，因此照常提供
Before / After 分组与不可变链接；`view.ts` 同时按 AGENTS.md §5 使用非视觉声明并同步修改配对
单测 `src/games/minesweeper/view.test.ts`：

Non-visual change: src/games/minesweeper/view.ts — 仅等价压缩 HTML 属性输出、DOM 查询与续玩/状态判断辅助，DOM 结构、样式、文案与交互不变

本次不修改分类规则、不删除或关闭检查。

## Before

基线 `09dcecdd97fd35ea8b9e37155796369c0edc4a49` 的扫雷单机模块与单测：

- [`src/games/minesweeper/engine.ts`](https://github.com/yeahdongcn-mk2/playground/blob/09dcecdd97fd35ea8b9e37155796369c0edc4a49/src/games/minesweeper/engine.ts) — 保留重复的 config / cell 拷贝包装与手工循环校验。
- [`src/games/minesweeper/difficulty.ts`](https://github.com/yeahdongcn-mk2/playground/blob/09dcecdd97fd35ea8b9e37155796369c0edc4a49/src/games/minesweeper/difficulty.ts) — 通过解析 `validateConfig` 的错误文本翻译中文原因。
- [`src/games/minesweeper/report.ts`](https://github.com/yeahdongcn-mk2/playground/blob/09dcecdd97fd35ea8b9e37155796369c0edc4a49/src/games/minesweeper/report.ts) — 保留局部格式化与状态列表包装。
- [`src/games/minesweeper/scores.ts`](https://github.com/yeahdongcn-mk2/playground/blob/09dcecdd97fd35ea8b9e37155796369c0edc4a49/src/games/minesweeper/scores.ts) — 在 `validateConfig` 前重复检查整数。
- [`src/games/minesweeper/view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/09dcecdd97fd35ea8b9e37155796369c0edc4a49/src/games/minesweeper/view.ts) — 重复的 DOM 查询、续玩提示清理与回合状态判断。
- [`src/games/minesweeper/board-shared.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/09dcecdd97fd35ea8b9e37155796369c0edc4a49/src/games/minesweeper/board-shared.test.ts)、[`engine.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/09dcecdd97fd35ea8b9e37155796369c0edc4a49/src/games/minesweeper/engine.test.ts)、[`difficulty.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/09dcecdd97fd35ea8b9e37155796369c0edc4a49/src/games/minesweeper/difficulty.test.ts)、[`scores.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/09dcecdd97fd35ea8b9e37155796369c0edc4a49/src/games/minesweeper/scores.test.ts)、[`view.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/09dcecdd97fd35ea8b9e37155796369c0edc4a49/src/games/minesweeper/view.test.ts) — 缺少本轮补充的边界与标记契约断言。

## After

改动 revision `f69ce6d9f3030571cb4c584a220616d1980f150a` 完成行为等价瘦身与阻塞项修复（应用界面仍无可见变化）：

- [`src/games/minesweeper/engine.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f69ce6d9f3030571cb4c584a220616d1980f150a/src/games/minesweeper/engine.ts) — 复用 `validateConfig` 与紧凑校验，保留 `isPlainObject` 存档输入契约与全部状态一致性检查。
- [`src/games/minesweeper/difficulty.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f69ce6d9f3030571cb4c584a220616d1980f150a/src/games/minesweeper/difficulty.ts) — `translateConfigError` 按同一配置边界直接生成中文错误原因，保持提示文案与校验顺序。
- [`src/games/minesweeper/report.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f69ce6d9f3030571cb4c584a220616d1980f150a/src/games/minesweeper/report.ts) — 合并局部格式化与状态判断包装，保持结算时间与结果映射。
- [`src/games/minesweeper/scores.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f69ce6d9f3030571cb4c584a220616d1980f150a/src/games/minesweeper/scores.ts) — 删除 `validateConfig` 已覆盖的重复整数检查。
- [`src/games/minesweeper/view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f69ce6d9f3030571cb4c584a220616d1980f150a/src/games/minesweeper/view.ts) — 复用 `queryAll`、抽取续玩提示清理与回合活动判断辅助，保持 DOM 结构、属性值、文案与交互契约。
- [`src/games/minesweeper/board-shared.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f69ce6d9f3030571cb4c584a220616d1980f150a/src/games/minesweeper/board-shared.test.ts)、[`engine.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f69ce6d9f3030571cb4c584a220616d1980f150a/src/games/minesweeper/engine.test.ts)、[`difficulty.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f69ce6d9f3030571cb4c584a220616d1980f150a/src/games/minesweeper/difficulty.test.ts)、[`scores.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f69ce6d9f3030571cb4c584a220616d1980f150a/src/games/minesweeper/scores.test.ts)、[`view.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/f69ce6d9f3030571cb4c584a220616d1980f150a/src/games/minesweeper/view.test.ts) — 补齐边界与等价契约断言，并覆盖点击抑制优先级、非 plain-object 存档配置拒绝与自定义表单 / 棋盘标记输出。

## 验证

本目录只包含说明文本，没有视觉截图需要重采。PR 证据门禁 `check:pr-evidence-links` 只读校验
PR 描述里的 Before / After 分组、不可变 commit 链接与非视觉声明，不读取本目录；本目录的
不可变链接、声明与改动路径由配对守卫单测 `tests/unit/evidence-plan-2196-t2.test.ts` 校验。
两者都不启动浏览器。按仓库规则，检查与完整门禁都通过固定容器入口执行：

```bash
npm run ci:container
```
