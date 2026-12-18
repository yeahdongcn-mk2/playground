# 2048 终局结算遮罩 Before / After 证据（Issue #1446 t2）

- Before 基线：`c4b081cd85b10b1905ab2ecf950f925f6f528328`（`c4b081cd`，当前 main，终局遮罩仅在 `@media (max-width: 860px), (max-height: 720px)` 提升为固定层；861×800、1024×768、1440×1000 舞台内遮罩无滚动，结算卡被 `overflow: hidden` 裁切）。
- After 改动 commit：`ef01db10c42287115844dfe3753440baaac58c34`（`ef01db10`，`gameover` 遮罩在任意视口均是纵向 flex 滚动容器，窄/矮视口另提升为固定层，宽高均 >860/720 时保留舞台内遮罩以保留桌面侧栏）。
- 采集命令（先在宿主用 `git archive` 展开两棵固定树，再经固定容器入口执行）：`npm run screenshots:container -- evidence/plan-1446-t2/capture.mjs --after-commit ef01db10c42287115844dfe3753440baaac58c34`（真实 Chromium，固定 Playwright 容器，深色主题、`reducedMotion: reduce`、zh-CN、UTC、DPR 1；两版由 `vite build` + PWA 生成后由 `vite preview` 提供）：
  ```bash
  npm run deps:worktree
  mkdir -p .plan/plan-1446-t2-before .plan/plan-1446-t2-after
  git archive c4b081cd | tar -x -C .plan/plan-1446-t2-before
  git archive ef01db10 | tar -x -C .plan/plan-1446-t2-after
  npm run screenshots:container -- evidence/plan-1446-t2/capture.mjs \
    --after-commit ef01db10c42287115844dfe3753440baaac58c34
  ```
- 覆盖视口：1440×1000、1280×720、1024×768、861×800、844×390、768×640、667×375、320×640；场景为 2048 无路可走终局，含成就反馈（两个解锁 + 下一枚）、保存战报、发起挑战、挑战对比块与重开动作。
- 报告：`capture-report.json` 全部断言通过（Before 8 张 + After 10 张 = 18 张 PNG，含 1024×768 / 861×800 滚到底额外截图）。关键结论：
  - 窄/矮视口（320×640、768×640、667×375、844×390、1280×720）Before/After 均为视口固定滚动层，按钮高度 ≥44px、无横向滚动，滚到底后卡片与对比块完整可达。
  - 1024×768 与 861×800：Before `overflow-y: visible`、`scrollTop` 恒为 0、卡片底部在舞台裁切区外；After `overflow-y: auto`、滚到底 `scrollTop` 分别为 251 / 234，卡片底部完整进入舞台；侧栏重开按钮中心 `elementFromPoint` 命中按钮本身（未被遮罩覆盖）。
  - 1440×1000：After 舞台内滚动 `scrollTop` 170，侧栏重开按钮保持可点击。
- 本目录是 Issue #1446/t2 验收要求交付的视觉证据（`evidence/plan-1446-t2/`），随 PR 一起提交，不改产品源码、测试或生成产物；它位于子任务声明的 `src/games/2048/` scope 之外，属于证据交付物。
