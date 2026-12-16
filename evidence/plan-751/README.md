# 挑战结果 Before / After（Issue #751 / 子任务 0）

本目录保存 #751 第 0 条子任务的证据：同一款游戏、同一预置局面，Before 是挑战功能接线前的**普通结算**，After 是从该结算点「发起挑战」、把链接放到全新页面重放后的**挑战结果**（带 `role="status"` 的 你 / 朋友 / 胜-负-平 比较块）。

## 冻结声明（Issue #972）

本目录是**冻结证据**：**不要重采、不要覆盖现有 4 张 PNG**。

- **不可逐字节重采**：结算 overlay 会把运行时的结算时间标签（`timeLabel`）与用时毫秒写进挑战卡，重跑时这两个值必然变化，4 张 PNG 的 sha256 也随之变化。已提交的 PNG 是 `ac968989` 产品树在固定 Playwright 容器里跑出来的**历史字节**，不是可以由当前源码重新生成的产物。
- 需要新的挑战证据时，新增独立的证据目录 / 采集 lane，不要用新一次运行的字节覆盖这里的历史证据。
- `capture-challenge.mjs` 现在会在任何 `vite build` 之前校验产品树：Before 归档必须等于 `git archive 24f89c1d` 的固定 digest，After checkout 必须等于 `ac968989` 的产品树清单（`after-product-tree.json`）。树漂移或 `--after-commit` 不等于固定 After 提交时，脚本拒绝采集并列出 added / removed / modified 文件；当前 main 已有后续产品改动，因此**按设计无法重新执行采集**。
- `capture-report.json` 的 `provenance` / `afterBuildTree` 块由固定的产品树清单补写（本次没有重采），不改变 `rows` 里记录的既有字节与尺寸。

## 对照口径

- 游戏与局面：扫雷，自定义棋盘 5 × 12（5 雷，`firstClickSafe`），seed `7`，首击 `(0, 0)`。两版都从同一 `#/games/minesweeper?debug=1&rows=12&cols=5&mineCount=5&safeFirst=1&seed=7` 局面开始，按相同顺序翻开全部安全格并胜利。
- Before：基线 `24f89c1d`（挑战功能接线前）的普通结算，没有「发起挑战」入口，也没有比较块。
- After：当前分支产品代码 `ac968989`。同一局结算后点「发起挑战」复制挑战链接，在全新 page/context 打开 `#/games/minesweeper?challenge=<code>`，按同一 seed 与首击重放到胜利，读取 `role="status"` 的比较块（你 / 朋友 / 胜-负-平）。
- 为什么用自定义 5 × 12：结算 overlay 位于 `.minesweeper-stage` 内，舞台宽高比由 `cols / rows` 决定。默认 9 × 9 的方形舞台在 320 × 640 下只有 320px 高，631px 高的挑战结算卡会超出舞台、压住下方面板；若舞台像贪食蛇那样 `overflow: hidden`，就会像 #814 一样被裁切。产品本身就提供自定义棋盘；5 × 12 让 320 视口下的舞台高 768px，挑战结算卡可以完整落在 640px 视口内。两张 320 图都是真实视口截图，**没有裁切或拼接；不是 mockup**；页面只是像普通玩家一样滚动到结算卡完整可见的位置（脚本断言并记录 `scrollY`：1440 为 292，320 为 265）。这次采集没有产生新的裁切，也没有用裁图规避 #814。
- 截图与等待条件：固定 Playwright 容器内的真实 Chromium headless；两个视口均为 DPR 1、深色主题、`reducedMotion: reduce`、`locale: zh-CN`；`goto` 等 `networkidle`，等 `document.fonts.ready`，结算可见后再等 300ms 才截图。Before 与 After 的等待条件相同。
- 两版的结算内容本来就不同：Before 是普通结算，After 是挑战结果；棋盘、首击、重放路径与「胜利」终局一致。

## 产品树 provenance

- Before 产品提交 `24f89c1d2dbf822ccd481751f7bef0488155bcc7`（`24f89c1d`），产品树 digest `b80f65aa1ccc21ddf29c6b455f442b4e170ac5541d9c060447cf59a1b2318117`。
- After 产品提交 `ac96898934494a9e62acb03e1db9bff2db954fd8`（`ac968989`），产品树 digest `a27265d1fb92e14408660833f8bb13dba7ddc9c9471ce6289c34baf9ca81bcf8`，共 115 个产品文件。
- 清单 `after-product-tree.json` 由 `git archive ac968989` 过滤共享构建输入生成：`index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`public`、`src`，再加根级 `.env*`（Vite 会读取）；共享 `PRODUCT_TREE_ROOTS` 还包含受控的 `scripts/` 构建输入（缺失的历史构建脚本根跳过；这两棵归档早于这些脚本，因此清单未增加文件）。测试源与 `.DS_Store` 不计入，因为 `vite build` 不打包它们。
- `capture-report.json` 用两个独立字段区分事实：`provenance.after` 记录证据对应的产品提交与固定 digest，`afterBuildTree` 记录被构建的树（checkout 根 `.`）。脚本从此以后会在 `vite build` 前用 `assertProductTree` 保证实际构建树等于固定清单；本目录的报告块是冻结时按清单补写的，没有重新采集。
- 复核 After 清单（不会覆盖任何 PNG）：

```sh
mkdir -p .plan/plan-751-after
git archive ac968989 | tar -x -C .plan/plan-751-after
node evidence/plan-751/provenance.mjs .plan/plan-751-after
```

输出应与 `after-product-tree.json` 一致；加 `--manifest` 可去掉 `root` 字段后逐字节比对。复核 Before 归档：

```sh
node evidence/plan-751/provenance.mjs .plan/plan-751-before --before
```

- `capture-challenge.mjs` 在构建前调用 `assertBeforeProductTree` / `assertProductTree`；`--after-commit` 必须经 `assertRecordedAfterCommit` 校验为固定 After 提交，不再回退 `git rev-parse HEAD`。

## 预置数据

- `gameId`: `minesweeper`
- `board`: `{ "rows": 12, "cols": 5, "mines": 5, "firstClickSafe": true }`
- `seed`: `7`；首击 `(0, 0)`
- 挑战者本轮先等 6000ms 再翻完安全格，因此挑战卡主数字约 6.3；重放页立即翻完，约 0.3。比较结论为「胜」。
- Before URL：`/#/games/minesweeper?debug=1&rows=12&cols=5&mineCount=5&safeFirst=1&seed=7`
- After URL：由同一局结算生成，形如 `/#/games/minesweeper?challenge=<code>`；code 携带 `version=1`、`seed=7`、上述棋盘配置与挑战卡（`result=won`，主数字 6.3）。`capture-report.json` 记录了本次实际使用的两条挑战链接，结构守卫会用 `decodeChallengeLink` 再解一次。

## 文件与 sha256

| 文件 | 版本 | 场景 | CSS 视口 / PNG 尺寸 | DPR | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-1440x1000.png` | Before | 普通结算 | 1440×1000 / 1440×1000 | 1 | `deace26fb87696407d5ee7a551c19aaf149721b53b1cb1f7d1d84bdc6c854994` |
| `after-1440x1000.png` | After | 挑战结果 + 比较块 | 1440×1000 / 1440×1000 | 1 | `54120d60d09017f1d930d8e0922ecb862e1f99bb364d4949137f1dbbfd5d3b29` |
| `before-320x640.png` | Before | 普通结算 | 320×640 / 320×640 | 1 | `966a8929c77c99f29d7d7126d0575c055a16a4d84bc9da452ef57d778507b8c6` |
| `after-320x640.png` | After | 挑战结果 + 比较块 | 320×640 / 320×640 | 1 | `57d859af1c43303f2c6df2f3d65429d5d334fe11e6d5ed7464b15dc59400522a` |

![Before 1440×1000：普通结算](before-1440x1000.png)

![After 1440×1000：挑战结果与比较块](after-1440x1000.png)

![Before 320×640：普通结算](before-320x640.png)

![After 320×640：挑战结果与比较块](after-320x640.png)

实测几何（来自 `capture-report.json`）：320 视口下 Before 结算卡 `y=193..447`，After 结算卡 `y=4..635`，比较块 `y=304..614`；1440 视口下比较块 `y=525..760`。四张图的结算卡与比较块都完整落在各自视口内，没有内部滚动或裁切。

## 历史采集方式（冻结，不要用它在当前 main 覆盖证据）

```sh
mkdir -p .plan/plan-751-before
git archive 24f89c1d | tar -x -C .plan/plan-751-before
npm run deps:worktree
# 只有 checkout 的产品源码恰好等于 ac968989 时才会通过守卫；
# 当前 main 已漂移，脚本按设计会拒绝采集，不要覆盖历史 PNG。
npm run screenshots:container -- evidence/plan-751/capture-challenge.mjs \
  --after-commit ac96898934494a9e62acb03e1db9bff2db954fd8
```

脚本会在容器内用 Vite 分别构建 `.plan/plan-751-before` 与当前树，在 4208 / 4209 端口 preview；先采 Before 的普通结算，再在 After 里打出挑战链接、用全新 context 重放并截图。只有四张图与全部断言都通过后，才会把 `.tmp` 文件重命名为正式 PNG，因此失败运行不会覆盖已提交证据。`--after-commit` 现在必须显式传入且必须等于固定 After 提交；不在容器里运行时，`CAPTURE_IMAGE_DIGEST` 会记为 `host`，哈希与固定镜像不同。由于本 lane 已冻结，这段命令只用于说明历史采集方式，不要用它覆盖现有 4 张 PNG。

相关校验：

```sh
npx vitest run tests/unit/evidence-plan-751.test.ts
npm run ci:container -- --steps typecheck,lint,test:unit,build
npm run verify:screenshots:doc-dims
npm run verify:screenshots:sha256
npm run check:budget
npm run check:budget-docs
npm run check:score-baseline
```

## 断言与已知限制

- `capture-report.json` 每行记录：无 pageerror、`prefersReducedMotion=true`、无横向溢出、结算卡完整在视口内；After 行还断言 `role="status"`、`data-outcome="win"`、你 / 朋友 / 胜、重放主数字小于挑战者主数字，以及挑战页没有 `window.__playground` debug seam；Before 行断言没有挑战入口和比较块。
- 已知限制：结算 overlay 在游戏舞台内，页面需要滚动才能把卡完整框进视口（1440 `scrollY=292`，320 `scrollY=265`）；这是本次捕获的正常操作，不是裁图。默认 9 × 9 方形舞台在 320 × 640 下只有 320px 高，含比较块的结算卡会超出舞台并压住下方面板（已登记 follow-up #818）；若舞台是 `overflow: hidden` 则会被裁切，贪食蛇即 #814。本次用产品自带的自定义 5 × 12 棋盘避免，这不表示所有游戏/棋盘在 320 下都已适配。
- 比较块的时间标签来自采集容器的 UTC 时钟，不参与胜负判定；本证据的中文界面字体由固定容器镜像提供。重跑时结算时间标签和用时的毫秒会变化，因此 PNG 的 sha256 会随每次运行变化；本目录锁定的是当时那次提交的历史字节，**冻结后不再重采**，结构守卫按这些历史 sha256 校验。
