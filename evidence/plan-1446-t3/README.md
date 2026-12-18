# 俄罗斯方块终局结算遮罩 Before / After 证据（Issue #1446 t3）

本目录是 Issue #1446 子任务 t3 的真实浏览器 Before / After 视觉证据：
`src/games/tetris/tetris.css` 中 `gameover` 状态的 `.tetris-overlay` 从只在
`@media (max-width: 860px), (max-height: 720px)` 命中时才成为视口级固定可滚动层，
改为任意视口下都无条件脱离舞台、成为覆盖视口的固定可滚动层。
所有截图均由固定 Playwright 容器内的真实 Chromium headless 对两棵固定产品树
构建后的页面拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`df15daf31bccac31b871c3d913b68b01f1eba09e`（`df15daf3`，当前 `main`）。
  `.tetris-overlay` 仅在宽 ≤860px 或高 ≤720px 时为 `position: fixed`；在 1024×768 与
  861×800 上仍为舞台内 `position: absolute`（`z-index: 3`），结算卡被限制在
  1:2 且 `overflow: hidden` 的舞台宽度内。
- **After 改动 revision**：`c664a5c8169ade842e543c287e88f95e93fdbdca`（`c664a5c8`，含产品改动提交 `86943ac785ade955811a1fc52a0c55fdceb54f6d`）。
  `gameover` 遮罩在所有视口下均为 `position: fixed; inset: 0; z-index: 40` 的
  `overflow-y: auto` 视口层，结算卡 `margin-block: auto`，舞台 `z-index: 30`
  高于 `.site-header` 的 `z-index: 20`。
- **本次证据提交**：新增 `evidence/plan-1446-t3/` 与守卫测试 `tests/unit/evidence-plan-1446-t3.test.ts`；不改产品源码、既有测试或生成产物。
- **锁定源码**：Before `src/games/tetris/tetris.css` sha256
  `940adb6e8bde113b0d56fd6d39db23f70d951669c5f275b03e564ad392eecd99`；
  After 同文件 sha256
  `1468fcf177c36afd4776eef0334aecf82bfb2cfb90f9d911e111e304067c4e61`。
  采集脚本在构建前校验两棵归档的该文件摘要，并用
  `scripts/lib/product-tree-provenance.mjs` 校验整棵产品树：
  Before `f50d23fb958e3ea1389fb82d5709df407368b1b4bc1fd88e2517b447c6022d5e`（161 个文件）、
  After `4551cbf54c6306c28e8db4f81d56c7cf0bd7273eb44038bd7b7e3ebbdaebdf16`（161 个文件），
  逐文件清单见 `before-product-tree.json` / `after-product-tree.json`，漂移即失败。
- **采集环境**：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内真实 Chromium `156.0.8078.80`；`source=container`、
  `target=desktop`、DPR 1、深色主题、`reducedMotion: reduce`、`zh-CN`、UTC；
  视口截图（`fullPage: false`）。
- **同一场景**：两阶段都用 `#/games/tetris?debug=1&seed=135&piece=O&board=...`
  在堆满 18 行顶部留两行的固定棋盘上真实开局并硬降方块，进入同一 `gameover`
  结算（标题「堆到顶了」）；都在 `localStorage` 预置同一成就进度
  `playground:v1:achievement.progress`（俄罗斯方块 9 局、其余 0 局、每日 2 天），
  结算后渲染「新解锁：俄罗斯方块·十局」「新解锁：十局成就」「下一枚：贪食蛇·首局，还差 1 局」
  与「再来一局 / 保存战报 / 发起挑战」三个动作按钮。
- **视口**：子任务验收列出的 320×640、768×640、667×375、844×390、1280×720、
  1024×768、861×800，共 7 个视口；另附 `after-667x375-scrolled.png` 记录
  可滚动固定层滚动到底的状态。
- **复采命令**（在宿主展开固定归档后，经固定容器执行）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1446-t3-before .plan/plan-1446-t3-after
git archive df15daf3 | tar -x -C .plan/plan-1446-t3-before
git archive c664a5c8 | tar -x -C .plan/plan-1446-t3-after
npm run screenshots:container -- evidence/plan-1446-t3/capture.mjs
```

完整逐项断言、几何、滚动与可达性数据见 [`capture-report.json`](./capture-report.json)。

## 关键实测差异

- **1024×768 / 861×800**：Before 遮罩为舞台内 `position: absolute`、`z-index: 3`，不覆盖视口，
  结算卡被舞台约束为 `234.8×507.66px` / `246×487.97px`；After 变为铺满视口的固定层，
  结算卡恢复 `320×462.38px` 且完整居中，无裁切。
- **320×640 / 768×640 / 667×375 / 844×390 / 1280×720**：Before 已由旧宽/高组合断点命中为固定层，
  After 保持固定层语义与布局一致，没有回退。
- **滚动可达性**：After 在 667×375 下 `maxScroll=111px`、在 844×390 下 `maxScroll=96px`；
  逐行滚动后「新解锁」两行、「下一枚」行与三个动作按钮全部在视口内可见且命中目标
  （无遮挡），按钮可见高度均为 `45.55px`（≥44px）。所有 7 个视口的文档与遮罩横向溢出均为 `0`。
- **层叠与状态**：After 所有视口遮罩 `z-index: 40`、舞台 `z-index: 30` 高于粘性头部
  `.site-header` 的 `z-index: 20`；`ready / playing / paused` 的舞台内遮罩规则未改，
  由 `src/games/tetris/tetris-view.test.ts` 的 CSS 契约断言守住。

## 7 视口 Before / After 对照

| 视口 / 主题 | Before（`df15daf3`） | After（`c664a5c8`） |
| --- | --- | --- |
| 320×640 / 深色 | ![Before 320x640](./before-320x640.png) | ![After 320x640](./after-320x640.png) |
| 768×640 / 深色 | ![Before 768x640](./before-768x640.png) | ![After 768x640](./after-768x640.png) |
| 667×375 / 深色 | ![Before 667x375](./before-667x375.png) | ![After 667x375](./after-667x375.png) |
| 844×390 / 深色 | ![Before 844x390](./before-844x390.png) | ![After 844x390](./after-844x390.png) |
| 1280×720 / 深色 | ![Before 1280x720](./before-1280x720.png) | ![After 1280x720](./after-1280x720.png) |
| 1024×768 / 深色 | ![Before 1024x768](./before-1024x768.png) | ![After 1024x768](./after-1024x768.png) |
| 861×800 / 深色 | ![Before 861x800](./before-861x800.png) | ![After 861x800](./after-861x800.png) |

667×375 After 滚动到底：

![After 667x375 scrolled](./after-667x375-scrolled.png)
