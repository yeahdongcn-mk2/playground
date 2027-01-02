# 共享游戏框架使用说明

本文说明 Playground Arcade 的模块边界、游戏契约、运行机制，以及接入 2D / 3D 游戏的步骤。
技术选型的候选对比与版本基线见 [tech-stack-decision.md](./tech-stack-decision.md)。

## 1. 目标与边界

这套底座服务的是「同一个仓库里不断加入小游戏」：

- 大厅、路由、加载 / 错误态、音效、存档和测试方式共享；
- 每个游戏独立可玩，游戏引擎按需加载，首屏不为未启动的游戏付出体积；
- 2D 与 3D 可以并存：共享外壳与契约，不强行共享渲染器；
- 规则与渲染分离，纯逻辑在 Node 中可测；
- 桌面、平板、手机都能操作，并保留基本的键盘可访问性。

联机扫雷已纳入范围，由独立房间服务承载（`server/room/`、`npm run server:room`、`npm run demo` / compose，详见 [联机扫雷设计](./minesweeper-online-design.md)）；单机游戏与大厅不依赖该服务，默认发布物仍是静态 `dist/`。

当前**不包含**：后端账号、排行榜、关卡编辑器、SSR、公网发布。PWA 离线缓存已包含：首次在线访问后才建立缓存、六款游戏与 `#/daily` 断网冷启动可玩、联机扫雷断网只降级、等待新版本时页面显示「新版本已就绪」提示且用户点「刷新升级」才 `skipWaiting` 并只重载当前标签页（「稍后」只在当前页面会话隐藏，其他标签页不自动重载），以及 `/ws` / 非 GET / 跨域不缓存；完整语义见 12.1 节的「PWA 离线语义」。

## 2. 技术栈

| 层 | 选型 | 当前版本基线 |
| --- | --- | --- |
| 语言 | TypeScript（strict） | 7.0.2 |
| 构建 / 开发服务器 | Vite | 8.3.5 |
| 页面壳 | 原生 DOM + CSS | — |
| 2D 渲染 | 自研 Canvas 2D 运行时（按需加载） | — |
| 3D 引擎 | Three.js（首个 3D 游戏接入） | 0.187.0 |
| 单元测试 | Vitest | 5.1.0 |
| 端到端测试 | Playwright（Chromium + WebKit） | 1.64.1 |
| Lint | oxlint（`src` / `tests` / `scripts` / `server` / `evidence`；error 与 warning 都会失败，warning 经 `--deny-warnings` 升级）+ `scripts/check-boundaries.mjs`（失败返回非 0） | 1.91.0 / 本地脚本 |

自研 Canvas 2D 运行时与 Three.js **只能**出现在某个游戏的懒加载 chunk 中。共享外壳和 `core/` 保持引擎无关；这样替换引擎或升级大版本时不会波及大厅。扫雷与镇煞是纯 DOM 游戏（`engine: 'dom'`），视图直接操作 DOM，完全不加载任何 2D 引擎。

## 3. 目录与依赖方向

```text
index.html
src/
  main.ts
  app/
    app.ts          页头 / 页脚、Hash 路由、加载 / 错误态、音效开关
    hub.ts          大厅
    router.ts       #/ 与 #/games/:id 解析
    achievements-page.ts   成就墙页（18 枚徽章，只读投影）
    achievements-page.css  成就墙页样式（单列窄屏、44px 触控目标）
  core/
    game.ts         GameModule / GameHandle / GameServices 契约
    storage.ts      命名空间 + 容错的 localStorage
    audio.ts        WebAudio 合成音效
    input.ts        方向键映射、DirectionState、边界钳制
    dom.ts          DOM 查询与 HTML 转义
  engine/
    canvas2d.ts     引擎无关的 Canvas 2D 运行时（按需加载，全部 2D 游戏已使用）
  games/
    registry.ts     游戏注册表
    blank/          空白游戏（index 元数据、view DOM 外壳、scene Canvas 2D 场景）
    snake/          完整玩法参考（规则 engine、scene、响应式 view、单元 / e2e 测试）
    tetris/         第二个完整玩法（七种方块、消行计分、等级、触屏按钮）
    2048/           第三个完整玩法（滑动合并、键盘 + 触屏、固定初始棋盘）
    breakout/       第四个完整玩法（固定步长模拟、分层砖块、键盘 + 拖动挡板）
    minesweeper/    第五个完整玩法（纯 DOM 网格、难度选择、左右键、固定雷盘，不加载引擎）
    zhen-sha/       第六个完整玩法（镇煞：轻点格挡、长按蓄势，纯 DOM，不加载引擎）
  share/
    achievements.ts 成就目录、版本化本地进度与只增写入
    achievement-feedback.ts 成就反馈纯规则（差分、下一枚选择与稳定单位键）
    achievement-copy.ts 成就单位文案表（单位键 → 局 / 天 / 款）
  styles/app.css
public/games/<id>/  游戏静态资源
```

```text
app   → core
app   → games/registry → games/<game>/index（仅静态元数据）
games/<game>/* → core
games/<game>/view → 对应引擎（在 mount 内动态 import）
```

硬约束：

- `core/` 不得导入任何游戏或引擎。
- `games/<game>/index.ts` 的静态部分只能导入类型和元数据；视图与引擎必须在 `mount()` 内部的 `await import()` 之后。
- 每个游戏返回 `GameHandle`，`destroy()` 必须移除监听器、停止循环并释放引擎资源。
- `view` 负责 DOM 外壳与引擎适配；`scene` 只负责引擎内的绘制和输入，不能反向依赖 `app/`。
- `npm run lint` 用 oxlint 检查 `src`、`tests`、`scripts`、`server` 与 `evidence`，error 与 warning 都会失败（warning 经 `--deny-warnings` 升级），再运行 `scripts/check-boundaries.mjs` 检查模块依赖方向；违反上述方向会直接失败（返回非 0）。

## 4. 游戏契约

```ts
// src/core/game.ts
export type GameEngine = 'canvas2d' | 'three' | 'dom';

export interface GameMeta {
  id: string;
  title: string;
  englishTitle: string;
  description: string;
  engine: GameEngine;
  genre: string;
  accent: string;
  controls: readonly string[];
}

export interface GameServices {
  storage: StorageService; // 名字空间 playground:v1，安全读写
  audio: AudioService;     // 合成音效，尊重全局开关
  reduceMotion: boolean;   // 每次挂载按当前 settings.motion 与 matchMedia('(prefers-reduced-motion: reduce)') 重新计算的生效减弱动画值
}

export interface GameHandle {
  destroy(): void;
}

export interface GameStartChallenge {
  card: ReportCard;
}

export interface GameStart {
  seed: number;
  config: ChallengeStartConfig;
  challenge?: GameStartChallenge;
  daily?: string;
  ghost?: GhostRun;
}

export interface GameModule {
  meta: GameMeta;
  mount(
    root: HTMLElement,
    services: GameServices,
    signal: AbortSignal,
    start?: GameStart,
  ): Promise<GameHandle>;
}
```

`mount()` 接管传入容器；外壳不假设游戏内部结构。路由在离开时 abort `signal`，游戏应在动态 import 后、真正挂载前检查它；已经晚到的 mount 必须抛出 `AbortError` 或被外壳立即 `destroy()`。

`start` 是可选参数：不传 `start` 时保持原有随机开局；传入时按 `seed` + `config` 确定性开局，同一对参数总是复现同一局。`challenge` 只在挑战链接开局时才出现，携带朋友的已完成战报卡，供结算页对比两局。`daily` 只在每日开局时出现，携带 `?daily=` 的本机自然日 `YYYY-MM-DD`，供结算时判断这局属于哪一天，不改变 `seed` 与 `config`。`ghost` 是可选字段，携带朋友完成的一局录制（版本、seed、开局节奏、输入与结果），游戏用第二个引擎并行回放；幽灵自带的 seed 与开局节奏只描述录制局，不改变本地 `seed` / `config`。`GameStartChallenge`、`ChallengeStartConfig`、`GhostRun` 与 `ReportCard` 都照 `src/core/game.ts` 的写法用 `import type` 引入，不把挑战链接的编解码、幽灵契约与战报卡渲染带进游戏 chunk。

`meta.controls` 会显示在大厅卡片上；`meta.engine` 决定卡片上的引擎标签。

用户设置契约由纯模块 `src/share/settings.ts` 与存储服务 `src/core/settings.ts` 统一维护（不读 DOM、时钟或网络，解析器从不抛错，也从不写回或删除键），底层键都带 `playground:v1:` 命名空间：

- `playground:v1:settings.volume`：音量 0–100 的十进制整数（规范字符串 `"0"`–`"100"`），默认 `100`；缺失、空串、前导零、空白、正负号、小数、指数、越界或非整数等非法值回退 `100`，只读回退、不写回。
- `playground:v1:settings.motion`：`system` 或 `reduce`，默认 `system`（跟随系统）；缺失或其它非法值回退 `system`。
- `playground:v1:settings.textScale`：`normal`、`large` 或 `xlarge`，默认 `normal`（标准），三档分别对应根字号 16 / 20 / 24 px；缺失、空串或其它非法值回退 `normal`，只读回退、不写回，且不删除键。
- `playground:v1:settings.sound`：`on` 或 `off`，默认 `on`；缺失或其它非法值回退 `on`。

`GameServices.reduceMotion` 是每次进入游戏挂载时按当前 `settings.motion` 与 `matchMedia('(prefers-reduced-motion: reduce)')` 重新计算的生效减弱动画值：`settings.motion === 'reduce'`，或 `settings.motion === 'system'` 且媒体查询命中时为 `true`，否则为 `false`；不是构造时缓存值。`GameServices.audio` 的发声增益按当前有效音量缩放到 `gain × volume / 100`（见第 9 节「音效」），`volume` 为 `0` 时 0 静音。

## 5. 生命周期与路由

```text
hashchange / 首次加载
  → 解析 #/、#/games/<id> 或其它公开路由
  → abort 上一个路由的 AbortController，销毁 GameHandle
  → 显示路由加载态
  → 动态 import 游戏视图（引擎随之加载）
  → mount(root, services, signal, start?)
  → 用户游玩
  → 路由变化 / beforeunload → abort signal → handle.destroy()
```

- 规范路由是 `#/games/<id>`（t1 选型文档第 140 行约定），`#/` 是大厅，查询串不参与路径匹配但原样留给游戏读取。
- 未注册的游戏和未知路由会显示可恢复的错误页，而不是白屏。
- `App` 同时用 `AbortController` 和递增的 `renderToken` 处理快速切换：signal 在路由变化时立即 abort，晚到的异步 `mount()` 必须丢弃并自行销毁，不会覆盖新页面。
- 游戏不要自行修改 URL；返回大厅使用 `<a href="#/">`。

外壳解析的公开路由（查询串不参与路径匹配；`#/online/minesweeper` 的 `?room=` 由外壳解码为 `roomId`，其余路由的查询串原样留给页面读取）：

- `#/`：大厅，结构与数据来源见 5.1。
- `#/about`：关于页；#1141 新增的公开路由。
- `#/games/<id>`：游戏视图；`<id>` 必须命中 registry 中已注册的游戏。
- `#/daily`：每日一局。
- `#/records`：本机战绩册。
- `#/achievements`：成就墙。
- `#/ghosts`：本机幽灵墙。
- `#/report/<game>/<code>`：只读战报深链。
- `#/online/minesweeper`：联机扫雷房间入口；可带 `?room=<id>`。
- `#/settings`：设置页；顶栏「设置」入口进入，也接受 `#settings`、尾部斜杠或查询串，入口与契约见 5.2。

### 5.1 大厅结构

`#/` 的大厅由 `src/app/hub.ts` 的 `renderHub()` 一次渲染。`src/app/app.ts` 只在进入 home 路由时读一次本机状态，再把只读值交给渲染器：`games` registry、`PlayHistory`、`DailyRecords.find(today)`、`ReportHistory.list().length`、成就进度和 `GhostLedger.latest()`。`renderHub()` 本身不写存储（读取器保留各自文档化的损坏负载自愈删除），也不额外读时钟。渲染顺序与数据来源如下：

1. **街机厅开场 hero**（`.hero`）：眉题、标题「街机厅开场，今天这一局。」与开场文案；动作区保留唯一主 CTA「开始《镇煞》」（`.button--primary`、`#/games/zhen-sha`），另有「联机扫雷」（`#/online/minesweeper`）与「进入空白画布」（`#/games/blank`）两枚次级 ghost 链接，末尾是 GitHub 源码链接。320×640 首屏（`scrollY = 0`）保证 hero 文案与这枚主 CTA 完整可见；首屏不展示框架能力说明，框架介绍只留在 `#/about`。
2. **次入口行**（`.hero-secondary-entries`）：四枚入口按今日一局 `#/daily`、战绩册 `#/records`、成就墙 `#/achievements`、幽灵墙 `#/ghosts` 的顺序渲染，`data-testid` 分别是 `enter-daily` / `enter-records` / `enter-achievements` / `enter-ghosts`。今日一局显示当天轮到的游戏与 `未打 / 已打`（来自 `DailyRecords` 与 `share/daily.ts` 的轮换），战绩册显示 `ReportHistory` 的条数，成就墙显示 `X/18`（来自成就进度与 `ACHIEVEMENT_TOTAL`）；幽灵墙只是通往懒加载页面的普通链接，空账本也渲染。该行排在 hero 视觉列的 featured 卡之前，320×640 首屏可见，窄屏换行而不横向滚动。
3. **镇煞 featured 卡**（`.game-card--feature`，`#/games/zhen-sha`）：registry 中的镇煞从网格提升到 hero 视觉列，仍是同一张可交互 `game-card`，带玩法、成就进度与最近游玩；网格里不再重复。
4. **本机幽灵**（`data-testid="hub-ghost"`，hero 与游戏网格之间）：只有 `GhostLedger.latest()` 非空且该局能被 `ghostReplayHref` 编码时才渲染，显示最近一条的结果与用时，并给出 `?ghost=` 的「再打一局」；账本为空或无法编码时整块不渲染，不留死链。它是条件渲染的区块，与次入口行里始终存在的「幽灵墙」入口不是同一件事。
5. **游戏网格**（`#games`）：按 registry 顺序渲染镇煞之外的六张卡：贪食蛇、俄罗斯方块、2048、打砖块、扫雷与空白画布，每张卡都链到自己的 `#/games/<id>`，并显示玩法 / 操作与最近游玩；有徽章的游戏还显示成就进度。
6. **`#/about` 入口**：网格下方只有一条「这个街机厅是怎么造的」ghost 链接（`data-testid="enter-about"`）指向 `#/about`；关于页本身由外壳懒加载，entry chunk 不包含它。

覆盖证据：`#/about` 闭环见 `tests/e2e/about-cases.ts`（桌面 `tests/e2e/about.spec.ts`、Pixel 7 `tests/e2e/about.mobile.spec.ts` 与 WebKit `tests/e2e/about.mobile.webkit.spec.ts` 只接线）；次入口的今日进度见 `tests/e2e/hub-today-cases.ts`（三个 `hub-today.*.spec.ts` 只接线）；幽灵墙入口与「本机幽灵」的空 / 非空账本见 `tests/e2e/ghosts-cases.ts` 的 `defineHubGhostEntryCases()`（三个 `ghosts.*.spec.ts` 只接线）；hero 主 CTA、featured 卡、六张网格卡与 320×640 首屏见 `tests/e2e/framework.spec.ts` 与 `tests/e2e/framework-mobile-cases.ts`（WebKit 入口 `tests/e2e/framework.mobile.webkit.spec.ts`）。单测覆盖见 `tests/unit/hub.test.ts`、`tests/unit/hub-daily-entry.test.ts`、`hub-records-entry.test.ts`、`hub-achievements-entry.test.ts`、`hub-ghosts-entry.test.ts`、`hub-ghost-entry.test.ts` 与 `hub-online-entry.test.ts`。

### 5.2 设置页（`#/settings`）

- **入口与路由**：顶栏 `.site-nav` 的 `data-testid="enter-settings"`「设置」链接经 `settingsHref()` 指向 `#/settings`；`parseRoute` 把 `#/settings`（以及 `#settings`、尾部斜杠与查询串）识别为 `settings` 路由，`#/setting`、`#/settings/extra` 等相似路径仍显示可恢复的未知路由错误页。设置页由外壳懒加载 `src/app/settings-page.ts`（配套 `settings-page.css`），不进入首屏入口块。
- **默认值与即时生效**：四项设置默认值依次为音量 `100`（`playground:v1:settings.volume`，0–100）、动画 `system`「跟随系统」（`settings.motion`，`system` / `reduce`）、音效 `on`（`settings.sound`，`on` / `off`）与正文大小 `normal`「标准」（`settings.textScale`，`normal` / `large` / `xlarge`，对应根字号 16 / 20 / 24 px）；缺失或非法值按第 4 节设置契约回退默认且不写回脏值。设置页当前提供音量、动画与音效控件，只经共享 `SettingsService` 与 `AudioService` 读写：音量滑杆（`settings-volume`）在 `input` / `change` 时调用 `SettingsService.setVolume` 与 `AudioService.setVolume`，下一次发声即按 `gain × volume / 100` 生效，`0` 静音；音效开关（`settings-sound`）写入 `settings.sound` 并同步 `AudioService`；动画单选（`settings-motion-system` / `settings-motion-reduce`）调用 `SettingsService.setMotion`，App 订阅后立即刷新 `html[data-motion]` 与 7 处 `html[data-motion="reduce"]` CSS 覆盖；四项改动当场生效并在刷新后保持。设置页当前尚未提供正文大小控件，档位由共享设置契约、`html[data-text-scale]` 与 16 / 20 / 24 px 根字号生效。
- **顶栏与设置页双向同步**：顶栏 `sound-toggle` 与设置页 `settings-sound` 共用同一个 `SettingsService`：点顶栏切换会调用 `SettingsService.setSound`，订阅同时更新顶栏 `aria-pressed` / `aria-label` / `title`、`AudioService` 启用状态与设置页开关；在设置页切换也会经同一订阅回写顶栏按钮，两个入口不会出现不一致状态。
- **存档导入后即时同步**：存档导入确认成功后，App 调用 `SettingsService.refresh()` 只读重读当前有效设置并通知订阅者，立即更新 `html[data-motion]`、`html[data-text-scale]`、顶栏 `sound-toggle` 与 `AudioService.syncEnabled`，音量在下一次发声按新值生效；刷新路径不写回省略或非法的 `settings.sound` / `settings.motion` / `settings.volume` / `settings.textScale`，导入后的 `playground:v1:` 键与文件保持一致。
- **本机数据清空**：设置页提供「本机数据」卡，`data-testid="settings-reset"`「清空本机数据」按钮可一键清空本机数据，用 `aria-expanded` 标记 `data-testid="settings-reset-confirm"` 二次确认区，说明会删除本机最高分、战绩册、每日打卡、成就、幽灵、未完成续玩与设置且不碰其他应用数据；确认按钮 `settings-reset-confirm-yes`「确认清空」经可选的 `SettingsPageOptions.clearLocalData` 回调（未注入时走 `src/share/local-data-reset.ts` 的共享 `resetLocalData` 契约，禁止自行枚举 / 删除 `localStorage` 或复制前缀规则）调用一次并立即禁用，成功由 `role="status"` 的 `settings-reset-status` 播报已清空条数并立即恢复默认值（音效 on / 音量 100 / 动画 system / 正文大小 标准）且同步外壳（`html[data-motion]`、`html[data-text-scale]`、顶栏 `sound-toggle` 与 `AudioService`），失败由 `role="alert"` 的 `settings-reset-alert` 播报失败；取消按钮 `settings-reset-cancel`「取消」或 Escape 只收起确认区并把焦点归还 `settings-reset`，取消 / Escape 不删任何键；确认前不调用清空或删除任何键，全程不刷新页面、不导航、不发网络请求，不新增存储键或网络请求。清空只删本机 `localStorage` 的 `playground:v1:` 前缀且不清 Service Worker 缓存，不触碰其他应用数据。外壳接线已由 #2136 合入：`SettingsPageOptions.clearLocalData` 经 `src/app/app.ts` 调用共享 `resetLocalData`，成功后只读 `SettingsService.refresh()` 同步默认值与外壳（不写回默认键，也不刷新、不导航）；触发 / 确认 / 取消按钮命中区均 ≥44×44 CSS px，320×640 无横向滚动，确认区不遮挡现有控件且焦点顺序自然；dispose 后移除 `keydown` 监听、退订 `SettingsService` 并忽略后续事件。
- **无网络 / 无账号**：设置页与顶栏入口全程零 `fetch` / XHR / WebSocket，不需要账号，只读写本机 `localStorage` 的 `playground:v1:settings.*` 键，清空本机数据另经共享 `local-data-reset` 契约处理 `playground:v1:` 命名空间；不新增其它存储键或网络依赖，主题 / 键位自定义仍不做。
- **覆盖**：`tests/unit/settings-page.test.ts`、`tests/unit/local-data-reset.test.ts`、`src/share/settings.test.ts`、`src/core/settings.test.ts`、`src/core/audio.test.ts` 与 `src/app/app.test.ts` 覆盖控件、共享契约、确认前零调用、取消 / Escape 焦点回归、确认一次且立即禁用、成功 / 失败播报、订阅清理、dispose 后忽略事件、契约、清空后默认值 / 外壳即时同步与导入刷新；三端 e2e 见第 12 节；`tests/unit/settings-docs.test.ts` 守卫本小节、第 4 / 9 节与 `README.md` 的设置文档事实。

## 6. 主循环、场景与资源

2D 游戏的渲染契约现在是引擎无关的 Canvas 2D 运行时 `src/engine/canvas2d.ts`：`createCanvas2D(config)` 返回一个 `Canvas2DRuntime`，一块 canvas 自己管容器尺寸与 DPR、每帧循环、键盘 / 指针输入、文本与基本图形（圆角矩形、椭圆、数值调色板）、图片、首帧 ready、页面隐藏时的暂停 / 恢复，以及可重复的销毁。它按需加载，只能由游戏视图在 `mount()` 内动态 import；所有 2D 游戏都已改用它。

- **挂载与可访问性**：canvas 追加到 `config.parent`，带 `data-testid="game-canvas"`（`CANVAS_TEST_ID`）、`role="img"` 与 `aria-label`；未传 `ariaLabel` 时用 `DEFAULT_ARIA_LABEL`（「游戏画布」）。父容器负责确定高度。
- **尺寸与 DPR**：canvas 的 CSS 尺寸取父容器实测值（容器为 0 时依次回退 `width` / `height` 与 640×480），backing store 按 `devicePixelRatio` 放大（可用 `devicePixelRatio` 覆盖，非有限值按 1）；绘制函数始终使用 CSS 像素坐标，运行时用 `setTransform` 把 DPR 应用到上下文。
- **容器重算**：`ResizeObserver` 观察父容器，`orientationchange` 也触发同一次重算；即使窗口尺寸没变、只有容器变化（侧栏 / 分栏）也会重算，并在初始与每次变化后调用 `onResize(size)`。
- **主循环**：每帧调用 `onUpdate(time, delta)`。`time` 是累加后的单调时钟（暂停、切页不会跳变），`delta` 先取帧间隔再钳制到 `[0, DEFAULT_MAX_DELTA]`，默认上限 100 ms，可用 `maxDelta` 覆盖；`runtime.time.now` 与 `isRunning` 暴露同一状态。
- **输入**：`onKeyDown` / `onKeyUp` 收到键盘事件；`onPointerDown` / `onPointerMove` / `onPointerUp` / `onPointerLeave` 收到画布内坐标（按 `getBoundingClientRect()` 换算成 CSS 像素，与 DPR 无关）；指针按下时捕获、抬起 / 取消时释放，拖出画布仍能收到后续事件。
- **绘制**：`drawText`、`drawRect`、`drawRoundedRect`、`drawEllipse`、`drawCircle`、`drawLine`、`drawImage` 与 `clear` 都使用逻辑坐标；`drawRoundedRect(rect, radius, style)` 的圆角半径钳制在 `0..min(width, height) / 2`（即不超过宽高一半；负半径按 0，宽或高为 0 时（零尺寸不绘制）），负宽高沿用 `drawRect` 的相反方向绘制；`drawEllipse({ x, y, radiusX, radiusY }, style)` 的半径钳到非负（非有限或零半径不绘制），fill / stroke 语义与 `drawRect` 一致（都支持 `fill` / `stroke` / `lineWidth`，缺省时白色填充，只给 `stroke` 时不默认白填充）；`cssColor(0xRRGGBB, alpha = 1)` 取数值调色板的低 24 位（小数向下取整）转成 CSS 颜色串并保留 `alpha`（钳到 `[0, 1]`；不透明输出 `#rrggbb`，半透明输出 `rgba(r, g, b, a)`；非有限 `rgb` 按黑色、非有限 `alpha` 按不透明降级）；`clear()` 不带颜色时清成透明，带颜色时计作一帧绘制。
- **图片降级**：`loadImage(src)` 加载失败也 resolve 成 `ok: false`，不抛错（宽高为 0、`element` 为 null）；对失败图片调用 `drawImage` 是 no-op，调用方保留已经画好的程序化占位物。
- **首帧 ready**：构造后立即开始循环，`ready` Promise 与 `onReady` 只在第一帧真的发出绘制调用后 settle（`isReady` 可查）；销毁早于首帧时 `ready` 保持 pending，不会误报就绪。
- **暂停与恢复**：`document.visibilityState` 变为 `hidden` 时停掉 RAF，恢复可见时续跑；游戏也可以 `pause()` / `resume()` 主动暂停，隐藏页不会因为 `resume()` 起跑，`isRunning` 反映当前是否已安排帧。
- **销毁**：`destroy()` 移除 canvas、`ResizeObserver`、键盘 / `orientationchange` / `visibilitychange` 全局监听与全部指针监听，并取消已安排的 RAF；重复调用是安全 no-op。路由离开时在 `GameHandle.destroy()` 里调用它。

创建方式：

```ts
import { createCanvas2D } from '../../engine/canvas2d';

const runtime = createCanvas2D({
  parent: canvasHost,
  ariaLabel: '我的游戏画布',
  onUpdate: (time, delta) => {
    // time 单调递增，delta ≤ DEFAULT_MAX_DELTA
  },
});

// 路由离开时：
runtime.destroy();
```

### 资源加载

资源放在 `public/games/<id>/`，Vite 会原样静态托管；用运行时的 `loadImage` 加载：

```ts
const hero = await runtime.loadImage(
  `${import.meta.env.BASE_URL}games/my-game/hero.svg`,
);
if (hero.ok) {
  runtime.drawImage(hero, 0, 0);
} else {
  // 保留程序化占位物：失败图片的 drawImage 是 no-op
}
```

- `import.meta.env.BASE_URL` 保证部署在子路径时也能找到资源。
- 加载失败时 `hero.ok` 为 false，调用方继续画程序绘制的占位物；空白示例在迁移到本运行时后沿用同一条降级路径。
- 运行时自身是按需 chunk；不要在大厅或 `core/` 里静态导入它。

## 7. 输入

引擎无关的输入工具在 `src/core/input.ts`：

```ts
import { DirectionState, directionFromCode, isEditableTarget } from '../../core/input';

const directions = new DirectionState();

function onKeyDown(event: KeyboardEvent): void {
  const direction = directionFromCode(event.code); // 方向键 + WASD
  if (!direction || isEditableTarget(event.target)) return;
  event.preventDefault();
  directions.press(direction);
}

// update 中：
const vector = directions.vector(); // 对角线已归一化
```

- `DirectionState` 用集合记录按住的键，相反方向互相抵消，不会出现「最后按下的键赢」的抖动。
- `isEditableTarget` 沿祖先链匹配（`closest()`），在输入框 / 文本域 / 下拉框、`role="textbox"`（大小写不敏感的空白分词匹配）以及 `contenteditable=""`、`contenteditable="true"`、`contenteditable="plaintext-only"`（后两者大小写不敏感）目标及其后代上让出按键，与 `src/share/keyboard-controls.ts` 的 `INTERACTIVE_FOCUS_SELECTOR` 可编辑判定一致；独立的 `contenteditable="false"`（不在可编辑祖先内时）、按钮和链接仍返回 `false`，允许方向键控制游戏（本仓库有端到端回归用例）。
- 鼠标与触屏使用指针事件；Canvas 2D 运行时把 `pointerdown` / `pointermove` 转发成 `onPointerDown` / `onPointerMove` 画布内坐标，场景直接使用 `point.x/y`。
- 触屏和鼠标走同一套 pointer 事件，不需要单独写 touch 分支。
- 键盘必须在 `keyup` 时释放方向；窗口 `blur` 时清空，防止切窗口后角色持续移动。
- 浏览器快捷键（Ctrl / Cmd / Alt 组合）不能劫持成游戏输入；空白示例在 `keydown` 中直接忽略带修饰键的事件，并有用例回归。

## 8. 渲染适配

- 画布父容器必须有确定高度；空白示例用 CSS `height: clamp(...)`，canvas 绝对定位铺满。
- Canvas 2D 运行时按容器实测尺寸与 DPR 维护 backing store，绘制使用 CSS 像素坐标，指针坐标可直接使用。
- 容器尺寸变化由 `ResizeObserver` 触发重测并调用 `onResize(size)`；窗口旋转也会触发。
- 场景在 `onResize(size)` 里重绘背景网格，并把玩家位置钳制回新边界。
- 游戏元素离边缘保留安全边距（`clampPoint`），避免在窄屏被裁掉。
- 文本 HUD 优先用 DOM（可选中、可读屏、易响应式），世界与角色用引擎画布。

## 9. 共享服务

### 存档（`core/storage.ts`）

- Key 形如 `playground:v1:<game>.<field>`。
- 隐私模式、配额异常、读取到脏数据都返回 fallback，不阻塞游戏。
- 数字读取校验 `Number.isFinite`；布尔读取只认 `true/on/1` 与 `off`。

### 存档导出与导入（`src/share/save-file.ts` 与 `src/app/save-export.ts` / `src/app/save-import.ts`）

存档文件只覆盖本应用的 `playground:v1:` 命名空间：`src/share/save-file.ts` 定义 `SAVE_FILE_FORMAT = 'playground-arcade-save'`、`SAVE_FILE_VERSION = 1`、`SAVE_FILE_APP = 'playground-arcade'`、`SAVE_FILE_MAX_BYTES = 524288` 与 `SAVE_FILE_MAX_KEYS = 200`。一份文件是 UTF-8 JSON `{ format, version, app, exportedAt, keys }`，`keys` 的键必须以 `playground:v1:` 开头、值必须是字符串，并按字典序序列化；`exportedAt` 由调用方注入，模块本身不读时钟、DOM、全局 `localStorage` 或网络。

- **整份还原，不合并**：`applySaveFile(storage, text, { mode: 'replace' })` 先完整解析与校验，校验通过后才删除当前 `playground:v1:` 键并写入文件里的键；其它命名空间的键不读也不删。损坏 JSON、格式 / 版本 / 应用不匹配、越界键、原型键、值类型错误、超过 200 个键或 512 KiB 都返回具体 `SaveFileErrorCode`，且不改动任何已有键；写入中途失败会尽力回滚旧键。
- **导出**：`src/app/save-export.ts` 的 `exportCurrentSave` 只读取存储，经共享 `downloadBlob` 下载 `playground-arcade-save-YYYYMMDD-HHMMSS.json`（`application/json`）；`probeSaveStorage` 只读探测，用于在存储不可用时禁用按钮。
- **导入**：`src/app/save-import.ts` 的 `importSaveFile` 先按 `File.size` 拒绝超过 512 KiB 的文件（不调用 `text()`），再用同一份 `parseSaveFile` 校验，随后显示 `role="alertdialog"` 确认层（「取消」默认聚焦，Esc / `AbortSignal` 可取消）；只有确认后才调用 `applySaveFile`，取消或拒绝都不写存储。
- **导入后的即时同步**：确认导入成功后，App 通过记录页现有的 `importSave` 接缝观察到 `ok: true` 并调用 `SettingsService.refresh()`；该入口只读重读当前有效设置并通知订阅者，App 立即更新根 `data-motion` 与 `data-text-scale`、页头 `sound-toggle` 的 `aria-pressed` / `aria-label` / `title` 以及 `AudioService` 的启用状态；音量每次发声都从存储读取，因此同样立即生效。刷新同步音效走 `AudioService.syncEnabled`：它只更新内存启用状态、不写存储，所以导入省略 `settings.sound` 或含非法值（如 `maybe`）时，即使刷新前后存储读取瞬时失败，也不会把规范化值写回；只有用户主动切换顶栏音效或设置页修改时，才由 `SettingsService.setSound` / `AudioService.setEnabled` 持久化规范化 `on` / `off`。因此成功导入后 `playground:v1:` 键集合与文件内容保持一致，`settings.motion` / `settings.textScale` 不被写回；取消、损坏文件、被拒绝的文件或写入失败都不触发刷新。导入器按需懒加载，不进入外壳入口块。
- **确认层可访问性**：打开期间 `#app` 为 `inert`，Tab / Shift+Tab 只在「取消」与「确认导入」之间循环，背景控件既不能获得焦点也不会留在无障碍树里（焦点被移到对话框外也会被拉回）；Esc、取消或路由变化（浏览器后退、`hashchange`、页面内「返回大厅」）都会关闭并取消确认层，移除 `document` 上的 keydown 监听、恢复背景原有的 `inert`，`playground:v1:` 键逐字节不变。取消后焦点回到「导入存档」，确认成功后重绘完成时焦点落在新的「导入存档」按钮，并由 `role="status"`（`aria-live="polite"` 语义）播报「已导入 N 个键」；确认层打开期间再次选择文件、以及成功后再导入，都只有一层 `role="alertdialog"`。
- **不联网**：三个模块都不发起 `fetch` / XHR / WebSocket；`#/records` 页面只把浏览器下载与文件选择接到这些模块，三套 e2e 用网络探针断言全程零请求。
- **覆盖**：`tests/unit/save-file.test.ts`、`save-export.test.ts`、`save-import.test.ts`、`records-page.test.ts` 与 `src/app/app.test.ts` 覆盖契约、页面及外壳导入后的即时同步（含 12 个分档最高分键的导出 / 导入往返、旧档普通档回退与非法 / 负值回退，以及刷新前存储读取瞬时失败时省略 / 非法 `settings.sound` 仍逐字节保留）；`src/core/audio.test.ts` 覆盖 `syncEnabled` 只改内存不写存储与 `setEnabled` / `toggle` 持久化规范化 `on` / `off`；`tests/e2e/save-transfer.spec.ts`、`tests/e2e/save-transfer.mobile.spec.ts` 与 `tests/e2e/save-transfer.mobile.webkit.spec.ts` 三套入口共用 `tests/e2e/save-transfer-cases.ts`，覆盖 12 个 `playground:v1:<gameId>.best.<difficulty>` 键导出（并先在真实设置页修改 `playground:v1:settings.volume` / `settings.motion` / `settings.sound` 后一并导出），全新上下文导入后键值逐字节一致、12 个最高分值逐项还原且 `#/settings` 控件恢复三项设置，仅含旧 `snake.highscore` / `2048.best` 的旧存档只让普通档回退其余档为 0、非法 / 负值显示 0 且全程零 fetch / XHR / WebSocket；导入确认层由桌面 `tests/e2e/save-import-a11y.spec.ts` 与 Chromium 手机 `tests/e2e/save-import-a11y.mobile.spec.ts` 共用 `tests/e2e/save-import-a11y-helpers.ts` 覆盖焦点陷阱、背景 `inert`、路由取消、焦点回归、读屏播报与单层 `alertdialog`。

### 音效（`core/audio.ts`）

- 短音由 WebAudio 合成，不下载音频资源。
- `SoundEvent` 与唯一合成音表 `SOUND_TONES` 由 `src/core/audio.ts` 导出，覆盖通用动作与六款游戏关键动作的语义事件；每个事件在表中都有固定且两两不同的频率序列、时长、波形与基础增益。测试与文档守卫直接读取这份导出，不另抄参数表。
- 浏览器自动播放策略：第一次真实输入时 `unlock()`。
- 四个用户设置键的完整名称是 `playground:v1:settings.sound`（默认 `on`，只接受 `on` / `off`，缺失或其它非法值回退 `on`）、`playground:v1:settings.volume`（默认 `100`，0–100 整数，缺失或非法值回退 `100`）、`playground:v1:settings.motion`（默认 `system`，只接受 `system` / `reduce`，缺失或其它非法值回退 `system`）与 `playground:v1:settings.textScale`（默认 `normal`，只接受 `normal` / `large` / `xlarge`，缺失或其它非法值回退 `normal`）；解析器只读、不写回脏值，写入经 `SettingsService` 规范化为 `on` / `off`、0–100 整数或 `normal` / `large` / `xlarge`。
- 音量每次 `play()` 都从存储读取当前有效值，实际增益按 `gain × volume / 100` 缩放（`gain` 为 tone 的基准增益），`volume = 50` 时增益减半，`volume = 0` 时 0 静音：直接静音且不创建振荡器；`setVolume(value)` 规范化并写入 `settings.volume`，下一次发声立即生效。
- 全局开关存在 `settings.sound`，页头按钮与所有游戏共享。`setEnabled(enabled)` 与 `toggle()` 是用户主动切换入口：更新内存启用状态并把规范化 `on` / `off` 写入 `settings.sound`；`syncEnabled(enabled)` 只更新内存启用状态、不写存储，供设置刷新（如存档导入后的即时同步）使用，避免把省略或非法原值写回为规范化值。
- 没有 `AudioContext` 的环境静默降级。

### 动画偏好与根属性（`settings.motion` / `src/app/app.ts`）

- 生效动画值的唯一口径是 `resolveReduceMotion({ motion: settings.motion, systemPrefersReducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches })`：`settings.motion === 'reduce'`，或 `settings.motion === 'system'` 且系统媒体查询命中时为减弱；缺省与非法存储值按 `system` 回退，默认行为与改造前一致。
- 根容器选定为 `<html>`（`document.documentElement`），根属性 `html[data-motion]` 在生效值为减弱时写 `"reduce"`（`html[data-motion="reduce"]`）、非减弱时写 `"system"`（`html[data-motion="system"]`）；该属性与 `html[data-text-scale]` 是外壳仅有的两个根属性，不新增其它属性或存储键。
- `src/app/app.ts` 持有共享 `SettingsService`（`App.settings`），在构造时写入根属性，并通过该实例的订阅与系统媒体查询变化即时更新；设置页修改动画偏好时应复用这个共享实例（调用 `setMotion`），直接另建 `SettingsService` 或只写 `settings.motion` 存储键不会触发 App 的即时订阅。系统偏好变化通过 `MediaQueryList.addEventListener('change')` 订阅（当前目标浏览器 es2022 / 现代 WebKit 均支持）；只有旧式 `addListener` 的宿主不订阅系统偏好变化，设置变化仍会即时更新。
- 设置页与 `#/settings` 的路由契约（默认值、即时生效、顶栏 `sound-toggle` 与 `settings-sound` 双向同步、存档导入后即时同步）见 5.2；设置页调用共享 `SettingsService.setMotion('system' | 'reduce')` 经 App 订阅即时刷新根属性，选择「始终减弱」时即使系统未开启减弱也命中 `html[data-motion="reduce"]` 的 7 处 CSS 覆盖。
- `GameServices.reduceMotion` 在每次进入游戏挂载时从当前设置与 `matchMedia` 重新计算，不再使用构造时的缓存值；六款游戏规则、计分、存储形状与线格式不变。
- **覆盖**：`tests/e2e/settings-cases.ts` 的 `defineSettingsCases()` 由桌面 `tests/e2e/settings.spec.ts`、Pixel 7 `tests/e2e/settings.mobile.spec.ts` 与 WebKit `tests/e2e/settings.mobile.webkit.spec.ts` 三端只接线，覆盖顶栏 `enter-settings` 进入 `#/settings` 的默认值、`settings-home` 返回大厅、三项设置写入与刷新保持、顶栏 `sound-toggle` 与 `settings-sound` 双向同步、motion=system/reduce × 媒体 no-preference/reduce 下的根元素 `data-motion` 与代表性过渡、可观测 `AudioContext` 桩下音量 50 相对 100 的 gain 减半与音量 0 不产生振荡器、320×640 无横向滚动、≥44px 触控目标、全程零 fetch / XHR / WebSocket 且无 console error。
- CSS 侧保留系统 `@media (prefers-reduced-motion: reduce)` 作为基线，并在全部 7 个现有媒体块后追加等价的 `html[data-motion="reduce"]` 覆盖（`src/styles/app.css`、`src/app/about-page.css`、`src/app/achievements-page.css`、`src/app/ghosts-page.css`、`src/games/minesweeper/minesweeper.css`、`src/games/minesweeper/online/client/board.css`、`src/games/zhen-sha/zhen-sha.css`）：原媒体查询不删除，根属性镜像等价的选择器与声明（`src/styles/app.css` 的 `*` / `*::before` / `*::after` 展开为根与后代选择器），因此系统未开启减弱时选「始终减弱」也命中同一套动画 / 过渡关闭规则，非减弱状态的选择器覆盖与视觉不变；守卫为 `tests/unit/motion-css.test.ts`（独立钉住每个媒体块原有的选择器与声明）与 `src/games/zhen-sha/motion.test.ts`。

### 正文大小与根属性（`settings.textScale` / `src/app/app.ts`）

- 生效正文大小由 `parseTextScaleSetting(settings.textScale)` 归一化：合法值仅 `normal` / `large` / `xlarge`，默认 `normal`；缺失、空串或非法值回退 `normal`，只读回退、不写回、不删键。
- `TEXT_SCALE_ROOT_FONT_PX` 把三档集中映射为 `16` / `20` / `24` CSS px；`src/styles/app.css` 的 `html[data-text-scale="normal" | "large" | "xlarge"]` 规则据此设置根字号，`normal` 与当前 16px 行为逐项一致，不改变其它 token 或布局。
- 根容器为 `<html>`（`document.documentElement`），`src/app/app.ts` 在启动、设置变化、`refresh()` 与清空本机数据后把生效档位写到 `html[data-text-scale]`（默认也写 `normal`）；`settings.textScale` 未变化时不写存储，也不新增存储键或网络请求。
- 设置页当前尚未提供正文大小控件，页面 / 游戏排版适配由后续单负责；本小节契约与第 4 / 5.2 节的默认值和回退规则一致。
- **覆盖**：`src/share/settings.test.ts`、`src/core/settings.test.ts`、`src/app/app.test.ts` 与 `tests/unit/settings-page.test.ts` 覆盖三档解析、非法 / 缺失值只读回退 `normal` 且不写回不删键、`setTextScale` 规范化、`refresh()` 只读、根元素 `data-text-scale` 在启动 / 切换 / 刷新 / 清空后为 `normal` / `large` / `xlarge`，以及 16 / 20 / 24 px 根字号映射；文档事实由 `tests/unit/settings-docs.test.ts` 守卫。

### 战报卡与深链（`src/share/` 与 `src/app/report-page.ts`）

战报卡是「一局结束后的只读快照」，六款完整游戏共用同一份契约，`blank` 示例不参与。所有时间文本由调用方传入，共享模块不读时钟、storage 或网络，因此同一输入总能得到同一张卡。

**卡契约**：`src/share/report-card.ts` 定义 `ReportCard` 类型，字段为 `gameId`、`gameTitle`、`result`、`primaryNumber`、`secondaryNumbers`、`timeLabel` 与 `accent`；`result` 只接受 `REPORT_CARD_RESULTS` 的 `won`、`lost`、`ended`，`primaryNumber` 与 `secondaryNumbers` 必须是非负有限数，`secondaryNumbers` 最多 `REPORT_CARD_MAX_SECONDARY_NUMBERS`（3）项，`accent` 接受 3 / 6 / 8 位十六进制颜色。设计尺寸固定为 `REPORT_CARD_WIDTH` × `REPORT_CARD_HEIGHT` = 1080×1440（3:4），PNG MIME 为 `REPORT_CARD_PNG_MIME` = `image/png`。`validateReportCard` 逐字段返回 `issues`，`normalizeReportCard` 用 `REPORT_CARD_PLACEHOLDER` 兜底，`reportCardPngFilename` 生成 `report-card-<gameId>-<timestamp>.png`。卡 codec 认识的游戏 id 由 `REPORT_CARD_KNOWN_GAME_IDS` 列出（含 `blank`，共 7 个），`isReportCardKnownGameId` 是唯一判定入口；摘要与报告页只发布下面六款。

**渲染**：`src/share/report-card-renderer.ts` 的 `drawReportCard(canvas, card)` 把同一份 1080×1440 设计按 canvas 尺寸缩放绘制，`exportReportCardPng(card)` 输出 PNG；渲染器不加载图片、字体文件或 URL，平台访问只保留在可注入的离屏 canvas 工厂里。

**摘要**：`src/share/report-summary.ts` 的 `REPORT_SUMMARY_GAME_IDS` 恰好六款：`snake`、`tetris`、`2048`、`breakout`、`minesweeper`、`zhen-sha`；`blank` 故意除外，因为它没有可报告的结果。各游戏的纯 `report.ts` 实现 `ReportSummaryAdapter<State>`，`src/games/report-summary.ts` 按 game id 分派；非法输入回退到 `REPORT_SUMMARY_PLACEHOLDER` / `reportSummaryPlaceholder()`。六款摘要的字段来源如下：

| gameId | 标题 | primaryNumber | secondaryNumbers | 结果映射 |
| --- | --- | --- | --- | --- |
| `snake` | 贪食蛇 | 得分 | 蛇长、每步毫秒数 | `won` → won，`gameover` → lost，其余 → ended |
| `tetris` | 俄罗斯方块 | 得分 | 消行数、等级 | `gameover` → lost，其余 → ended |
| `2048` | 2048 | 得分 | 最大方块、空格数 | `gameover` → lost，其余 → ended |
| `breakout` | 打砖块 | 得分 | 关卡、剩余生命 | `levelclear` → won，`gameover` → lost，其余 → ended |
| `minesweeper` | 扫雷 | 用时秒数 | 雷数、格数、剩余雷数 | `won` → won，`lost` → lost，其余 → ended |
| `zhen-sha` | 镇煞 | 完美格挡数 | 用时秒数、首领阶段、刀光数 | `won` → won，`lost` → lost，其余 → ended |

六款游戏各自的标题与强调色来自对应的 `report.ts`（强调色依次为 `#a3e635`、`#c084fc`、`#fbbf24`、`#22d3ee`、`#f472b6`、`#f6c453`）；五款共享保存入口的游戏用 `formatReportTimeLabel` 生成一次时间文本，镇煞沿用结算页自己的用时读法。

**深链编解码**：`src/share/report-link.ts` 导出 `encodeReportLink` / `decodeReportLink` / `reportHref`，用版本化 JSON + 无填充 base64url（UTF-8）承载上述七个摘要字段，不携带棋盘、回放、最高分或存档。`encodeReportLink(card)` 只接受 `REPORT_CARD_KNOWN_GAME_IDS` 里的卡，占位 id `unknown` 不是可分享结果，非法输入抛 `TypeError`；`decodeReportLink(code)` 从不抛异常，返回 `ok: true` 或带稳定错误码的失败结果。单条 code 上限 `REPORT_LINK_MAX_CODE_LENGTH`（2048）字符，标题 / 时间文本上限 `REPORT_LINK_MAX_TEXT_LENGTH`（120）个 UTF-16 单位，当前 `REPORT_LINK_VERSION` 为 1。十个 `ReportLinkErrorCode` 依次是：`not-a-string`、`empty`、`too-long`、`invalid-base64url`、`invalid-utf8`、`invalid-json`、`invalid-payload`、`unsupported-version`、`unknown-game`、`invalid-field`。`reportHref(gameId, code)` 生成唯一规范形式 `#/report/<game>/<code>`。

**只读页面**：`src/app/app.ts` 只在 hash 命中 report 前缀时懒加载 `import('./report-page')`，渲染器与页面代码不进入常驻 shell。`src/app/report-page.ts` 的 `resolveReportPageState` 先经 `src/app/router.ts` 的 `parseReportRoute` 校验路径，再用 `decodeReportLink` 解码；只有 route game 与 code 内的 game 都是六款之一且彼此一致时才返回 ready，`renderReportPage` 才绘制 1080×1440 canvas 并提供「再玩一局 / 返回大厅」；canvas 无法创建 2D 上下文时退回同值的文字摘要，不把渲染失败误报成链接错误。页面只读 URL：不读 storage、不读时钟、不读最高分、不写存档，也不 mount 游戏。

非法或不可用链接统一显示 `REPORT_PAGE_ERROR_TITLE`（`战报链接不可用`）与四类 `ReportPageErrorReason`：

- `invalid-route`：路径不匹配 `#/report/<game>/<code>`（缺段、空段、大写 game id、多余段），文案为「战报链接格式不正确，请确认链接完整。」
- `unreadable-link`：`decodeReportLink` 返回任一错误码（损坏、截断、非 JSON、未知版本、未知游戏等），页面按错误码显示固定中文，例如「战报链接已损坏或包含非法字符。」
- `game-mismatch`：route 的 game 与 code 内的 game 不一致，文案为「战报链接与页面中的游戏不一致。」
- `unsupported-game`：两者一致但 game 不在六款可报告游戏内（目前只有 `blank`），文案为「战报链接中的游戏暂不支持战报。」

**保存入口**：贪食蛇、俄罗斯方块、2048、打砖块、扫雷五款游戏在结算动作组使用共享 `src/games/report-save-action.ts` 的「保存战报」，下载 `report-card-<gameId>-<timestamp>.png`；镇煞故意保留 `src/games/zhen-sha/zhen-sha-view.ts` 自己的「保存战绩符」，不挂共享「保存战报」，这是六款中唯一的例外，避免结算出现两个保存入口。

### 挑战链接

**wire 契约**：`src/share/challenge-link.ts` 用版本化 JSON → 无填充 base64url → UTF-8 承载 `{ version, gameId, seed, config, card }`，字段按固定顺序写出，因此同一挑战只产生一个规范 code。`CHALLENGE_LINK_VERSION` 为 1，单条 code 硬上限 `CHALLENGE_LINK_MAX_CODE_LENGTH`（1024）字符，卡内 `gameTitle` / `timeLabel` 另限 `CHALLENGE_LINK_MAX_TEXT_LENGTH`（64）个 UTF-16 单元。`encodeChallengeLink` 对非法输入抛 `TypeError`；`decodeChallengeLink` 从不抛异常，返回 `ok: true` 或带稳定 `ChallengeLinkErrorCode` 的判别结果（`not-a-string`、`empty`、`too-long`、`invalid-base64url`、`invalid-utf8`、`invalid-json`、`invalid-payload`、`unsupported-version`、`unknown-game`、`unsupported-game`、`game-mismatch`、`invalid-field`）。`challengeHref(gameId, code)` 生成唯一规范形式 `#/games/<id>?challenge=<code>`。

**Start 配置**：`ChallengeStartConfig` 要么是 `difficulty`（`easy` / `normal` / `hard`），要么是扫雷的 `board`，两者互斥。`board` 的行 / 列都必须在 5–30 之间，雷数为正整数且小于格数，`firstClickSafe` 必须是布尔值；开启首击安全时雷数还必须容得下 `min(rows,3) × min(cols,3)` 格安全区。这些约束与扫雷引擎一致，链接接受后不会等到游戏里才失败。

**路由三态**：`src/games/challenge-start.ts` 的 `parseChallengeRoute(hash, gameId)` 返回三种状态：`none`（hash 没有 `challenge` 参数，保持普通开局）、`valid`（code 解码成功且目标游戏一致，携带 seed、config 与朋友的战报卡）、`invalid`（参数存在但不可用）。`invalid.reason` 是 `unsupported-game`、`empty-code`、`malformed-code`、`game-mismatch` 四者之一。`none` 与 `invalid` 都回退普通随机开局，`src/app/app.ts` 只在 `invalid` 时渲染 `challenge-notice` 说明原因；兼容包装 `parseChallengeStart` 只返回 `{ seed, config }` 或 `null`。

**比较方向**：比较方向来自 `src/share/challenge-contract.ts` 的 `CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME`。扫雷是唯一 `lower-is-better` 的游戏（`primaryNumber` 为用时秒数，越小越好），其余五款为 `higher-is-better`。用户视角的格式、长度上限、回退与真人试玩入口见 [README.md](../README.md) 的「挑战链接」小节。

### 幽灵同场

**录制契约**：`src/share/ghost-contract.ts` 定义 `GhostRun` = `{ version, seed, firstTelegraphTicks, inputs, result }`，`GHOST_RUN_VERSION` 为 1，动作只接受 `block` / `charge` / `strike`，`result` 只接受 `won` / `lost` 并携带 `elapsedMs` / `perfects`。录制上限为 `GHOST_MAX_INPUTS`（2048）个输入、`GHOST_MAX_TICK`（72000，约 10 分钟）绝对 tick 与 `GHOST_MAX_ELAPSED_MS`（600000）毫秒；`validateGhostRun` 逐字段重建并返回 `ok: true` 或稳定错误码，完全被接受的 run 才是回放与分享用的那一份，未知字段不会漏进回放。`firstTelegraphTicks` 属于录制局而不是观看局，回放时本地与幽灵共用它，因此首次访问教程拉长到 270 tick 的一局也能被朋友逐 tick 复现。线格式仍接受 1–72000 的任意整数开局，36 tick 自定义谱面照常编解码；镇煞路由另按产品规则只打开标准开局 `GHOST_STANDARD_FIRST_TELEGRAPH_TICKS = [180, 270]`（`isStandardGhostOpening`），不收紧 `validateGhostRun`。

**链接与路由**：`src/share/ghost-link.ts` 用版本化 JSON → UTF-8 字节 → 无填充 base64url 承载同一份 run，字段顺序固定，因此同一局只产生一个规范 code；`GHOST_LINK_VERSION` 为 1，单条 code 硬上限 `GHOST_LINK_MAX_CODE_LENGTH`（32768）字符，按 `GHOST_MAX_INPUTS` 2048 条 `[action,tick]`、`GHOST_MAX_TICK` 72000、`seed=-9007199254740991`、`elapsedMs=600000`、`perfects=2048` 推导最坏合法编码约 27.5K，因此契约内的长录制仍可分享。`tryEncodeGhostLink` 返回可判别结果 `{ ok: true, code }` / `{ ok: false, code: 'invalid-run' | 'too-long', message }`，`encodeGhostLink` 是保留 `TypeError` 的抛错包装，`ghostSettlementUrl` 对编码 / 录制失败返回 `{ ok: true, url, code }` / `{ ok: false, code, message }` 而不抛未分类异常（不可用的 `baseUrl` / `document` 仍按调用方编程错误抛错）；`decodeGhostLink` 从不抛异常并返回 `ok: true` 或带稳定 `GhostLinkErrorCode` 的失败结果，`ghostHref` 生成唯一规范化 hash 形式 `#/games/zhen-sha?ghost=<code>`，`ghostSettlementUrl` 在给定 base URL 上拼出可直接分享的绝对地址。`src/games/ghost-start.ts` 的 `parseGhostRoute(hash, gameId)` 返回三态：`none`（没有 `ghost` 参数）、`valid`（解码成功，携带 run）、`invalid`；`invalid.reason` 为 `unsupported-game`、`empty-code`、`malformed-code`、`non-standard-opening` 之一。幽灵链接只属于 `GHOST_LINK_GAME_ID = 'zhen-sha'`，其它游戏路由在解码前就报 `unsupported-game`。解码成功后路由还会用 `isStandardGhostOpening(run.firstTelegraphTicks)` 校验标准开局 180 / 270：1、240、72000 等能被 `validateGhostRun` 解码的值会得到 `non-standard-opening`，不进入对局；36 tick 自定义谱面只在契约层可编解码，路由同样拒绝。幽灵与本地开局正交：有效幽灵被追加到 daily / challenge 选出的 `GameStart`（或 `GHOST_ROUTE_DEFAULT_START` 的 `seed: 1` + `difficulty: normal` 默认开局）上，不替换本地 seed / config；`?ghost=` 可与 `?daily=` / `?challenge=` 同时出现。`src/app/app.ts` 在 `invalid` 时渲染 `ghost-notice` 说明原因（非标准开局为「这局幽灵的开局节奏不是镇煞标准开局」），但照常挂载其它参数选择的本地开局，因此幽灵失败不会打断主游戏。

**大厅投影**：`src/app/app.ts` 在 `home` 路由只读一次本机账本，把 `GhostLedger.latest()`（`createGhostLedger(storage)` 的实例方法）作为 `renderHub()` 的可选 `lastGhost` 传入（`latest()` 保留账本对损坏 / 超限 payload 的自愈写入）；`src/app/hub.ts` 的 `renderGhostEntry(entry)` 只格式化传进来的 entry，不读 storage、时钟或路由。`entry` 为空，或 `ghostReplayHref(entry.run)` 返回 `null`（录制无效或超出分享上限）时返回空串，整个区块不渲染，因此不会画出死链。大厅的「本机幽灵」区块使用 `hub-ghost`（`data-result="won" | "lost"`）、`hub-ghost-result`（胜利 / 失败）、`hub-ghost-duration`（`用时 n 秒`，另带 `data-elapsed-ms`）与 `hub-ghost-replay`（普通 `<a>`，href 就是 `ghostReplayHref` 生成的规范回放 hash）四个 testid；入口是普通链接，不自动聚焦、没有额外 tabindex，也不会与结算动作组里的挑战 / 保存控件抢焦点。大厅 hero 次入口行另有 `renderGhostsEntry()` 渲染的唯一 `data-testid="enter-ghosts"` 链接，href 由 `ghostsHref()` 生成 `#/ghosts`；空账本也渲染，`#/ghosts` 页面仍懒加载。

**幽灵墙**：`src/app/ghosts-page.ts` 是 `#/ghosts` 的只读投影（除 `ledger.clear()` 的二次确认清空与账本对损坏 / 超预算 payload 的自愈写入外不写账本），数据只来自 `GhostLedger.list()`（存储键 `playground:v1:ghost.history`；`GHOST_LEDGER_LIMIT = 20` 与 `GHOST_LEDGER_MAX_BYTES = 32768` 双重上限，超限淘汰最旧条目但至少保留最新一条，因此单条合法录制本身超预算时 payload 会超过 32768 B；只收 `GHOST_LEDGER_GAME_ID = 'zhen-sha'` 的录制），按 `at` 最新在前展示日期 / 结果 / 用时；每行用 `ghostReplayHref` 生成唯一 `?ghost=` 回放链接，无法编码的条目降级为不可点。空账本渲染 `ghosts-empty` 并说明去镇煞结算留下第一道幽灵。清空是 `ghosts-clear` 展开的页内二次确认，只有确认动作调用 `ledger.clear()`；它只删除 `playground:v1:ghost.history`，随后原地回到空态并通过 `ghosts-status` 的 `aria-live` 播报。页面不读时钟（账本时间除外）、不改路由、不联网；注入的 `AbortSignal` 在离开路由时移除 keydown 监听与状态区。

**会话与回放**：`src/games/zhen-sha/ghost-session.ts` 的 `createGhostSession()` 每次会话只有一种模式：没有 `run` 时 `recording`，用 `GhostRecorder` 按引擎实际生效的绝对 tick 记录每一次 `block` / `charge` / `strike`；有 `run` 时 `replay`，`GhostReplay` 用第二个 `ZhenShaEngine` 加载同一张谱面与录制局的 `firstTelegraphTicks`，本地每消耗一个固定 tick 就推进幽灵同一 tick。`finishLocal` 在结算时把录制冻结成 `GhostRun`，回放则结算并校验状态 / 用时 / 完美数与录制一致；不可复现的幽灵只丢弃对比行；回放模式下同时不创建分享动作，主游戏和结算页继续。`restart` / 路由离开 / `destroy` 都会清理会话、对比行与分享动作，不改变 challenge / daily 的既有路径。

**对比与绘制**：`src/games/zhen-sha/ghost.ts` 的 `ghostRaceDisplay` 把两个快照映射成 `level`、`ghost-ahead`、`ghost-overtaken`、`ghost-finished`、`player-finished` 五种状态；落后时幽灵可见，反超后幽灵不可见，幽灵或本地完赛后保持终局状态。`compareGhostResults` 只按固定契约比较：先完赛者胜，双方都倒下时活得久者胜，差值按一位小数显示为 `faster` / `slower` / `tie` / `ghost-down` / `player-down`，文案是「你比他快 X.X 秒」「慢 X.X 秒」「并列」「他先倒下」「你先倒下」，不会出现 `NaN` 或 `-0`。视图在 HUD 的 `ghost-row` / `ghost-status` 与 canvas `aria-label` 同步同一句不依赖颜色的领先 / 落后文案，`drawGhost` 只在该状态可见时叠加半透明第二金棍与剪影；`reduceMotion` 下保留静态本体。

**分享动作**：`src/games/ghost-link-action.ts` 的 `createGhostLinkAction(run)` 是游戏获得幽灵动作的唯一方式：它返回同一个 `ghost-action` 包裹，按顺序放 `ghost-replay`（`GHOST_REPLAY_LABEL = '再打这个影子'`，aria-label 说明打开本局回放）与 `ghost-button`（「复制幽灵链接」），`ghost-link-input` 与 `role="status"` 状态行也在同一包裹里，因此调用方 append / remove 一次就同时管理两个动作。replay 的 href 同样由 `ghostReplayHref` 生成，与复制链接编码的是同一局（同一个 code）；复制点击优先写 Clipboard，剪贴板缺失或拒绝时展开只读的 `ghost-link-input` 并全选，由 `role="status"` 播报成功或回退原因，两条路径都不抛异常、不读时钟也不访问网络。编码失败时 replay 不带 href、两个动作一起隐藏（`[hidden]` 由 CSS 真正置为 `display: none`，同时移出 tab 顺序与命中测试），`role="status"` 显示按失败码区分的可见文案「本局录制无效，无法生成链接」/「本局录制过长，无法生成链接」，并暴露 `failure: { code, message } | null`；`zhen-sha-view` 通过共享结算动作的 `createExtraActions` 返回该元素，由 `createSettlementActions` 追加；视图用 `isRecoverableGhostSettlementError` 作为共享选项 `isRecoverableExtraActionError`，只把 `RangeError` / `GhostReplayError` 声明为可恢复；共享层只丢弃这些可恢复错误的附加动作，未知异常会向上传播而不被吞掉。录制模式的结算把该动作追加到现有动作组（与挑战按钮、保存战绩符并排）；回放模式只比较，不创建这两个动作。

**结算与清理**：`zhen-sha-view` 只在 `recording` 结算时写一次本机账本（`ghostLedger.append`）并 append `createGhostLinkAction` 返回的包裹；`replay` 模式既不写账本也不创建动作。录制超出上限、`finishLocal` 冻结失败时，视图清掉幽灵状态并由共享结算策略丢弃附加动作，本轮不 append 幽灵动作，结算页继续可用；未知异常会向上传播而不被吞掉。重复的 terminal sync 复用已冻结的 settlement，不会重复 append；视图从 `createSettlementActions` 取得的清理函数（`clearSettlement()`）在重开、路由离开、`destroy` 以及每帧回到 `playing` 时移除挑战、幽灵与成就动作（幽灵动作即整个 `ghost-action` 包裹），`restart` 会重建会话，`destroy` 会调用 `teardownGhost()` 清掉观测状态。

**已知限制**：幽灵同场只属于镇煞；标准开局只接受 180 / 270 tick，非标准开局以 `non-standard-opening` 拒绝并只显示 `ghost-notice`。幽灵链接可以复制分享，但回放只在本机浏览器内有效，不读账号、不上传网络，本机账本也不跨设备同步；回放只比较、不写幽灵账本；单局录制上限为 2048 个输入 / 72000 tick / 600000 ms，编码后的 code 最长 32768 字符，本机账本最多 20 条且整份 payload 通常不超过 32768 B（单条合法录制本身超预算时仍保留最新一条，payload 会超过该值）。Playwright WebKit 是 Linux 上的模拟 WebKit，不等于 iOS Safari（不模拟动态地址栏与安全区），幽灵墙、大厅「本机幽灵」与回放的 iOS 渲染仍需人工验收。

覆盖：单测 `tests/unit/ghost-contract.test.ts` / `tests/unit/ghost-link.test.ts` / `tests/unit/ghost-start.test.ts` / `tests/unit/ghost-link-action.test.ts`（契约、编解码、路由三态、结算双动作与失败降级）、`tests/unit/hub-ghost-entry.test.ts` 与 `src/app/app.test.ts`（大厅投影：空账本省略、最近一条结果 / 用时、不可编码 run 省略）、`src/games/zhen-sha/ghost-session.test.ts`（录制 / 回放 / 不可复现）、`src/games/zhen-sha/ghost.test.ts`（对比与绘制状态）与 `src/games/zhen-sha/zhen-sha-view.test.ts`（视图接线、绝对 tick、绘制、双动作 append 与 `clearSettlement` 清理）覆盖；桌面 e2e 由 `tests/e2e/zhen-sha-ghost.spec.ts` 覆盖录制 → 复制 → 全新上下文回放 → 差值闭环、结算双动作并存 / 回放模式不出现、反超后消失、空 / 非法 / 跨游戏 code 与零网络，`tests/e2e/ghosts-cases.ts` 由桌面 `tests/e2e/ghosts.spec.ts`、Pixel 7 `tests/e2e/ghosts.mobile.spec.ts` 与 WebKit `tests/e2e/ghosts.mobile.webkit.spec.ts` 三处只接线 `defineGhostsCases()` / `defineHubGhostEntryCases()`，覆盖幽灵墙最新在前 / 空态 / 回放、大厅空 / 非空、点击与键盘 Enter、二次确认只删 `playground:v1:ghost.history` 与 320×640（`enter-ghosts` 与其余三个次入口同处 `scrollY = 0` 的首屏内，#1195）；大厅的三条「本机幽灵」用例由 `tests/e2e/ghosts-cases.ts` 的 `defineHubGhostEntryCases()` 定义，桌面 `tests/e2e/ghosts.spec.ts`、Pixel 7 `tests/e2e/ghosts.mobile.spec.ts` 与 WebKit `tests/e2e/ghosts.mobile.webkit.spec.ts` 共同接线，三条用例都在首次导航前调用同一个 `installNetworkProbe(page)`，并在结尾用 `expectZeroNetwork` 断言全程零 fetch / XHR / WebSocket，同时保留原有的 console error 断言；本文档结构由 `tests/unit/ghost-docs.test.ts` 守卫。用户视角的玩法、`?ghost=` 链接与差值文案见 [README.md](../README.md) 的「幽灵同场」小节。

### 战绩册（`src/share/report-history.ts` 与 `src/app/records-page.ts`）

六款完整游戏在一局结束时把共享战报卡追加到版本化本地历史（`src/games/report-record.ts` 负责调用，各视图只在终局时写一次）。历史整体只占一个键：`playground:v1:report.history`（`REPORT_HISTORY_STORAGE_KEY = 'report.history'` 加 `core/storage.ts` 的 `playground:v1:` 前缀），值为 `{ version: 1, entries: [{ at, card }] }`。

- **上限与顺序**：最多保留 `REPORT_HISTORY_LIMIT`（30）条，按 `at` 从新到旧排序；新记录先排在等时间旧记录之前，因此 30 条截断不会先丢掉刚写入的一条。
- **按卡片去重**：`ReportHistory.append` 用 `sameCard` 比较游戏、标题、结果、主 / 附加数字、时间文本与强调色；同一张卡再次出现时直接忽略，即使 `at` 不同，所以重渲染或重复导出不会产生第二条记录。卡片没有回合 id，两张摘要完全相同的不同回合也会合并为一条。
- **清空**：`ReportHistory.clear` 只对 `StorageService.remove(REPORT_HISTORY_STORAGE_KEY)` 生效，不触碰最近游玩、最高分或音效开关；旧版本、损坏 JSON、非法 `at` 或非法卡片在读取时整份回退为空并删除该键，存储被禁用或写满时读写静默降级。
- **与战报深链的关系**：`src/app/records-page.ts` 用 `encodeReportLink` / `reportHref` 为每条记录生成 `#/report/<game>/<code>`；点击记录进入现有的只读战报页，该页不读 storage、不写历史，页面的「再玩一局」按钮回到同一款游戏的 `#/games/<game>`，「返回大厅」回到 `#/`。`#/records` 与大厅「战绩册」入口都由同一个懒加载页面渲染，列表为空时只显示空态与返回大厅。
- **本机最高分**：`#/records` 始终渲染「本机最高分」区（战绩为空与非空都渲染），按四款游戏（贪食蛇、俄罗斯方块、2048、打砖块）× 三档（简单、普通、困难）展示 12 个非负整数；每项带稳定 `records-best-<gameId>-<difficulty>` testid 与中文游戏名 / 档位标签。页面只通过 `src/share/best-scores.ts` 的只读接口（`readBestScores`）读取：普通档遵守旧键 `snake.highscore` / `2048.best` 回退并取新旧较大值，缺失、非法或负值显示 `0`；页面不写入任何最高分键、不读时钟、不联网。清空战绩只删除 `playground:v1:report.history`，不影响最高分区与四款游戏的最高分键；导入成功后重绘最高分区。

三套 Playwright 项目覆盖同一组流程：桌面 `tests/e2e/records.spec.ts` / `tests/e2e/records-record.spec.ts`、Chromium 手机 `tests/e2e/records.mobile.spec.ts` / `tests/e2e/records-record.mobile.spec.ts`、WebKit 手机 `tests/e2e/records.mobile.webkit.spec.ts` / `tests/e2e/records-record.mobile.webkit.spec.ts`；三个入口共用 `tests/e2e/records-cases.ts`、`tests/e2e/records-record-cases.ts` 与 `tests/e2e/records-page.ts`（seed / 网络探针 / 深链 / 清空断言）。records 用例在空战绩与非空战绩下都断言最高分区渲染、12 个 `records-best-<gameId>-<difficulty>` 值与中文游戏名 / 档位标签、普通档旧键回退与新旧取大、缺失 / 非法 / 负值显示 `0`；在 320×640 下断言无横向滚动、12 个值完整可读且不与动作控件 / 战绩列表或空态重叠、既有 CTA 触控高度 ≥44px；断言清空战绩只删除 `report.history` 而不影响最高分区与最高分键、刷新后保留，并全程零 fetch / XHR / WebSocket。本文档的本机最高分契约与上述覆盖描述由 `tests/unit/framework-records-best-docs.test.ts` 守卫。

### 每日一局

**轮换与 seed**：`src/share/daily.ts` 定义 `DAILY_GAME_IDS`（六款完整游戏，顺序与 `REPORT_SUMMARY_GAME_IDS` 一致：`snake`、`tetris`、`2048`、`breakout`、`minesweeper`、`zhen-sha`）与 `DAILY_ROTATION_DAYS`（6）。轮换以 `1970-01-01` 为第 0 天（`snake`）按本机日历日推进，`dailyPlanFor(date)` 返回 `{ date, gameId, seed, config }`；`dailySeed(date, gameId)` 对 `(日期, 游戏)` 的序数做 uint32 双射混合，因此同一对永远得到同一 seed，不同日期或游戏得到不同 seed。开局配置固定为 `DAILY_START_CONFIG`（`{ difficulty: 'normal' }`）。`formatDailyDateKey(date)` 只读调用方传入的 `Date` 的本机年 / 月 / 日并补零成 `YYYY-MM-DD`，模块本身不读时钟；`dailyPlanFor` 与 `dailySeed` 解析日期键时会拒绝 `2026-02-30`、`2026-13-01` 这类会被 `Date` 归一化的输入并返回 `invalid-date`。

**路由三态**：`src/games/daily-start.ts` 的 `parseDailyRoute(hash, gameId)` 是纯函数，返回 `none`（hash 没有 `daily` 参数，保持普通开局）、`valid`（日期是真实自然日、轮换到的游戏与路由一致，携带 seed、config 与 `daily` 日期键）或 `invalid`。`invalid.reason` 为 `unsupported-game`、`empty-date`、`invalid-date`、`game-mismatch` 之一；`none` 与 `invalid` 都不打开每日开局：`none` 保持普通开局且不显示提示，`invalid` 由 `src/app/app.ts` 渲染 `daily-notice` 说明原因。`GameStart.daily` 是挂在 `GameStart` 上的本机 `YYYY-MM-DD` 日期键，只用于结算时决定写哪一天，不参与 seed / config；挑战参数与 daily 同现时挑战优先：有效挑战下 daily 让位并显示 `daily-notice`（reason 为 `challenge-priority`）；无效挑战只显示一条 `challenge-notice`，并在其中说明每日参数已忽略。

**入口与页面**：`src/app/router.ts` 的 `dailyHref()` 返回唯一规范入口 `#/daily`，大厅「今日一局」入口与 shell 的 daily 路由共用这一拼写；`src/app/daily-page.ts` 的 `dailyStartHref(gameId, date)` 生成 `#/games/<id>?daily=<YYYY-MM-DD>`。页面按注入的 `today` 分为未打、已打、非法日期三态：未打显示当天游戏与主 CTA，已打显示当天首条战报卡、成绩与「连续 N 天」，非法日期显示日期不可用；页面不读时钟、不写 `window.__playground`，只在已打状态用真实存储的卡绘制共享战报卡。

**打卡记录**：`src/share/daily-record.ts` 把整份列表存在唯一键 `playground:v1:daily.history`（`DAILY_RECORD_STORAGE_KEY = 'daily.history'` 加 `core/storage.ts` 的前缀），值为 `{ version: 1, entries: [{ date, game, card }] }`。每天一条，重放与刷新不覆盖当天首条：`add(date, game, card)` 在当天已有记录时直接返回 `false`，最多保留 `DAILY_RECORD_LIMIT`（180）天。`streak(today)` 统计以今天（今天未打则从昨天）结尾的连续天数，缺失一天即中断，记录晚于 `today` 也不计入；损坏 JSON、非法版本或非法字段会被视为空列表并删除该键；存储不可用或读取抛错时回退为空列表，写入失败静默跳过。

**共享日期键**：`src/share/date-key.ts` 是严格 `YYYY-MM-DD` 日期键的唯一实现，导出 `parseDateKey(value)`（返回 `{ date, dayNumber }` 或 `null`）与 `isCalendarDateKey(value)`；0000–0099 年的 +400 年 / 146097 天 Gregorian 偏移与 UTC 分量回读校验只在这里维护，`2026-1-1`、`2026-02-30`、`2025-02-29` 等非法输入返回 `null` / `false` 而不抛异常。`src/share/daily.ts`、`src/share/daily-record.ts` 与 `src/share/run-save.ts` 三处调用方都通过 `./date-key` 导入复用 `parseDateKey` / `isCalendarDateKey`，不再各自保留重复正则、年份偏移或本地校验实现；跨模块去重契约由 `tests/unit/date-key-dedup.test.ts` 守卫。

用户视角的入口、三态、连续天数与零网络 / 320×640 / 44px 约定见 [README.md](../README.md) 的「每日一局」小节。

### 续玩快照契约（`src/share/run-save.ts` 与六款游戏视图）

**键与信封**：六款完整游戏（`RUN_SAVE_GAME_IDS`：`snake`、`tetris`、`2048`、`breakout`、`minesweeper`、`zhen-sha`；`blank` 不可续玩）各自只有一份未完成对局，保存在 `playground:v1:<gameId>.run`（`runSaveStorageKey(gameId)` 返回 `<gameId>.run`，经 `StorageService` 自动带 `playground:v1:` 前缀）。信封固定为 `{ version: 1, gameId, mode: 'normal' | 'daily', daily?: 'YYYY-MM-DD', savedAt, state }`：`RUN_SAVE_VERSION = 1`，`mode` 只接受 `normal` / `daily`，`daily` 为严格自然日键（`daily` 模式必填，`normal` 可省略），`savedAt` 为调用方注入的有限毫秒时间戳，`state` 必须是非空普通对象且序列化后不超过 `RUN_SAVE_MAX_BYTES`（65536）UTF-8 字节；各游戏自有状态由自己的 `validateState` 校验，六款游戏不共享 `state` 结构。模块不读时钟、DOM、网络或随机数，运行时只导入共享校验、日期键、存储信封与 UTF-8 辅助（`isPlainObject` / `isCalendarDateKey` / `ABSENT_STORED_VALUE` / `utf8ByteLength`），不重复实现这些基础逻辑；存储不可用或抛错时读返回 `null`、写返回 `false`、清除为静默 no-op。

**模式与日期**：`runSaveModeForStart(start)` 从开局值决定是否可使用续玩键：没有 start 或普通开局为 `normal`；带 `daily` 且没有挑战 / 幽灵为 `daily`；任何带 `challenge` 或 `ghost` 的开局返回 `null`（不读写也不删除任何 `.run` 键）。读取时传入期望的 `{ mode, daily }`：模式或日期与已存信封不一致时返回 `null` 且**不删除**该键，因此普通入口不会清掉每日快照，过期的 `?daily=<非本局日期>` 也不会误删原键或重写它。

**坏快照自愈**：非法 JSON、非对象、错误 `version` / `gameId`、非法 `mode` / `daily` / `savedAt` / `state`、状态校验失败或超出字节上限时，读取返回 `null` 并只删除被请求的 `<gameId>.run` 键；其它 `playground:v1:` 键（难度偏好、最高分、战绩、每日打卡、成就、幽灵账本、最近游玩与其它游戏的 `.run`）一律不读来删除、逐字节保持不变。模式 / 日期匹配检查发生在 `validateState` 之前，所以模式 / 日期不匹配的合法信封不会被校验失败顺带清除。

**写入、继续、结算与重开生命周期**：六款游戏的视图只在可续玩模式（`runMode !== null`）且对局进行中 / 暂停 / 页面隐藏或离开时，把本局完整状态写入自己的 `<gameId>.run`；正常起始层在 READY 且未开始前不写快照。重进且期望模式 / 日期匹配时显示「继续上一局」/「重新开始」双入口（共用唯一 `data-action="primary"`）：继续恢复引擎、HUD、分数 / 用时与进度；重新开始只删除本游戏 `<gameId>.run` 并新开一局；结算（胜利 / 失败 / 无路可走）清除本键；贪食蛇、俄罗斯方块、2048 与打砖块切换难度档位也会清除本游戏的未完成快照，均不触碰其它 `playground:v1:` 键。

**与挑战 / 幽灵 / 每日 / 存档导出导入的关系**：挑战链接 `?challenge=` 与镇煞幽灵回放 `?ghost=` 不进入续玩契约，三端断言其不读取、不写入、不删除任何 `<gameId>.run` 键且不出现续玩入口；每日一局只有 `?daily=<当天且与快照日期一致>` 才可继续，换日或日期不匹配时不显示续玩入口、不改写也不删除原快照，每日模式写入时信封带 `mode: 'daily'` 与当天日期，挑战 / 幽灵不写每日快照。续玩键位于 `playground:v1:` 命名空间，随存档导出 / 导入原样往返：导出的 `keys` 包含未完成快照，导入按整份覆盖写回后重新进入游戏仍能出现「继续上一局」；快照只在本机浏览器保存，不跨设备自动同步（只能手动导出 / 导入）。

**覆盖**：桌面 `tests/e2e/snake.spec.ts` / `tetris.spec.ts` / `2048.spec.ts` / `breakout.spec.ts` / `minesweeper.spec.ts` / `zhen-sha.spec.ts`、Chromium 手机入口 `*.mobile.spec.ts` 与 WebKit 手机入口 `*.mobile.webkit.spec.ts` 只接线六款游戏各自的 `tests/e2e/<gameId>-resume-cases.ts`（共享 helper `tests/e2e/resume-cross-mode.ts` 提供存储 seed、`localStorage` 读 / 写 / 删审计与逐字节快照比对）。除普通局续玩 / 结算 / 重开 / 320×640 断言外，六款游戏均在三个项目断言：挑战局（镇煞另含幽灵回放）不读写删任何 `.run` 键且无续玩入口；损坏 `.run` 自愈只删本键，其它 `playground:v1:` 键逐字节不变；`?daily=<不匹配日期>` 不显示续玩入口、不改写也不删除已存每日信封。本文档结构由 `tests/unit/resume-docs.test.ts` 守卫。

用户视角见 [README.md](../README.md) 的「续玩未完成的一局」小节。

### 共享难度契约（`src/share/difficulty.ts` 与各游戏 `difficulty.ts`）

贪食蛇、俄罗斯方块、2048 与打砖块共用同一套三档难度契约与本地偏好记忆；扫雷保留自己的初级 / 中级 / 高级预设与 5–30 行 / 列自定义棋盘，不读写共享难度键。`src/share/difficulty.ts` 是纯模块：不访问 DOM、不读时钟、不联网、不导入引擎或视图，只用 `import type` 依赖 `src/core/storage.ts` 与 `src/share/challenge-link.ts`。

**共享契约**：`DIFFICULTY_TIERS` 按由易到难固定为 `['easy', 'normal', 'hard']`，与挑战链接的 `CHALLENGE_DIFFICULTIES` 一致；`DIFFICULTY_LABELS` 固定映射 `easy` = 「简单」、`normal` = 「普通」、`hard` = 「困难」；`DEFAULT_DIFFICULTY` 为 `normal`。`DIFFICULTY_GAME_IDS` 按 `snake`、`tetris`、`2048`、`breakout` 列出四款游戏；`DIFFICULTY_KEY_SUFFIX` 为 `.difficulty`，`DIFFICULTY_STORAGE_KEYS` 固定为 `snake.difficulty`、`tetris.difficulty`、`2048.difficulty`、`breakout.difficulty`，`difficultyStorageKey(gameId)` 返回同样的键，经 `src/core/storage.ts` 落到本机存储时统一带 `playground:v1:` 前缀，即 `playground:v1:<gameId>.difficulty`。

| 档位 | 标签 | 说明 |
| --- | --- | --- |
| `easy` | 简单 | 最慢 / 最宽松 |
| `normal` | 普通 | 默认档；缺失、损坏或未知值都回退到此档 |
| `hard` | 困难 | 最快 / 最严格 |

**读写契约**：`parseDifficulty(value)` 只接受三个精确小写档位字符串并原样返回；缺失、空串、大小写不同、带空白、数字、对象等其它输入一律不抛异常并回退 `normal`。`readDifficulty(storage, gameId)` 只读取所选游戏的键，键缺失、存储不可用 / 抛错或存储值非法时都返回 `normal` 且不写入，也不改写原始存储值。`writeDifficulty(storage, gameId, difficulty)` 先用 `parseDifficulty` 归一化（非法运行值写成 `normal`）再只写所选游戏的键，不修改或删除任何其它键，返回实际写入的档位；存储抛错或不可用时静默不阻塞游戏。存储键本身在 `playground:v1:` 命名空间内，随存档导出 / 导入逐字节往返。

**四款游戏参数表**：贪食蛇、俄罗斯方块、2048 与打砖块的 `src/games/<id>/difficulty.ts` 复用共享档位与 `parseDifficulty`，未知输入回退 `normal`，且 `normal` 与该游戏引擎默认配置逐项一致。

贪食蛇（`src/games/snake/difficulty.ts`）导出 `SNAKE_DIFFICULTY_CONFIGS`、`SNAKE_DIFFICULTIES`、`DEFAULT_SNAKE_DIFFICULTY` 与 `snakeConfigForDifficulty`；只改节奏参数，20×20 棋盘、初始长度 3 与每果 10 分在三档不变，`normal` 直接引用 `DEFAULT_SNAKE_CONFIG`。

| 档位 | `initialStepMs` | `minStepMs` | `speedUpMs` |
| --- | --- | --- | --- |
| `easy` | 190 | 95 | 5 |
| `normal` | 150 | 70 | 6 |
| `hard` | 115 | 55 | 7 |

俄罗斯方块（`src/games/tetris/difficulty.ts`）导出 `TETRIS_DIFFICULTY_CONFIGS`、`TETRIS_DIFFICULTY_TIERS`、`DEFAULT_TETRIS_DIFFICULTY` 与 `tetrisConfigForDifficulty`；10×20 棋盘、每 10 行升级在三档不变，`normal` 与 `DEFAULT_TETRIS_CONFIG` 逐项一致。

| 档位 | `width` | `height` | `linesPerLevel` | `initialGravityMs` | `gravityStepMs` | `minGravityMs` |
| --- | --- | --- | --- | --- | --- | --- |
| `easy` | 10 | 20 | 10 | 1100 | 60 | 100 |
| `normal` | 10 | 20 | 10 | 800 | 70 | 80 |
| `hard` | 10 | 20 | 10 | 550 | 80 | 60 |

2048（`src/games/2048/difficulty.ts`）导出 `DIFFICULTY_CONFIGS`、`difficultyConfigFor`、`GAME_2048_DIFFICULTY_TIERS` 与 `DEFAULT_GAME_2048_DIFFICULTY`；只改生成 4 的概率与开局方块数，4×4 棋盘、计分与生成位置规则不变，`normal` 的 `fourChance` / `initialTiles` 等于 `DEFAULT_FOUR_CHANCE` / `STARTING_TILES`（0.1 / 2）。该模块复用共享档位与 `parseDifficulty`，`difficultyConfigFor` 经共享解析选择档位，非法输入不抛异常并回退 `normal`。

| 档位 | `fourChance` | `initialTiles` |
| --- | --- | --- |
| `easy` | 0.05 | 2 |
| `normal` | 0.1 | 2 |
| `hard` | 0.2 | 3 |

打砖块（`src/games/breakout/difficulty.ts`）导出 `BREAKOUT_DIFFICULTY_CONFIGS`、`BREAKOUT_DIFFICULTY_TIERS`、`DEFAULT_BREAKOUT_DIFFICULTY`、`breakoutConfigForDifficulty` 与 `applyBreakoutDifficulty`；只改生命、挡板宽度与球速曲线，`normal` 与 `DEFAULT_BREAKOUT_CONFIG` 逐项一致。

| 档位 | `lives` | `paddleWidth` | `ballSpeed` | `ballSpeedGain` | `maxBallSpeed` |
| --- | --- | --- | --- | --- | --- |
| `easy` | 5 | 128 | 280 | 30 | 600 |
| `normal` | 3 | 96 | 320 | 40 | 680 |
| `hard` | 2 | 72 | 380 | 50 | 760 |

**开局优先级**：档位按 `challenge 有效链接 > daily 每日一局（固定 normal）> 本地偏好` 选择。有效的 `?challenge=` 使用链接携带的 `seed` 与 `config.difficulty` 开局并覆盖每日参数和本地偏好；没有挑战参数时，有效的 `?daily=` 固定使用 `{ difficulty: 'normal' }`（每日开局忽略并保留本地偏好）；两者都没有时普通入口读取该游戏的 `playground:v1:<gameId>.difficulty`，缺失或非法回退 `normal`。挑战参数存在但无效时仍优先于每日参数：回退普通随机开局（按本地偏好，缺失或非法则 `normal`），daily 让位并只在 `challenge-notice` 说明原因。幽灵同场与本地开局正交：有效 `?ghost=` 只追加到 challenge / daily 或默认选出的 `GameStart` 上，不替换本地 `seed` / `config`，且幽灵只属于镇煞；无效幽灵不改动本地开局。

**写入时机**：只有玩家显式选择档位（点击或键盘切换到与当前不同的档位）才调用 `writeDifficulty` 写入该游戏的 `playground:v1:<gameId>.difficulty`；仅进入游戏、进行中、重开、结束 / 结算、挑战或每日开局展示链接档位都不写本地偏好，显式切到当前档位也不写。挑战或每日局中显式切档仍会写入新偏好，并按新档位重建当前局；结算后发出的挑战链接携带实际进行档位。

**测试覆盖**：`tests/unit/framework-difficulty-docs.test.ts` 守卫本节的契约、档位、存储键、优先级与覆盖说明；`src/share/difficulty.test.ts` 覆盖共享档位、中文标签、默认档、存储键、`parseDifficulty` / `readDifficulty` / `writeDifficulty` 与模块纯度，四款游戏的 `src/games/snake/difficulty.test.ts`、`src/games/tetris/difficulty.test.ts`、`src/games/2048/difficulty.test.ts`、`src/games/breakout/difficulty.test.ts` 覆盖各自参数表与引擎接线。跨游戏单测由 `tests/unit/challenge-start.test.ts`（四款游戏 × 三档挑战开局不写本地偏好、旧链接 normal、重开保持档位、显式切档才写入、结算链接携带当前档位）、`tests/unit/challenge-wiring.test.ts`（结算链接档位）、`tests/unit/daily-start.test.ts`（每日固定 normal、忽略本地偏好与非法值回退）、`tests/unit/daily-wiring.test.ts`（每日结算保留本地偏好、普通重进读回偏好）与 `tests/unit/save-file.test.ts`（四个难度键存档导出 / 导入往返）覆盖，挑战优先于每日由 `src/app/app.test.ts` 覆盖。端到端由 `tests/e2e/difficulty-e2e.ts` 的共享夹具、桌面 `tests/e2e/snake.spec.ts`、`tests/e2e/tetris.spec.ts`、`tests/e2e/2048.spec.ts`、`tests/e2e/breakout.spec.ts` 与手机共享用例 `tests/e2e/snake-mobile-cases.ts`、`tests/e2e/tetris-mobile-cases.ts`、`tests/e2e/2048-mobile-cases.ts`、`tests/e2e/breakout-mobile-cases.ts` 覆盖切档、重开与刷新保留；`tests/e2e/challenge-cases.ts` 在三套浏览器项目覆盖四款游戏 × 三档挑战开局与结算不写本地偏好，`tests/e2e/daily-cases.ts` 覆盖每日固定 normal 且保留本地偏好，`tests/e2e/save-transfer-cases.ts` 覆盖难度键存档往返。用户视角的玩法与规则见 [README.md](../README.md) 的「贪食蛇玩法」「俄罗斯方块玩法」「2048 玩法」「打砖块玩法」「挑战链接」「每日一局」「幽灵同场」小节。

### 分档最高分（`src/share/best-scores.ts`）

四款难度游戏（贪食蛇 `snake`、俄罗斯方块 `tetris`、2048 `2048`、打砖块 `breakout`）各按简单（`easy`）/ 普通（`normal`）/ 困难（`hard`）三档保存一个本机最高分，纯模块 `src/share/best-scores.ts` 只提供键名与只读读取 / 解析，所有写入统一走异步、Web Locks 串行化的 `src/share/best-score-lock.ts`。

- **键名与旧键回退**：12 个分档键（4 游戏 × 3 档）经 `StorageService` 落在 `playground:v1:<gameId>.best.<difficulty>`，`bestScoreStorageKey(gameId, difficulty)` 返回 `<gameId>.best.<difficulty>`。贪食蛇与 2048 另有旧单值键 `snake.highscore` / `2048.best`（`LEGACY_BEST_SCORE_KEYS`），只归普通档：读取普通档时取新键与旧键的较大值，简单 / 困难档从不读取旧键；俄罗斯方块与打砖块没有旧键。旧键只读，模块从不写入或删除它，也不写或删除其它档位与其它键。
- **读取语义**：`readBestScore` / `readBestScores` 只在存储值是非负安全整数的规范十进制字符串时采用；缺失、非法值、负值、非规范写法、无效游戏 / 档位、存储不可用或读取抛错一律回退 `0`，从不抛异常。`#/records` 的「本机最高分」区只调用只读接口，不写任何最高分键。
- **写入语义**：`src/share/best-score-lock.ts` 的异步 `recordBestScore(storage, gameId, difficulty, score, options?)` 是唯一写入入口，返回 `Promise<boolean>`；可选第五参数 `options` 可注入 `locks`、置 `null` 强制无锁或提供 `onFallback` 回调。它只在 `score` 是合法可达分数且严格大于当前档已有最高分（普通档按新旧取大后的值）时才把当前档新键写成该分数；相等或更低不写，非法输入（游戏 / 档位 / 分数）或存储不可用 / 写入失败解析为 `false` 且不抛异常，写入后回读校验。它不写入或删除旧键，也不改其它档位、难度偏好或其它键。无 Web Locks（`navigator.locks` 不可用）或锁请求失败时降级为 lock-free 写入，并通过 `getBestScoreLockStatus` / `subscribeBestScoreLockStatus` / `onFallback` 可观测。
- **新纪录与结算**：四款游戏进入、切档、重开与刷新都按当前档读取最高分；只有本局得分严格超过当前档已有最高分（严格大于开局纪录）时，结算才显示「新纪录！」与「这局刷新了你的最高分。」，平过或未超过当前档纪录不算新纪录。HUD 与结算跟随当前档内存纪录；跨标签页同步时较高的已存纪录优先，存储不可用时仍按内存纪录更新 HUD 与新纪录文案。
- **挑战与每日**：挑战链接与每日一局按 `start.config.difficulty` 决定当前档（挑战为链接档位，每日固定 `normal`），最高分的读取与写入归属该档；对局只写当前档最高分键，不覆盖本地难度偏好（`playground:v1:<gameId>.difficulty`）。玩家在对局中显式切档仍按共享难度契约写入偏好并切换到该档最高分。
- **模块纯度与覆盖**：`src/share/best-scores.ts` 只导入 `StorageService` 类型、`DIFFICULTY_TIERS` 与 `isCount`，不读时钟、随机数、DOM、引擎或网络；档位与分数的校验 / 解析由它统一提供，`src/share/best-score-lock.ts` 复用这些纯函数。单测 `src/share/best-scores.test.ts` 覆盖键名、旧键映射、只读读取 / 解析语义、非法值与存储异常、只读契约与模块纯度，也覆盖锁写入器复用规范分数解析后的回读回归（拒绝 `'007'` 等非规范存储值）；写入语义由 `src/share/best-score-lock.test.ts` 覆盖（严格大于才写、普通档旧键回退与新旧取大、只写当前档新键、回读校验、非法输入与存储异常、无 Web Locks / 锁请求失败的降级与状态 / 回调可观测、跨标签页串行化与 lock-free 写入说明）；视图单测 `src/games/snake/snake-view.test.ts`、`src/games/tetris/tetris-view.test.ts`、`src/games/2048/view.test.ts`、`src/games/breakout/view.test.ts` 与 `src/games/breakout/challenge-start.test.ts` 覆盖各档读取、新纪录写入、跨标签页同步、挑战 / 每日归属且不改本地偏好；浏览器 e2e `tests/e2e/snake.spec.ts`、`tests/e2e/tetris.spec.ts`、`tests/e2e/2048.spec.ts`、`tests/e2e/breakout.spec.ts` 与手机共享用例 `tests/e2e/snake-mobile-cases.ts`、`tests/e2e/tetris-mobile-cases.ts`、`tests/e2e/2048-mobile-cases.ts`、`tests/e2e/breakout-mobile-cases.ts` 覆盖分档显示、切档、刷新保持与当前档新纪录写入，`tests/e2e/records-cases.ts` 与 `tests/e2e/save-transfer-cases.ts` 覆盖 12 个分档键的只读战绩册展示与存档往返。用户视角的玩法与规则见 [README.md](../README.md) 的「贪食蛇玩法」「俄罗斯方块玩法」「2048 玩法」「打砖块玩法」「战绩册与本地记录」「存档导出与导入」小节。

### 成就进度（`src/share/achievements.ts` 与 `src/app/achievements-page.ts` / `.css`）

成就进度是独立于战绩册与每日记录的一份版本化本地数据；18 枚徽章的目录、校验、只增写入与判定都集中在 `src/share/achievements.ts`。

- **存储键与版本**：整份进度只占一个键 `playground:v1:achievement.progress`（`ACHIEVEMENT_PROGRESS_STORAGE_KEY = 'achievement.progress'` 加 `core/storage.ts` 的 `playground:v1:` 前缀），值为 `{version:1, plays, dailyDays}`。`ACHIEVEMENT_PROGRESS_VERSION` 固定为 1；`plays` 恰好包含 `ACHIEVEMENT_GAME_IDS` 的六个键（`snake`、`tetris`、`2048`、`breakout`、`minesweeper`、`zhen-sha`），`dailyDays` 是非负整数。`ACHIEVEMENT_TOTAL` 为 18：12 枚各游戏 `first` / `ten` 徽章，加 6 枚全局徽章 `all-games`、`plays-10`、`plays-50`、`daily-3`、`daily-10`、`daily-30`。
- **读取校验**：`readAchievementProgress(storage)` 解析并校验整份载荷。损坏 JSON、非对象根、版本不是 1、`plays` 不是对象或 `dailyDays` 非法时整份丢弃并删除该键，返回空进度（0 局 / 0 天）；`plays` 里的未知游戏 id 被忽略，已知游戏若计数不是非负整数则读 0 而不是丢弃整份；全 0 的空进度是合法值并保留该键。存储不可用或读写抛错时静默降级（读取回退为空进度），不阻塞游戏。
- **只增写入**：`recordAchievementPlay(gameId, storage)` 与 `recordAchievementDailyDay(storage)` 每次先读回整份进度再写回，六款计数与打卡天数互不覆盖；`gameId` 不在六款内是 no-op。`src/games/report-record.ts` 的 `recordReportCard` 在结算时调用前者：只要卡的 `gameId` 属于六款就先记一局，即使战绩册随后拒绝这张卡或时间；`recordDaily` 只在每日记录首次接受当天日期后调用后者，重放不重复加天。两个写入各自 try/catch，互不影响且都不会让结算抛错。进度只增不减：读取、清空战绩册与重复结算都不会降低已有计数。
- **共享反馈契约**：`src/share/achievement-feedback.ts` 提供纯函数 `newlyUnlockedAchievements(before, after)`、`nextAchievement(progress)` 与 `achievementUnit(definition)`，`NextAchievement.unit` 与 `AchievementUnit` 都只返回稳定单位键 `rounds` / `days` / `games`，模块本身不含任何用户可见文案；结算页反馈 `src/games/achievement-settlement.ts` 与成就墙顶部 `下一枚徽章` 区块共用同一答案，并都通过唯一单位文案表 `src/share/achievement-copy.ts` 的 `achievementUnitLabel` 把单位键渲染为「局 / 天 / 款」。规则模块只依赖 `src/share/achievements.ts`，不读时钟、存储、DOM、随机数或网络，也不修改输入。
  - **本局新解锁差分**：`newlyUnlockedAchievements` 只返回在 `after` 中已解锁、在 `before` 中尚未解锁的徽章（即本局 `before → after` 差分），按 `ACHIEVEMENT_CATALOG` 目录顺序排列，一局可同时解锁多枚；进度相同或下降时返回空列表，损坏或缺失的输入按 0 计数且不抛错。
  - **单位归属与未知键**：`achievementUnit` 决定稳定单位键：`daily-*` 为 `days`、`all-games` 为 `games`、其余徽章（含未知徽章 id）为 `rounds`；`src/share/achievement-copy.ts` 持有唯一文案表 `rounds → 局`、`days → 天`、`games → 款`（`ACHIEVEMENT_UNIT_LABELS`），`achievementUnitLabel` 对未知单位键回退为「局」，纯规则模块中不出现任何单位文案。
  - **下一枚选择与并列规则**：`nextAchievement` 在所有未解锁徽章中取 `target - progress` 最小的一枚；剩余数量并列时保留目录顺序，全部 18 枚解锁后返回 `null`。
  - **结算快照时点与单次计入**：每款游戏在结算写入前读取一次 `before` 快照，在所有结算写入（`recordReportCard`、`recordDaily` 等）完成后读取一次 `after` 快照，再用两者创建唯一一个 `achievement-feedback` 块（含 `achievement-unlocked-<badgeId>` 行与 `achievement-next` 下一枚行）；结算同步 / 重绘复用已冻结的本局结算，一局只计入一次，也不重复追加反馈块。读取失败或结算写入未生效（`after` 仍为空进度）时隐藏反馈而不阻塞结算动作；18 枚全部解锁时下一枚行显示「18 枚徽章已全部解锁」。
- **成就页只读投影**：`src/app/app.ts` 在 `#/achievements` 路由上懒加载页面，`src/app/achievements-page.ts` 只接收已经读好的 `AchievementProgress`，用 `evaluateAchievements` 与 `unlockedAchievementCount` 生成 18 枚徽章；页面不读 storage、时钟或网络，不写 `window.__playground`，也不修改进度。大厅六张卡同样只读同一份进度（外壳每次渲染读一次），`blank` 不显示成就行。成就墙顶部由同一份 `nextAchievement` 渲染 `下一枚徽章` 区块（标题、条件与 `还差 N 局 / 天 / 款`，全部解锁时为 `18 枚徽章已全部解锁`）。
- **与存档导出 / 导入的边界**：成就模块不直接调用 `src/share/save-file.ts`。因为 `playground:v1:achievement.progress` 位于导出命名空间内，`exportSaveFile` 会把它逐字节写进 `keys`，`applySaveFile` 的整份覆盖会把同一个键逐字节写回；导入后第一次 `readAchievementProgress` 才按上面的规则校验，合法载荷原样生效，损坏载荷整份丢弃并删除。导入不与现有进度合并或累加，重复导入同一份存档是幂等的。
- **覆盖**：单测 `tests/unit/achievements.test.ts`（目录、校验、只增写入与纯函数判定）、`tests/unit/achievements-page.test.ts`（页面投影、转义、44px 与无横向滚动约束）、`tests/unit/report-record.test.ts`（结算接缝调用）、`src/share/achievement-feedback.test.ts`（差分、下一枚选择与并列、稳定单位键 `rounds` / `days` / `games` 与无文案纯度）、`src/share/achievement-copy.test.ts`（唯一单位文案表、三种单位映射、未知键回退与纯度）、`src/games/achievement-settlement.test.ts`（共享反馈块文案、单位键经文案表渲染与节点契约）与 `tests/unit/achievements-docs.test.ts`（本文档的结构守卫）覆盖；e2e 由桌面 `tests/e2e/achievements-page.spec.ts`、`tests/e2e/achievements-entry.spec.ts` 与三套共用 `tests/e2e/achievements-cases.ts` 的入口（`achievements.spec.ts` / `achievements.mobile.spec.ts` / `achievements.mobile.webkit.spec.ts`）覆盖，后者断言预置进度、大厅卡片、真实镇煞结算 +1、导出 / 导入往返与清空战绩不降进度，并断言下一枚单位键且通过共享文案表生成期望文案。六款完整游戏的续玩另由共享 `tests/e2e/snake-resume-cases.ts`、`tests/e2e/tetris-resume-cases.ts`、`tests/e2e/2048-resume-cases.ts`、`tests/e2e/breakout-resume-cases.ts`、`tests/e2e/minesweeper-resume-cases.ts` 与 `tests/e2e/zhen-sha-resume-cases.ts` 的 `define*ResumeCases()` 在三套入口接线覆盖（共享存储 seed、`localStorage` 读 / 写 / 删审计与逐字节快照比对 helper 为 `tests/e2e/resume-cross-mode.ts`）：刷新后「继续上一局」/「重新开始」双入口与唯一 `data-action="primary"`、继续后恢复引擎 / HUD / 分数 / 进度 / 难度并可继续操作、结算清除本游戏 run 键且重进无提示、重新开始只删本键并新开一局，以及 320×640 两按钮在视口内、不重叠且触控高度 ≥44px；六款还都在三个项目断言挑战局（镇煞另含幽灵回放）不读写删任何 `.run` 键且无续玩入口、损坏 `.run` 自愈只删本键且其它 `playground:v1:` 键逐字节不变、`?daily=<不匹配日期>` 不显示续玩入口且不改写或删除原键。贪食蛇、俄罗斯方块、2048、打砖块、扫雷与镇煞的结算成就反馈另由共享 `tests/e2e/settlement-achievement-cases.ts` 的六个 `define*SettlementAchievementCases()` 在三套入口接线覆盖：预置 0 / 1 局完成一局后的 `achievement-unlocked-<badgeId>` 与 `achievement-next`、刷新后进度保留且不重复计入、重复同步 / 重绘只有一个 `achievement-feedback` 节点、320×640 无横向滚动且反馈块不遮挡 ≥44px 结算动作按钮、按钮触控高度 ≥44px、既有结算动作与首屏断言保留；扫雷保留 320×640 / 44px / 零网络断言，镇煞保留 375×667 三动作首屏断言，2048 既有成就结算断言不回退。

### 键盘与读屏契约（`src/share/keyboard-controls.ts` 与六款游戏视图）

共享纯模块 `src/share/keyboard-controls.ts` 为六款完整游戏（`snake`、`tetris`、`2048`、`breakout`、`minesweeper`、`zhen-sha`，按注册表顺序）定义唯一键盘与读屏契约；`KEYBOARD_GAME_IDS` 固定列出六款，`blank` 故意除外（`isKeyboardGameId('blank')` 为 `false`，`keyboardControlsFor` 返回空冻结列表）。模块不读时钟、随机数、DOM、存储或网络，也不导入任何游戏视图或引擎。

键位表 `KEYBOARD_CONTROLS` 的每一项是 `KeyboardControl`：稳定 `code`（`KeyboardEvent.code`）、中文 `action` 文案与 `phase`（`press` / `release` / `tap`）。`press` 表示按住动作开始，`release` 表示松开结束，同一 `code` 用成对的 `press` / `release`；`tap` 是 keydown 时触发的一次性动作。查找入口为 `keyboardControlsFor(gameId)`、`keyboardControlsForCode(gameId, code)`（成对键返回两项）、`keyboardControlFor(gameId, code, phase?)`（未指定 `phase` 时按 `tap` → `press` → `release` 优先）与 `keyboardActionForCode`；未知游戏或未知 `code` 返回空冻结列表或 `null`，不抛异常。

**六款游戏视图都已接入共享键盘监听**：各视图按本键位表处理键盘输入，焦点在交互控件上时保留原生激活；触屏与指针手势保持原样。本模块固定键位、阶段、焦点与播报口径，不改变引擎规则或现有行为。每款游戏内同一 `code` 只允许成对的 `press` / `release` 重复。六款完整游戏的仅键盘闭环在桌面、Pixel 7 与 mobile-webkit 三端接线验证：四款经典游戏（贪食蛇 / 俄罗斯方块 / 2048 / 打砖块）由共享 `tests/e2e/classic-keyboard-cases.ts` 的 `defineClassicKeyboardCases(gameId)` 提供，扫雷由 `tests/e2e/minesweeper-keyboard-cases.ts` 的 `defineMinesweeperKeyboardCases()` 提供，镇煞由 `tests/e2e/zhen-sha-keyboard-cases.ts` 的 `defineZhenShaKeyboardCases()` 提供；三端入口只接线不复制断言，均不新增 skip。经典模块在三端各运行一条闭环，覆盖 READY 主按钮焦点保留、开始 / 暂停 / 继续 / 结算 announcer、键盘操作、结算动作 Tab 聚焦与 Enter 激活、焦点不落隐藏元素、零 fetch / XHR / WebSocket 且无 console error；扫雷覆盖仅键盘起步、方向键移动与边界钳制、KeyF 插旗 / 取消、Enter / Space 翻开且只触发一次、固定 seed 通关、320×640 无横向滚动与零网络；镇煞覆盖仅键盘格挡 / 蓄势 / 棍击打到结算、短按只格挡、聚焦交互控件保留原生激活、repeat 不重复触发、固定步长 `?debug=1` 键盘通关、375×667 三动作首屏与既有结算动作回归、零 fetch / XHR / WebSocket 且无 console error。六款完整游戏的键位表如下：

#### 贪食蛇（`snake`）

| `KeyboardEvent.code` | 动作 | `phase` |
| --- | --- | --- |
| `ArrowUp` | 向上转向 | `tap` |
| `ArrowDown` | 向下转向 | `tap` |
| `ArrowLeft` | 向左转向 | `tap` |
| `ArrowRight` | 向右转向 | `tap` |
| `KeyW` | 向上转向 | `tap` |
| `KeyS` | 向下转向 | `tap` |
| `KeyA` | 向左转向 | `tap` |
| `KeyD` | 向右转向 | `tap` |
| `Space` | 开始 / 暂停 / 继续 | `tap` |
| `Enter` | 开始 / 暂停 / 继续 | `tap` |
| `KeyP` | 暂停 / 继续 | `tap` |
| `Escape` | 暂停 / 继续 | `tap` |
| `KeyR` | 重新开始 | `tap` |

#### 俄罗斯方块（`tetris`）

| `KeyboardEvent.code` | 动作 | `phase` |
| --- | --- | --- |
| `ArrowLeft` | 向左移动方块 | `tap` |
| `ArrowRight` | 向右移动方块 | `tap` |
| `ArrowUp` | 旋转方块 | `tap` |
| `ArrowDown` | 开始加速下落 | `press` |
| `ArrowDown` | 停止加速下落 | `release` |
| `KeyA` | 向左移动方块 | `tap` |
| `KeyD` | 向右移动方块 | `tap` |
| `KeyW` | 旋转方块 | `tap` |
| `KeyS` | 开始加速下落 | `press` |
| `KeyS` | 停止加速下落 | `release` |
| `Space` | 开始 / 继续 / 硬降 | `tap` |
| `Enter` | 开始 / 继续 | `tap` |
| `KeyP` | 暂停 / 继续 | `tap` |
| `Escape` | 暂停 / 继续 | `tap` |
| `KeyR` | 重新开始 | `tap` |

#### 2048（`2048`）

| `KeyboardEvent.code` | 动作 | `phase` |
| --- | --- | --- |
| `ArrowUp` | 向上滑动 | `tap` |
| `ArrowDown` | 向下滑动 | `tap` |
| `ArrowLeft` | 向左滑动 | `tap` |
| `ArrowRight` | 向右滑动 | `tap` |
| `KeyW` | 向上滑动 | `tap` |
| `KeyS` | 向下滑动 | `tap` |
| `KeyA` | 向左滑动 | `tap` |
| `KeyD` | 向右滑动 | `tap` |
| `Space` | 开始 / 继续 | `tap` |
| `Enter` | 开始 / 继续 | `tap` |
| `KeyP` | 暂停 / 继续 | `tap` |
| `Escape` | 暂停 / 继续 | `tap` |
| `KeyR` | 开始 / 重新开始 | `tap` |

#### 打砖块（`breakout`）

| `KeyboardEvent.code` | 动作 | `phase` |
| --- | --- | --- |
| `ArrowLeft` | 按住向左移动挡板 | `press` |
| `ArrowLeft` | 停止向左移动挡板 | `release` |
| `ArrowRight` | 按住向右移动挡板 | `press` |
| `ArrowRight` | 停止向右移动挡板 | `release` |
| `KeyA` | 按住向左移动挡板 | `press` |
| `KeyA` | 停止向左移动挡板 | `release` |
| `KeyD` | 按住向右移动挡板 | `press` |
| `KeyD` | 停止向右移动挡板 | `release` |
| `ArrowUp` | 保留向上键位（打砖块不移动挡板） | `tap` |
| `ArrowDown` | 保留向下键位（打砖块不移动挡板） | `tap` |
| `KeyW` | 保留向上键位（打砖块不移动挡板） | `tap` |
| `KeyS` | 保留向下键位（打砖块不移动挡板） | `tap` |
| `Space` | 开始 / 发球 / 继续 | `tap` |
| `Enter` | 开始 / 发球 / 继续 | `tap` |
| `KeyP` | 暂停 / 继续 | `tap` |
| `Escape` | 暂停 / 继续 | `tap` |
| `KeyR` | 重新开始 | `tap` |

#### 扫雷（`minesweeper`）

| `KeyboardEvent.code` | 动作 | `phase` |
| --- | --- | --- |
| `ArrowUp` | 棋盘焦点上移 | `tap` |
| `ArrowDown` | 棋盘焦点下移 | `tap` |
| `ArrowLeft` | 棋盘焦点左移 | `tap` |
| `ArrowRight` | 棋盘焦点右移 | `tap` |
| `Enter` | 翻开当前格 | `tap` |
| `Space` | 翻开当前格 | `tap` |
| `KeyF` | 切换插旗 | `tap` |

#### 镇煞（`zhen-sha`）

| `KeyboardEvent.code` | 动作 | `phase` |
| --- | --- | --- |
| `Space` | 按下：格挡并开始蓄势 | `press` |
| `Space` | 松开：蓄势后棍击，短按只格挡 | `release` |
| `Enter` | 按下：格挡并开始蓄势 | `press` |
| `Enter` | 松开：蓄势后棍击，短按只格挡 | `release` |

**焦点规则**：`INTERACTIVE_FOCUS_SELECTOR` 覆盖 `a[href]`、`button`、`input`、`select`、`textarea`、`INTERACTIVE_ROLES` 的全部交互角色（角色选择器用 `[role~="<role>" i]` 形式生成，例如 `[role~="button" i]`；角色包括 button / link / textbox / searchbox / combobox / listbox / option / checkbox / radio / switch / slider / spinbutton / menuitem / menuitemcheckbox / menuitemradio / tab / treeitem）以及 `[contenteditable=""]`、`[contenteditable="true" i]`、`[contenteditable="plaintext-only" i]`。当焦点位于这些交互控件（或其内部后代，DOM 用 `event.target.closest(INTERACTIVE_FOCUS_SELECTOR)` 判断）上时，`Enter` / `Space`（`NATIVE_ACTIVATION_CODES`）保留原生激活、不触发游戏快捷键；其他键（方向键、`KeyR`、`KeyP`、`KeyF`、`Escape` 等）仍按游戏键位处理。纯函数 `isInteractiveFocusTarget(descriptor)` 只检查单个元素的描述（`tagName`、`href`、`role`、`isContentEditable`），`shouldPreserveNativeActivation(target, code)` 仅在 `code` 是 `Enter` / `Space` 且目标是交互控件时返回 `true`。

**读屏播报口径**：六款游戏沿用现有 `[data-testid="announcer"]`（`ANNOUNCER_SELECTOR`）的 `aria-live="polite"`（`ANNOUNCER_ARIA_LIVE`）安静播报区，不新增网络请求与存储键。`ANNOUNCER_EVENTS` 固定为 `start`、`pause`、`resume`、`restart`、`end`、`flag`、`unflag`、`mine`、`win`、`defeat`，共享兜底文案 `ANNOUNCER_MESSAGES` 与各游戏沿用现有视图的专属文案 `ANNOUNCER_GAME_MESSAGES` 如下；`announcerMessageFor(gameId, event)` 先取该游戏的专属文案，缺失时回退共享兜底文案，与兜底相同的条目不重复保存在专属表里。

| 事件 | 共享兜底文案 |
| --- | --- |
| `start` | 游戏开始 |
| `pause` | 游戏已暂停 |
| `resume` | 游戏继续 |
| `restart` | 游戏重新开始 |
| `end` | 游戏结束 |
| `flag` | 已插旗 |
| `unflag` | 已取消插旗 |
| `mine` | 踩到地雷，本局结束 |
| `win` | 游戏胜利 |
| `defeat` | 你被黑煞击倒 |

| 游戏 | 专属播报（覆盖共享兜底） |
| --- | --- |
| `snake` | `win` → 你赢了，棋盘已被填满 |
| `tetris` | 无（全部回退共享兜底文案） |
| `2048` | `resume` → 继续上一局；`end` → 游戏结束，无路可走 |
| `breakout` | `resume` → 继续上一局；`end` → 游戏结束，生命用完了 |
| `minesweeper` | `resume` → 已继续上一局；`win` → 扫雷成功，全部安全格已翻开 |
| `zhen-sha` | `start` → 新的一局开始；`win` → 你赢了，一棍定魂 |

**与指针 / 触屏手势的对应关系**：键盘输入只复用现有指针 / 触屏手势已经触发的同一动作，不新增玩法。`tap` 对应主按钮点击或一次轻点，成对的 `press` / `release` 对应按住 / 松开的连续手势，方向键 / WASD 与屏幕方向键或滑动手势一一对应。逐游戏对应如下：

- **贪食蛇**：方向键 / WASD ↔ 触屏滑动或屏幕方向键；Space / Enter ↔ 中间主按钮（开始 / 暂停 / 继续）；KeyP / Escape ↔ 暂停 / 继续按钮；KeyR ↔ 重开按钮。
- **俄罗斯方块**：方向键 / WASD ↔ 屏幕方向键（左右移动、旋转、按住加速下落；ArrowDown / KeyS 的 `press` / `release` 对应按住与松开）；Space ↔ 开始 / 继续 / 硬降；Enter ↔ 开始 / 继续；KeyP / Escape ↔ 暂停 / 继续；KeyR ↔ 重开。
- **2048**：方向键 / WASD ↔ 棋盘上向对应方向滑动；Space / Enter ↔ 主按钮（开始 / 继续）；KeyR ↔ 开始 / 重新开始；KeyP / Escape ↔ 暂停 / 继续。
- **打砖块**：ArrowLeft / ArrowRight / KeyA / KeyD 的 `press` / `release` ↔ 拖动挡板或按住左右两侧，松开即停止；Space / Enter ↔ 主按钮（开始 / 发球 / 继续）；KeyP / Escape ↔ 暂停 / 继续；KeyR ↔ 重开；上下方向键与 W / S 只保留键位，不移动挡板。
- **扫雷**：方向键 ↔ 移动棋盘焦点（指针侧对应目标格）；Enter / Space ↔ 左键点击或触屏轻点，翻开当前格（焦点在原生格子按钮上时由焦点规则保留原生激活）；KeyF ↔ 右键或触屏长按约 0.5 秒，切换插旗。
- **镇煞**：Space / Enter 的 `press` / `release` ↔ 指针 / 触屏的按下 / 松开：按下格挡并开始蓄势，按住达到 220 毫秒后蓄势，松开时蓄势后棍击，短按只格挡；Space 与 Enter 语义完全相同。

### 手柄输入契约（`src/share/gamepad-controls.ts` 与 `src/core/gamepad.ts`）

共享纯模块 `src/share/gamepad-controls.ts` 为六款完整游戏（`snake`、`tetris`、`2048`、`breakout`、`minesweeper`、`zhen-sha`，按注册表顺序）定义唯一手柄契约；`GAMEPAD_GAME_IDS` 固定列出六款，`blank` 故意除外（`isGamepadGameId('blank')` 为 `false`，`gamepadControlsFor('blank')` 返回空冻结列表、`gamepadHintFor('blank')` 返回 `null`）。模块 data-only 且确定：不读时钟、随机数、DOM、存储或网络，也不导入任何游戏视图或引擎。`GAMEPAD_ACTIONS` 固定 `up` / `down` / `left` / `right` / `primary` / `flag` / `restart` / `pause` 8 个动作；`GAMEPAD_CONTROLS` 为每款游戏列出实际绑定的动作与中文文案，`GAMEPAD_HINTS` 为每款游戏提供唯一连接提示。

标准布局由 `GAMEPAD_STANDARD_BUTTONS` 与 `GAMEPAD_ACTION_BINDINGS` 固定：A = button 0（`primary`）、X = button 2（`flag`）、Y = button 3（`restart`）、Start = button 9（`pause`）；方向来自 d-pad 按钮 12–15 与左摇杆 axes 0/1，摇杆死区 `GAMEPAD_STICK_DEADZONE = 0.5`（轴值超过 ±0.5 才触发，回中或回到死区内松开）；其余按钮与轴不映射并被运行时忽略。只按标准布局读取，无自定义键位 / 震动 / 非标准布局映射 / 菜单导航。

**动作映射**（每格是 `GAMEPAD_CONTROLS` 中该游戏实际绑定动作的中文文案，`—` 表示该游戏不绑定此动作）：

| 游戏 | 方向（d-pad / 左摇杆） | A（`primary`） | X（`flag`） | Y（`restart`） | Start（`pause`） |
| --- | --- | --- | --- | --- | --- |
| 贪食蛇（`snake`） | 向上转向 / 向下转向 / 向左转向 / 向右转向 | 开始 / 暂停 / 继续 | — | 重新开始 | 暂停 / 继续 |
| 俄罗斯方块（`tetris`） | 旋转方块 / 加速下落 / 向左移动方块 / 向右移动方块 | 开始 / 继续 / 硬降 | — | 重新开始 | 暂停 / 继续 |
| 2048（`2048`） | 向上滑动 / 向下滑动 / 向左滑动 / 向右滑动 | 开始 / 继续 | — | 开始 / 重新开始 | 暂停 / 继续 |
| 打砖块（`breakout`） | 按住向左移动挡板 / 按住向右移动挡板 | 开始 / 发球 / 继续 | — | 重新开始 | 暂停 / 继续 |
| 扫雷（`minesweeper`） | 棋盘焦点上移 / 棋盘焦点下移 / 棋盘焦点左移 / 棋盘焦点右移 | 翻开当前格 | 切换插旗 | 重新开始 | — |
| 镇煞（`zhen-sha`） | — | 格挡 / 蓄势 / 棍击 | — | 重新开始 | — |

每款游戏连接手柄时渲染唯一 `data-testid="gamepad-hint"`，文案由 `gamepadHintFor(gameId)` 返回并等于 `GAMEPAD_HINTS`：

| 游戏 | 连接提示 |
| --- | --- |
| 贪食蛇（`snake`） | 方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始 |
| 俄罗斯方块（`tetris`） | 方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始 |
| 2048（`2048`） | 方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始 |
| 打砖块（`breakout`） | 方向键 / 左摇杆左右移动挡板，A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始 |
| 扫雷（`minesweeper`） | 方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始 |
| 镇煞（`zhen-sha`） | A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始 |

- **输入语义**：运行时按每把手柄的 `index` 维护按住状态，动作事件为 `{type: 'action', index, action, phase, pressed}`，`phase` 取 `press` / `release` / `tap`。从未按下到按下的边沿同时派发 `press`（`pressed: true`）与 `tap`（`pressed: true`）；`tap` 只随首次按下出现一次，按住期间不重复触发 `tap`，松开边沿只派发 `release`（`pressed: false`）。d-pad 与左摇杆是同一逻辑动作的两个来源，合并为一次边沿，不产生重复事件。控制器断开或消失时先按 `GAMEPAD_ACTIONS` 顺序释放它仍按住的全部动作（逐个 `release`，`pressed: false`）再派发连接事件，避免粘键；`connectedIndices()` 按索引升序返回，`isPressed(index, action)` 与 `pressedActions(index)` 反映当前按住状态。`subscribe(listener, { gameId })` 的 `gameId` 只过滤动作事件（仅投递该游戏在 `GAMEPAD_CONTROLS` 中拥有的动作），连接事件始终投递；省略 `gameId` 时接收全部动作；某个订阅者回调抛错会被隔离，不中断轮询与其他订阅者。
- **双人分座**：双人同屏只存在于贪食蛇与俄罗斯方块。两游戏都把前两把已连接手柄映射为：手柄 0 = 玩家 1、手柄 1 = 玩家 2（贪食蛇按 `connectedIndices()` 升序的前两个序号，俄罗斯方块按连接事件维护的 `gamepadOrder` 前两项），其余手柄在双人局中不占座位；一把手柄时玩家 2 仍可用键盘。双人局中暂停 / 继续（Start）与重开（Y）由任意已连接手柄共享：贪食蛇双人局方向按座位转向、A 不绑定；俄罗斯方块双人局方向与左摇杆按座位移动 / 旋转 / 加速下落（`down` 为按住 / 松开），A 按座位硬降。单人对局取第一个已连接手柄：贪食蛇、2048、打砖块取 `connectedIndices()[0]`，俄罗斯方块取 `gamepadOrder[0]`，其余手柄被忽略；扫雷与镇煞不区分手柄序号，任意已连接手柄都可操作当前棋局 / 决斗。
- **生命周期**：`src/app/app.ts` 创建并持有单个 `GamepadService`（`GameServices` 下共享单例），在挂载游戏时经 `GameServices.gamepad` 传给每个视图，并在 `App.stop()` 调用 `destroy()`；`blank` 不订阅也不渲染。视图在挂载时 `subscribe`（带各自 `gameId` 过滤），在路由销毁 / 信号中止时取消订阅、移除 `gamepad-hint`。第一个订阅者挂接 `gamepadconnected` / `gamepaddisconnected` 热插拔事件；订阅时会立即轮询一次，只要存在已连接手柄，所有订阅者共享同一条 `requestAnimationFrame` 轮询循环（每帧读取 `navigator.getGamepads()`），没有已连接手柄时停止调度下一帧但保留连接监听，直到最后一个订阅取消或 `destroy()`。连接 / 断开事件与每帧轮询共同处理热插拔；取消最后一个订阅时停轮询、解绑连接 / 断开监听并清空已连接状态，`destroy()` 另外清空全部订阅与状态，此后的 `subscribe` 返回空操作取消函数且不再派发事件。
- **缺失 API 降级**：缺失 `navigator.getGamepads`（或 `navigator` 不存在）、`getGamepads` 返回 `null` / `undefined` / 空列表 / 全空项、`connected: false`、或读取抛错时静默降级为「没有手柄」：`connectedIndices()` 为空、不派发连接或动作事件、不抛错、不显示 `gamepad-hint`，DOM 与布局保持不变；缺失 `requestAnimationFrame` 时不再调度后续帧（订阅时的同步读取仍可工作），缺失连接事件源时不注册连接 / 断开监听、仍由每帧轮询读回手柄，两者同样不抛错。`gamepad-hint` 仅在至少一把手柄连接时出现，最后一把断开后移除，未连接手柄时界面与无手柄现状完全一致。
- **无存储 / 网络 / 原生激活**：`GamepadService` 与共享契约模块不读写存储、不新增存储键、不发 fetch / XHR / WebSocket、不合成 `keydown` / `keyup` / click 等 DOM 事件，也不调用原生按钮 `.click()` 或触发原生按钮激活；手柄只驱动各游戏已有的动作入口，键盘 / 鼠标 / 触屏可与手柄并用，相同动作下手柄与键盘得到等价状态与逐字节一致的存储。
- **测试覆盖**：共享契约单测 `src/share/gamepad-controls.test.ts`（六款动作表、提示、标准映射、死区、`blank` 排除与模块纯度）与运行时单测 `src/core/gamepad.test.ts`（按下 / 松开 / `tap` 单次、d-pad 与左摇杆合并、`gameId` 过滤、连接 / 断开热插拔、共享单一 rAF、清理、订阅者异常隔离、缺失 API 降级、无存储 / 网络 / 原生激活）覆盖共享层；各游戏手柄单测 `src/games/breakout/gamepad.test.ts`、`src/games/breakout/scene.test.ts`、`src/games/snake/snake-view.test.ts`、`src/games/tetris/tetris-view.test.ts`、`src/games/tetris/scene.test.ts`、`src/games/tetris/duel-scene.test.ts`、`src/games/2048/view.test.ts`、`src/games/minesweeper/view.test.ts`、`src/games/zhen-sha/zhen-sha-view.test.ts` 与 `src/app/app.test.ts` 覆盖每款游戏接线、双人分座、提示与共享单例生命周期；大厅游戏卡提示由 `tests/unit/gamepad-card-controls.test.ts` 校验。三端端到端由共享 `tests/e2e/gamepad-cases.ts` 提供，桌面 `tests/e2e/gamepad.spec.ts`、Pixel 7 `tests/e2e/gamepad.mobile.spec.ts` 与 mobile-webkit `tests/e2e/gamepad.mobile.webkit.spec.ts` 只接线，覆盖六款游戏、双人分座、暂停 / 重开、提示连接 / 断开与无手柄手机回归，均不新增 skip。Before / After 证据位于 `evidence/plan-1876/snake`、`evidence/plan-1876/tetris`、`evidence/plan-1876/2048`、`evidence/plan-1876/breakout`、`evidence/plan-1877/t1`、`evidence/plan-1877/t2`、`evidence/plan-1878`、`evidence/plan-1879`；既有证据守卫为 `tests/unit/evidence-plan-1876-snake.test.ts`、`tests/unit/evidence-plan-1876-tetris.test.ts`、`tests/unit/evidence-plan-1876-2048.test.ts`、`tests/unit/evidence-plan-1876-breakout.test.ts`、`tests/unit/evidence-plan-1877-t1.test.ts`、`tests/unit/evidence-plan-1877.test.ts`、`tests/unit/evidence-plan-1878.test.ts`、`tests/unit/evidence-plan-1879.test.ts`；本小节由 `tests/unit/framework-gamepad-docs.test.ts` 守卫。

### 双人同屏共享约定

贪食蛇与俄罗斯方块各自提供仅限桌面的同屏对战；下面两小节并列固定各自与共享框架之间的边界，互不覆盖。

#### 贪食蛇

贪食蛇双人同屏仅限桌面；用户视角的入口与存储边界见 [README.md](../README.md) 的「双人同屏」说明，规则细节、状态机与测试计划见 [docs/snake-design.md](./snake-design.md) 的「双人同屏」小节。本节固定它与共享框架之间的边界：

- **规则边界**：双人规则只在 `src/games/snake/duel.ts`，是框架无关的纯规则引擎：只依赖 `engine.ts` 的方向、默认配置与 RNG，不依赖渲染、存储或网络，只接收纯数据选项并返回可序列化的 `SnakeDuelSnapshot`。`snapshot()` 返回防御性副本（逐格复制蛇身与果实）；视图渲染路径 `renderDuel()` 与 `duel-scene.ts` 的绘制 / `snapshot()` 直接使用 `duel.snapshot()` 返回的未冻结防御性副本，只有调试接缝 `readDuelSnapshot()` 再调用 `freezeDuelSnapshot()` 逐层 `Object.freeze` 成只读快照，外部改动不会影响实时规则状态。`duel-scene.ts` 负责 Canvas 2D 绘制与键位路由，还负责 `update()` 推进 tick（含 `requestFixedTicks()` 固定 tick 接缝）、暂停状态（`paused` / `setPaused()` / P 与 Escape 切换）、重开时 `resetRunState()` 重置瞬态并暴露只读 `snapshot()`。
- **输入映射**：`src/games/snake/duel-view-contract.ts` 的 `DUEL_KEY_BINDINGS` 与 `resolveDuelKeyAction()` 是唯一双人键盘契约，按下表按物理 `KeyboardEvent.code` 映射（不受 Caps Lock 或键盘布局影响）；未映射键返回 `null` 并被忽略。焦点位于输入框等可编辑目标时忽略双人键位；反向转向由 `SnakeDuel.turn()` 拒绝，场景用 `WeakSet<KeyboardEvent>` 去重。

| `KeyboardEvent.code` | 双人动作 |
| --- | --- |
| `ArrowUp` | 玩家 1 向上转向 |
| `ArrowDown` | 玩家 1 向下转向 |
| `ArrowLeft` | 玩家 1 向左转向 |
| `ArrowRight` | 玩家 1 向右转向 |
| `KeyW` | 玩家 2 向上转向 |
| `KeyA` | 玩家 2 向左转向 |
| `KeyS` | 玩家 2 向下转向 |
| `KeyD` | 玩家 2 向右转向 |
| `KeyP` | 暂停 / 继续 |
| `Escape` | 暂停 / 继续 |
| `KeyR` | 重开 |

- **调试接缝**：生产构建默认不安装 `window.__playground`，只有带 `?debug=1` 时才安装并暴露只读的 `getDuelState()`（开发服务器同样启用调试面）：双人局激活时返回冻结的 `SnakeDuelSnapshot`，未进入或销毁后返回 `null`，不改变单人 `getState()` 的语义。`?seed=n` 固定双人开局种子（重开另取新种子）；`?food=` 与 `?ticks=` 是单人接缝，不作用于双人局。
- **存储边界**：双人局不读写单人续玩 `snake.run`、分档最高分 `snake.best.*` 与旧键 `snake.highscore`、难度偏好 `snake.difficulty`、战绩 `report.history`、成就 `achievement.progress`、每日 `daily.history`、挑战 `ghost.history`；进入、结算、重开与返回大厅都不改 localStorage，也不发起 fetch / XHR / WebSocket。
- **平台限制**：仅限桌面；桌面支持键盘与手柄两种分座（手柄 0 = 玩家 1、手柄 1 = 玩家 2；单手柄时玩家 2 仍可用键盘）；手机 / 窄屏不显示双人入口，不支持触屏、联机或观战；入口 `snake-duel-start` 在桌面显示，在手机 / 窄屏（`max-width: 560px`）与粗指针设备隐藏，320×640 无横向溢出。
- **测试覆盖**：双人单测由 `src/games/snake/duel.test.ts`、`duel-view-contract.test.ts`、`duel-view-copy.test.ts`、`duel-view-css.test.ts`、`duel-scene.test.ts` 与 `snake-view.test.ts` 的 `snake duel view` 组覆盖；端到端共享模块 `tests/e2e/snake-duel-cases.ts` 的 `defineSnakeDuelDesktopCases()` 在桌面 Chromium、`defineSnakeDuelMobileCases()` 在 Chromium 手机与 WebKit 手机三端接线（`tests/e2e/snake.spec.ts`、`tests/e2e/snake.mobile.spec.ts`、`tests/e2e/snake.mobile.webkit.spec.ts`），无新增 skip。本小节由 `tests/unit/framework-snake-duel-docs.test.ts` 守卫。

#### 俄罗斯方块

俄罗斯方块双人同屏同样仅限桌面；用户视角的入口与存储边界见 [README.md](../README.md) 的「双人同屏」说明。本小节固定它与共享框架之间的边界：

- **规则边界**：双人规则只在 `src/games/tetris/duel.ts`，是框架无关的纯规则引擎：不依赖渲染、存储或网络，只接收纯数据选项并返回可序列化的 `TetrisDuelSnapshot`。两名玩家各有一块独立 10 × 20 棋盘、一块当前方块与下一块；一次消 2 / 3 / 4 行向对手发送 1 / 2 / 4 行垃圾行（消 1 行不攻击），每行垃圾行为 9 个实心格 + 1 个空洞；方块堆到顶判负，同一 tick 双方都死判平局。`snapshot()` 返回防御性副本；只有调试接缝 `getDuelState()` 再 `Object.freeze` 成只读快照，外部改动不会影响实时规则状态。`duel-scene.ts` 负责 Canvas 2D 绘制、键位路由、`update()` 推进 tick 与 `requestFixedTicks()` 固定 tick 接缝，以及暂停 / 重开瞬态的 `resetRunState()`。
- **输入映射**：`src/games/tetris/duel-view-contract.ts` 的 `DUEL_KEY_BINDINGS` 与 `resolveDuelKeyAction()` 是唯一双人键盘契约，按下表按物理 `KeyboardEvent.code` 映射（不受 Caps Lock 或键盘布局影响）；13 个 code 覆盖玩家 1 方向键移动 / 旋转 / 软降 + `Space` 硬降、玩家 2 WASD 移动 / 旋转 / 软降 + `Enter` 硬降、`KeyP` / `Escape` 暂停 / 继续与 `KeyR` 重开；未映射键返回 `null` 并被忽略。

| `KeyboardEvent.code` | 俄罗斯方块双人动作 |
| --- | --- |
| `ArrowLeft` | 玩家 1 向左移动 |
| `ArrowRight` | 玩家 1 向右移动 |
| `ArrowUp` | 玩家 1 顺时针旋转 |
| `ArrowDown` | 玩家 1 软降（按下开始 / 松开停止） |
| `Space` | 玩家 1 硬降 |
| `KeyA` | 玩家 2 向左移动 |
| `KeyD` | 玩家 2 向右移动 |
| `KeyW` | 玩家 2 顺时针旋转 |
| `KeyS` | 玩家 2 软降（按下开始 / 松开停止） |
| `Enter` | 玩家 2 硬降 |
| `KeyP` | 暂停 / 继续 |
| `Escape` | 暂停 / 继续 |
| `KeyR` | 重开 |

- **焦点与原生激活**：焦点位于可编辑目标（`input` / `textarea` / `select` / `contenteditable` / `role=textbox`）时忽略全部双人键位；链接、按钮与 ARIA 控件只保留 `Space` / `Enter` 原生激活、不触发硬降，其他映射键仍路由；软降 keyup release 永不被吞。
- **调试接缝**：生产构建默认不安装 `window.__playground`，只有带 `?debug=1` 或开发服务器（dev）时才安装；`getDuelState()` 在双人局激活时返回深度冻结的只读 `TetrisDuelSnapshot`，未进入或销毁后返回 `null`，且不改变单人 `getState()` 的语义。`seed` 固定双人开局种子，`p1Board` / `p2Board`、`p1Piece` / `p2Piece`、`p1Next` / `p2Next` 固定双人局面，`ticks` 固定步数。
- **存储边界**：双人局不读写单人续玩 `tetris.run`、分档最高分 `tetris.best.*`、难度偏好 `tetris.difficulty`、战绩 `report.history`、成就 `achievement.progress`、每日 `daily.history`、挑战 `ghost.history`；进入、结算、重开与返回大厅都不改 localStorage，也不发起 fetch / XHR / WebSocket。
- **平台限制**：仅限桌面；桌面支持键盘与手柄两种分座（手柄 0 = 玩家 1、手柄 1 = 玩家 2；单手柄时玩家 2 仍可用键盘）；手机 / 窄屏不显示双人入口，不支持触屏、联机或观战；入口 `tetris-duel-start` 在桌面显示，在手机 / 窄屏（`max-width: 560px`）与粗指针设备隐藏，320×640 无横向溢出。
- **单人回归口径**：进入 / 退出双人后单人入口、难度选择器与触屏控制恢复可用，单人引擎与 `getState()` 的语义不变。
- **测试覆盖**：双人单测由 `src/games/tetris/duel.test.ts`、`duel-view-contract.test.ts`、`duel-view-copy.test.ts`、`duel-view-css.test.ts`、`duel-scene.test.ts` 与 `tetris-view.test.ts` 的 `tetris duel view` 组覆盖；端到端共享模块 `tests/e2e/tetris-duel-cases.ts` 的 `defineTetrisDuelDesktopCases()` 在桌面 Chromium、`defineTetrisDuelMobileCases()` 在 Chromium 手机与 WebKit 手机三端接线（`tests/e2e/tetris.spec.ts`、`tests/e2e/tetris.mobile.spec.ts`、`tests/e2e/tetris.mobile.webkit.spec.ts`），无新增 skip。本小节由 `tests/unit/framework-tetris-duel-docs.test.ts` 守卫。

## 10. 新增一个 2D 游戏

以新建 `my-game` 为例：

1. **元数据与懒加载入口** `src/games/my-game/index.ts`：

   ```ts
   import type { GameModule, GameStart } from '../../core/game';

   export const myGame: GameModule = {
     meta: {
       id: 'my-game',
       title: '我的游戏',
       englishTitle: 'My Game',
       description: '一句话玩法说明。',
       engine: 'canvas2d',
       genre: '街机',
       accent: '#22d3ee',
       controls: ['方向键 / WASD', '鼠标或触屏'],
     },
     async mount(root, services, signal, start?: GameStart) {
       if (signal.aborted) throw new DOMException('aborted', 'AbortError');
       const { mountMyGame } = await import('./view');
       return mountMyGame(root, services, signal, start);
     },
   };
   ```

2. **规则与场景分离**：把规则放在 `engine.ts`（无 DOM / 无引擎依赖），先为边界写 Vitest；`scene.ts` 只读取状态快照并绘制。完整的拆分示例可参考 `src/games/snake/`、`src/games/tetris/`、`src/games/2048/`、`src/games/breakout/`、`src/games/minesweeper/` 与 `src/games/zhen-sha/`（镇煞）。
3. **DOM 外壳** `view.ts`：负责 HUD、覆盖层、按钮、触屏辅助键；2D 游戏用 `createCanvas2D()` 创建 Canvas 2D 运行时，DOM 游戏（如扫雷）直接操作 DOM（见 10.1），返回的 `destroy()` 里释放运行时、监听器与计时器。
4. **注册**：在 `src/games/registry.ts` 的 `games` 数组加入 `myGame`，大厅自动出现卡片。
5. **资源**：放到 `public/games/my-game/`，在场景里用运行时 `loadImage()` 按需加载；体积大的资源按需加载。
6. **测试**：规则单测放 `engine.test.ts`；浏览器行为加到 `tests/e2e/`，用 `data-testid` 定位。需要读取只读状态或固定初始数据时，可参考 snake / tetris / 2048 / breakout / minesweeper / 镇煞 只在 `import.meta.env.DEV` 或 hash 路由后的 `?debug=1`（例如 `#/games/breakout?debug=1`）下安装 `window.__playground`，生产默认入口不会暴露调试 API。

### 10.1 DOM 游戏（不加载引擎）

扫雷（`src/games/minesweeper/`）演示了 `engine: 'dom'` 的接入方式：

- `index.ts` 只放静态 `meta` 与 `mount()` 内的动态 `import('./view')`，并检查 `AbortSignal`；
- `view.ts` 按当前难度配置（三档预设或自定义行列雷数）用原生 DOM 网格绘制棋盘，把纯规则引擎 `engine.ts` 的状态快照同步到 HUD、格子和结束遮罩；难度卡片用 `aria-pressed` 标记当前预设，自定义配置恰好等于某档时同步该档，非法输入只在 `role=alert` 错误区显示中文原因；
- 预设与合法自定义共用同一条 `applyConfig()` 重建路径：停止旧计时器、取消待触发长按、隐藏遮罩、重置计时 / HUD，并在焦点原本位于遮罩内时把它移到当前预设或「开始自定义」按钮；非法自定义不重建棋局、不停止计时；
- 棋盘用左右键交互：左键翻开、右键插旗并 `preventDefault()` 掉浏览器菜单；
- 棋盘、难度选择器与按钮监听器挂在 `AbortController` 的 signal 上；`mountSignal` 的 abort 监听在 `destroy()` 中显式移除，计时器也在那里清理；
- `?debug=1&rows=...&cols=...&mineCount=...&safeFirst=...` 提供只读状态与棋盘配置（另可用 `mines=row,col;...` 固定雷盘、`seed` 固定随机数；缺省、空串、非数字或非有限值回退为 1，只有显式 `seed=0` 才是 0），以及 e2e 专用的 `destroy()`，正常入口不安装调试 API。
- 镇煞（`src/games/zhen-sha/`）同样演示 `engine: 'dom'`，并提供纯 DOM 调试接缝：hash 路由后只有精确的 `debug=1` 才启用（例如 `#/games/zhen-sha?debug=1`），正常入口不安装 `window.__playground`；`seed` 固定并记录回放种子（当前决斗无随机，保留给后续随机规则），`inputs=<action>@<tick>,...`（如 `block@180,charge@541,strike@542`）按绝对固定 tick 调度 block / charge / strike，手动 `step(n)` 推进 n 个固定步长，`restart()` 重置决斗并重新排定 URL 输入，`destroy()` 清理监听器、循环与调试接缝。
- 新增 DOM 游戏时不需要 2D 引擎；`meta.engine` 写 `'dom'`，大厅会自动显示对应的引擎标签。

## 11. 3D（Three.js）接入

首个 3D 游戏接入时：

- 新建 `src/games/<id>/`，`scene.ts` 中用命名导入（如 `import { WebGLRenderer, Scene, PerspectiveCamera } from 'three'`）保持 tree-shaking，由 `index.ts` 动态加载视图；
- 在 `mount()` 创建 `WebGLRenderer`，由 `destroy()` 调用 `renderer.dispose()`、释放几何体 / 材质 / 纹理并移除 canvas；
- 用 `ResizeObserver` 或共享的容器尺寸监听同步相机宽高比；
- 页面隐藏时暂停 `setAnimationLoop`，恢复时继续；
- 相机控制器（OrbitControls / PointerLockControls）和 GLTF 加载器按该游戏需要引入，不放进 `core/`；
- 路由、存储、音效、暂停、返回大厅沿用共享契约；
- 资源放 `public/games/<id>/`，首版避免大体积 glTF；首个 3D 游戏落地后再把实测包体写回选型文档。

## 12. 测试

```bash
npm run typecheck    # tsc --noEmit
npm run lint         # oxlint（src / tests / scripts / server / evidence；error 与 warning 都会失败，warning 经 --deny-warnings 升级）+ scripts/check-boundaries.mjs（失败返回非 0）
npm run test:unit    # Vitest：storage / input / router / dom 与六个游戏（含镇煞）的纯规则引擎
npm run sync:zhen-sha-size # 刷新 docs/zhen-sha-production-size.json：统计 src/games/zhen-sha/ 下所有非测试源文件，历史评估表冻结于 43c9ab1
npm run build        # 类型检查 + 生产构建
npm run check:budget # 检查体积门禁：入口不含引擎标记（Phaser.Game/Scene/AUTO、THREE.）且 ≤50 KB gzip，dist/assets 全部 JS chunk 合计 ≤180 KB gzip，dist/assets/zhen-sha-view-*.js 合计 ≤35 KB gzip；0 个匹配视为失败并提示先 npm run build，多个匹配按合计判定，gzip 由 node:zlib 的 gzipSync 默认级别测得（Vite build 打印的 gzip 不是门禁输入）
npm run budget:docs:write # 构建后按 dist/ 生成 README「验证」段与第 14 节预算数字、docs/score-baseline.json 的 entryGzipBytes / totalJsGzipBytes 到工作区；commit=never 生成产物，PR 只生成不提交（CI 工作区准备步骤 Generate budget docs），合并后由 doc-counts-sync 写回 main
npm run check:budget-docs # 构建后逐项比对 README「验证」段与第 14 节的预算数字和 dist/ 实测，不一致时非 0 退出并指出文档路径
npm run check:score-baseline # 构建后校验 docs/score-baseline.json 的 entryGzipBytes / totalJsGzipBytes 与 dist/ 实测完全相等，不一致时退出 1 并提示 npm run score -- --update 重建基线
npm run test:e2e     # 先 build，再用 vite preview 跑 Chromium 桌面 / Pixel 7 与 mobile-webkit
npm run test:e2e:webkit # 先 build，只跑 mobile-webkit（iPhone SE (3rd gen)）
```

当前提交本地通过：`typecheck`、`lint`、`build`、`check:budget`、`check:budget-docs`、`check:score-baseline` 通过；`npm run test:unit` 10712 个用例（含 skipped）；`npm run test:e2e` 773 passed（桌面 335 + 手机 223 + WebKit 215）。

- 镇煞生产规模分两份契约：`docs/zhen-sha-kill-gate.md` 的历史评估表冻结于 `43c9ab1`（4 个文件 / 1,416 行），不再随引擎 PR 回写；当前生产规模由 `docs/zhen-sha-production-size.json` 滚动跟踪，统计 `src/games/zhen-sha/` 下所有非测试源文件（含仅被测试引用的 `boss-chart-adapter.ts`，因此不等于历史基线口径），漂移时单测失败并提示运行 `npm run sync:zhen-sha-size`。

- 单测只覆盖引擎无关逻辑；不要在 Node 里启动 Canvas 2D 运行时。
- 端到端使用 `data-testid`，覆盖进入 / 返回、最近游玩时间、键盘 / 鼠标 / 触屏、修饰键、重置、容器级缩放、未知路由、快速切换的晚到 mount、休眠时销毁和监听器清理；贪食蛇、俄罗斯方块、2048、打砖块与扫雷另有完整玩法用例（暂停 / 重开、计分 / 结束、窗口失焦暂停与恢复、手机端触屏按钮或拖动、像素绘制与监听器清理，扫雷另有左右键、固定雷盘、难度预设与自定义切换、非法自定义错误、格子可见文本、焦点迁移、畸形调试雷盘回退、胜利 / 踩雷与计时器 / 调试接缝清理）。
- 端到端会先构建，`webServer` 启动 `npm run preview`，因此测试的是生产产物，而不是 dev server。需要固定状态时由游戏通过 hash 路由后的 `?debug=1`（例如 `/#/games/breakout?debug=1`）提供只读调试接缝，测试不依赖开发服务器。
- 生产构建后可用 `npm run preview` 手工检查 `dist/`。
- 截图由 `npm run screenshots`（通用页）与 `npm run screenshots:breakout` 等游戏专用脚本生成；游戏与界面截图脚本的 WebKit 模式（`--webkit` 与专用 `--webkit-narrow`，例如 `npm run screenshots:minesweeper:webkit`、`npm run screenshots:minesweeper:webkit-narrow`）用 iPhone SE (3rd gen) 设备模拟产出 WebKit 证据，来源、复现命令与引擎 / 视口 / 主题记录见 [screenshots/README.md](./screenshots/README.md)。

### 12.1 浏览器覆盖与真实 iOS 限制

扫雷窄屏布局契约现在由 Chromium 与 WebKit 两套 Playwright 模拟共同验证。以下 7 条是唯一契约；文档、e2e 与验收共用同一组视口，新增宽度按第 7 条处理，不再逐条开单。

1. **最低支持视口 320×640**：320px 与 `src/styles/app.css` 的 `html { min-width: 320px }` 一致，640px 是最低保证高度；高度 <640 的视口不保证首屏完整。
2. **格子尺寸**：9×9 棋盘在宽度 ≥340px 且高度 ≥640px 时每格 ≥36×36px；宽度 320–339px 是几何降级区间，保证每格 ≥34×34px（320px 下约 34.2px）。9×36px 已经占满 324px，再加上棋盘边框与 gap 无法放进 320px，因此这一区间不承诺 36px。
3. **首屏入口**：矩阵内每个视口的首屏必须包含返回大厅、剩余雷数、计时器、touch-hint 与 `mobile-restart-button`（重开入口），且页面不横向滚动。
4. **覆盖矩阵**：Chromium 8 个视口为 320×640、340×700、349×700、360×640、360×740、375×667、400×700、412×839；WebKit 4 个视口为 320×640、360×640、375×667、412×839。四个视口都断言重开入口在首屏内，320×640 与 412×839 的既有断言未放宽。
5. **矩阵外边界**：未列入矩阵的组合（例如 375×640、400×667）即使命中短窄间距查询，也不承诺重开入口在首屏内；这是明确的契约边界，不是回归。
6. **大棋盘降级**：列数 >9 的大棋盘只有 9×9 享受 ≥36px 触控目标保证；大棋盘在窄屏按比例缩小并显示中文降级提示（#86），建议横屏或改用更小的棋盘，页面不横向滚动。
7. **新宽度规则**：后续新增视口宽度若落在既有媒体查询 / 尺寸公式内，按同一规则处理并补对应 e2e，不再逐条开单；超出规则范围的组合记录为已知限制。

现有 Playwright 覆盖：

- `#/about` 闭环由桌面 `tests/e2e/about.spec.ts`、Chromium 手机 `tests/e2e/about.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/about.mobile.webkit.spec.ts` 只接线，全部断言共用 `tests/e2e/about-cases.ts` 的 `defineAboutCases()`：从大厅「这个街机厅是怎么造的」入口进入 `#/about`，断言「共享框架做了什么」「三步跑起来」与 `about-next-game` 占位卡，再点「返回大厅」回到 `#/`；同一条用例还断言入口与返回链接 ≥44px、320×640 无横向滚动、全程零 fetch / XHR / WebSocket（探针先自检）且无 console error。

- `#/settings` 闭环由桌面 `tests/e2e/settings.spec.ts`、Chromium 手机 `tests/e2e/settings.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/settings.mobile.webkit.spec.ts` 只接线，全部断言共用 `tests/e2e/settings-cases.ts` 的 `defineSettingsCases()`：从大厅顶栏 `enter-settings` 进入 `#/settings`，断言默认音效 on / 音量 100 / 动画 system、`settings-home` 返回大厅、控件可访问名称与 ≥44px 触控目标、320×640 无横向滚动、全程零 fetch / XHR / WebSocket（探针先自检）且无 console error；把音量改 50、动画改「始终减弱」、音效改 off 后断言 `playground:v1:settings.volume` / `settings.motion` / `settings.sound` 写入并在刷新后保持，顶栏 `sound-toggle` 的 `aria-pressed` 与 `settings-sound` 双向同步；覆盖 motion=system/reduce × 媒体 no-preference/reduce 下的根元素 `data-motion` 与代表性过渡，并用 `page.addInitScript` 注入可观测 `AudioContext` 桩断言音量 50 的 gain 峰值为 100 的一半、音量 0 不产生振荡器。
- **超大正文 e2e 矩阵**：`large`（20px 根字号）/ `xlarge`（24px 根字号）的全站矩阵由 `tests/e2e/text-scale-cases.ts` 的 `defineTextScaleCases()` 定义，桌面 `tests/e2e/text-scale.spec.ts`、Pixel 7 `tests/e2e/text-scale.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/text-scale.mobile.webkit.spec.ts` 只接线；在 1440×1000 与 320×640 下逐页覆盖大厅、关于、设置、战绩册、成就墙、每日一局（未打 / 已打 / 非法）、幽灵墙（空 / 非空 / 清空确认）、合法与不可用战报深链、未知路由与懒加载路由加载态，断言 `html[data-text-scale]` 与 16 / 20 / 24 px 根字号镜像、抽样文字 font-size 随档位增大、`documentElement.scrollWidth` 不超视口、关键容器与按钮 bounding box 不裁切不遮挡且 ≥44×44、零 fetch / XHR / WebSocket 与零 console error；`normal` 基线只用于测量，既有的 16px 档用例不改动。
- **游戏超大正文 e2e 矩阵**：游戏页 `large` / `xlarge` 矩阵由 `tests/e2e/game-text-scale-cases.ts` 的 `defineGameTextScaleCases()` 定义，桌面 `tests/e2e/game-text-scale.spec.ts`、Pixel 7 `tests/e2e/game-text-scale.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/game-text-scale.mobile.webkit.spec.ts` 只接线；在 1440×1000 与 320×640 下覆盖贪食蛇、俄罗斯方块、2048、打砖块、扫雷、镇煞各自可用的 ready / playing / paused / resume / settlement 状态与联机扫雷入口 / 等待 / 对局 / 系列比分 / 结算，断言根字号与 16 / 20 / 24 px 镜像、抽样文字 font-size 递增、无横向滚动、关键控件 ≥44×44 且不裁切不遮挡不重叠、画布逻辑尺寸与像素及棋盘格数不变、单机与联机入口零 fetch / XHR / WebSocket 与零 console error；`normal` 基线只作测量，既有断言不改动。


- `#/settings` 的清空本机数据闭环由桌面 `tests/e2e/clear-local-data.spec.ts`、Chromium 手机 `tests/e2e/clear-local-data.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/clear-local-data.mobile.webkit.spec.ts` 只接线，全部断言共用 `tests/e2e/clear-local-data-cases.ts` 的 `defineClearLocalDataCases()`：首次导航前预置全部已知 `playground:v1:` 键（六款游戏最高分 / 难度 / 可恢复续玩、战绩、每日、成就、幽灵、设置与最近游玩）及非前缀对照键，断言不确认 / 取消 / Escape 不改任何键值；确认前等待 Service Worker 就绪并预置一个带已知内容的标记 Cache Storage 缓存，记录 `caches.keys()` 与标记缓存内容，断言取消 / Escape、确认后与刷新后缓存清单和标记缓存内容保持不变；确认后只清 `playground:v1:` 前缀、非前缀原样保留，状态区播报清空数量、确认按钮禁用、无 console error、零 fetch / XHR / WebSocket 且不刷新 / 不导航；刷新后仍为空，大厅每日 / 战绩 / 成就 / 幽灵 / 最近游玩入口为空态，六款游戏打开无旧续玩与旧最高分并恢复默认难度、扫雷无旧成绩、镇煞显示新手提示、设置恢复音量 100 / 音效 on / 动画 system 且顶栏喇叭可用；并断言 320×640 与 1440×1000 无横向滚动、按钮命中区 ≥44px、确认区可键盘操作且焦点可见。

- 大厅次入口的「今日」进度由桌面 `tests/e2e/hub-today.spec.ts`、Chromium 手机 `tests/e2e/hub-today.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/hub-today.mobile.webkit.spec.ts` 只接线，全部断言共用 `tests/e2e/hub-today-cases.ts` 的 `defineHubTodayCases()`：固定 2026-12-08 的「今天」，用 `page.addInitScript` 在应用启动前预置 `daily.history` / `report.history` / `achievement.progress`，分别断言未打（只另存别的日期、0 条、0/18）与已打（今日打卡、2 条、7/18）两种状态；三个入口都是普通 `<a>`（`#/daily` / `#/records` / `#/achievements`），320×640 无横向滚动且触控高度 ≥44px。

- 四款经典游戏（贪食蛇 / 俄罗斯方块 / 2048 / 打砖块）的仅键盘闭环由共享 `tests/e2e/classic-keyboard-cases.ts` 的 `defineClassicKeyboardCases(gameId)` 提供：桌面 `tests/e2e/snake.spec.ts`、`tests/e2e/tetris.spec.ts`、`tests/e2e/2048.spec.ts`、`tests/e2e/breakout.spec.ts`，Pixel 7 `tests/e2e/snake.mobile.spec.ts`、`tests/e2e/tetris.mobile.spec.ts`、`tests/e2e/2048.mobile.spec.ts`、`tests/e2e/breakout.mobile.spec.ts` 与 mobile-webkit `tests/e2e/snake.mobile.webkit.spec.ts`、`tests/e2e/tetris.mobile.webkit.spec.ts`、`tests/e2e/2048.mobile.webkit.spec.ts`、`tests/e2e/breakout.mobile.webkit.spec.ts` 三端各只接线调用同一模块（共 12 条）。每条从 `?debug=1` 确定性开局，断言路由挂载后保留游戏 READY 主按钮焦点、键盘开始 / 一次有效操作 / KeyP 暂停与继续、结束与结算 announcer 播报、结算动作可由 Tab 聚焦并用 Enter 激活、焦点不落在隐藏元素、全程零 fetch / XHR / WebSocket 且无 console error；共享模块不新增 skip。

- 扫雷与镇煞的仅键盘闭环同样由共享模块在三端接线：桌面 `tests/e2e/minesweeper.spec.ts` / `tests/e2e/zhen-sha.spec.ts`、Pixel 7 `minesweeper.mobile.spec.ts` / `zhen-sha.mobile.spec.ts` 与 mobile-webkit `tests/e2e/minesweeper.mobile.webkit.spec.ts` / `tests/e2e/zhen-sha.mobile.webkit.spec.ts` 只接线 `tests/e2e/minesweeper-keyboard-cases.ts` 的 `defineMinesweeperKeyboardCases()` 与 `tests/e2e/zhen-sha-keyboard-cases.ts` 的 `defineZhenShaKeyboardCases()`；扫雷覆盖仅键盘起步、方向键移动与边界钳制、KeyF 插旗 / 取消、Enter / Space 翻开且只触发一次、固定 seed 通关、320×640 无横向滚动与零网络，镇煞覆盖仅键盘格挡 / 蓄势 / 棍击打到结算、短按只格挡、聚焦交互控件保留原生激活、repeat 不重复触发、固定步长 `?debug=1` 键盘通关、375×667 三动作首屏与既有结算动作回归、零 fetch / XHR / WebSocket 且无 console error，六款完整游戏的仅键盘闭环在三端均不新增 skip。

- 六款完整游戏的共享手柄闭环由 `tests/e2e/gamepad-cases.ts` 的 `defineGamepadDesktopCases()` 与 `defineGamepadMobileCases()` 提供：桌面 `tests/e2e/gamepad.spec.ts` 经标准映射假手柄（17 按键 / 4 轴）覆盖六款游戏从 READY 起步与完整一局、贪食蛇 / 俄罗斯方块单人及双人（双柄与单柄加键盘）、暂停 / 继续 / 重开、提示连接 / 断开与键盘等价状态 / 存储逐字节一致，全程零 fetch / XHR / WebSocket 且无 console error；Pixel 7 `tests/e2e/gamepad.mobile.spec.ts` 与 mobile-webkit `tests/e2e/gamepad.mobile.webkit.spec.ts` 只接线同一手机模块，确认无手柄时不显示手柄提示、既有触屏 / 键盘入口与 320×640 无横向溢出不回归，三端均不新增 skip。

- 贪食蛇双人同屏的三端 e2e 由共享 `tests/e2e/snake-duel-cases.ts` 提供：桌面 `tests/e2e/snake.spec.ts` 接线 `defineSnakeDuelDesktopCases()`，从普通入口 `snake-duel-start` 进入双人局，方向键与 WASD 分别驱动玩家 1 与玩家 2，覆盖玩家 1 胜、玩家 2 胜、平局三种结算文案、「再来一局」重开与返回大厅，全程零 fetch / XHR / WebSocket 且无 console error，并证明预置的 `snake.run`、12 个分档最高分键、难度偏好、`report.history`、`achievement.progress`、`daily.history`、`ghost.history` 逐字节不变、双人局不出现续玩提示、返回大厅后单人续玩入口仍在；`tests/e2e/snake.mobile.spec.ts` 与 `tests/e2e/snake.mobile.webkit.spec.ts` 接线同模块 `defineSnakeDuelMobileCases()`，断言 `snake-duel-start` 不可见、320×640 无横向滚动且单人 D-pad 不回归。

- 2048 的 reload / 同路由重开覆盖由 `tests/e2e/2048-helpers.ts`、`tests/e2e/2048-mobile-cases.ts`、`tests/e2e/2048.spec.ts` 与 `tests/e2e/2048-open-instance.spec.ts` 共同承担：`open2048` 对已位于 2048 路由的调用先给旧调试 API 打 `__open2048Stale` 标记，再用 `history.replaceState` 替换 hash 后调用 `page.reload()` 强制加载新文档，并轮询确认 `window.__playground` 属于新挂载实例；手机共享用例在 reload 后同路由重开前标记旧文档 / 旧实例，随后断言旧文档 / 旧实例不残留且新实例的 board / seed / score / status 就绪；桌面两条 reload 后同路由重开用例保留新实例的 board / seed / score / status / best / 难度档断言；回归用例 `tests/e2e/2048-open-instance.spec.ts` 覆盖旧文档 / 旧实例不残留、`MERGE_BOARD` 与首次 `ArrowLeft` 得 8 分。`tests/unit/browser-coverage-docs.test.ts` 的 2048 同路由重开守卫锁定上述标记、`history.replaceState` 后的 `page.reload()` 新文档加载与就绪断言，删减或弱化任一标记或断言都会失败。
- `chromium`（桌面 1440×1000）项目继续覆盖桌面交互，不运行该手机矩阵，`tests/e2e/report-card.spec.ts` 在桌面运行 5 款共享「保存战报」与镇煞唯一「保存战绩符」（其中 2048 显式覆盖空存储 4 分新纪录与预置更高 normal 档纪录时无路可走两种结算），以及 5 条合法 / 11 条非法战报深链；`tests/e2e/records.spec.ts` / `tests/e2e/records-record.spec.ts` 在桌面运行战绩册记录页（含始终渲染的最高分区、12 个分档读数、清空边界、刷新保留与零网络）与固定胜利写入记录流程，`tests/e2e/daily.spec.ts` 运行每日一局闭环，`tests/e2e/achievements-page.spec.ts` 运行成就墙空进度桌面冒烟（摘要 / 18 枚徽章 / 1440×1000 与 320×640 无横向滚动 / 空进度下零网络与零 `playground:v1:` 写入），`tests/e2e/achievements-entry.spec.ts` 运行入口与卡片进度闭环（从 `#/records` 点击「成就墙」进入 `#/achievements` 再回大厅，核对六张卡的 `成就 n/2` 与预置 0/2 / 1/2 / 2/2 一致、`blank` 不出现该行、最近游玩行仍在；1440×1000 与 320×640 下入口和卡片无横向滚动，全程零 fetch / XHR / WebSocket），`tests/e2e/achievements.spec.ts`、`tests/e2e/achievements.mobile.spec.ts` 与 `tests/e2e/achievements.mobile.webkit.spec.ts` 都只调用共享模块 `tests/e2e/achievements-cases.ts` 的 `defineAchievementCases()`，不复制断言。`tests/e2e/save-import.spec.ts` 运行战绩册导入存档（合法三键整份替换与 `#/daily` 连续天数、取消 / Esc 与损坏 / 越界文件拒绝、1440×1000 与 320×640 几何、键盘两条路径、零网络），`tests/e2e/save-import-a11y.spec.ts` 运行确认层可访问性（背景 `inert`、Tab / Shift+Tab 焦点陷阱、Esc / 取消 / 浏览器后退 / `hashchange` / 页面内「返回大厅」的清理与 storage 逐字节不变、取消后与成功重绘后的焦点回归、`role=status` 播报「已导入 N 个键」、单层 `alertdialog` 与零网络）。`mobile`（Pixel 7）项目运行 `tests/e2e/minesweeper.mobile.spec.ts` 的 Chromium 8 视口矩阵，并覆盖窄屏边界用例（用计算样式钉住短窄查询的 min-width / max-width / max-height 边界），另运行 `tests/e2e/report-card.mobile.spec.ts` 的战报手机端用例（其中 2048 显式覆盖空存储新纪录与预置更高 normal 档纪录时「无路可走」两种结算，与 WebKit 共用 `tests/e2e/report-card-mobile-cases.ts`），以及 `tests/e2e/records.mobile.spec.ts` / `tests/e2e/records-record.mobile.spec.ts` 的战绩册用例（与 WebKit 共用 `tests/e2e/records-cases.ts` / `tests/e2e/records-record-cases.ts`，含最高分区、320×640 无重叠 / 无横向滚动、44px CTA、清空边界与零网络）、`tests/e2e/daily.mobile.spec.ts` 的每日一局手机端用例（与桌面 `tests/e2e/daily.spec.ts` 及 WebKit 共用 `tests/e2e/daily-cases.ts`），`tests/e2e/pwa-offline.mobile.spec.ts` 的 PWA 离线入口用例（与桌面 `tests/e2e/pwa-offline.spec.ts` 及 WebKit 入口共用 `tests/e2e/pwa-offline-cases.ts`）、`tests/e2e/save-import-a11y.mobile.spec.ts` 的导入确认层可访问性用例（与桌面 `tests/e2e/save-import-a11y.spec.ts` 共用 `tests/e2e/save-import-a11y-helpers.ts`）。桌面与两个手机入口的布局、下载 helper 共用 `tests/e2e/report-card-page.ts`，战绩册的 seed / 网络探针 / 深链 / 清空断言共用 `tests/e2e/records-page.ts`。`tests/e2e/challenge.spec.ts` 在桌面运行挑战闭环的 2 条用例，`mobile` 项目的 `tests/e2e/challenge.mobile.spec.ts` 与 WebKit 手机入口 `tests/e2e/challenge.mobile.webkit.spec.ts` 都只调用共享模块 `tests/e2e/challenge-cases.ts` 的 `defineChallengeCases()`，三套入口不复制断言。镇煞幽灵同场的桌面闭环另由 `tests/e2e/zhen-sha-ghost.spec.ts` 覆盖：固定 tick 录制 → 结算同时出现「再打这个影子」与「复制幽灵链接」，回放链接等于复制链接的 `?ghost=` hash → 全新 browser context 打开 `?ghost=` → 领先 / 反超文案与绘制 → 结算「你比他快 0.5 秒」/「他先倒下」；回放模式结算只有对比、不出现这两个动作；空 / 损坏 / 跨游戏 code 只显示 `ghost-notice`，主游戏照常可玩，全程零 fetch / XHR / WebSocket 且无 console error。`#/ghosts` 幽灵墙由桌面 `tests/e2e/ghosts.spec.ts`、Pixel 7 `tests/e2e/ghosts.mobile.spec.ts` 与 WebKit 入口 `tests/e2e/ghosts.mobile.webkit.spec.ts`（iPhone SE (3rd gen) 375×667）覆盖，三处都调用共享 `tests/e2e/ghosts-cases.ts` 的 `defineGhostsCases()` 与 `defineHubGhostEntryCases()`：预置账本按 at 倒序显示日期 / 结果 / 用时，空态说明如何留下第一道幽灵，点「再打一局」进入 `?ghost=` 并出现 `ghost-row`；大厅空账本不渲染 `hub-ghost`，预置账本后只显示最近一条结果 / 用时，点击或键盘 Enter 进入该局 `?ghost=` 并出现 `ghost-row`，320×640 无横向滚动且大厅回放入口 ≥44px；二次确认只删除 `playground:v1:ghost.history`，320×640 无横向滚动且「再打一局」「清空」≥44px，全程零 fetch / XHR / WebSocket 且无 console error。大厅的三条「本机幽灵」用例（`defineHubGhostEntryCases()`，由桌面 `tests/e2e/ghosts.spec.ts`、Pixel 7 `tests/e2e/ghosts.mobile.spec.ts` 与 WebKit `tests/e2e/ghosts.mobile.webkit.spec.ts` 接线）在首次导航前调用同一个 `installNetworkProbe(page)`，并在结尾用 `expectZeroNetwork` 断言全程零 fetch / XHR / WebSocket，同时保留原有的 console error 断言。
- `mobile-webkit` 项目使用 `devices['iPhone SE (3rd gen)']`（WebKit 引擎），运行 `tests/e2e/minesweeper.webkit.spec.ts` 冒烟、`tests/e2e/minesweeper.narrow.webkit.spec.ts` 的 WebKit 4 视口矩阵（环境假设用例另记录真实 tap 的 pointerdown / pointerup / click，要求 pointerdown 的 touch id 与 release click 的 mouse id 不同，并断言注入形状与真实一致），以及复用共享用例模块的手机端用例：`tests/e2e/framework.mobile.webkit.spec.ts`（共享 `tests/e2e/framework-mobile-cases.ts`）、`tests/e2e/minesweeper.mobile.webkit.spec.ts`（轻点 / 长按 / 双指针 / 取消与重开焦点，并断言长按未插旗 / 已插旗格只切换一次旗标且不翻开，共享 `tests/e2e/minesweeper-mobile-touch-cases.ts`，并接线共享 `tests/e2e/settlement-achievement-cases.ts` 的 `defineMinesweeperSettlementAchievementCases()`；键盘闭环共享 `tests/e2e/minesweeper-keyboard-cases.ts` 的 `defineMinesweeperKeyboardCases()`，覆盖仅键盘起步 / 方向键与边界钳制 / KeyF / Enter / Space / seed 通关 / 320×640 / 零网络以及长按与 44px 首屏契约回归，桌面与 Chromium 手机入口同样接线）、`tests/e2e/minesweeper.difficulty.mobile.webkit.spec.ts`（触屏难度预设与自定义表单，共享 `tests/e2e/minesweeper-difficulty-mobile-cases.ts`）、`tests/e2e/snake-pixels.mobile.webkit.spec.ts`（贪食蛇三端共享的 canvas 像素用例：READY 棋盘 / 蛇头 / 蛇身 / 固定果实 / 叶片，以及移动后与吃固定果实后的像素签名变化，共享 `tests/e2e/snake-pixels.ts` 的 `defineSnakePixelCases()`；桌面入口 `tests/e2e/snake-pixels.spec.ts`，Chromium 手机入口 `tests/e2e/snake-pixels.mobile.spec.ts`）、`tests/e2e/snake.mobile.webkit.spec.ts`（D-pad 触屏、触屏 / 键盘混用、暂停与死亡重开，共享 `tests/e2e/snake-mobile-cases.ts`）、`tests/e2e/tetris.mobile.webkit.spec.ts`（触屏按钮移动 / 旋转 / 暂停 / 硬降、堆顶结束与重开，共享 `tests/e2e/tetris-mobile-cases.ts`）、`tests/e2e/2048.mobile.webkit.spec.ts`（滑动开始 / 合并计分 / 新纪录与无路可走两种结算 / 无横向溢出，共享 `tests/e2e/2048-mobile-cases.ts`；另接线 `tests/e2e/2048-resume-cases.ts` 的三端共享续玩用例）、`tests/e2e/breakout.mobile.webkit.spec.ts`（拖动挡板 / 无横向溢出，共享 `tests/e2e/breakout-mobile-cases.ts`；另接线 `tests/e2e/breakout-resume-cases.ts` 的三端共享续玩用例）、`tests/e2e/challenge.mobile.webkit.spec.ts`（挑战闭环：结算发起挑战 / 复制链接 / 全新页面同 seed 重放并比较胜负 / 再挑战；非法与跨游戏 code 回退、主 CTA ≥44px、320×640 无横向滚动、零网络请求且不安装 `window.__playground`，共享 `tests/e2e/challenge-cases.ts`）、`tests/e2e/daily.mobile.webkit.spec.ts`（每日一局：固定 2026-12-08 时钟的大厅「今日一局」→ `#/daily` → seed 经 `?daily=` 透传 → 固定胜利只写一次打卡，次日轮换到贪食蛇并形成连续 2 天，重放不覆盖首次写入；320×640 首屏、44px CTA、零网络请求与损坏存储回退，共享 `tests/e2e/daily-cases.ts`）、`tests/e2e/report-card.mobile.webkit.spec.ts`（5 款共享保存点击下载 1080×1440 PNG、2048 空存储新纪录与预置更高 normal 档纪录时「无路可走」两种结算、镇煞唯一保存控件、5 条合法 / 11 条非法深链与 320×640 布局，共享 `tests/e2e/report-card-mobile-cases.ts`）、`tests/e2e/records.mobile.webkit.spec.ts`（记录页 seed / 深链 / 再玩一局 / 最高分区 12 值 / 320×640 无重叠 / 清空只删本键 / 刷新保留 / 零网络，共享 `tests/e2e/records-cases.ts`）、`tests/e2e/records-record.mobile.webkit.spec.ts`（固定胜利只写一条记录且结算 / 重开零网络请求，共享 `tests/e2e/records-record-cases.ts`）、`tests/e2e/settings.mobile.webkit.spec.ts`（设置页闭环：顶栏进入、默认值、三项修改与刷新保持、`sound-toggle` 双向同步、motion 四种组合的 `data-motion` 与减弱过渡、可观测 `AudioContext` 桩下音量 50 相对 100 的 gain 减半与音量 0 静音、320×640 与 44px / 零网络，共享 `tests/e2e/settings-cases.ts`）、`tests/e2e/achievements.mobile.webkit.spec.ts`（成就墙：预置进度摘要 / 18 枚徽章 / 记录页入口 / 大厅卡片进度 / 导出导入往返，共享 `tests/e2e/achievements-cases.ts`）、`tests/e2e/pwa-offline.mobile.webkit.spec.ts`（PWA 离线入口：在线预热并等待 Service Worker 控制，断网冷启动大厅、每日一局、六款游戏与联机离线提示，断言构建缓存与预缓存清单完整且不缓存 `/ws`，共享 `tests/e2e/pwa-offline-cases.ts`）和 `tests/e2e/2048-ready-determinism.webkit.spec.ts`（两次全新 WebKit 进程重跑 2048 READY，要求两跑 sha256 一致，并观察 overlay 隐藏 / 恢复接缝执行）、`tests/e2e/ghosts.mobile.webkit.spec.ts`（幽灵墙与大厅「本机幽灵」共享用例：最新在前 / 空态 / 回放 / 二次确认只删 `playground:v1:ghost.history` / 320×640 与 44px / 零网络，共享 `tests/e2e/ghosts-cases.ts`）以及 `tests/e2e/zhen-sha.mobile.webkit.spec.ts`（镇煞固定胜利结算：结算层命中结算内容而非 sticky 页眉、结算卡与三个动作在 375×667 首屏内且触控目标 ≥44px、触屏保存非空 1080×1440 PNG 并释放 object URL；并接线共享 `tests/e2e/settlement-achievement-cases.ts` 的 `defineZhenShaSettlementAchievementCases()`；键盘闭环共享 `tests/e2e/zhen-sha-keyboard-cases.ts` 的 `defineZhenShaKeyboardCases()`，覆盖仅键盘格挡 / 蓄势 / 棍击打到结算、短按只格挡、聚焦交互控件保留原生激活、`repeat` 不重复触发、固定步长 `?debug=1` 键盘通关、375×667 三动作首屏与既有结算动作回归、全程零 fetch / XHR / WebSocket 且无 console error，桌面 `tests/e2e/zhen-sha.spec.ts` 与 Chromium 手机入口 `tests/e2e/zhen-sha.mobile.spec.ts` 同样接线）。六款游戏的手机端入口（`snake` / `tetris` / `2048` / `breakout` / `minesweeper` / `zhen-sha` 的 `.mobile.webkit.spec.ts`）都只接线各自共享的 `<id>-resume-cases.ts`，除普通续玩外还在 mobile-webkit 断言挑战局（镇煞另含幽灵回放）不读写删任何 `.run` 键且无续玩入口、损坏 `.run` 自愈只删本键且其它 `playground:v1:` 键逐字节不变、`?daily=<不匹配日期>` 不显示续玩入口且不改写或删除原键；滑动与拖动统一由 `tests/e2e/touch-input.ts` 注入；该模块只保留 `Page` / `Locator` 手势适配层，常量、类型与 `dispatchTouchPointerEvent` 直接 re-export 自截图脚本共用实现 `scripts/lib/touch-input.mjs`。
- Chromium 8 视口与 WebKit 4 视口矩阵的归属保持不变；截图脚本也提供 WebKit 模式，命令与引擎 / 视口 / 主题记录见 [screenshots/README.md](./screenshots/README.md)，Chromium 模式无回归。
- 存档导出 / 导入的三套入口只接线：桌面 `tests/e2e/save-transfer.spec.ts`、Chromium 手机 `tests/e2e/save-transfer.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/save-transfer.mobile.webkit.spec.ts` 都只调用共享模块 `tests/e2e/save-transfer-cases.ts` 的 `defineSaveTransferCases()`，不复制断言。共享用例覆盖上下文 A 预置 `report.history` / `daily.history` / `snake.highscore`、四款游戏的难度键与 12 个 `playground:v1:<gameId>.best.<difficulty>` 键后从 `#/records` 导出，断言导出 `keys` 包含这 12 个分档键且键值逐字节一致；再在全新空上下文导入并读回 `#/records`、`#/daily` 连续天数与最高分，断言导入后的 `playground:v1:` 键值逐字节一致且 12 个 `records-best-<gameId>-<difficulty>` 值逐项还原；随后导入仅含旧 `snake.highscore` / `2048.best` 的旧存档，断言贪食蛇与 2048 只有普通档回退到旧值、其余档为 0，俄罗斯方块与打砖块三档均为 0；再导入非法 / 负值存档，断言 12 个最高分值全部显示 0；损坏 / 越界文件被拒绝且 storage 不变，全程零 fetch / XHR / WebSocket；Chromium 桌面与 Pixel 7 必须通过，WebKit 若受下载或文件选择 API 限制可显式 `test.skip` 并写明具体原因与真实 Safari 需人工验收，不得把 skip 写成通过。导入确认层的可访问性另由桌面 `tests/e2e/save-import-a11y.spec.ts` 与 Chromium 手机 `tests/e2e/save-import-a11y.mobile.spec.ts` 覆盖，两者只接线并共用 `tests/e2e/save-import-a11y-helpers.ts` 的 `defineSaveImportA11yCases()`。

**PWA 离线语义**（#873）：

1. **首次在线访问才建立缓存**：首次必须在线访问，并等到 Service Worker 安装完成、控制页面后，缓存才可用于断网冷启动；首次就断网冷启动不可用，必须先在线打开一次。
2. **离线可玩范围**：六款游戏（贪食蛇 / 俄罗斯方块 / 2048 / 打砖块 / 扫雷 / 镇煞）与 `#/daily` 在断网后冷启动可玩，路由所需 chunk 随安装预缓存，不要求先逐条路由在线访问。
3. **联机扫雷只降级**：`#/online/minesweeper` 断网只显示降级提示，不自动恢复重连；恢复不在本单范围。
4. **更新语义**：新版本安装完成并进入等待状态后，页面显示「新版本已就绪」提示；用户点「刷新升级」才向等待中的 worker 发送 `PWA_SKIP_WAITING` 消息并让它调用 `skipWaiting`，且只重载当前标签页；「稍后」只在当前页面会话隐藏提示，其他标签页不自动重载；`cacheName` 变化仍是版本信号；刷新升级后六款游戏续玩可恢复，离线冷启动不退化，且不新增存储键或页面请求。
5. **不缓存范围**：`/ws`、非 GET 请求与跨域请求都不缓存。

三套入口 `tests/e2e/pwa-offline.spec.ts`（桌面 Chromium）、`tests/e2e/pwa-offline.mobile.spec.ts`（Pixel 7）与 `tests/e2e/pwa-offline.mobile.webkit.spec.ts`（WebKit）只接线，全部断言共用 `tests/e2e/pwa-offline-cases.ts`；Playwright WebKit 通过不等于真实 iOS Safari 的离线验收，WebKit 入口若必须 `test.skip`，要在测试文件写明 skip 原因并注明真实 iOS 需人工验收。

真实 Service Worker 更新提示由桌面 `tests/e2e/pwa-update.spec.ts`、Chromium 手机 `tests/e2e/pwa-update.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/pwa-update.mobile.webkit.spec.ts` 三个入口只接线，全部断言共用 `tests/e2e/pwa-update-cases.ts` 的 `definePwaUpdateCases()`：测试静态服务夹具 `tests/e2e/pwa-update-server.ts` 先提供真实生产构建产物作为 v1，再用真实 Service Worker 模板与 `scripts/generate-pwa.mjs` 生成带新缓存名的 v2，断言提示仅在真实等待更新时出现、文案与两个按钮可访问且命中区域 ≥44×44、1440×1000 与 320×640 无横向滚动且不遮挡「设置」/ announcer / 主要游戏控件、出现不抢焦点且 Tab 可达并离开两按钮、「稍后」不换班不刷新且刷新后等待更新仍在则再次提示、「刷新升级」立即禁用且只重载一次并切到 v2 缓存，另覆盖真实升级后六款游戏普通与每日续玩入口恢复精确状态、挑战与幽灵不读写任何 `.run` 键、双标签页仅点击标签重载一次而另一标签退出等待态且不改写 `playground:v1:` 键并在手动刷新后切到新版本、无等待更新时离线冷启动不提示，以及升级到 v2 缓存后六款游戏与 `#/daily` 仍可离线冷启动，全程零页面 fetch / XHR / WebSocket 与零 console error，三端均不新增 skip。

首次运行需要安装两个引擎：

```bash
npx playwright install chromium webkit
npm run test:e2e        # 全部项目：Chromium 桌面 + Pixel 7 + mobile-webkit
npm run test:e2e:webkit # 只跑 mobile-webkit
```

实测差异与处理方式：

- **动态地址栏与 `dvh`**：Playwright 不模拟 iOS 动态地址栏；`100dvh` 等于模拟视口内高（与 Chromium 一致），真实 Safari 地址栏伸缩仍需真机验收。
- **安全区**：iPhone SE (3rd gen) 模拟下 `env(safe-area-inset-*)` 为 0px，刘海 / Home 指示条安全区未被模拟。
- **字体度量**：Linux WebKit 回退字体使「返回大厅」文本比 Chromium 宽约 3%（68.33px vs 66.45px）；契约断言元素边界而非固定文本宽度。
- **触屏媒体查询**：`any-pointer: coarse` 在两套模拟下都命中，touch-hint 与紧凑重开入口都会渲染。
- **长按 / 双指针 / 滑动 / 拖动注入**：Playwright 没有跨引擎的「保持按住」触摸 API，WebKit 也没有 CDP；`scripts/lib/touch-input.mjs` 是 e2e 与截图脚本共用的唯一触摸注入实现，release-click 的固定形状由该模块的 `releaseTouchClick` 统一提供（pointer id 1、`pointerType: 'mouse'`、`detail: 1`、`buttons: 0`），`touchLongPress` 与 e2e 的 `endTouch({ click: true })` 都调用它；`tests/e2e/touch-input.ts` 只保留 Playwright `Page` / `Locator` 手势适配层并 re-export 其常量、类型与 `dispatchTouchPointerEvent`，两者在 Chromium 与 WebKit 两端统一派发同语义的 `PointerEvent`（pointerdown / pointermove / pointercancel / pointerup 与 release click），所以测试与截图都不再依赖 `newCDPSession` 或 `Input.dispatchTouchEvent`。产品代码不分叉，差异只在测试 / 截图注入层；真实轻点仍用 `page.touchscreen.tap`，WebKit 环境假设用例会记录真实 tap 的 pointerdown / pointerup / click，断言 pointerdown 的 touch id 2 与 release click 的 mouse id 1、pointerType 差异，并断言注入事件与真实形状一致，防止注入形状与引擎实际行为漂移。
- **真实 iOS**：CI 没有 iOS Safari / 真机，触屏手感、安全区与渲染像素仍需人工验收；WebKit 模拟通过不代表 iOS Safari 已完全兼容。

## 13. 环境与命令

```bash
npm install
npx playwright install chromium webkit  # e2e 需要 Chromium 与 WebKit
npm run dev        # http://localhost:5173
npm run build
npm run preview
npm run docs:counts:write   # 生成单测计数：默认跑 test:unit，或用 --report 复用已有 Vitest JSON 报告
npm run verify:doc-counts   # 校验三份文档记录的单测计数（基线 unitTests 由 npm run score 复核）
npm run budget:docs:write   # 构建后按 dist/ 生成 README 预算数字、第 14 节预算数字与 docs/score-baseline.json 的 entryGzipBytes / totalJsGzipBytes；commit=never，PR 只生成不提交，合并后 doc-counts-sync 写回 main
npm run check:score-baseline # 构建后校验 docs/score-baseline.json 的 entryGzipBytes / totalJsGzipBytes 与 dist/ 实测完全相等
npm run ci:container        # 固定 Playwright 镜像内按调用者 uid/gid 跑 CI，默认顺序为 install → install:pre-commit → pre-commit → typecheck → lint → test:unit → verify:doc-counts → verify:screenshots:doc-dims → verify:screenshots:sha256 → verify:screenshots:webkit → build → check:pages-build → check:pwa → check:budget → check:budget-docs → check:score-baseline → score；install 只在依赖缺失或 lock 标记不一致时执行 npm ci；install:pre-commit 从仓库内 scripts/precommit/ 的离线资产（manifest.json 逐文件校验 get-pip.py 与 wheelhouse/*.whl 的 sha256）离线安装固定 pre-commit==4.7.0、不访问 bootstrap.pypa.io，pre-commit 跑 --all-files --show-diff-on-failure；test:unit 同时写 test-results/vitest-report.json，verify:doc-counts 用 --report 复用该报告；build 后的六项门禁（含 score）读取 dist/；--e2e 追加 test:e2e → check:e2e-flakes；WebKit 窄屏 smoke 为远端专属例外，不在本地入口；--steps 只跑列出步骤，--dry-run 只打印 docker 命令；仓库外本地源用 CI_PRE_COMMIT_SOURCE_DIR 覆盖并以只读挂载传入
npm run deps:worktree       # 为生成的工作树建立/复用共享 node_modules 缓存（<workRoot>/.node_modules-cache/<lockHash>/node_modules），并硬链接进当前工作树；--status / --dry-run 只读，--prune 清理无引用缓存
npm run reclaim:root-owned  # 回收工作树根下 root 拥有的产物（常见为 dist/、test-results/、node_modules/.vite/ 等全部命中路径）：先在宿主统计，再在固定容器内把命中路径 chown 给调用者；--root 指定根目录（默认 $HOME/dsh-3090/work），--dry-run 只统计
npm run plan:check-scope    # 读取 .plan/tasks.json（可用第一个位置参数覆盖），按 scripts/lib/generated-artifacts.mjs 的生成产物清单校验 1..6 条子任务的 scope
```

`plan:check-scope`（`scripts/check-plan-scope.mjs`）在拆解阶段校验 `.plan/tasks.json`：任务 scope 精确列出仓库中存在的 `X.mjs` 或 `X.js`、且同目录存在 `X.d.mts` 声明文件时，必须同时覆盖该 `X.d.mts`（目录前缀同时覆盖两者时不报错），文件存在性以仓库根（CLI 当前工作目录）为准；任务命中 `commit=with-change` 生成产物但 scope 缺路径时退出 1，并打印缺失路径与该产物的同步 / 校验命令。覆盖方式按 `scopeCoverage` 区分：`scopeCoverage='self'` 的 `e2e-test-counts` 必须由命中任务自身 scope 覆盖全部 paths，不能交给下游收尾任务——触及 `tests/e2e/` 或 `playwright.config.ts` 的任务必须在自身 scope 显式列出全部 e2e 计数路径（`README.md`、`docs/framework.md`、`docs/snake-design.md`、`tests/unit/e2e-doc-counts.test.ts`、`tests/unit/browser-coverage-docs.test.ts`、`tests/unit/snake-design-docs.test.ts`）；`scopeCoverage='self-or-downstream'` 的其他 with-change 产物可由命中任务自身或 `depends_on` 传递闭包内的收尾同步任务覆盖。任务验收标准 `acceptance` 要求跑通 `test:unit`（含「单测」）或 `ci:container` 时对应该任务 scope 命中的全部 `commit=with-change` 产物；命中时该任务必须在自身 scope 覆盖对应产物的全部 paths，与 `scopeCoverage='self'` 同口径，不能由 `depends_on` 下游收尾任务代缴；未要求这些检查时仍按各产物自身的 `scopeCoverage` 规则覆盖。`commit=never` 的单测计数（含 `docs/snake-design.md`）只提示「CI 生成、PR 不提交」；预算数字与基线精确字节同样是 `commit=never` 生成产物（由 `npm run budget:docs:write` 按 `dist/` 生成、PR 只生成不提交、合入 main 后由 `doc-counts-sync` 写回 main），`check:budget-docs` 与 `check:score-baseline` 仍是防漂移校验命令但不再要求 scope 覆盖。退出码 0 通过、1 规则不满足、2 文件缺失 / 坏 JSON / 用法错误；`-h` / `--help` 打印完整用法与默认路径。

这三条命令覆盖 #520 的完整磁盘链路：容器默认以 root 写产物，宿主用户删不掉 `dist/`、`test-results/`、`node_modules/.vite/`；每棵生成工作树各复制一份 `node_modules` 会让磁盘随任务数线性增长。`ci:container` 让容器步骤以调用者 uid/gid 运行，`deps:worktree` 让同一 lock 指纹的工作树共享依赖缓存（缓存根为 `<workRoot>/.node_modules-cache/`），`reclaim:root-owned` 在清理前回收历史 root 产物。边界：宿主侧 prepare 不在本仓库内，部署侧仍需调用这些脚本；它们不会自动执行，本仓库也不会在构建或测试时隐式调用。

`ci:container` 的 `install:pre-commit` 默认从仓库内 `scripts/precommit/` 的离线资产安装固定 `pre-commit==4.7.0`：启动容器前按 `manifest.json` 逐文件校验 `get-pip.py` 与 `wheelhouse/*.whl` 的 `sha256`，校验通过后容器内只使用本地源离线安装，不再访问 `bootstrap.pypa.io` 或 PyPI。需要改用仓库外的本地源时，可用 `CI_PRE_COMMIT_SOURCE_DIR` 覆盖为同样含 `manifest.json`、`get-pip.py` 与 `wheelhouse/` 的目录：仓库内路径映射到 `/work`，仓库外宿主目录以只读挂载传入容器。远端 CI 的 `verify` job 行为不变，仍由 `.github/workflows/ci.yml` 的 `Install pre-commit` 安装固定 `pre-commit==4.7.0`（缓存键不变）。

Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`（受 jsdom 30 的 Node engines 约束）。CI（`.github/workflows/ci.yml`）按 `npm ci` → `pre-commit` → `typecheck` → `lint` → `test:unit` → `Generate doc test counts` → `verify:doc-counts` → `verify:screenshots:doc-dims` → `verify:screenshots:sha256` → `build` → `Pages build check` → `check:pwa` → `check:budget` → `budget:docs:write` → `check:budget-docs` → `check:score-baseline` → `score` → `test:e2e` → `check-e2e-flakes` → WebKit 窄屏截图的顺序执行；`Unit tests` 产出的 Vitest JSON 报告同时供 `Generate doc test counts` 与 `verify:doc-counts` 复用，不重跑单测；PR 路径只让生成器写工作区、不提交，合入 main 后 `doc-counts-sync` 重跑生成与校验并只提交 `README.md`、`docs/framework.md`、`docs/snake-design.md`、`docs/score-baseline.json` 四个生成产物文件（单测计数、预算数字与基线精确字节）。三份文档计数是生成产物，子任务不再修改它们；README「验证」段与第 14 节的预算数字以及 `docs/score-baseline.json` 的 `entryGzipBytes` / `totalJsGzipBytes` 精确字节是 `commit=never` 生成产物，由 `npm run budget:docs:write` 按 `dist/` 生成，PR 只生成不提交（CI 工作区准备步骤 `Generate budget docs`），合并后由 `doc-counts-sync` 写回 main；`check:score-baseline` 在 `check:budget-docs` 之后、`score` 之前只读 `dist/` 与基线，要求两个精确字节字段与实测完全相等，不传 `--update`、不设 `continue-on-error`；`score` 内部的 `verify:doc-counts` 未传 `--report`，会按 score 现有的采集语义再跑一次单测，`score` 步骤只与 `docs/score-baseline.json` 对比、不传 `--update`，基线退化直接让 job 失败；`verify` 直接运行在固定 tag + digest 的官方 Playwright 镜像里（内置 Chromium / WebKit 与系统依赖），不再在运行时安装浏览器。另有独立的 `pr-evidence-links` job：仅在 `pull_request` 事件触发，先 checkout 与 setup-node（Node 24），再运行 `npm run check:pr-evidence-links -- --check-urls`（`GITHUB_TOKEN` 使用顶层 `pull-requests: read` 权限，不设 `continue-on-error`），并且与 `verify` 之间不设 `needs`；它不在 `verify` 的上述顺序中，失败不会短路 `verify` 的后续门禁，但整个 workflow 仍因该 job 失败而失败。

### 13.1 GitHub Pages 部署

站点地址为 <https://yeahdongcn-mk2.github.io/playground/>，Pages 开通后可用，由每次 push 到 `main` 触发的 [`.github/workflows/deploy-pages.yml`](../.github/workflows/deploy-pages.yml) 自动构建与发布：`build` job 先构建并校验产物没有越出 `/playground/`，上传 artifact 后由 `deploy` job 的 `actions/deploy-pages@v4` 发布。构建与校验命令：

```bash
PAGES_BASE_PATH=/playground/ npm run build
PAGES_BASE_PATH=/playground/ node scripts/check-pages-build.mjs --dist dist
```

两条示例命令都不额外传 `--base`，base 只由 `PAGES_BASE_PATH` 决定：`vite.config.ts` 用它设置 Vite `base`，PWA 的 manifest、precache 清单与 Service Worker 注册也按同一来源适配；构建仍走仓库现有的 `npm run build` 脚本。`check-pages-build.mjs` 只读 `dist/`，校验页面资源、预缓存与 web app manifest 的 URL 都在 `/playground/` 内，失败时退出非 0。

唯一人工前置是在仓库 Settings → Pages → Source 选择「GitHub Actions」；若尚未开通，`deploy` job 会在 `actions/deploy-pages@v4` 报 HTTP 404（`Not Found: Ensure GitHub Pages has been enabled`），工作流保持失败变红，不静默跳过，遇到这个失败先检查 Pages 是否已开通。开通后用 `gh run list --workflow deploy-pages.yml` 查看 push `main` 的运行结论，用 `gh run view <run-id> --log` 检查 `deploy` 输出，打开站点地址走一遍六款游戏，断网冷启动验证 PWA 离线入口，并连续两次 push `main` 确认可以重复部署。

## 14. 性能与已知限制

- 大厅首屏不包含任何 2D 引擎；当前所有 2D 游戏都使用自研 Canvas 2D 运行时，旧 Phaser 适配层与依赖已移除，本地构建不再产出 Phaser chunk；扫雷与镇煞等 DOM 游戏不加载任何 2D 引擎。
- 入口 JS 约 28.79 KB gzip；`check:budget` 断言入口不含引擎标记（Phaser.Game/Scene/AUTO、THREE.）且 ≤50 KB gzip，全部 JS chunk 合计 ≤180 KB gzip（当前约 174.39 KB gzip），并匹配 `dist/assets/zhen-sha-view-*.js` 要求合计 ≤35 KB gzip（当前约 16.13 KB gzip）；当前文件名 `zhen-sha-view-DrN0QS1v.js`：0 个匹配视为失败并提示先 `npm run build`，多个匹配按合计而不是只取第一个；所有 gzip 数字统一由 `node:zlib` 的 `gzipSync` 默认级别测得，Vite build 输出的 gzip 列不是门禁输入。
- `check:score-baseline` 在构建后把 `docs/score-baseline.json` 的 `entryGzipBytes` / `totalJsGzipBytes` 与 `dist/` 实测逐字节比较（`score` 的 KB 四舍五入会隐藏几字节的基线漂移），不一致时退出 1 并提示 `npm run score -- --update` 重建基线。
- README「验证」段与本节预算数字、`docs/score-baseline.json` 的 `entryGzipBytes` / `totalJsGzipBytes` 精确字节是 `commit=never` 生成产物：由 `npm run budget:docs:write` 按 `dist/` 生成，PR 只生成不提交（CI 工作区准备步骤 `Generate budget docs`），合并后由 `doc-counts-sync` 写回 main；`check:budget-docs` 与 `check:score-baseline` 仍按 `dist/` 校验防漂移。
- 3D 尚未实现，Three.js 只在文档与目录层面预留。
- 空白示例只演示框架能力；`src/games/snake/`、`src/games/tetris/`、`src/games/2048/`、`src/games/breakout/`、`src/games/minesweeper/` 与 `src/games/zhen-sha/`（镇煞）是完整玩法参考（规则引擎、渲染器、响应式视图、测试）。扫雷与镇煞是 2 款纯 DOM 参考，其余四款使用 Canvas 2D 运行时。
- 打砖块固定 480×720 逻辑球场与 10 列砖块，没有道具、多球或在线排行榜；难度曲线由砖块行数与球速控制。
- 扫雷提供初级 / 中级 / 高级三档预设与 5–30 行、5–30 列的自定义棋盘；没有撤销、问号标记、道具或在线排行榜。
- Lint 使用 oxlint 而不是 ESLint：TypeScript 7 暂无 JS Compiler API，`typescript-eslint` 的 peer 范围也尚未覆盖 TS 7；oxlint 负责 `src` / `tests` / `scripts` / `server` / `evidence` 的 JS/TS 语法与常见规则，error 与 warning 都会让 `npm run lint` 失败（warning 经 `--deny-warnings` 升级），目录边界由本地脚本 `scripts/check-boundaries.mjs` 补足，边界检查失败同样返回非 0。
- 手机端使用 Playwright 的 Chromium / WebKit 设备模拟：扫雷窄屏首屏契约已在 Chromium 8 视口与 WebKit 4 视口验证，framework 手机端、扫雷触屏手势 / 触屏难度表单以及贪食蛇、俄罗斯方块、2048、打砖块、幽灵墙 / 大厅「本机幽灵」与战报的手机端 spec 也已在两引擎运行，四个 WebKit 视口都断言重开入口在首屏内，但 WebKit 不等于 iOS Safari（不模拟动态地址栏与安全区），真实触屏手感与 iOS 渲染仍需人工验收。2048 与 breakout 的手机端 spec 也已在两引擎运行。战报三项目用例分别为桌面 `tests/e2e/report-card.spec.ts`、Chromium 手机 `tests/e2e/report-card.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/report-card.mobile.webkit.spec.ts`；两个手机入口共用 `tests/e2e/report-card-mobile-cases.ts`，桌面与手机共用 `tests/e2e/report-card-page.ts`。截图脚本的 WebKit 模式覆盖大厅、空白画布、扫雷（含窄屏矩阵与成绩榜）、贪食蛇、2048 与打砖块的稳定场景；俄罗斯方块只有 e2e 覆盖、没有截图脚本。扫雷窄屏契约的边界是最低支持视口 320×640（高度 <640 不保证）；宽度 ≥340px 且高度 ≥640px 时 81 格 ≥36×36px，320–339px 为几何降级区间（每格 ≥34×34px），因为 9×36px 加边框与 gap 无法放进 320px；矩阵外组合（例如 375×640、400×667）不承诺重开入口在首屏内，列数 >9 的大棋盘只按比例缩小并显示中文降级提示（#86）、不再保证 36px。
