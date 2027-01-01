# 贪食蛇设计说明

本文记录 `src/games/snake/` 的规则、状态机、结构边界与测试计划。玩法与运行步骤见根目录 [README](../README.md)。

## 范围

- 在 t2 的共享框架上实现第一款完整游戏：20 × 20 棋盘、方向控制、食物、增长、碰撞 / 死亡、计分与最高分、暂停 / 重开、桌面与移动端适配。
- 核心规则放在与渲染无关的 `engine.ts`，Canvas 2D 场景（`scene.ts`）只负责绘制与输入，DOM 视图负责 HUD、覆盖层和触屏。
- 双人同屏模式仅限桌面；桌面支持键盘与手柄两种分座（键盘为玩家 1 方向键 / 玩家 2 WASD；手柄 0 = 玩家 1、手柄 1 = 玩家 2；单手柄时玩家 2 仍可用键盘）；手机 / 窄屏不显示双人入口，不支持触屏、联机或观战；规则放在 `duel.ts`，Canvas 2D 场景在 `duel-scene.ts`，视图仍由 `snake-view.ts` 承载；双人局不读写单人续玩、最高分、战绩、成就、每日与挑战数据，也不联网。
- 不包含穿墙、障碍物、特殊道具、在线排行榜或联机；这些都不在本子任务内。

## 规则

| 项目 | 规则 |
| --- | --- |
| 棋盘 | 20 × 20，初始蛇长 3，位于中间一行，向右移动 |
| 食物 | 从所有空格中等概率选一个；果实被吃后立即生成下一个 |
| 增长 | 吃到食物时蛇头前进、尾巴不缩短，长度 +1 |
| 计分 | 每个食物 +10 分 |
| 速度 | 初始每步 150 ms；每吃一个食物减少 6 ms，最低 70 ms |
| 死亡 | 撞墙，或蛇头进入身体占用的格子 |
| 胜利 | 蛇填满整个棋盘（食物无处生成） |
| 最高分 | 写入共享 `StorageService` 的 `playground:v1:snake.highscore`，刷新后仍在 |

转向规则：

- 一次 tick 只应用一个转向，连续快速按键进入最多 2 个的队列，避免斜穿拐角。
- 与当前方向相同或相反的转向被拒绝；反向会立刻撞到自己，因此不允许。
- 跟随尾巴是合法的：非进食 tick 尾巴会先腾出格子，所以蛇头可以进入尾巴当前所在的格子。

## 状态机

```text
ready ──start()──▶ running ──pause()──▶ paused
  ▲                  │  ▲                 │
  │                  │  └──── resume() ────┘
  │                  ├── 撞墙 / 自撞 ──▶ gameover
  │                  └── 棋盘填满 ─────▶ won
  └──────── restart() ───────────────────────┘
```

- `ready`：棋盘已渲染，等待开始。
- `running`：按 `stepMs` 推进。
- `paused`：手动暂停或页面隐藏；时间线停止，状态保留。
- `gameover` / `won`：显示覆盖层，等待重开。
- `restart()` 重置分数、速度、蛇与食物，回到 `ready`；视图随后调用 `start()` 立即开始新一局。

## 双人同屏

双人模式仅限桌面；桌面支持键盘与手柄两种分座（键盘为玩家 1 方向键 / 玩家 2 WASD；手柄 0 = 玩家 1、手柄 1 = 玩家 2；单手柄时玩家 2 仍可用键盘）；手机 / 窄屏不显示双人入口，不支持触屏、联机或观战。入口是 READY 覆盖层里的「双人对战」按钮（`snake-duel-start`），桌面显示，手机 / 窄屏与粗指针设备隐藏。规则在 `duel.ts`，只接收纯数据、返回可序列化快照，不依赖渲染、存储或网络。

| 项目 | 规则 |
| --- | --- |
| 棋盘 | 20 × 20 共享棋盘；两条蛇初始镜像、长度 3、玩家 1 向右、玩家 2 向左，共用同一颗果实 |
| 同步推进 | 双蛇在每个 tick 同时移动；每 tick 每个玩家只应用一个转向，最多排队 2 个；反向与同向转向被忽略 |
| 食物 / 增长 / 计分 | 共享单颗果实；只有吃到的蛇 +10 分并增长，随后在两条蛇之外的空格生成下一颗；棋盘填满时 `food` 为 `null`，对局继续到碰撞 |
| 速度 | 初始每步 150 ms；每吃一个食物 -6 ms，最低 70 ms；速度由双方共享 |
| 判负 | 撞墙、撞自己身体或撞对方身体判负；非进食 tick 先腾出的尾巴可以进入；一方死亡时其身体不再移动，幸存者进入死亡方未腾出的身体同样判负 |
| 平局 | 同一 tick 双方都死亡时平局，包括双方蛇头进入同一格、互换蛇头以及同 tick 同时撞死；同 tick 只有一方存活则另一方胜 |
| 结算 | `winner` 为 `player1` / `player2` / `draw`，对应文案「玩家 1 胜」/「玩家 2 胜」/「平局」；结算覆盖层提供「再来一局」与「返回大厅」 |
| 存储边界 | 双人模式本身不读写单人续玩 `snake.run`、最高分（`snake.best.*` 与旧版 `snake.highscore`）、难度偏好、战绩 `report.history`、成就 `achievement.progress`、每日 `daily.history`、挑战 `ghost.history`；进入、结算、重开与返回大厅都不改 localStorage |
| 网络 | 全程不发起 fetch / XHR / WebSocket |
| 平台 | 仅限桌面；桌面支持键盘与手柄两种分座（键盘为玩家 1 方向键 / 玩家 2 WASD；手柄 0 = 玩家 1、手柄 1 = 玩家 2；单手柄时玩家 2 仍可用键盘）；手机 / 窄屏不显示双人入口，不支持触屏、联机或观战；320 × 640 无横向溢出 |

### 只读调试接缝

调试页（开发服务器或 `?debug=1`）在 `window.__playground` 上暴露 `getDuelState()`，与单人 `getState()` 并存：

- 双人局激活时返回一份冻结的 `SnakeDuelSnapshot`（`width` / `height`、`player1` / `player2` 的蛇身、方向、得分、存活标记、共享 `food`、共享 `stepMs`、`winner`、`status`）；非双人局（未进入或销毁后）返回 `null`。
- 返回的是防御性副本（逐层 `Object.freeze`），只读、不能改动实时规则状态；它只在双人局期间有值，不改变 `getState()` 的单人快照语义。
- 生产构建默认不安装 `window.__playground`，只有带 `?debug=1` 时才暴露；`?seed=n` 可固定双人开局种子（重开另取新种子），`?food=` 与 `?ticks=` 是单人接缝，不作用于双人局。

## 结构

```text
src/games/snake/
  engine.ts        纯规则引擎：状态、转向队列、碰撞、食物、计分、速度、胜利
  engine.test.ts   Vitest 单元测试（26 个）
  scene.ts         Canvas 2D 场景：棋盘 / 蛇 / 果实即时绘制、键盘与指针输入、死亡闪动、固定 tick 截图接缝
  duel.ts          双人规则引擎：共享棋盘与果实、双蛇同 tick、碰撞判负 / 平局、共享速度、种子重置与快照
  duel.test.ts     双人规则 Vitest 单元测试
  duel-scene.ts    双人 Canvas 2D 场景：共享棋盘与双蛇绘制、键位路由、暂停 / 重开、固定 tick 与只读快照
  duel-scene.test.ts 双人场景单元测试
  duel-view-contract.ts 双人契约：键盘映射、测试 id / 类名与场景 / 视图边界类型（不含可见文案）
  duel-view-contract.test.ts 双人契约单元测试
  duel-view-copy.ts 双人可见文案：入口、玩家标签、三种结算与按钮
  duel-view-copy.test.ts 双人文案单元测试
  duel-view-css.test.ts 双人样式单元测试
  snake-view.ts    DOM 视图：HUD、覆盖层、按钮、D-pad、滑动、最高分、音效、双人入口 / HUD / 结算与调试接缝
  index.ts         GameModule 元数据与懒加载入口
  snake.css        游戏页样式（随游戏 chunk 加载）
  fixed-ticks.ts   固定 tick 推进循环（与场景解耦，便于单测）
  debug.ts         window.__playground 类型声明（含只读 getDuelState）与 debug seed / ticks 解析
```

依赖方向：

- `engine.ts` 不依赖渲染运行时、DOM 或存储，只接收可注入的 `rng`、初始蛇和食物。
- `scene.ts` 依赖 `../../engine/canvas2d` 的 `Canvas2DRuntime` / `cssColor`、`engine.ts` 的类型、`core/input` 的方向键与可编辑目标判定以及 `fixed-ticks.ts`；它只通过传入的运行时绘制并处理键盘 / 指针输入，不创建画布或查询游戏 DOM 元素（仅在键盘事件里读取 `event.target` 判定焦点控件与可编辑目标），也不碰 localStorage。
- `duel.ts` 只依赖 `engine.ts` 的方向、默认配置与 RNG，不依赖渲染运行时、DOM、存储或网络，只接收可注入选项与 RNG 并返回 JSON 可序列化快照。
- `duel-scene.ts` 依赖 `duel.ts`、`duel-view-contract.ts`、`../../engine/canvas2d` 与 `fixed-ticks.ts`；它按契约路由键位、推进 tick、绘制共享棋盘 / 双蛇，并暴露只读 `snapshot()`，不读写持久状态、不携带可见文案、不联网。
- `duel-view-contract.ts` 只放键盘映射、测试 id / 类名与边界类型，不含可见文案；`duel-view-copy.ts` 只放入口 / 玩家 / 结算 / 按钮文案，二者都不依赖 DOM、存储或网络。
- `snake-view.ts` 依赖 `core/` 的 `query` / `setText`、共享音效与存储，并动态加载 `../../engine/canvas2d` 与 `./scene`；它用 `createCanvas2D()` 创建画布，把更新 / 尺寸 / 输入 / ready 回调转发给 `SnakeScene`，同时创建 `SnakeDuel` / `SnakeDuelScene` 并接线双人入口、HUD、结算覆盖层与 `getDuelState()`。
- `index.ts` 的静态部分只放元数据，`mount()` 内部才 `import('./snake-view')`。

## 渲染与输入

- 复用 `createCanvas2D()`：按容器尺寸创建画布，backing store 按 `devicePixelRatio` 放大而绘制坐标保持 CSS 逻辑像素；`ResizeObserver` 与 `orientationchange` 触发 `onResize(size)`，场景在 `resize()` 时按实际画布尺寸重新计算格子大小并立即重绘当前画面，因此桌面侧栏、窄屏和横竖屏切换都不依赖固定像素。
- Canvas 2D 即时绘制：每帧先 `clear()` 并画背景与网格，再画果实、蛇和蛇头眼睛（胜利时叠加短暂全屏闪光）；死亡时用短暂的红色闪动与抖动表达反馈，`prefers-reduced-motion` 时省略闪动、抖动和全屏闪光。
- 键盘由 `SnakeScene.keyDown()` 处理，运行时在 `window` 上监听 `keydown` / `keyup` 并转发给场景，场景用 `WeakSet<KeyboardEvent>` 去重，避免同一次按键被多个监听路径处理；输入框或可编辑元素聚焦时不劫持方向键。
- 触屏：棋盘上滑动（运行时转发指针事件，场景在 `pointerup` 按 24 px 阈值判定方向）与棋盘下方的 3 × 3 D-pad 都能转向；D-pad 中间键开始 / 暂停。D-pad 在宽屏桌面隐藏，在窄屏或粗指针设备显示。
- 页面隐藏（`visibilitychange`）或窗口失焦时自动暂停；`visibilitychange`、`blur` 和所有按钮监听都挂在同一个 `AbortController` 上，`destroy()` 时统一移除。
- 覆盖层按钮、键盘与 D-pad 走同一个 `primaryAction()`；开始 / 重开统一走 `beginRun()`，避免三套开始逻辑漂移。开始后主动 blur 焦点，让空格和方向键回到游戏。
- 双人入口在 READY 覆盖层的 `snake-duel-start` 按钮（文案「双人对战」）；桌面（非窄屏、细指针）显示，手机 / 窄屏与粗指针设备隐藏。进入双人局会隐藏单人续玩提示并禁用单人开始 / 暂停 / 重开按钮，返回大厅后恢复；双人局不触发单人页面隐藏 / 窗口失焦自动暂停。
- 双人键盘由 `duel-view-contract.ts` 的 `DUEL_KEY_BINDINGS` 与 `resolveDuelKeyAction()` 统一映射：玩家 1 用方向键（`ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight`），玩家 2 用 `WASD`（`KeyW` / `KeyA` / `KeyS` / `KeyD`，按物理 code，不受 Caps Lock 或键盘布局影响）；`KeyP` 与 `Escape` 切换暂停 / 继续，`KeyR` 重开。未映射键、可编辑目标聚焦时会被忽略，场景用 `WeakSet<KeyboardEvent>` 去重；反向转向由 `SnakeDuel.turn()` 拒绝。
- 双人场景复用同一个 `Canvas2DRuntime`：在一个棋盘上画共享果实与两条蛇，玩家 1 用绿色系、玩家 2 用蓝色系并配不同身体纹理，死亡蛇变暗；`prefers-reduced-motion` 时停止果实脉冲。暂停 / 继续不改变规则状态，重开用新种子 `reset()` 并恢复运行与未暂停状态。

## 最高分与音效

- 最高分只在 `score > best` 时写入，避免刷新或暂停时无意义地写存储。
- 每局记录 `runStartBest`；结算时只有超过开局最高分才显示「新纪录」，不会把旧纪录误报成新纪录。
- 音效复用 `AudioService`：开始 / 重开 / 胜利用 `start`，吃食物与暂停 / 继续用 `blip`，死亡用 `reset`；不新增音频资源。

## 测试

### 单元测试（26）

`src/games/snake/engine.test.ts` 覆盖：

- 初始状态、启动 / 暂停 / 恢复 / 重开。
- 前进、吃食物增长与计分、连续吃多个食物、速度下限。
- 撞墙、撞自己、跟随尾巴、反向拒绝、转向队列（含快速转向和队列上限）。
- 食物不生成在蛇身上、注入 RNG 的确定性、填满棋盘时胜利。
- 截图场景的确定性：固定首果 + seed 7 + 3 个 tick 后的蛇身、下一颗果实、得分与速度；不同 seed 会改变下一颗果实。
- 重开可传入 seed 重建 RNG（seed 0 有效），无参重开仍续用旧 RNG；同 seed 重开后整份可观察状态与新建引擎一致。
- `state` 返回防御性副本，外部修改不影响引擎。

运行：`npm run test:unit`（全仓 10271 个用例）。

`src/games/snake/debug.test.ts` 另行覆盖 seed / ticks 参数解析；截图确定性护栏（脚本常量、view / scene 接线、固定 tick 循环、READY 标题颜色 / 过渡与 WebKit 捕获等待条件，以及提交页之前的同一 READY 场景一次性预热页）在 `tests/unit/capture-snake-determinism.test.ts`。

双人模式由以下单元测试覆盖（均为 Vitest，不依赖浏览器）：

- `src/games/snake/duel.test.ts`：20 × 20 镜像长度 3 开局与共享果实；双蛇同 tick 推进、转向队列与反向拒绝；撞墙 / 撞自己 / 撞对方判负；同 tick 双亡平局（同一格、互换蛇头、同时撞死或同时进入同一果实）；腾空尾巴与死亡方尾巴规则；吃果实增长 / 计分 / 共享速度 150 ms 起每果 -6 ms 最低 70 ms；棋盘填满时 `food: null` 继续运行；可注入 RNG 确定性与 `reset(seed)`。
- `src/games/snake/duel-view-contract.test.ts`：11 个绑定 code 的映射（玩家 1 方向键、玩家 2 WASD、`KeyP` / `Escape` 暂停切换、`KeyR` 重开）、未映射键返回 `null`、契约不含可见文案、只读快照与测试 id / 类名。
- `src/games/snake/duel-view-copy.test.ts` / `duel-view-css.test.ts`：入口 / 玩家 / 三种结算 / 按钮文案唯一，桌面入口显示、手机 / 窄屏隐藏与 320 × 640 布局。
- `src/games/snake/duel-scene.test.ts`：双蛇配色 / 纹理与死亡变暗、键位路由、暂停 / 继续 / 重开、固定 tick 确定性、只读快照与无持久化 / 网络访问。
- `src/games/snake/snake-view.test.ts` 的 `snake duel view` 组：桌面入口启动与固定 debug seed、方向键 / WASD 路由、P / Escape / 按钮暂停、R 重开、再来一局 / 返回大厅、全程不读写存储，以及只读 `getDuelState()` 不改变 `getState()`。

### 端到端（69）

`tests/e2e/snake.spec.ts`（桌面 20 个）、共享的 `tests/e2e/snake-mobile-cases.ts`（手机 5 个，Chromium 手机与 WebKit 手机各运行一遍，共 10 条）、共享的 `tests/e2e/snake-resume-cases.ts`（7 个共享续玩用例，在三个项目各跑一遍，共 21 条）、共享的 `tests/e2e/snake-pixels.ts`（3 个共享像素用例，在三个项目各跑一遍，共 9 条）、共享的 `tests/e2e/snake-duel-cases.ts`（桌面 4 个双人用例在 Chromium 桌面运行，手机 1 个双人用例在 Chromium 手机与 WebKit 手机各运行一遍，共 6 条）与共享的 `tests/e2e/classic-keyboard-cases.ts`（1 个共享键盘闭环用例，在三个项目各跑一遍，共 3 条）覆盖；合计桌面 35 条（20 + 3 + 7 + 1 + 4）、手机 17 条（5 + 3 + 7 + 1 + 1）、WebKit 17 条（5 + 3 + 7 + 1 + 1），共 69 条。手机用例由 `tests/e2e/snake.mobile.spec.ts` 与 `tests/e2e/snake.mobile.webkit.spec.ts` 分别接入 Chromium `mobile` 与 WebKit `mobile-webkit` 项目，两个引擎运行同一份断言：

- 从大厅卡片进入、返回大厅；聚焦「返回大厅」时按 Enter 正常导航，不会被游戏快捷键截获。
- 开始、吃固定位置果实、增长、得分、最高分持久化与刷新。
- 暂停 / 继续（按钮、空格、P、Esc）、重开（按钮、空格、R）。
- 撞墙死亡、结算覆盖层、重开新一局；更高 / 更低的历史最高分；首次刷新最高分时的「新纪录！」。
- 滑动转向、WASD 转向、页面隐藏 / 窗口失焦自动暂停、无控制台 / 页面错误。
- 空格 / Enter 在结算后开新局；聚焦返回链接时 Enter 正常导航；大厅主 CTA 进入游戏。
- 手机：D-pad 位于棋盘下方、开始 / 转向 / 中间键暂停、触屏点按后方向键仍能转向 / 暂停（触屏与键盘混用）、死亡后重开、无横向溢出；Chromium 与 WebKit 各运行一遍。
- 三档难度：桌面与手机都断言选择器三档文案、唯一 `aria-pressed`、切换写入本地偏好、切档重开及刷新后保持当前档；手机在 320×640 下断言无横向溢出与按钮触控高度 ≥44px，Chromium 与 WebKit 各运行一遍。
- 三档最高分：桌面与手机（Chromium 手机、WebKit 手机）都断言默认 `normal` 档回退旧版 `snake.highscore`、无记录的 `hard` 档显示 0 且不借用其他档分数、有记录的 `easy` 档显示自己的 5 分、只把超过当前档的新高分写入当前档且不改其他档与旧版键，以及刷新后保持当前档与更新后的最高分；手机在 320×640 下同时断言无横向溢出。
- 贪食蛇 canvas 像素断言：`defineSnakePixelCases()` 提供 READY 棋盘 / 蛇头 / 蛇身 / 固定果实 / 叶片、移动后像素签名变化、吃固定果实后像素签名变化 3 条共享用例；`tests/e2e/snake-pixels.spec.ts`（桌面 Chromium）、`tests/e2e/snake-pixels.mobile.spec.ts`（Pixel 7）与 `tests/e2e/snake-pixels.mobile.webkit.spec.ts`（mobile-webkit）三处只接线调用，在三个项目各跑一遍（共 9 条）。
- 经典游戏键盘闭环共享用例：`tests/e2e/classic-keyboard-cases.ts` 的 `defineClassicKeyboardCases(gameId)` 在桌面 `tests/e2e/snake.spec.ts`、`tests/e2e/tetris.spec.ts`、`tests/e2e/2048.spec.ts`、`tests/e2e/breakout.spec.ts`、Pixel 7 各自 `.mobile.spec.ts` 与 mobile-webkit 各自 `.mobile.webkit.spec.ts` 三端接线（四个游戏共 12 条）。每条仅用键盘从 `?debug=1` 确定性开局走完闭环：路由挂载后保留游戏 READY 主按钮焦点、开始 / 一次有效操作 / `KeyP` 暂停与继续 / 结束、开始 / 暂停 / 继续 / 结算 announcer 播报、结算动作由 Tab 聚焦并以 Enter 激活「保存战报」、焦点不落在隐藏元素、全程零 fetch / XHR / WebSocket 且无 console error；共享模块不新增 skip。
- 续玩共享用例：`tests/e2e/snake-resume-cases.ts` 的 `defineSnakeResumeCases()` 在桌面、Chromium 手机与 WebKit 手机各运行 7 条，覆盖刷新后「继续上一局」/「重新开始」双入口与唯一 `data-action="primary"`、继续后恢复引擎 / HUD / 蛇身 / 分数 / 难度并可继续操作、结算清除 `snake.run` 且重进无提示、重新开始只删本键并新开一局，以及 320×640 两按钮在视口内、不重叠且触控高度 ≥44px；跨模式断言另覆盖挑战局不读写删任何 `.run` 键且无续玩入口、损坏 `.run` 自愈只删本键且其它 `playground:v1:` 键逐字节不变、`?daily=<不匹配日期>` 不显示续玩入口且不改写或删除原键。
- 结算成就共享用例由 `tests/e2e/settlement-achievement-cases.ts` 提供，桌面 `tests/e2e/snake.spec.ts` 与手机入口 `tests/e2e/snake.mobile.spec.ts`、`tests/e2e/snake.mobile.webkit.spec.ts` 只接线其 `defineSnakeSettlementAchievementCases()`；该共享模块在三个项目运行贪食蛇预置 0 / 1 局的新解锁与下一枚文案、刷新不重复计数、重复同步单反馈节点与 320×640 布局断言；同一模块还覆盖俄罗斯方块、2048、打砖块、扫雷与镇煞的结算成就反馈，扫雷保留 320×640 / 44px / 零网络断言，镇煞保留 375×667 三动作首屏断言，2048 既有成就结算断言保留。
- 镇煞键盘共享用例：`tests/e2e/zhen-sha-keyboard-cases.ts` 的 `defineZhenShaKeyboardCases()` 在桌面 `tests/e2e/zhen-sha.spec.ts`、Chromium 手机 `tests/e2e/zhen-sha.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/zhen-sha.mobile.webkit.spec.ts` 各运行 4 条（共 12 条），覆盖仅键盘格挡 / 蓄势 / 棍击打到结算、短按只格挡、聚焦交互控件保留原生激活、`repeat` 不重复触发、固定步长 `?debug=1` 键盘通关、375×667 三动作首屏与既有结算动作回归、零 fetch / XHR / WebSocket 且无 console error。
- 双人同屏共享用例：`tests/e2e/snake-duel-cases.ts` 导出 `defineSnakeDuelDesktopCases()` 与 `defineSnakeDuelMobileCases()`，桌面 `tests/e2e/snake.spec.ts` 与两个手机入口只接线、不复制断言。桌面 Chromium 从普通入口 `snake-duel-start` 进入双人局，分别用方向键与 WASD 驱动玩家 1 / 玩家 2，并从只读 `getDuelState()` 调试快照断言两条蛇的方向与位置变化；覆盖玩家 1 胜、玩家 2 胜、平局三种结算文案、「再来一局」重开与返回大厅，全程零 fetch / XHR / WebSocket 且无 console error。预置单人 `snake.run`、12 个分档最高分键、难度偏好、`report.history`、`achievement.progress`、`daily.history`、`ghost.history` 后，断言双人局前后 localStorage 逐字节不变、双人局不出现 `run-resume` 续玩提示、返回大厅后单人续玩入口仍在。手机 Chromium 与 WebKit 手机断言 `snake-duel-start` 不可见、320×640 无横向滚动，既有单人 D-pad 手机断言不回归。

整体 e2e 计数以 `playwright test --list` 清单实测为准：`npm run test:e2e` 704 passed（桌面 312 + 手机 200 + WebKit 192）。

测试通过 `?debug=1`（生产构建）或开发服务器启用只读的 `window.__playground`、固定首果 `?food=x,y`、固定 RNG `?seed=n` 与固定 tick `?ticks=n`；生产构建默认不安装调试 API，只有带 `?debug=1` 时才启用这些接缝，正常入口不会出现可见的调试 UI，也不会使用固定 seed / tick。

运行：`npm run test:e2e`（先 `npm run build`，再用 `vite preview` 跑 Playwright）。

### 截图

`scripts/capture-snake-screenshots.mjs` 用开发服务器抓取：

- `--before`：在 t2 基线（`60c0206`，即 t2 分支 head `c9e8dec` 的同一棵树）的干净 worktree 运行，抓取框架大厅、手机大厅、空白画布，以及 `#/games/snake` 在 t2 的真实「没有找到这个游戏」错误页。`--before` 读取当前工作树，必须先 checkout / worktree 到基线，不能在本分支直接跑。
- 默认：贪食蛇大厅、游玩中与手机大厅（After，当前分支）；READY / GAME OVER / 手机游戏是 #14 历史证据，默认被共享守卫跳过并警告，确需重建时只能在固定捕获容器内加 `--allow-historical-overwrite`（未注入容器指纹时宿主直接加会被拒绝）。
- 固定首果 `?food=11,10` 固定第一颗果实；游玩图再固定 `?seed=7&ticks=3`，吃下首果后推进 3 个引擎 tick 并冻结运行，使蛇身、下一颗果实、得分、长度与速度可逐字节复现。固定 tick 推进完成后场景立即把最终状态绘制到 Canvas 2D 保留的 backing store 并冻结，后续帧不再推进引擎也不再清空画布，并通过 `onFixedTicks` 标记通知捕获脚本，因此捕获到的是已完成的冻结画面而不是半帧或黑屏。
- 桌面 1440×1000、手机 390×844（DPR 2），深色主题，`reducedMotion: reduce`；同一工作树、开发端口 5188 空闲时连续两次 `npm run screenshots:snake` 生成的 `after-snake-playing.png` sha256 完全一致。复现命令与哈希对照见 [docs/screenshots/README.md](screenshots/README.md) 的「游玩截图确定性」小节。
- WebKit 手机 READY 图固定在官方 Playwright 容器内捕获。上轮的「首个页面预热」接缝在复核中仍会偶发停在 READY 标题的黑色过渡起点；根因是 `src/styles/app.css` 的 reduced-motion 规则对所有元素设置 `transition-duration`，使标题从 CSS 注入前的初始黑色开始一次 `color` 过渡。返工在 `snake.css` 给 `.snake-overlay-card h2` 显式 `color: var(--text)` 并 `transition: none`，捕获脚本在 `waitForSnakeReady` 中再等待标题计算色等于 `--text` 且 `getAnimations()` 为空，颜色不符或过渡未结束会让捕获失败。当时无效的大厅预热页已移除；#342 返工按 #318 t1 的 READY 场景一次性预热页补齐首个页面栅格变体，提交页不再是浏览器首个页面。固定容器内 8 跑（含删除依赖标记后的冷 `npm ci` 首跑，运行期间与 2048 / 打砖块 / 扫雷的并发捕获容器重叠）逐字节一致（`d8e262f3…`），该图已收录 `docs/screenshots/capture-sha256-manifest.json`；宿主上的 `npm run screenshots:snake:webkit` 会在写出前被护栏拒绝，重拍用 `npm run screenshots:container -- screenshots:snake:webkit`。

运行：`npm run screenshots:snake`；WebKit 手机 READY 图用 `npm run screenshots:container -- screenshots:snake:webkit`（宿主命令会被清单写前护栏拒绝）。重建历史 After 图时只能在固定容器内用 `npm run screenshots:container -- screenshots:snake --allow-historical-overwrite`，并在同一改动中同步文档、捕获 commit 与 `docs/screenshots/capture-sha256-manifest.json` 条目（若收录）。

## 已知限制

- 固定 20×20，无穿墙、障碍物、特殊道具或在线排行榜。
- 最高分只在本机 localStorage，不跨设备同步。
- 手机端为 Playwright 设备模拟（Pixel 7），真实触屏手感仍建议人工验收。
- 调试 seam（`?debug=1` / `?food=` / `?seed=` / `?ticks=`）用于自动化测试与截图；正常入口不会启用，debug seed / tick 无效或缺省时回退到原有实时行为。双人模式只响应 `?seed=`（开局种子）与只读 `getDuelState()`；`?food=` / `?ticks=` 不作用于双人局。
- 双人同屏仅限桌面；桌面支持键盘与手柄两种分座（键盘为玩家 1 方向键 / 玩家 2 WASD；手柄 0 = 玩家 1、手柄 1 = 玩家 2；单手柄时玩家 2 仍可用键盘）；手机 / 窄屏不显示双人入口，不支持触屏、联机或观战，也不写入续玩、最高分、战绩、成就、每日与挑战记录。
