# 扫雷长按滚动取消 Before / After 证据（Issue #1814 t1 / PR #1813）

本目录是 Issue #1814 子任务 t1 为 PR #1813 补充的真实浏览器 Before / After 证据：
PR #1813 在 `src/games/minesweeper/view.ts` 中让 500 ms 长按定时器在触发时比较
`window.scrollX` / `window.scrollY` 与 `pointerdown` 记录的起始偏移，修复
mobile-webkit 高负载下 `scroll` 事件晚于定时器到达时仍会翻旗的时序缺口。

- **Before 基线**：`a1bf544222577a64829cd31b96c8f68772921a2f`（`main`，PR #1813 的
  基线提交）。定时器只检查手势 token，不比较滚动偏移；长按期间偏移已变化但
  `scroll` 事件未送达视图时，500 ms 到时仍会翻旗（`(0,0)` 变为 `flagged`，
  `flag-count` 为 1、`remaining-mines` 为 9）。
- **After 改动 revision**：`0e818f38bb1570370acfe3ba8193be7a04947c14`（`origin/main`
  上 PR #1813 的 squash 合并提交）。定时器发现偏移已变化时调用
  `cancelTouchGesture()`，不翻旗；随后手指释放的 click 被吞掉且不翻开格子，
  下一次真实触摸点击安全格 `(7,4)` 正常翻开并开始游戏（`status: playing`）。
  历史 PR head `7a44336a38b3ba86b3d07ac910e0c6931af6d7ab`（`agent/plan-1812-t0`）
  在 squash 合并后已不在 `origin/main` 历史中，仅作历史 provenance 记录，不再
  作为复现 pin；`0e818f38bb1570370acfe3ba8193be7a04947c14` 与它的产品树 sha256
  等价。
- **证据提交 revision**：本目录随 `agent/plan-1812-t0` 上本次证据提交入库；PR #1813
  描述中的 Before / After 证据链接固定到本目录所在提交的完整 commit SHA 或
  `main`，不使用可被清理的分支链接。

## 同一场景与采集环境

- 页面：`#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8`
  （同一固定 9×9 棋盘，固定地雷布局）。
- 场景步骤（两阶段完全相同）：
  1. 页面挂载前在 window 上注册捕获阶段 `scroll` 监听：记录事件并调用
     `stopImmediatePropagation()`，使窗口滚动事件被观察到但不会送达视图的
     `scroll` 监听，确定性模拟高负载下“偏移已变化、`scroll` 事件尚未到达”的时序。
  2. 打开待开始棋盘并把页面滚到顶部（`scrollY === 0`）。
  3. 在棋盘 `pointerdown` 冒泡阶段安装一次性监听：视图先记录起始偏移，随后
     `window.scrollBy(0, 160)` 把 `scrollY` 改为 `160`，两者在同一任务内完成。
  4. 在固定地雷格 `(0,0)` 上派发真实形状的触摸 `pointerdown`，保持按住并等待
     `650 ms`（超过 500 ms 长按阈值）；抓取 `held` 截图：Before 该格已翻旗
     （`⚑`、`data-state="flagged"`），After 该格仍隐藏（`data-state="hidden"`）。
  5. 派发 `pointerup` 与触摸释放产生的鼠标介导 `click`，确认释放点击不翻开格子。
  6. 用 `page.touchscreen.tap` 真实触摸点击安全格 `(7,4)`，确认取消长按不吞掉
     后续点击：安全格翻开、状态变为「进行中」，抓取 `next-tap` 截图。
- 视口与输入：Playwright `Pixel 7` 设备描述符，CSS 视口 `412×839`、
  `deviceScaleFactor: 2.625`、`isMobile: true`、`hasTouch: true`、PNG 尺寸
  `1082×2202`，采集 target 为 `mobile-touch`。
- 主题与环境：`colorScheme: dark`、`prefers-reduced-motion: reduce`、
  `locale: zh-CN`、`timezone: UTC`；两阶段使用同一套设置。
- 引擎与镜像：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  的真实 Chromium `156.0.8078.80`。
- 采集断言：两阶段 `held` 均记录 `scrollY: 160`、`scrollEvents: 1`、
  `blockedScrollEvents: 1`；被按住的 `(0,0)` 与安全格 `(7,4)` 都在视口内
  （`inViewport: true`）；无横向溢出、`pageErrors: 0`。完整状态见
  [`capture-report.json`](capture-report.json)。

## 固定产品树与 provenance

`capture.mjs` 构建前按 `src/games/minesweeper/view.ts` 的 sha256 与内容守卫钉住
两棵 `git archive` 固定树（Before 不含偏移检查，After 含 `startScrollX` /
`startScrollY` 偏移比较），漂移即拒绝采集。两阶段都由真实 `vite build` +
`generate-pwa.mjs` 构建并由 `vite preview` 提供页面，不是 mockup。

| 阶段 | 产品 commit | `src/games/minesweeper/view.ts` sha256 | 产品树 sha256 | 文件数 |
| --- | --- | --- | --- | --- |
| Before | `a1bf544222577a64829cd31b96c8f68772921a2f` | `b686a23f8ca8380fedd964630bfc080b0c9df3c21d06ef7e6fc9d334e00773de` | `14773b5d15bc6a12c87baa1063c6226ea666bd3b180ff10b0fc1c4e8756117ff` | 171 |
| After | `0e818f38bb1570370acfe3ba8193be7a04947c14` | `998e2f7bc41f7eed290ef2bc8f6f6864eba74a97d82447696f6931ce07780add` | `f2a41757785c6f6bd9196ee63d3fad1ab0123f58e766cc232327dc6d117023aa` | 171 |

## 截图清单

| 文件 | 阶段 | 场景 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-held-412x839.png` | Before | 长按 650 ms 时（偏移已变化、scroll 事件未送达） | 1082×2202 | 480658 | `a224e29543dc28ea08fc8c1189912fc3efb7c31934ee63d4fa3613145cf0fe55` |
| `before-next-tap-412x839.png` | Before | 释放并点击安全格后 | 1082×2202 | 427475 | `d23cd72dcb92f6465eb0000ae785d3735a32c401d55dfef152a749c8e0c6aba3` |
| `after-held-412x839.png` | After | 长按 650 ms 时（偏移已变化、scroll 事件未送达） | 1082×2202 | 480235 | `866a49717977da0830a25ae8bc5f1c8c0caa8e1b36a1e01c0eff122be38d25ff` |
| `after-next-tap-412x839.png` | After | 释放并点击安全格后 | 1082×2202 | 426726 | `bd729b74cccc8a133af40bbaeeb74d07c108549076f1efd121cd5f92c2d66785` |

## 复现

在宿主机展开两棵固定归档树，再走固定容器入口采集（脚本只校验固定归档树，不读取
当前工作树产品源码）：

```bash
npm run deps:worktree
rm -rf .plan/plan-1814-before .plan/plan-1814-after
mkdir -p .plan/plan-1814-before .plan/plan-1814-after
git archive a1bf544222577a64829cd31b96c8f68772921a2f | tar -x -C .plan/plan-1814-before
git archive 0e818f38bb1570370acfe3ba8193be7a04947c14 | tar -x -C .plan/plan-1814-after
npm run screenshots:container -- evidence/plan-1814/capture.mjs
```

守卫单测：[`tests/unit/evidence-plan-1814.test.ts`](../../tests/unit/evidence-plan-1814.test.ts)。

## Before

### Before 基线（`a1bf5442`）

- 源码固定链接：[`src/games/minesweeper/view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/a1bf544222577a64829cd31b96c8f68772921a2f/src/games/minesweeper/view.ts)

长按 650 ms 时偏移已变为 `scrollY = 160`，但视图的 `scroll` 监听没有收到事件；
基线定时器在 `(0,0)` 翻旗，`flag-count` 为 1、`remaining-mines` 为 9。释放后
下一次真实触摸点击安全格 `(7,4)` 仍能翻开并开始游戏。

![Before 长按 650 ms 时 (0,0) 已翻旗](before-held-412x839.png)

![Before 释放并点击安全格 (7,4) 后：(0,0) 仍带旗，安全格已翻开](before-next-tap-412x839.png)

## After

### After 改动 revision（`0e818f38`）

- 源码固定链接：[`src/games/minesweeper/view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/0e818f38bb1570370acfe3ba8193be7a04947c14/src/games/minesweeper/view.ts)
- 单测固定链接：[`src/games/minesweeper/view.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/0e818f38bb1570370acfe3ba8193be7a04947c14/src/games/minesweeper/view.test.ts)
- e2e 固定链接：[`tests/e2e/minesweeper-mobile-touch-cases.ts`](https://github.com/yeahdongcn-mk2/playground/blob/0e818f38bb1570370acfe3ba8193be7a04947c14/tests/e2e/minesweeper-mobile-touch-cases.ts)

同样长按 650 ms 且 `scrollY = 160`、`scroll` 事件未送达时，定时器发现偏移已变化并
取消长按：`(0,0)` 保持隐藏，`flag-count` 为 0、`remaining-mines` 为 10。释放点击
不会翻开格子；随后真实触摸点击安全格 `(7,4)` 正常翻开并进入「进行中」，
该次点击没有被吞掉。

![After 长按 650 ms 时 (0,0) 保持隐藏](after-held-412x839.png)

![After 释放并点击安全格 (7,4) 后：(0,0) 无旗，安全格已翻开](after-next-tap-412x839.png)
