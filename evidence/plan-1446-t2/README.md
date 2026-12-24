# 2048 终局结算遮罩 Before / After 证据（Issue #1446 t2）

- Before 固定归档：`c4b081cd85b10b1905ab2ecf950f925f6f528328`（`c4b081cd`，终局遮罩仅在 `@media (max-width: 860px), (max-height: 720px)` 提升为固定层；861×800、1024×768、1440×1000 舞台内遮罩无滚动，结算卡被 `overflow: hidden` 裁切）。
- After 固定归档：`c4b081cd85b10b1905ab2ecf950f925f6f528328`（`c4b081cd`，main 可达基线）+ 仓库内补丁 [`after-product.patch`](./after-product.patch)（sha256 `cc1bcdc5c7bdae6a06badff8eb1a1439f9d30d7ce95acfa3e921185337a3f3db`），重建历史 PR 分支产品提交 `ef01db10` 的同一产品树（`gameover` 遮罩在任意视口均是纵向 flex 滚动容器，窄/矮视口另提升为固定层，宽高均 >860/720 时保留舞台内遮罩以保留桌面侧栏）。`origin/main` 上没有产品树与 `ef01db10` 完全相同的 squash 合并提交（`62415931` 还包含其他游戏的后续改动），因此历史提交只作 provenance 说明，不再作为复现 pin。
- 固定归档 provenance：证据来自两棵固定归档树（Before `c4b081cd`、After `c4b081cd` 基线 + 补丁），不是当前工作树。Before 产品树 sha256 固定为 `3e3397c521221c969f2cbc05cdb806c2260b7d9ae730b97d9492f0794d274455`（161 文件），After 产品树 sha256 固定为 `04f1fbabb20dd0039661ad95fb3555a371463624ac29f218ad0e35598acdb0f2`（161 文件）；脚本只校验这两棵固定归档树，不计算也不比较当前工作树的产品树，因此可在任意当前 `main` 工作树（产品树可与历史 `ef01db10` 不同）上复采。`--after-commit` 必须等于 main 可达的 After 基线 `c4b081cd85b10b1905ab2ecf950f925f6f528328`，After 树还须先应用 `after-product.patch`。
- 固定浏览器时钟：`FIXED_CLOCK = '2026-12-18T12:00:00Z'`（UTC）。在每次 `page.goto` 之前调用 `page.clock.install({ time: new Date(FIXED_CLOCK) })` 与 `page.clock.setFixedTime(new Date(FIXED_CLOCK))`，Before/After 共用同一固定时钟，结算战报与 `challenge-compare` 的自身时间不再读取当前时间；`capture-report.json` 的 `scenario.fixedClock` 记录该固定值。同一固定归档树在任意日期复采应字节可复现。
- 采集命令（先在宿主用 `git archive` 展开两棵固定树并给 After 应用补丁，再经固定容器入口执行）：`npm run screenshots:container -- evidence/plan-1446-t2/capture.mjs --after-commit c4b081cd85b10b1905ab2ecf950f925f6f528328`（真实 Chromium，固定 Playwright 容器，深色主题、`reducedMotion: reduce`、zh-CN、UTC、DPR 1；两版由 `vite build` + PWA 生成后由 `vite preview` 提供）：
  ```bash
  npm run deps:worktree
  mkdir -p .plan/plan-1446-t2-before .plan/plan-1446-t2-after
  git archive c4b081cd | tar -x -C .plan/plan-1446-t2-before
  git archive c4b081cd | tar -x -C .plan/plan-1446-t2-after
  git apply --unidiff-zero --directory=.plan/plan-1446-t2-after evidence/plan-1446-t2/after-product.patch
  npm run screenshots:container -- evidence/plan-1446-t2/capture.mjs \
    --after-commit c4b081cd85b10b1905ab2ecf950f925f6f528328
  ```
- 覆盖视口：1440×1000、1280×720、1024×768、861×800、844×390、768×640、667×375、320×640；场景为 2048 无路可走终局，含成就反馈（两个解锁 + 下一枚）、保存战报、发起挑战、挑战对比块与重开动作。
- 报告：`capture-report.json` 全部断言通过（Before 8 张 + After 10 张 = 18 张 PNG，含 1024×768 / 861×800 滚到底额外截图）。关键结论：
  - 窄/矮视口（320×640、768×640、667×375、844×390、1280×720）Before/After 均为视口固定滚动层，按钮高度 ≥44px、无横向滚动，滚到底后卡片与对比块完整可达。
  - 1024×768 与 861×800：Before `overflow-y: visible`、`scrollTop` 恒为 0、卡片底部在舞台裁切区外；After `overflow-y: auto`、滚到底 `scrollTop` 分别为 251 / 234，卡片底部完整进入舞台；侧栏重开按钮中心 `elementFromPoint` 命中按钮本身（未被遮罩覆盖）。
  - 1440×1000：After 舞台内滚动 `scrollTop` 170，侧栏重开按钮保持可点击。
- 本目录是 Issue #1446/t2 验收要求交付的视觉证据（`evidence/plan-1446-t2/`），随 PR 一起提交，不改产品源码、测试或生成产物；它位于子任务声明的 `src/games/2048/` scope 之外，属于证据交付物。
