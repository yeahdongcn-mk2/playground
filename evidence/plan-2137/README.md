# Issue #2137 / 子任务 t2：清空本机数据 Before / After 证据

本目录是 Issue #2137 子任务 t2 的只读证据：同一棵固定产品树上，Before 预置全部已知本机数据，After 在 `#/settings` 通过真实的两步确认清空，再重新进入大厅与六款游戏入口。这里比较的是 **localStorage 状态**，不是两个代码基线，也不是 mockup。

## 固定产品树与复采

- **唯一固定产品提交**：`c4f814f91bdfc202c958644426a4e04f6184ec40`（`c4f814f9`，`origin/main` 可达；#2136 设置页接线合并提交 #2150）。Before 与 After 都由这同一个提交归档构建，没有第二棵代码树。
- **产品树 provenance**：`computeProductTreeDigest` 计算出的 digest 为 `6c63d297fc28f590bbd281953bd9b4203b519f9868b8ffd859ad9908d63ecbde`，共 185 个文件。`capture.mjs` 在构建前校验 commit、digest 与文件数，漂移会在 `vite build` 之前失败。
- **固定归档展开**（在宿主执行；链接工作树的 git 目录不挂进固定容器）：

```bash
mkdir -p .plan/plan-2137-product
git archive c4f814f91bdfc202c958644426a4e04f6184ec40 | tar -x -C .plan/plan-2137-product
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2137/capture.mjs
```

- **复采命令**：`npm run screenshots:container -- evidence/plan-2137/capture.mjs`。截图只在固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`）内由真实 Chromium 产生，**不是 mockup**，也不是当前工作树混采。
- **固定条件**：DPR 1、深色主题（`dark`）、`prefers-reduced-motion: reduce`、`zh-CN`、`UTC`；视口为 `1440×1000` 与 `320×640`。浏览器时钟固定在 `2026-12-28T12:00:00.000Z`，因此每日打卡日期固定为 `2026-12-28`，大厅相对时间固定为「x 小时前」。
- **游戏入口的稳定冻结**：六款游戏路由使用应用现有的 `?debug=1` 测试缝冻结引擎实时循环，确保空闲画面可稳定重采；没有改写 DOM、CSS、存储值或截图像素。镇煞在 debug 模式下按应用现有规则使用 `TUTORIAL_DONE_STATE`，因此镇煞截图只展示清空后无续玩提示、无幽灵、零分空局；`zhen-sha.tutorial` 键被清空由存储断言确认。

## Before 预置的 41 个 `playground:v1:` 键与命名空间边界

Before 预置了应用当前会写入的全部已知 `playground:v1:` 键（41 个，清空后状态栏显示 `已清空 41 条`）：

- **贪食蛇**：`snake.best.{easy,normal,hard}`、`snake.highscore`、`snake.difficulty=hard`、合法 `snake.run`（真实引擎快照，hard 档，running）与 `snake.lastPlayed`。
- **俄罗斯方块**：`tetris.best.{easy,normal,hard}`、`tetris.difficulty=hard`、合法 `tetris.run`（真实引擎快照，hard 档，running）与 `tetris.lastPlayed`。
- **2048**：`2048.best.{easy,normal,hard}`、历史键 `2048.best`、`2048.difficulty=hard`、合法 `2048.run`（真实引擎快照，hard 档，playing）与 `2048.lastPlayed`。
- **打砖块**：`breakout.best.{easy,normal,hard}`、`breakout.difficulty=hard`、合法 `breakout.run`（真实引擎快照，hard 档，running）与 `breakout.lastPlayed`。
- **扫雷**：`minesweeper.scores`（初级 12 秒、中级 45 秒、高级 90 秒）、合法 `minesweeper.run`（真实引擎快照，中级棋盘，playing）与 `minesweeper.lastPlayed`。
- **镇煞**：`zhen-sha.tutorial=done`、合法 `zhen-sha.run`（真实引擎快照，playing）与 `zhen-sha.lastPlayed`。
- **大厅与共享数据**：`blank.lastPlayed`、`report.history`（3 条合法战绩）、`daily.history`（`2026-12-28` 镇煞已打卡）、`achievement.progress`（六款各 1 局，解锁 7/18）、`ghost.history`（1 条合法获胜幽灵）。
- **设置**：`settings.sound=off`、`settings.volume=37`、`settings.motion=reduce`。
- **前缀边界**：额外预置 `playground:v1:legacy.unknown.marker='clear-me'`，证明清空按前缀删除任意键，而不只是白名单键。两个非前缀键 `other-app:keep='keep-other-app'` 与 `playground:v10:keep='keep-v10'` 必须在清空前后原样保留。

`.run` 夹具由真实游戏引擎离线生成并用各自解析器校验，状态字段与难度档位配置一致；详细值见 `capture.mjs` 的 `SEEDED_VALUES`，清空计数与键清单见 [`capture-report.json`](./capture-report.json) 的 `seed`。

## 场景与 Before / After 对照

Before 与 After 各覆盖 10 个场景，乘以两个视口，共 40 张真实 Chromium 截图：

| 场景 | 路由 | Before | After |
| --- | --- | --- | --- |
| `settings` | `#/settings` | 设置页顶部：音效关、音量 37、动画减少、清空面板收起 | 设置页顶部：音效开、音量 100、动画跟随系统、清空面板收起且状态为 `已清空 41 条` |
| `settings-reset` | `#/settings` | 滚动到底部：本机数据卡与清空按钮，未确认 | 滚动到底部：同一张卡，状态显示 `已清空 41 条` |
| `hub` | `#/` | 今日已打、战绩 3 条、成就 7/18、本机幽灵可见、六款卡片有「最近游玩」与 `成就 1/2` | 今日未打、战绩 0 条、成就 0/18、无幽灵、六款卡片「还没玩过」与 `成就 0/2` |
| `snake` | `#/games/snake?debug=1` | 继续上一局提示、最高分 55、难度 hard | 无续玩提示、最高分 0、难度 normal |
| `tetris` | `#/games/tetris?debug=1` | 继续上一局提示、最高分 1600、难度 hard | 无续玩提示、最高分 0、难度 normal |
| `2048` | `#/games/2048?debug=1` | 继续上一局提示、最高分 1024、难度 hard | 无续玩提示、最高分 0、难度 normal |
| `breakout` | `#/games/breakout?debug=1` | 继续上一局提示、最高分 40、难度 hard | 无续玩提示、最高分 0、难度 normal |
| `minesweeper` | `#/games/minesweeper?debug=1` | 继续上一局提示、三个最高用时已填 | 无续玩提示、显示「还没有记录」、三个最高用时为 `—` |
| `minesweeper-scores` | `#/games/minesweeper?debug=1` | 滚动到最高用时面板：三个记录已填 | 滚动到同一面板：空态「还没有记录」 |
| `zhen-sha` | `#/games/zhen-sha?debug=1` | 继续上一局提示、无幽灵对照、零分空局 | 无续玩提示、无幽灵、零分空局；`zhen-sha.tutorial` 键已清空 |

清空前后，`playground:v1:` 键集合与两个非前缀键的值都记录在每张截图的 `state.storage` 和 `assertions` 中。After 场景会重新进入各游戏入口，入口挂载只写入当次的新 `lastPlayed` 时间戳；清空动作本身让 `playground:v1:` 键数归零，由两次 `interactions` 断言直接证明，随后游戏截图中的 `lastPlayed` 是清空后的新鲜时间而非旧记录。

## 截图清单（40 张）

每张 PNG 均为真实 Chromium 截图，尺寸、字节数与 sha256 如下（文件均在 `evidence/plan-2137/`）：

| 文件 | 阶段 | 场景 | 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-settings-1440x1000.png` | before | settings | 1440×1000 | 214122 | `9e9747ec3cd0a194eaa609d924a29b9cae8159b60969af3efe37b20cb5b293d6` |
| `before-settings-reset-1440x1000.png` | before | settings-reset | 1440×1000 | 128441 | `6634b6c2a1feaa914d1b5d0bcb60bc7b8476583874ab333ab06461d81f3a32c3` |
| `before-hub-1440x1000.png` | before | hub | 1440×1000 | 359529 | `be673d29f924812a50ae5eb9553acc2a47343586f9f064a608d826262031bf70` |
| `before-snake-1440x1000.png` | before | snake | 1440×1000 | 379587 | `b12641668a9f0bd40e26b50228ff6932e6977c9febf7aa8e327710d5ad70d8d8` |
| `before-tetris-1440x1000.png` | before | tetris | 1440×1000 | 327130 | `5db1fc57c8e64987ae90ca492f0818559366ec7ea1be03d636145520cce59a38` |
| `before-2048-1440x1000.png` | before | 2048 | 1440×1000 | 338079 | `46ed4937cb3cc4df2e28f7b68475384252aee646b661ca925ab1e3d8f28e0a9b` |
| `before-breakout-1440x1000.png` | before | breakout | 1440×1000 | 339191 | `475897c4e2863c21226d17333c457bd3906ff9ff2185d9b72d64e6b042d1b7af` |
| `before-minesweeper-1440x1000.png` | before | minesweeper | 1440×1000 | 379087 | `bed7bba9c90fddb0d0b980067fb8493260dab471f8e2a41d00a4c524db20ff11` |
| `before-zhen-sha-1440x1000.png` | before | zhen-sha | 1440×1000 | 333640 | `d8c2a8d380d6a54932b7b2e9b86f53be9ec86ceebbf9bec3e8bea6511463b879` |
| `before-minesweeper-scores-1440x1000.png` | before | minesweeper-scores | 1440×1000 | 111300 | `8a57b927b648b1ce13c6978f8632b8ae61476d657985751ef02219dc5206a08d` |
| `before-settings-320x640.png` | before | settings | 320×640 | 94689 | `c062d24a1634c3925bfce68dba6c89b460e6c2dcdba5d499d37c1aa189d0058a` |
| `before-settings-reset-320x640.png` | before | settings-reset | 320×640 | 53560 | `117925de08d5954a6c5cdf6d27013a1aa53772e7aa025640a6ef5f6438398f15` |
| `before-hub-320x640.png` | before | hub | 320×640 | 136033 | `2a8533d0fa75e7ab578ce83fc2091695674f5f25870e687650d26e1dfdc719f1` |
| `before-snake-320x640.png` | before | snake | 320×640 | 127553 | `615edb228a4e38dc0797fa368ba5fc78d1f84d2be47e4d66cdc0ccb3592d2825` |
| `before-tetris-320x640.png` | before | tetris | 320×640 | 135598 | `03b22f2fea36e0ed85c786486e19fefe8c16eed92e89926c025d4ea74366004e` |
| `before-2048-320x640.png` | before | 2048 | 320×640 | 135359 | `0829096a4f4260401dacd541ed2fc08f77f84fb72e1fa11e85c547e39bb4a86f` |
| `before-breakout-320x640.png` | before | breakout | 320×640 | 140471 | `013cc3b9aa4326a21b7a395ef1b5452787362efbd02af9bbd55576dac18782b0` |
| `before-minesweeper-320x640.png` | before | minesweeper | 320×640 | 137214 | `dd76de685bf39cbc5ea9a4a632d44d6453c2a9950a63e96393417c38f80c2bc0` |
| `before-zhen-sha-320x640.png` | before | zhen-sha | 320×640 | 77449 | `34f5802c5d92e48aae0606c1de4e4fcbe7f2d3491993e4b00d12b27eb7697ced` |
| `before-minesweeper-scores-320x640.png` | before | minesweeper-scores | 320×640 | 40596 | `206996690a73ae1f2cbbd779d3f3fcadb7a044b846a325cca59a31bbbae13cc2` |
| `after-settings-1440x1000.png` | after | settings | 1440×1000 | 213558 | `b76923caa571f0bf112debe7ee5c7ca6704c018fd24ed0d87e2fbb6b00d6eea5` |
| `after-settings-reset-1440x1000.png` | after | settings-reset | 1440×1000 | 124611 | `ca945d2f33ff14cf2623ae919dddc39aa7efdff9314855ba43c0e4c6af9eb2cc` |
| `after-hub-1440x1000.png` | after | hub | 1440×1000 | 379229 | `0e31b8238d93a9e430649698bbb98d3d020337a2dad066736b1e7725503d78f6` |
| `after-snake-1440x1000.png` | after | snake | 1440×1000 | 379238 | `d45888bb347533b38dac21b6f050bd065df5f3308d2fe7a47830080b7da8c3d1` |
| `after-tetris-1440x1000.png` | after | tetris | 1440×1000 | 323296 | `1661f95d92c3d8fdc2d11a83260849328e6d53b6346f097ddbd27fd35a00fd89` |
| `after-2048-1440x1000.png` | after | 2048 | 1440×1000 | 332449 | `492d241d35fb6e9f90c0285baee5fdb091e4bee8a88afa79e7c19605db60ecb2` |
| `after-breakout-1440x1000.png` | after | breakout | 1440×1000 | 335770 | `84bff95ff39592b5170d1d6408a0e2c5d84dbc684e0bbaa8e313d7fa2154b9a9` |
| `after-minesweeper-1440x1000.png` | after | minesweeper | 1440×1000 | 261386 | `00a7da5c6ae89bee0630bca4954b6d65f58cc9caa85b2771b0df14edd6b92aaa` |
| `after-zhen-sha-1440x1000.png` | after | zhen-sha | 1440×1000 | 547333 | `cc6ca3fa050101d04e65a0cc7f9f5754e9b879647c2eaecf662fb677d689c3ab` |
| `after-minesweeper-scores-1440x1000.png` | after | minesweeper-scores | 1440×1000 | 114694 | `c41f4e570946245abf87b504ce2e0f4f379878ad65975850dc68d8849a6e0db8` |
| `after-settings-320x640.png` | after | settings | 320×640 | 94917 | `ca1c2d3af59a575e5b8c04b91590ce19968936889e38d2673ac8e8c5f55ba62f` |
| `after-settings-reset-320x640.png` | after | settings-reset | 320×640 | 54159 | `f8c7c1e98153dcb48df9230be9e2c891e098a76beb0233226c1cd64e05a850ce` |
| `after-hub-320x640.png` | after | hub | 320×640 | 136509 | `7c94fbe326086d2eb0278512c031d9eae9dced8e33b30bcde17340649898dbcb` |
| `after-snake-320x640.png` | after | snake | 320×640 | 126733 | `efd79564d8df44a25fc0b532d6ad846a84a54a488c02a9f9c3e9546689ed8b89` |
| `after-tetris-320x640.png` | after | tetris | 320×640 | 132802 | `fd7356d1ee34ff4364d173f4ac23b41e649f0e2054959848934ab50d4ff75294` |
| `after-2048-320x640.png` | after | 2048 | 320×640 | 134056 | `add7b9ec0d8eb3e9d53eb9941b4d569d6b1bf12af71cd695b310cd08ac66f80f` |
| `after-breakout-320x640.png` | after | breakout | 320×640 | 139804 | `7e2a60b43b7a095e719b5b4317a9935f56e08f963f912c3a170785365395edc3` |
| `after-minesweeper-320x640.png` | after | minesweeper | 320×640 | 96688 | `6b29c5bba60123af48a2ccc9bbc786ebc800be794ed9e19fd7f0828bdf372fd1` |
| `after-zhen-sha-320x640.png` | after | zhen-sha | 320×640 | 170265 | `dffaa2bff62fad2cf2f8a73ffefda2e7dde5c42a0f7d59c86f7520debf881c0b` |
| `after-minesweeper-scores-320x640.png` | after | minesweeper-scores | 320×640 | 40200 | `5ae53c7290a7c0e48f187ac02806154b7f6f112b48333e78056a32c8c84e637e` |

## 截图时断言

- **布局**：`1440×1000` 与 `320×640` 两个视口逐张断言 `documentElement.scrollWidth <= clientWidth + 1`，无横向滚动；PNG 尺寸等于命名视口。
- **命中区**：每张截图断言 `#view` 内所有可见 `.button` 与 `.game-card` 命中区至少 `44×44` CSS px；清空交互另外断言触发按钮与确认区两个按钮的命中区均至少 `44×44`。
- **键盘与焦点**：After 清空在浏览器中用真实键盘完成——Tab 到达「清空本机数据」，Enter 展开确认区且焦点留在触发按钮，Tab 依次到「确认清空」与「取消」，Escape 收起并把焦点归还触发按钮；每一步断言 `:focus-visible` 匹配且计算样式有可见 outline。随后再次 Enter 展开、Tab 到「确认清空」、Enter 确认，状态显示 `已清空 41 条` 且焦点回到触发按钮。
- **零网络与无重载**：页面内探针断言 `fetch` / `XMLHttpRequest` / `WebSocket` 计数为 0；Playwright 请求监听同样断言没有 fetch / XHR / WebSocket 请求；交互期间主框架导航计数不变，文档内 marker 仍为 `alive`，证明没有刷新或跳转。
- **存储边界**：Before 每张截图保留全部 41 个 `playground:v1:` 键及原值（`lastPlayed` 在打开游戏后允许更新为固定时钟值）；清空交互结束后 `playground:v1:` 键数为 0，两个非前缀键值不变；After 游戏入口仅出现当前行程的 `lastPlayed` 键。没有 `pageerror` 或 `console.error`。
- **Before / After 可见差异**：10 个场景 × 2 个视口共 20 组 Before / After 全部 sha256 不同（`visibleVisualDifference: true`），且覆盖同一场景、同一视口、同一主题、同一 UI 状态。
- **一致性**：大小、字节数、sha256、断言明细与两次清空交互记录都在 [`capture-report.json`](./capture-report.json) 中，报告会与本目录 40 张 PNG 及 README 表格逐项对照。

## 目录边界与结构守卫

本证据只写入 `evidence/plan-2137/`：不向 `docs/screenshots/` 复制 PNG，不新增该目录截图表格行，也不修改 `capture-sha256-manifest*.json` 或历史 PNG。索引章节只索引本目录。

结构守卫是 `tests/unit/evidence-plan-2137.test.ts`：只读校验 40 张 PNG 的尺寸、字节数与 sha256、报告字段与断言、固定产品树 commit / digest / 文件数、Before / After 关键状态与存储边界、两次键盘清空交互、本 README 的相对链接与表格、`docs/screenshots/README.md` 的索引章节，以及本目录之外没有新增 PNG 或清单登记。
