# 六款游戏键盘入口与操作提示 Before / After 真实视觉证据（Issue #1691 / 子任务 t2）

本目录是 Issue #1691 子任务 t2「六款游戏键盘入口 / 操作提示 Before/After 证据、来源索引与守卫单测」的真实视觉证据：贪食蛇（`snake`）、俄罗斯方块（`tetris`）、2048、打砖块（`breakout`）、扫雷（`minesweeper`）与镇煞（`zhen-sha`）各两个视口、两个阶段，共 6 场景 × 2 视口 × 2 阶段 = **24 张 PNG**。全部 PNG 都由固定 Playwright 容器内的真实 Chromium headless 对两棵固定产品树构建后的页面拍摄，**不是 mockup**；没有裁切、拼接、复制或手绘。

- **Before 基线**：`9cd2abae4877eaff0b2b40a1585fc665993e63fc`（`9cd2abae`，Issue #1691 起点 `main`）。贪食蛇、俄罗斯方块、2048、打砖块的 `READY` 主按钮不持有焦点（焦点留在路由视图容器），操作面板仍是旧文案且 `<kbd>` 没有共享契约的 `data-code` 标记；2048 面板只有方向键 / 触屏 / `R` 三行，打砖块只有四行（无 `P` / `Esc` 暂停行）；扫雷与镇煞没有键盘说明块，镇煞面板标题仍为「三种手势」。
- **After 产品树**：`68926a49a4814ddd856f667cab54ca464493d34a`（`68926a49`，本程收口 `main`）。六款游戏的操作提示都改由共享 `src/share/keyboard-controls.ts` 键盘契约渲染：贪食蛇 / 俄罗斯方块 / 2048 / 打砖块面板键帽带 `data-code`，且 `READY` 主按钮持有键盘焦点（`:focus-visible` 焦点环可见）；2048 新增「空格 / Enter 开始 / 继续」与「P / Esc 暂停 / 继续」两行，打砖块新增「P / Esc 暂停 / 继续」一行；扫雷在操作 / 难度 / 计分三张卡片显示方向键、Enter / 空格、F 的键盘图例；镇煞列出指针手势与 `空格` / `Enter` 按下 / 松开两行，面板标题改为「手势与键位」。
- **源码固定 revision**（Before / After；After 链接把 commit 换成 `68926a49a4814ddd856f667cab54ca464493d34a`，Before 为 `9cd2abae4877eaff0b2b40a1585fc665993e63fc`）：
  [贪食蛇（snake）`src/games/snake/snake-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9cd2abae4877eaff0b2b40a1585fc665993e63fc/src/games/snake/snake-view.ts) / [After](https://github.com/yeahdongcn-mk2/playground/blob/68926a49a4814ddd856f667cab54ca464493d34a/src/games/snake/snake-view.ts) · [俄罗斯方块（tetris）`src/games/tetris/tetris-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9cd2abae4877eaff0b2b40a1585fc665993e63fc/src/games/tetris/tetris-view.ts) / [After](https://github.com/yeahdongcn-mk2/playground/blob/68926a49a4814ddd856f667cab54ca464493d34a/src/games/tetris/tetris-view.ts) · [2048（2048）`src/games/2048/view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9cd2abae4877eaff0b2b40a1585fc665993e63fc/src/games/2048/view.ts) / [After](https://github.com/yeahdongcn-mk2/playground/blob/68926a49a4814ddd856f667cab54ca464493d34a/src/games/2048/view.ts) · [打砖块（breakout）`src/games/breakout/view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9cd2abae4877eaff0b2b40a1585fc665993e63fc/src/games/breakout/view.ts) / [After](https://github.com/yeahdongcn-mk2/playground/blob/68926a49a4814ddd856f667cab54ca464493d34a/src/games/breakout/view.ts) · [扫雷（minesweeper）`src/games/minesweeper/view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9cd2abae4877eaff0b2b40a1585fc665993e63fc/src/games/minesweeper/view.ts) / [After](https://github.com/yeahdongcn-mk2/playground/blob/68926a49a4814ddd856f667cab54ca464493d34a/src/games/minesweeper/view.ts) · [镇煞（zhen-sha）`src/games/zhen-sha/zhen-sha-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/9cd2abae4877eaff0b2b40a1585fc665993e63fc/src/games/zhen-sha/zhen-sha-view.ts) / [After](https://github.com/yeahdongcn-mk2/playground/blob/68926a49a4814ddd856f667cab54ca464493d34a/src/games/zhen-sha/zhen-sha-view.ts)
  · 共享键盘契约（仅 After）：[`src/share/keyboard-controls.ts`](https://github.com/yeahdongcn-mk2/playground/blob/68926a49a4814ddd856f667cab54ca464493d34a/src/share/keyboard-controls.ts)；路由焦点逻辑：[`src/app/app.ts` Before](https://github.com/yeahdongcn-mk2/playground/blob/9cd2abae4877eaff0b2b40a1585fc665993e63fc/src/app/app.ts) / [After](https://github.com/yeahdongcn-mk2/playground/blob/68926a49a4814ddd856f667cab54ca464493d34a/src/app/app.ts)。
- **证据提交 revision**：本目录随本任务分支提交；PR 描述 / 来源索引中的 Before / After 证据链接固定到包含本目录的完整 commit SHA 或 `main`，不使用会随 ticket 分支清理而 404 的分支链接。

## 固定产品树与 provenance

采集脚本在 `vite build` 之前用 `scripts/lib/product-tree-provenance.mjs` 校验两棵固定归档树（`src/`、`index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、根 `.env*`、`public/` 与受控 `scripts/` 构建输入）的聚合 sha256 与文件数，任何树漂移（错误提交、未重抽的旧 `.plan` 树、改动产品输入）都会在写出 PNG 之前失败。完整逐文件清单在 [`before-product-tree.json`](./before-product-tree.json) 与 [`after-product-tree.json`](./after-product-tree.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 | 归档根目录 |
| --- | --- | --- | --- | --- |
| Before | `9cd2abae4877eaff0b2b40a1585fc665993e63fc` | `d927e82f1b83688af28e7995cf1b8c4085743e6512e022512c0e82934818492f` | 165 | `.plan/plan-1691-before` |
| After | `68926a49a4814ddd856f667cab54ca464493d34a` | `d26fc7aa161737df546c03917cae33156cb53975b936a85fd58141ddce2e3258` | 171 | `.plan/plan-1691-after` |

报告还记录了决定操作提示与焦点的源码 sha256（`capture-report.json` 的 `provenance.*.sources`）；其中 Before 没有 `src/share/keyboard-controls.ts`（清单值为 `null`），After 六款游戏视图、共享键盘契约与 `src/app/app.ts` 均有固定摘要，便于核对面板文案 / 焦点变化来自哪棵产品树。

## 同一场景、主题与存档状态

两阶段执行完全相同的固定容器、窗口尺寸、主题、语言、时区、固定时钟与全新存档口径；每个游戏在全新浏览器上下文中直接打开固定 debug 场景，等待真实 `READY` 画面（镇煞等待 debug 初始静止帧）与字体稳定后截图，**不点击任何按钮、不按键、不写入或读取任何续玩存档**：

| 游戏 | 固定 debug 场景（URL hash） | Before 可观察结果 | After 可观察结果 |
| --- | --- | --- | --- |
| 贪食蛇（`snake`） | `#/games/snake?debug=1&food=11,10&seed=7&ticks=3` | 面板四行键盘提示（方向 / WASD、空格 / Enter、P / Esc、R）无 `data-code`；准备主按钮不持有焦点，焦点在视图容器 | 同一场景键帽文案不变，全部 `<kbd>` 带 `data-code`；准备主按钮持有焦点并显示 `:focus-visible` 焦点环 |
| 俄罗斯方块（`tetris`） | `#/games/tetris?debug=1&seed=424242&piece=T` | 面板六行键帽（左右、旋转、加速、硬降、暂停、重开）无 `data-code`；准备主按钮不持有焦点 | 同一场景键帽文案不变，全部 `<kbd>` 带 `data-code`；准备主按钮持有焦点并显示焦点环 |
| 2048（`2048`） | `#/games/2048?debug=1&board=2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.&seed=135` | 操作面板三行（方向键 / 触屏 / `R`），无 `空格 / Enter` 开始行与 `P / Esc` 暂停行；准备主按钮不持有焦点 | 操作面板五行，新增「空格 / Enter 开始 / 继续」与「P / Esc 暂停 / 继续」，键帽带 `data-code`；准备主按钮持有焦点 |
| 打砖块（`breakout`） | `#/games/breakout?debug=1&seed=99&steps=0` | 操作面板四行，缺少 `P / Esc` 暂停行；准备主按钮不持有焦点 | 操作面板五行，新增「P / Esc 暂停 / 继续」，键帽带 `data-code`；准备主按钮持有焦点 |
| 扫雷（`minesweeper`） | `#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8` | 操作面板只有指针 / 触屏说明（翻开、插旗、轻点 / 长按、重开 / 大厅），没有键盘说明块 | 操作 / 难度 / 计分三张卡片各出现一个键盘图例块（方向键焦点移动、Enter / 空格翻开、F 切换插旗），棋盘格子可键盘导航 |
| 镇煞（`zhen-sha`） | `#/games/zhen-sha?debug=1` | 面板标题「三种手势」，仅轻点 / 长按 / 松手三行，没有键盘行；手势提示标签「三种手势」 | 面板标题「手势与键位」，新增 `空格` / `Enter` 的按下与松开两行；手势提示标签「手势与键盘键位」 |

固定口径：

| 项目 | 值 |
| --- | --- |
| 阶段 | `before`（`9cd2abae`）与 `after`（`68926a49`） |
| 视口 | 桌面 `1440×1000`（截取视口，首张 `CONTROLS` 操作提示卡完整入画）与手机 `320×640`（整页截图，PNG 宽度 320，高度见下表）；两者都走 `desktop` 目标、DPR 1 |
| 主题 / 动效 | `colorScheme: 'dark'` / `reducedMotion: 'reduce'` |
| 语言 / 时区 / 时钟 | `locale: 'zh-CN'` / `timezoneId: 'UTC'` / 固定 `2026-12-22T12:00:00Z` |
| 截图方式 | 桌面视口截图（`fullPage: false`）；手机整页截图（`fullPage: true`）；连续稳定帧一致后才写出 |
| 引擎 | 固定 `mcr.microsoft.com/playwright:v1.64.1-noble` 容器内 Chromium headless（`linux/amd64`，宿主 uid/gid；`156.0.8078.80`） |
| 镜像摘要 | `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` |
| 构建 / 服务 | 两棵固定归档树各自 `vite build` + PWA 生成，再由 `vite preview`（默认端口 `4713`）提供 |
| 存档状态 | 两阶段均为全新浏览器上下文，`localStorage` 无 `playground:*` `.run` 键；不读取、不写入续玩存档 |

## 结果与断言

[`capture-report.json`](./capture-report.json) 记录 24 次捕获及每次的断言列表；所有捕获均通过（无 `console.error` / `pageerror`）：

- 每次捕获都断言固定场景 hash、视口尺寸、深色 `prefersDark`、`prefersReducedMotion`、`zh-CN`、UTC、页面无横向滚动、`console` / `pageerror` 为空（`scenario-hash` / `viewport-matches` / `dark-reduced-motion` / `locale-timezone` / `no-horizontal-scroll` / `no-console-or-page-errors`）。
- 每次捕获都断言游戏状态（四款经典游戏与扫雷为 `ready`，镇煞为 `playing`）、overlay 标题 / 显隐、`READY` 主按钮文案（经典游戏为「开始游戏」，扫雷 / 镇煞没有主按钮）、操作提示卡标题，以及 `localStorage` 无 `.run` 续玩存档（`no-run-save`）。
- 操作面板逐项断言：`<kbd>` 文本序列、共享契约 `data-code` 序列（Before 六款游戏都为空，After 四款经典游戏按共享表顺序齐全；扫雷 / 镇煞的提示键帽没有 `data-code`）、控件逐行键帽与动作文案。Before 缺失的行（2048 的开始 / 暂停行、打砖块的暂停行、扫雷的键盘图例块、镇煞的键盘按下 / 松开行）用 `panel-row-absent-*` 确认；After 用 `panel-row-*` 和 `keyboard-help-ids` 确认出现，并逐项核对扫雷三个键盘图例块与镇煞的手势提示标签。
- 焦点断言：四款经典游戏 Before 的 `primaryFocused` 为 `false`，After 为 `true` 且 `:focus-visible` 为 `true`；两阶段活动焦点都可见且不在 `[hidden]` 祖先内（`focused-visible`），没有把焦点停在隐藏节点上。
- PNG 尺寸与内容断言：桌面 PNG 为 1440×1000；手机 PNG 宽 320、高度覆盖 320×640 视口与整页文档；首张 `CONTROLS` 操作提示卡完整位于 PNG 内（`controls-panel-in-capture`）；每张 PNG 的实际字节数与 sha256 见下表与报告。

## 复现

先在宿主展开两棵固定归档树（`.plan/` 已在 `.gitignore` 中），再经固定容器入口采集；脚本只校验固定归档树，不读取当前工作树产品源码：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1691-before .plan/plan-1691-after
git archive 9cd2abae4877eaff0b2b40a1585fc665993e63fc | tar -x -C .plan/plan-1691-before
git archive 68926a49a4814ddd856f667cab54ca464493d34a | tar -x -C .plan/plan-1691-after
npm run screenshots:container -- evidence/plan-1691/capture.mjs
```

采集脚本只写 `evidence/plan-1691/` 下的 24 张 PNG、`capture-report.json` 与 `before-product-tree.json` / `after-product-tree.json`，不覆盖 `docs/screenshots/` 的 sha256 清单、既有 PNG 或产品源码。宿主直接运行 `capture.mjs` 会因缺少容器指纹被共享运行时拒绝；必须走 `npm run screenshots:container -- evidence/plan-1691/capture.mjs`。

## 文件清单与 sha256

### Before（`9cd2abae`）

| 游戏 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| 贪食蛇（`snake`） | 1440x1000 | [`before-snake-keyboard-1440x1000.png`](./before-snake-keyboard-1440x1000.png) | 1440×1000 | 372942 | `0e4d83c5453a2636ba231a6019dfb34104c5e73f524b0ddd26e25748adf48f76` |
| 贪食蛇（`snake`） | 320x640 | [`before-snake-keyboard-320x640.png`](./before-snake-keyboard-320x640.png) | 320×1864 | 188833 | `01cf84faf5db0dddb2ca5bd8a651d31535220cdce31516eaf13f4f8b03672ad7` |
| 俄罗斯方块（`tetris`） | 1440x1000 | [`before-tetris-keyboard-1440x1000.png`](./before-tetris-keyboard-1440x1000.png) | 1440×1000 | 318315 | `c51b2525dd06ae9d596aafc206925c3464648adcff7494e7a2e2c49f6fad427e` |
| 俄罗斯方块（`tetris`） | 320x640 | [`before-tetris-keyboard-320x640.png`](./before-tetris-keyboard-320x640.png) | 320×2134 | 213055 | `4c4bf171870858ddf1db24950108a9f6bf1604d0dd5e98dbe6dbe731dd356089` |
| 2048（`2048`） | 1440x1000 | [`before-2048-keyboard-1440x1000.png`](./before-2048-keyboard-1440x1000.png) | 1440×1000 | 381154 | `7625863edc06c474d609c49cdd464b428ab74bdc099db408b2895b4529e54ada` |
| 2048（`2048`） | 320x640 | [`before-2048-keyboard-320x640.png`](./before-2048-keyboard-320x640.png) | 320×1544 | 194236 | `e1ec090248ee0196a0fa0d6996ff9f7d37bed9c2ac6dae517c8710cfdbf8330a` |
| 打砖块（`breakout`） | 1440x1000 | [`before-breakout-keyboard-1440x1000.png`](./before-breakout-keyboard-1440x1000.png) | 1440×1000 | 357622 | `59d8d1bbf81a160cfdb2f56763eee8058c1284abfff31830fc9be730284ba5f1` |
| 打砖块（`breakout`） | 320x640 | [`before-breakout-keyboard-320x640.png`](./before-breakout-keyboard-320x640.png) | 320×1826 | 213598 | `b76452c023f3350254b3ec3aaf9b721583a6d7f92dd635402587e00d1edc26bc` |
| 扫雷（`minesweeper`） | 1440x1000 | [`before-minesweeper-keyboard-1440x1000.png`](./before-minesweeper-keyboard-1440x1000.png) | 1440×1000 | 263212 | `052c91c5a0533587b33e5d94c6e78cdb42226af17e5f911244c3273f73027196` |
| 扫雷（`minesweeper`） | 320x640 | [`before-minesweeper-keyboard-320x640.png`](./before-minesweeper-keyboard-320x640.png) | 320×1953 | 175383 | `d6f5eb797f15bb00a86a5fb2ea270807daa54577c522eed5738af1bdad8a8dc3` |
| 镇煞（`zhen-sha`） | 1440x1000 | [`before-zhen-sha-keyboard-1440x1000.png`](./before-zhen-sha-keyboard-1440x1000.png) | 1440×1000 | 531927 | `c7c2b3ba75fa3e18e5b65fb51173959375008602cfa7ada425a8d7ef45c8e863` |
| 镇煞（`zhen-sha`） | 320x640 | [`before-zhen-sha-keyboard-320x640.png`](./before-zhen-sha-keyboard-320x640.png) | 320×1684 | 273081 | `49b7e832fc47904c236df433a7dc66184174cd7bbf7bb25dc4be8c0e2e779be6` |

### After（`68926a49`）

| 游戏 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| 贪食蛇（`snake`） | 1440x1000 | [`after-snake-keyboard-1440x1000.png`](./after-snake-keyboard-1440x1000.png) | 1440×1000 | 374251 | `cf65804f378f79403c2f3fcca19143e3787d5f57966d52c125fa964a01b4cd3c` |
| 贪食蛇（`snake`） | 320x640 | [`after-snake-keyboard-320x640.png`](./after-snake-keyboard-320x640.png) | 320×1864 | 189943 | `3fc6b1a8b929b7862325be3c3085b70e94cce815f71d53ef158c6ce88a1451e6` |
| 俄罗斯方块（`tetris`） | 1440x1000 | [`after-tetris-keyboard-1440x1000.png`](./after-tetris-keyboard-1440x1000.png) | 1440×1000 | 319273 | `6f1e5faff44b724b6ed8c0f15a215f322ac6fac0775765616759eb1312bcf318` |
| 俄罗斯方块（`tetris`） | 320x640 | [`after-tetris-keyboard-320x640.png`](./after-tetris-keyboard-320x640.png) | 320×2134 | 214364 | `f9dc3d10269f9520985df06b73fd588d61ffd58026376ffd56c40bba91508ce6` |
| 2048（`2048`） | 1440x1000 | [`after-2048-keyboard-1440x1000.png`](./after-2048-keyboard-1440x1000.png) | 1440×1000 | 353809 | `f6e44a57c1291710d6f1f1ce7132612c59a916fe6a27fa01265cfe054afe2fcb` |
| 2048（`2048`） | 320x640 | [`after-2048-keyboard-320x640.png`](./after-2048-keyboard-320x640.png) | 320×1663 | 199940 | `101140bd8ad54897de62813e7ecfb982edfe830d0b1e9a132c118043b680ad01` |
| 打砖块（`breakout`） | 1440x1000 | [`after-breakout-keyboard-1440x1000.png`](./after-breakout-keyboard-1440x1000.png) | 1440×1000 | 337602 | `40f1da0ff6a58e0fd7f7bad0bd10c0a08428d3c07bab4467a87b74338aa5ae49` |
| 打砖块（`breakout`） | 320x640 | [`after-breakout-keyboard-320x640.png`](./after-breakout-keyboard-320x640.png) | 320×1885 | 217744 | `6b243e78e976403b0543483bb9cec98feadfc148612f3533a285931d98a29f1a` |
| 扫雷（`minesweeper`） | 1440x1000 | [`after-minesweeper-keyboard-1440x1000.png`](./after-minesweeper-keyboard-1440x1000.png) | 1440×1000 | 270478 | `f83b9bb9745f16a0a40a127c0218f108e0788f7696a55db5a8e79f46a02854a3` |
| 扫雷（`minesweeper`） | 320x640 | [`after-minesweeper-keyboard-320x640.png`](./after-minesweeper-keyboard-320x640.png) | 320×2528 | 204335 | `5a1613efc162dfc7a5a91378620124c627abe881ff0f4098177511f846de7182` |
| 镇煞（`zhen-sha`） | 1440x1000 | [`after-zhen-sha-keyboard-1440x1000.png`](./after-zhen-sha-keyboard-1440x1000.png) | 1440×1000 | 548522 | `ada74dcb2e0b82bf0c3dd2652eac2dbcd1ae41990736a38f8b5c7649d7d3ac47` |
| 镇煞（`zhen-sha`） | 320x640 | [`after-zhen-sha-keyboard-320x640.png`](./after-zhen-sha-keyboard-320x640.png) | 320×1844 | 295876 | `b98ade997cad781952d2d37b84b37e88ce8cfa2299ddf9385fb0f04a6093220f` |

## 来源索引与守卫

本目录只登记来源索引，不复制 PNG 进 `docs/screenshots/`，不新增 `docs/screenshots/README.md` 的截图表格行，不改 `capture-sha256-manifest*.json`、既有 PNG 或产品源码 `src/`。来源索引位于 [`docs/screenshots/README.md`](../../docs/screenshots/README.md) 的 「六款游戏键盘入口与操作提示 Before/After 来源（Issue #1691 / 子任务 t2）」一节；守卫单测 `tests/unit/evidence-plan-1691.test.ts` 只读校验文件清单、24 张 PNG 的签名 / 尺寸 / 字节 / sha256、报告契约、Before / After commit 与产品树 provenance、复采命令、README 索引与不可变 GitHub 链接，不启动浏览器或容器。
