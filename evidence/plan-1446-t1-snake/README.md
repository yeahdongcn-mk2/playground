# 贪食蛇终局结算遮罩 Before / After 证据（Issue #1446 t1）

本目录是贪食蛇终局结算遮罩（`src/games/snake/snake.css`）从
`@media (max-width: 860px), (max-height: 720px)` 固定断点改为**任意视口都提升为视口级固定可滚动层**的真实浏览器视觉证据。
所有截图均由固定 Playwright 容器内的真实 Chromium headless 对两棵固定产品树构建后的页面拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`c4b081cd85b10b1905ab2ecf950f925f6f528328`（`c4b081cd`，本次改动前的 `main`）。终局遮罩只在宽 ≤860px 或高 ≤720px 时脱离方形且 `overflow: hidden` 的舞台；`1024×768` 与 `861×800` 下遮罩仍为舞台内 `position: absolute`（`z-index: 3`）。
- **After 改动 revision**：`51e8c6381cbdb5a8c792dcaafaaa512f1b371216`（`51e8c638`，本子任务产品改动提交）。`gameover` / `won` 遮罩无条件为铺满视口的 `position: fixed; z-index: 40; overflow-y: auto` 层（`z-index: 40` 高于粘性站点头部 `z-index: 20`），卡片 `margin-block: auto`，短视口可纵向滚动；`ready` / `playing` / `paused` 仍为舞台内遮罩。
- **本次证据提交**：只新增 `evidence/plan-1446-t1-snake/`，不改产品源码；`after-product-tree.json` 证明 After 产品树与本子任务产品提交 `51e8c638` 逐字节一致（`capture-report.json` 的 `afterBuildTree.productTreeSha256` 与 After 摘要相同）。
- **Before 产品树**：`git archive c4b081cd`，摘要 `3e3397c521221c969f2cbc05cdb806c2260b7d9ae730b97d9492f0794d274455`（161 文件）。
- **After 产品树**：`git archive 51e8c638`，摘要 `0a04172e72eb219b7445d7896b9ec4ed1e2cf438223b9ca010fb26ddf019f05d`（161 文件）。
- **采集环境**：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`）内真实 Chromium 156.0.8078.80；深色主题、`reducedMotion: reduce`、`zh-CN`、UTC、DPR 1；视口截图（`fullPage: false`）。
- **场景**：两阶段都在 `#/games/snake?debug=1&food=11,10` 进入同一终局状态：吃掉正前方唯一果实得分 10 后向上撞墙触发 `gameover`；预置同一成就进度 `playground:v1:achievement.progress`（`snake` 9 局、每日 2 天），并以普通档最高分 100 预置 localStorage 避免「新纪录」标题分支。终局结算卡渲染「再来一局」「保存战报」「发起挑战」全部动作，以及「新解锁：贪食蛇·十局」「新解锁：十局成就」「下一枚：俄罗斯方块·首局，还差 1 局」反馈行。
- **视口**：`320×640`、`768×640`、`667×375`、`844×390`、`1280×720`、`1024×768`、`861×800`（任务点名的全部 7 个视口）。
- **复采命令**（在宿主展开固定归档后，经固定容器执行）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1446-before .plan/plan-1446-after
git archive c4b081cd | tar -x -C .plan/plan-1446-before
git archive 51e8c638 | tar -x -C .plan/plan-1446-after
npm run screenshots:container -- evidence/plan-1446-t1-snake/capture.mjs
```

采集脚本在写入任何 PNG / 报告前校验两棵产品树的摘要与阶段源码标记；After 分支逐视口断言遮罩为 `position: fixed` 且覆盖整个视口、`z-index: 40` 高于粘性站点头部（`z-index: 20`）、`overflow-y: auto`、结算卡不被舞台裁切、无横向滚动，并把每个动作按钮与每条成就反馈行滚入视口后断言完整可见且中心点不被其他元素遮挡、按钮可见高度 ≥44px。667×375 的 After 还额外拍摄了滚动到底的 `after-gameover-667x375-scrolled.png`。完整逐项断言与几何数据见 [`capture-report.json`](./capture-report.json)。

## 关键实测差异

- Before 在 `320×640`、`768×640`、`667×375`、`844×390`、`1280×720` 已被旧 `860px/720px` 组合断点提升为固定层；在 `1024×768` 与 `861×800`（宽 >860 且高 >720）遮罩仍停留在舞台内（`position: absolute`），本次改动让这两个边缘视口也改为视口级固定层，并对全部 7 个视口统一生效。
- After 在全部 7 个视口：遮罩铺满视口、`stageClippedCard=false`、页面无横向滚动；三个动作按钮滚动可达且可见高度为 `44.02px`（320×640）或 `45.55px`（其余视口）；4 条反馈目标（反馈容器、两条新解锁行、下一枚行）滚动后完整可见且不被遮挡。
- After 短视口需要滚动时：`667×375` 遮罩 `maxScroll=29px`，`844×390` 遮罩 `maxScroll=14px`；`after-gameover-667x375-scrolled.png` 记录滚动到底（`scrollTop=29`）的状态；其余视口 `maxScroll=0`。
- 配套 CSS 契约测试（`src/games/snake/snake-view.test.ts`）覆盖上述 7 个视口及仅宽 / 仅高边界视口；临时恢复旧 `@media (max-width: 560px)` 规则时 12 条断言失败，临时恢复 `@media (max-width: 860px), (max-height: 720px)` 规则时断言同样失败（测试可证伪）。
