# 挑战结果 Before / After（Issue #751 / 子任务 0）

本目录保存 #751 第 0 条子任务的证据：同一款游戏、同一预置局面，Before 是挑战功能接线前的**普通结算**，After 是从该结算点「发起挑战」、把链接放到全新页面重放后的**挑战结果**（带 `role="status"` 的 你 / 朋友 / 胜-负-平 比较块）。

## 对照口径

- 游戏与局面：扫雷，自定义棋盘 5 × 12（5 雷，`firstClickSafe`），seed `7`，首击 `(0, 0)`。两版都从同一 `#/games/minesweeper?debug=1&rows=12&cols=5&mineCount=5&safeFirst=1&seed=7` 局面开始，按相同顺序翻开全部安全格并胜利。
- Before：基线 `24f89c1d`（挑战功能接线前）的普通结算，没有「发起挑战」入口，也没有比较块。
- After：当前分支产品代码 `ac968989`。同一局结算后点「发起挑战」复制挑战链接，在全新 page/context 打开 `#/games/minesweeper?challenge=<code>`，按同一 seed 与首击重放到胜利，读取 `role="status"` 的比较块（你 / 朋友 / 胜-负-平）。
- 为什么用自定义 5 × 12：结算 overlay 位于 `.minesweeper-stage` 内，舞台宽高比由 `cols / rows` 决定。默认 9 × 9 的方形舞台在 320 × 640 下只有 320px 高，631px 高的挑战结算卡会超出舞台、压住下方面板；若舞台像贪食蛇那样 `overflow: hidden`，就会像 #814 一样被裁切。产品本身就提供自定义棋盘；5 × 12 让 320 视口下的舞台高 768px，挑战结算卡可以完整落在 640px 视口内。两张 320 图都是真实视口截图，**没有裁切或拼接；不是 mockup**；页面只是像普通玩家一样滚动到结算卡完整可见的位置（脚本断言并记录 `scrollY`：1440 为 292，320 为 265）。这次采集没有产生新的裁切，也没有用裁图规避 #814。
- 截图与等待条件：固定 Playwright 容器内的真实 Chromium headless；两个视口均为 DPR 1、深色主题、`reducedMotion: reduce`、`locale: zh-CN`；`goto` 等 `networkidle`，等 `document.fonts.ready`，结算可见后再等 300ms 才截图。Before 与 After 的等待条件相同。
- 两版的结算内容本来就不同：Before 是普通结算，After 是挑战结果；棋盘、首击、重放路径与「胜利」终局一致。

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

## 复现

```sh
mkdir -p .plan/plan-751-before
git archive 24f89c1d | tar -x -C .plan/plan-751-before
npm run deps:worktree
npm run screenshots:container -- evidence/plan-751/capture-challenge.mjs \
  --after-commit ac96898934494a9e62acb03e1db9bff2db954fd8
```

脚本会在容器内用 Vite 分别构建 `.plan/plan-751-before` 与当前树，在 4208 / 4209 端口 preview；先采 Before 的普通结算，再在 After 里打出挑战链接、用全新 context 重放并截图。只有四张图与全部断言都通过后，才会把 `.tmp` 文件重命名为正式 PNG，因此失败运行不会覆盖已提交证据。`--after-commit` 在容器没有 git 时必需；不在容器里运行时，`CAPTURE_IMAGE_DIGEST` 会记为 `host`，哈希与固定镜像不同。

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
- 比较块的时间标签来自采集容器的 UTC 时钟，不参与胜负判定；本证据的中文界面字体由固定容器镜像提供。重跑时结算时间标签和用时的毫秒会变化，因此 PNG 的 sha256 会随本次运行不同；本目录记录的是本次提交字节的哈希，结构守卫按它们校验。
