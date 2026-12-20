# 六款游戏续玩入口 Before / After 真实视觉证据（Issue #1571 / 子任务 t2）

本目录是 Issue #1571 子任务 t2「重采六款游戏续玩 Before/After 证据、来源索引与
守卫」的视觉证据：贪食蛇（snake）、俄罗斯方块（tetris）、2048、打砖块
（breakout）、扫雷（minesweeper）与镇煞（zhen-sha）各两个视口、两个阶段，
共 6 场景 × 2 视口 × 2 阶段 = **24 张 PNG**。全部 PNG 都由固定 Playwright
容器内的真实 Chromium headless 对两棵固定产品树构建后的页面拍摄，**不是
mockup**；没有裁切、拼接、复制或手绘。

- **Before 基线**：`2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71`（`2cbf6dae`，
  Issue #1571 起点 main）。六款游戏都还没有接入续玩存档入口：游玩普通局后刷新，
  页面回到原来的 READY 画面，没有「继续上一局」/「重新开始」或续玩提示，
  `localStorage` 中不存在 `playground:v1:<gameId>.run`。
- **After 产品树**：`2b4bac32530c0752aecec4c925b34faaa60f93de`（`2b4bac32`，
  当前收口 main，已包含 `21453be6` 的 2048 续玩提示按存档难度显示选择器与
  最高分修复）。六款游戏都会为未完成的普通局写入
  `playground:v1:<gameId>.run`，刷新后开局前出现续玩入口（贪食蛇、俄罗斯方块、
  2048、打砖块的 `继续上一局` / `重新开始` 按钮，或扫雷 / 镇煞的续玩提示），
  未点选前底层对局停在初始画面等待选择。
- **源码固定 revision**（Before / After）：
  [贪食蛇 view](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/snake/snake-view.ts) ·
  [俄罗斯方块 view](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/tetris/tetris-view.ts) ·
  [2048 view（Before）](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/2048/view.ts) /
  [2048 view（After）](https://github.com/yeahdongcn-mk2/playground/blob/2b4bac32530c0752aecec4c925b34faaa60f93de/src/games/2048/view.ts) ·
  [打砖块 view](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/breakout/view.ts) ·
  [扫雷 view](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/minesweeper/view.ts) ·
  [镇煞 view](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/zhen-sha/zhen-sha-view.ts)；
  After 侧其余五款游戏与上列文件名一致，把链接中的 commit 换成
  `2b4bac32530c0752aecec4c925b34faaa60f93de` 即可查看。
- **证据提交 revision**：本目录随本任务分支提交；PR 描述 / 来源索引中的
  Before / After 证据链接固定到包含本目录的完整 commit SHA 或 `main`，不使用会随
  ticket 分支清理而 404 的分支链接。

## 固定产品树与 provenance

采集脚本在 `vite build` 之前用 `scripts/lib/product-tree-provenance.mjs` 的
`computeProductTreeDigest` 校验两棵固定归档树（`src/`、`index.html`、
`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、
根 `.env*`、`public/` 与受控 `scripts/` 构建输入）并检查阶段源码标记：
Before 六款游戏视图都不含 `run-resume`，After 都含 `run-resume` 与
`run-discard`。任何树漂移（错误提交、未重抽的旧 `.plan` 树、改动产品输入）都会
在写出 PNG 之前失败。完整逐文件清单在
[`before-product-tree.json`](./before-product-tree.json) 与
[`after-product-tree.json`](./after-product-tree.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 | 归档根目录 |
| --- | --- | --- | --- | --- |
| Before | `2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71` | `1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480` | 161 | `.plan/plan-1571-before` |
| After | `2b4bac32530c0752aecec4c925b34faaa60f93de` | `3315e5f74f42c698af3c6bbccc8fd28da8c52ca34756273a82221c61160cc904` | 165 | `.plan/plan-1571-after` |

After 产品树摘要与第一轮 `05ad3362` 的 `9d1b7370…` 不同，因为当前收口树含
`21453be6` 的 2048 续玩提示修复；重采后 `after-2048-resume-1440x1000.png`
的字节与哈希随该修复变化，其余 23 张与固定环境下的预期产物一致。

## 同一场景、主题与存档状态

两阶段执行完全相同的固定容器、场景步骤、主题、语言、时区与存档口径；每个游戏
都在重载前完成一局普通 debug 局的操作，然后 `page.reload()`，等待开局画面稳定
后截图，**不点选**任一续玩按钮：

| 游戏 | 固定 debug 场景（URL hash） | 重载前动作 | 存档键 |
| --- | --- | --- | --- |
| 贪食蛇（snake） | `#/games/snake?debug=1&food=11,10&seed=7&ticks=3` | 按空格并推进 3 个固定 tick（得分 10、长度 4、最高 10） | `playground:v1:snake.run` |
| 俄罗斯方块（tetris） | `#/games/tetris?debug=1&seed=424242&piece=T` | 点主按钮开始，按左、右、下与空格硬降 | `playground:v1:tetris.run` |
| 2048 | `#/games/2048?debug=1&board=2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.&seed=135` | 按左方向键一次合并得 60 分 | `playground:v1:2048.run` |
| 打砖块（breakout） | `#/games/breakout?debug=1&seed=99` | 点主按钮发球并等待 700ms | `playground:v1:breakout.run` |
| 扫雷（minesweeper） | `#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8` | 点安全格 (7, 4) 并让计时走 1 秒 | `playground:v1:minesweeper.run` |
| 镇煞（zhen-sha） | `#/games/zhen-sha?debug=1` | 在第 180 / 360 / 540 tick 完美格挡，推进到第 561 tick（4 秒，势 3 / 3，黑煞破防） | `playground:v1:zhen-sha.run` |

固定口径：

| 项目 | 值 |
| --- | --- |
| 阶段 | `before`（`2cbf6dae`）与 `after`（`2b4bac32`） |
| 视口 | 桌面 `1440×1000` 与手机 `320×640`；两者都走 `desktop` 目标、DPR 1，PNG 像素等于 CSS 视口 |
| 主题 / 动效 | `colorScheme: 'dark'` / `reducedMotion: 'reduce'` |
| 语言 / 时区 | `locale: 'zh-CN'` / `timezoneId: 'UTC'` |
| 截图方式 | 视口截图（`fullPage: false`），连续稳定帧一致后才写出 |
| 引擎 | 固定 `mcr.microsoft.com/playwright:v1.64.1-noble` 容器内 Chromium headless（`linux/amd64`，宿主 uid/gid） |
| 镜像摘要 | `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` |
| 构建 / 服务 | 两棵固定归档树各自 `vite build` + PWA 生成，再由 `vite preview`（默认端口 `4707`）提供 |
| 存档状态 | Before 重载前不写 `.run` 键、重载后无存档；After 重载前写入普通模式（`mode: "normal"`、`daily: null`）未完成局，重载后保留且提示等待期间不变 |

## 结果与断言

[`capture-report.json`](./capture-report.json) 记录 24 次捕获及每次的断言列表；
所有捕获均通过（无 `console.error` / `pageerror`）：

- Before 桌面与手机：重载前没有 `playground:v1:<gameId>.run`；重载后没有续玩入口
  （`no-run-save` / `no-resume-entry`，扫雷与镇煞还有 `no-resume-prompt`），
  主按钮仍是「开始游戏」或原 READY 画面。
- After 桌面与手机：重载后存在普通模式未完成存档；贪食蛇、俄罗斯方块、2048、
  打砖块出现主按钮 `data-testid="run-resume"`「继续上一局」与
  `data-testid="run-discard"`「重新开始」，扫雷 / 镇煞出现续玩提示；两个按钮高度
  ≥44px、互不重叠、完整位于视口内，页面无横向滚动，底层对局停在初始画面等待
  选择。2048 After 的续玩提示按存档难度显示选择器与最高分（已含 `21453be6`）。
- 六款游戏两阶段的同场景 hash、深色 `prefersDark`、`prefersReducedMotion`、
  `zh-CN` 与 `UTC` 都逐次断言（`same-scenario-hash` / `dark-reduced-motion` /
  `locale-timezone` 等）。

## 复现

先在宿主展开两棵固定归档树（`.plan/` 已在 `.gitignore` 中），再经固定容器入口
采集；脚本只校验固定归档树，不读取当前工作树产品源码：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1571-before .plan/plan-1571-after
git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1571-before
git archive 2b4bac32530c0752aecec4c925b34faaa60f93de | tar -x -C .plan/plan-1571-after
npm run screenshots:container -- evidence/plan-1571/capture.mjs
```

采集脚本只写 `evidence/plan-1571/` 下的 24 张 PNG、`capture-report.json` 与
`before-product-tree.json` / `after-product-tree.json`，不覆盖
`docs/screenshots/` 的 sha256 清单、既有 PNG 或产品源码。宿主直接运行
`capture.mjs` 会因缺少容器指纹被共享运行时拒绝；必须走
`npm run screenshots:container -- evidence/plan-1571/capture.mjs`。

## 文件清单与 sha256

```text
evidence/plan-1571/
├── README.md
├── capture.mjs
├── capture-report.json
├── before-product-tree.json
├── after-product-tree.json
└── 24 张 PNG
```

| 文件 | 阶段 / 游戏 | PNG 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- |
| `before-snake-resume-1440x1000.png` | before / snake | 1440×1000 | 373260 | `af2ce9fe4b1b6877c0bf0ab55d7594096bf594371f404751b6244cf890abfc80` |
| `before-snake-resume-320x640.png` | before / snake | 320×640 | 124559 | `61826628880617c7cd364c21a9cd70c9ffa30e79e93c503b881fa3fe80a9dfb7` |
| `after-snake-resume-1440x1000.png` | after / snake | 1440×1000 | 373189 | `49d305cef28eaf96a04fbdb03928e918fba91864c9701b0319f8090985c6dac7` |
| `after-snake-resume-320x640.png` | after / snake | 320×640 | 125045 | `e6c3326d109daef6a7c04dfe97b5380692d7dba30c603f6abdebe3e10efe93a0` |
| `before-tetris-resume-1440x1000.png` | before / tetris | 1440×1000 | 318315 | `c51b2525dd06ae9d596aafc206925c3464648adcff7494e7a2e2c49f6fad427e` |
| `before-tetris-resume-320x640.png` | before / tetris | 320×640 | 130622 | `88ee87ce65439ab27145535d833425568360914150539a298055720849f09ed7` |
| `after-tetris-resume-1440x1000.png` | after / tetris | 1440×1000 | 320223 | `04031664c21966c97ef48ec4cbcbf056648fdae247754585549be9986e49b242` |
| `after-tetris-resume-320x640.png` | after / tetris | 320×640 | 132727 | `571731710ccde432069e7cd967f64d3db75cedd0e6c9d401c28be9754f94d91b` |
| `before-2048-resume-1440x1000.png` | before / 2048 | 1440×1000 | 377444 | `4d76719b2617ea36756c6dd4691c61f3288837221fae9473bb1e9dce377a03ec` |
| `before-2048-resume-320x640.png` | before / 2048 | 320×640 | 135601 | `12c1364dddc16176a9ea74b938867cd57ba084de4b390e5cf569fb2a245e20de` |
| `after-2048-resume-1440x1000.png` | after / 2048 | 1440×1000 | 378359 | `48199d26e8dfecbe3b7e5bb0f6ef22732f7d5be42566ab77a41f34d9d49c8164` |
| `after-2048-resume-320x640.png` | after / 2048 | 320×640 | 135591 | `39c4e8bea28d13110599fdc9107c52c2728978f73b3a12ba8a942d3fdf956c3f` |
| `before-breakout-resume-1440x1000.png` | before / breakout | 1440×1000 | 357622 | `59d8d1bbf81a160cfdb2f56763eee8058c1284abfff31830fc9be730284ba5f1` |
| `before-breakout-resume-320x640.png` | before / breakout | 320×640 | 136297 | `bdffbcb8421c533e79b2b70b7ae9462e5c1555b7c1fed30da7f25a8c1ba846f2` |
| `after-breakout-resume-1440x1000.png` | after / breakout | 1440×1000 | 360553 | `ac1411707322c972842a2f2f5d2a3a82d093a3864516affc2ae5f68ff3fd86ee` |
| `after-breakout-resume-320x640.png` | after / breakout | 320×640 | 136729 | `193212d2d4833534451e9c12db7b156b9429e08a354a14c5b1ad6100c19f53d2` |
| `before-minesweeper-resume-1440x1000.png` | before / minesweeper | 1440×1000 | 263212 | `052c91c5a0533587b33e5d94c6e78cdb42226af17e5f911244c3273f73027196` |
| `before-minesweeper-resume-320x640.png` | before / minesweeper | 320×640 | 94761 | `93ca4129dc4251e5d7ee9ec04a726d61ed2b2fae55362471148b242688bf23e0` |
| `after-minesweeper-resume-1440x1000.png` | after / minesweeper | 1440×1000 | 370934 | `578192a1001dc02e1e24c3095993ff850c843f8db76dbbd6295ab72dad354629` |
| `after-minesweeper-resume-320x640.png` | after / minesweeper | 320×640 | 132887 | `34255accd63f90c388f3b0a2e70fde52a6a4845c7a0be6df18600fa034c6d296` |
| `before-zhen-sha-resume-1440x1000.png` | before / zhen-sha | 1440×1000 | 531927 | `c7c2b3ba75fa3e18e5b65fb51173959375008602cfa7ada425a8d7ef45c8e863` |
| `before-zhen-sha-resume-320x640.png` | before / zhen-sha | 320×640 | 169408 | `6e58b537f739877fea97cc5e607bcd1c344893fe7dbd18b68cf4e2e5d637fcb7` |
| `after-zhen-sha-resume-1440x1000.png` | after / zhen-sha | 1440×1000 | 316927 | `8a8d684d5abf86a07ce981a611293a1dfee1f43a95fb996fdc3f2ecb905ff48e` |
| `after-zhen-sha-resume-320x640.png` | after / zhen-sha | 320×640 | 70464 | `232dc8361000bc41dce62b42ebb11684a99efba176a981fc30ef8bbb406d73e1` |

## 守卫与来源索引

- 结构守卫：`tests/unit/evidence-plan-1571.test.ts` 只读校验本目录恰好包含上列
  29 个文件（24 张 PNG + README、采集脚本、报告与两份产品树清单）、逐张 PNG
  签名 / IHDR 尺寸 / 字节数 / sha256 与报告一致、报告两阶段来源与环境指纹、README
  的复采命令与固定提交 / digest、以及 `docs/screenshots/README.md` 来源索引的
  不可变链接；不启动浏览器或容器。
- 来源索引：`docs/screenshots/README.md` 的「六款游戏续玩入口 Before/After 来源
  （Issue #1571 / 子任务 t2）」一节登记本目录入口与固定 revision 链接。
- 与 #1570 t1 / t2 的关系：本目录复用 `scripts/lib/plan-1570-evidence.mjs` 与
  `scripts/lib/plan-1570-probe.mjs` 的固定归档构建、探针与断言脚手架；扫雷与
  镇煞的续玩提示证据与 `evidence/plan-1570/` 的历史目录并存，本任务不改动它们。
