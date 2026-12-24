# 六款游戏手柄连接提示 Before / After 视觉证据（Issue #1878 / t2）

本目录记录六款完整游戏（贪食蛇、俄罗斯方块、2048、打砖块、扫雷、镇煞）接入手柄后的真实
浏览器 Before / After 对比：同一场景、同一固定容器、同一主题与同一注入手柄在两棵固定
产品树上分别执行真实生产构建、`vite preview` 与 Chromium 截图。证据覆盖：

- 桌面 `1440×1000` 六款游戏 READY / 初始场景各一张 Before / After（12 张）；
- 桌面 `1440×1000` 贪食蛇与俄罗斯方块双人入口、进行中对局各一张 Before / After（8 张）；
- 手机 `320×640` 贪食蛇 READY 无手柄提示一张 Before / After（2 张）。

合计 **22 张 PNG**。Before 基线没有共享手柄运行时，连接手柄也不渲染 `gamepad-hint`；
After 产品提交在六款游戏中各渲染唯一连接提示，双人入口与进行中对局同时显示两位玩家
的座位与 HUD。

## 修订

| 阶段 | 产品 commit | 说明 |
| --- | --- | --- |
| Before | `3c2316d88d5e52a96321caf3a7e72e2c47ac7d1a`（`3c2316d8`，本任务起点 `main`） | 尚无共享手柄运行时与 `gamepad-hint`；注入标准手柄后六款游戏均无提示 |
| After | `15546480dc67b4ac93cc57ed9211a50b7f0e6027`（`15546480`，六款游戏手柄接入产品提交） | 六款游戏连接手柄时各渲染唯一 `data-testid="gamepad-hint"`；贪食蛇 / 俄罗斯方块双人局把两把标准手柄映射到玩家 1 / 玩家 2 |

After 与最终 PR head 在 `src/` 下逐字节相同；后续只同步文档计数、证据与测试的提交不改变
产品源码或本目录截图的视觉。采集脚本在构建前同时锁定两棵树的整棵产品树摘要、`src/`
子树摘要与下表中的关键源码 sha256，任漂移都会在构建 / 预览 / 截图前失败。

## 固定树与来源

| 阶段 | commit | 产品树文件数 | 产品树 sha256 | `src/` 子树 sha256 |
| --- | --- | --- | --- | --- |
| Before | `3c2316d88d5e52a96321caf3a7e72e2c47ac7d1a` | 176 | `df4937ed32c0ead965a0a84092677c0116c45685c81a68a2128dfb23960cd1b8` | `dfb70de66daac9e28dcbb00d86f49c3e519ddca0f781b2c4aa8da087e93bf750` |
| After | `15546480dc67b4ac93cc57ed9211a50b7f0e6027` | 178 | `65bfcf2edf3b815fbb149076a3d3000194b7d9ddb4ddd2bc1883a5efc7423047` | `98fdbe5f9aa83c44cd831eb664742c447fb8941c2acd1d338b602d5aeada7e71` |

| 路径 | Before sha256 | After sha256 |
| --- | --- | --- |
| `src/app/app.ts` | `f4c5fa5041b0fea667ec375e9e37add22833db1bc3043c694ba996c76e9c411b` | `ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de` |
| `src/core/gamepad.ts` | —（Before 无该文件） | `30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c` |
| `src/share/gamepad-controls.ts` | —（Before 无该文件） | `feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119` |
| `src/games/snake/snake-view.ts` | `fcad483d28a3b394ac920651cc4a38085752d201a60663fe64bbc40059be9b8e` | `19e54112f985127a52b641792b36fe3e40da261fa09d85c553a1ff2f0fc14772` |
| `src/games/tetris/tetris-view.ts` | `1635a85ed64bb0e5acc94674a2ef1724e5c6c66fdbee140fb7d2a9134a9e502d` | `2968a0ce5429d9a1f1dd1e3b79d16927caec5b734c86b8c88d675e9ea25f6772` |
| `src/games/2048/view.ts` | `157edaaf9b09cae677264a7ca861ae1738dca849a5190e846640733bd62991d5` | `88a1ee591518443e5dc62941b402a171fbed1673f40467ebac5401518ecf20ae` |
| `src/games/breakout/view.ts` | `f4146fadeb5b7c63e10e2e57d30af8a312c83a4bf39f715eb31425fce3de9339` | `ce5a5b96292516e9292030c6e3ef67594128469221cd43159b4ec029c30ee9d0` |
| `src/games/minesweeper/view.ts` | `998e2f7bc41f7eed290ef2bc8f6f6864eba74a97d82447696f6931ce07780add` | `e5df9d867ee55495a55bb7bef3969e0d59519d3142c24add63381eb86699fb0f` |
| `src/games/zhen-sha/zhen-sha-view.ts` | `2f398a3719873bd734aecf3c821e9a2d947db24feaf87df544eadfaa64e3918e` | `48d1a4b2d9531d5fa5ac235d3f3401b3e52bbaa9ac84fce9cf2f9c98353273ed` |

## 同一场景与环境

两阶段执行完全相同的固定容器、场景步骤、注入手柄、主题、语言、时区与视口：

- **固定容器 / 引擎**：`playground-capture:v1.64.1-noble`
  （`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`）
  内真实 Chromium headless `156.0.8078.80`。
- **主题 / 动效 / 语言 / 时区**：`colorScheme: 'dark'`、`reducedMotion: 'reduce'`、
  `locale: 'zh-CN'`、`timezoneId: 'UTC'`。
- **视口**：桌面 Chromium `1440×1000`（DPR 1）；触屏手机上下文 `320×640`（DPR 2）；
  全部 `fullPage: true` 整页截图。
- **手柄注入**：页面加载前通过 `page.addInitScript` 覆盖 `navigator.getGamepads`，返回
  指定数量的标准手柄（`index` 从 0 递增、`connected: true`、`mapping: 'standard'`、
  17 个未按下的按钮、4 个零轴）。六款桌面 READY 场景 1 把；贪食蛇 / 俄罗斯方块双人
  入口与进行中场景 2 把（下标 0 / 1）；手机场景 0 把。两阶段注入相同手柄，且探测断言
  实际可用的 API 与已连接数量，证明 Before 的「无提示」不是注入静默失效。
- **READY / 初始场景**：贪食蛇 `#/games/snake?debug=1&seed=37&food=11,10`；俄罗斯方块
  `#/games/tetris?debug=1&seed=37`；2048 `#/games/2048?debug=1&seed=135&board=…`（
  固定 `READY_BOARD`）；打砖块 `#/games/breakout?debug=1&seed=99`；扫雷
  `#/games/minesweeper?debug=1&seed=37`；镇煞 `#/games/zhen-sha?debug=1&seed=37`。
  前五款断言 `data-status="ready"`、对应状态文案（贪食蛇无独立状态元素）与 READY
  覆盖层状态（扫雷的覆盖层只在结算时出现，就绪时断言隐藏）；镇煞没有 READY 覆盖层，
  其初始场景为 `data-status="playing"`、状态「进行中」、判定「杀招将至 · 看准再点」、
  覆盖层隐藏。
- **双人入口**：两把标准手柄下打开与上述相同的贪食蛇 / 俄罗斯方块 debug 场景，断言
  `data-testid="snake-duel-start"` / `data-testid="tetris-duel-start"` 可见且文案为
  「双人对战」，`duel-hud` 隐藏。After 同时断言唯一连接提示；Before 断言无提示。
- **双人进行中**：安装 Playwright 假时钟并暂停在 `2026-12-22T12:00:00Z`，点击双人入口后
  `page.clock.runFor(480)`（贪食蛇）/ `runFor(50)`（俄罗斯方块）确定性推进一帧，断言
  `duel.status === 'running'`、`winner === null`、双方存活、`duel-hud` 可见且标签为
  「玩家 1」「玩家 2」。贪食蛇断言玩家 1 得分 10、蛇长 ≥ 4、蛇头 (8, 10)，玩家 2
  得分 0、蛇长 3、蛇头 (11, 10)；俄罗斯方块断言双方各有活动方块、得分与消行均为 0。
- **手机无手柄**：`320×640` 触屏上下文、不注入任何手柄打开贪食蛇 READY；两阶段都断言
  已连接手柄数为 0、`gamepad-hint` 为 0、无横向溢出、READY 覆盖层可见，且双人入口
  被窄屏样式隐藏。
- **通用断言**：每张截图都核对 PNG 签名 / IHDR 宽高（整页高度 ≥ 视口高度 × DPR）、
  DOM 根节点、无 `console.error` / `pageerror`、无横向溢出；After 连接提示场景额外断言
  `[data-testid="gamepad-hint"]` 恰好 1 个、文案等于共享契约
  `gamepadHintFor(gameId)`，且元素自身 `getBoundingClientRect()` 宽高大于 0。Before 与
  手机场景断言提示元素与文案均不存在。

## 结果

### 桌面 READY / 初始（1440×1000）

| 游戏 | Before PNG（尺寸） | After PNG（尺寸） |
| --- | --- | --- |
| 贪食蛇（`snake`） | `before-snake-ready-desktop-1440x1000.png`（1440×1246） | `after-snake-ready-desktop-1440x1000.png`（1440×1297） |
| 俄罗斯方块（`tetris`） | `before-tetris-ready-desktop-1440x1000.png`（1440×1445） | `after-tetris-ready-desktop-1440x1000.png`（1440×1496） |
| 2048（`2048`） | `before-2048-ready-desktop-1440x1000.png`（1440×1203） | `after-2048-ready-desktop-1440x1000.png`（1440×1254） |
| 打砖块（`breakout`） | `before-breakout-ready-desktop-1440x1000.png`（1440×1280） | `after-breakout-ready-desktop-1440x1000.png`（1440×1331） |
| 扫雷（`minesweeper`） | `before-minesweeper-ready-desktop-1440x1000.png`（1440×2104） | `after-minesweeper-ready-desktop-1440x1000.png`（1440×2157） |
| 镇煞（`zhen-sha`） | `before-zhen-sha-ready-desktop-1440x1000.png`（1440×1175） | `after-zhen-sha-ready-desktop-1440x1000.png`（1440×1225） |

### 双人入口与进行中（桌面 1440×1000）

| 场景 | Before PNG（尺寸） | After PNG（尺寸） |
| --- | --- | --- |
| 贪食蛇 · 双人入口 | `before-snake-duel-entry-desktop-1440x1000.png`（1440×1246） | `after-snake-duel-entry-desktop-1440x1000.png`（1440×1297） |
| 贪食蛇 · 进行中对局 | `before-snake-duel-playing-desktop-1440x1000.png`（1440×1246） | `after-snake-duel-playing-desktop-1440x1000.png`（1440×1297） |
| 俄罗斯方块 · 双人入口 | `before-tetris-duel-entry-desktop-1440x1000.png`（1440×1445） | `after-tetris-duel-entry-desktop-1440x1000.png`（1440×1496） |
| 俄罗斯方块 · 进行中对局 | `before-tetris-duel-playing-desktop-1440x1000.png`（1440×1445） | `after-tetris-duel-playing-desktop-1440x1000.png`（1440×1496） |

双人入口场景比对应 READY 场景只多一把已连接手柄，因此同一阶段内入口与 READY 截图像素
相同（手柄座位只在进入对局后显示）；脚本仍分别采样、分别断言 2 把已连接手柄、入口
可见与 HUD 隐藏。

### 手机无手柄（320×640）

| 场景 | Before PNG（尺寸） | After PNG（尺寸） |
| --- | --- | --- |
| 贪食蛇 READY 无手柄 | `before-snake-ready-mobile-320x640.png`（640×3728） | `after-snake-ready-mobile-320x640.png`（640×3728） |

两阶段均无手柄提示；After 的提示只在检测到已连接标准手柄时出现，因此手机两阶段像素
相同，仍分别断言 0 把已连接手柄与 0 个提示元素。

## After 连接提示文案

| 游戏 | After `gamepad-hint` 文案 |
| --- | --- |
| `snake` | 方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始 |
| `tetris` | 方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始 |
| `2048` | 方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始 |
| `breakout` | 方向键 / 左摇杆左右移动挡板，A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始 |
| `minesweeper` | 方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始 |
| `zhen-sha` | A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始 |

完整逐项断言、DOM 探测状态、手柄探测结果、PNG 尺寸与 SHA-256 见
[`capture-report.json`](./capture-report.json)。

## 文件

- `README.md` — 本说明
- `capture.mjs` — 可复现采集脚本（含固定树校验、场景断言与确定性哈希表）
- `capture-report.json` — 采集报告、来源摘要、逐图状态与断言
- 上方「结果」表格列出的 22 张 PNG（Before 11 张、After 11 张）

## 复现

在宿主准备两棵固定归档树（容器看不到 `.git`；`.plan/` 已在 `.gitignore` 中）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1878-before .plan/plan-1878-after
git archive 3c2316d88d5e52a96321caf3a7e72e2c47ac7d1a | tar -x -C .plan/plan-1878-before
git archive 15546480dc67b4ac93cc57ed9211a50b7f0e6027 | tar -x -C .plan/plan-1878-after
```

然后经仓库固定容器入口采集：

```bash
npm run screenshots:container -- evidence/plan-1878/capture.mjs
```

脚本先校验两棵树的整棵产品树与 `src/` 摘要、关键源码 sha256，再分别执行真实生产构建、
`vite preview` 与 Chromium 截图；任一断言或已记录 PNG 哈希漂移都会在发布前失败，临时
PNG 不会移入本目录，已发布证据不被覆盖。
