# Playground Arcade

Playground Arcade 是一个打开浏览器就能玩的网页游戏厅：六款完整游戏——贪食蛇、俄罗斯方块、2048、打砖块、扫雷与镇煞——不用安装，打开就玩。

![Playground Arcade 大厅首屏：镇煞主推区与六款游戏入口](docs/screenshots/readme-hero-1440x1000.png)

六款游戏，各有各的玩法：

- **贪食蛇**：吃果实让蛇变长并加速，撞墙或撞到自己就结束。
- **俄罗斯方块**：旋转、移动下落的七种方块，消行得分并越玩越快。
- **2048**：滑动合并相同的数字，在 4×4 棋盘上凑出 2048 并刷新最高分。
- **打砖块**：左右移动挡板接住小球，打光砖块过关。
- **扫雷**：根据数字推断雷的位置，翻开全部安全格获胜。
- **镇煞**：轻点格挡杀招、长按蓄势，破防后松手一棍定胜负。

## 为什么这个仓库特别

每一行代码、每一次评审、每一次合并都由自动化流水线完成，人只做产品和方向。

这是一个真实的流水线试验场：需求拆解、实现、测试、截图与评审都由自动化流水线推进，仓库里的 issue、PR、检查记录和截图证据都是它真实运行留下的痕迹。

## 游戏与框架总览

![贪食蛇游戏中](docs/screenshots/after-snake-playing.png)

![打砖块游戏中](docs/screenshots/after-breakout-playing-desktop.png)

![扫雷游戏中](docs/screenshots/after-minesweeper-playing-desktop.png)

- **共享外壳**：Hash 路由、大厅、加载 / 错误态、音效开关、命名空间存储与可访问性约定。
- **设置与偏好**：顶栏「设置」入口（`data-testid="enter-settings"`）进入 `#/settings` 设置页，集中管理四项设置：音量 0–100、动画「跟随系统」/「始终减弱」（默认跟随系统，既有行为不变）与音效开关、正文大小「标准」/「大」/「特大」（默认标准）。四项分别存于本机 `playground:v1:settings.volume`（默认 `100`）、`playground:v1:settings.motion`（默认 `system`）、`playground:v1:settings.sound`（默认 `on`）与 `playground:v1:settings.textScale`（默认 `normal`），缺失或非法值回退默认且不写回脏值；改动即时生效并在刷新后保持，全程无网络、无账号，存档导出 / 导入往返后设置同样立即生效。设置页另有「本机数据」卡：`data-testid="settings-reset"` 按钮「清空本机数据」可一键清空本机数据，只清本机 `localStorage` 的 `playground:v1:` 前缀且不清 Service Worker 缓存；以 `aria-expanded` 标记 `data-testid="settings-reset-confirm"` 二次确认区，说明会删除本机最高分、战绩册、每日打卡、成就、幽灵、未完成续玩与设置且不碰其他应用数据；`settings-reset-confirm-yes`「确认清空」经可选的 `SettingsPageOptions.clearLocalData` 注入回调（未注入时走 `src/share/local-data-reset.ts` 共享契约）调用一次并立即禁用，成功由 `role="status"` 的 `settings-reset-status` 播报已清空条数并立即恢复默认值（音效 on / 音量 100 / 动画 system / 正文大小 标准）且同步外壳（顶栏喇叭按钮、`html[data-motion]` 与 `html[data-text-scale]`），失败由 `role="alert"` 的 `settings-reset-alert` 播报失败；`settings-reset-cancel`「取消」或 Escape 只收起确认区并把焦点归还 `settings-reset`，取消 / Escape 不删任何键。确认前不调用清空或删除任何键，全程不刷新、不导航、不发网络请求，不新增存储键或网络请求。主题 / 键位自定义仍不做。设置契约与实现见 [docs/framework.md](docs/framework.md)。
- **按需引擎**：自研 Canvas 2D 运行时只随使用它的 2D 游戏 chunk 懒加载，扫雷与镇煞是纯 DOM 视图；2D 引擎标识为 `canvas2d`，大厅卡片标签为 Canvas 2D；3D 预留 Three.js 接入位，不拖累首屏。
- **最小 2D 框架**：2D 游戏共用自研 Canvas 2D 运行时，由它统一主循环、容器缩放、ResizeObserver、输入约定、绘制原语与销毁生命周期。
- **完整可玩贪食蛇**：20×20 棋盘，吃果实 +10 分、变长、加速；撞墙 / 自撞结束；最高分持久化；键盘、触屏 D-pad 与滑动都能玩。
- **完整可玩俄罗斯方块**：10×20 棋盘，七种方块（I / O / T / S / Z / J / L）、旋转与踢墙、左右移动、加速下落、消行计分、等级加速；堆顶结束，支持暂停 / 重开；键盘与移动端触屏按钮都能玩。
- **完整可玩 2048**：4×4 棋盘，方向键 / WASD 或触屏滑动合并相同数字，合并计分并生成新方块；无路可走时结束，支持重开与最高分；键盘与触屏都能玩。
- **完整可玩打砖块**：480×720 逻辑球场，10 列砖块按 4 档配色，移动挡板接球、击碎砖块计分；漏球扣命，生命耗尽结束；每过一关砖块更多、球速更快；键盘、鼠标与触屏都能玩。
- **完整可玩扫雷**：初级 / 中级 / 高级三档预设，也可自定义行、列与雷数；左键翻开、右键插旗，触屏轻点翻开、长按插旗；第一次翻开总是安全的，踩雷结束，翻开全部安全格获胜；剩余雷数与用时实时显示；获胜后记录本机最高用时并按难度分桶展示（不跨设备），支持一键清空本机记录、重开与返回大厅。
- **完整可玩镇煞**：纯 DOM 决斗，轻点格挡杀招、长按蓄势，蓄势后松手一棍定胜负；共享键盘契约用 `Space` / `Enter` 的按下与松开对应手势：按下格挡并开始蓄势，松开时蓄势完成则棍击、短按只格挡。
- **可交互空白游戏**：方向键 / WASD、鼠标点击拖动、触屏点击拖动都能移动光标；重置位置、返回大厅、页面隐藏自动休眠。
- **键盘与读屏契约**：六款完整游戏共用一份键位表、按下 / 松开语义、焦点规则与播报口径。贪食蛇、俄罗斯方块、2048、打砖块保留方向键 / WASD、`Space` / `Enter` 开始与继续、`KeyR` 重开、`KeyP` / `Escape` 暂停；扫雷方向键移动棋盘焦点、`Enter` / `Space` 翻开当前格、`KeyF` 切换插旗；镇煞 `Space` / `Enter` 按下格挡并开始蓄势、松开蓄势后棍击、短按只格挡。焦点位于 `a[href]`、`button`、`input`、`select`、`textarea` 或 `[role="button"]` 等交互控件上时，`Enter` / `Space` 保留原生激活、不触发游戏快捷键；开始 / 暂停 / 继续 / 结束 / 插旗 / 踩雷 / 胜利等状态变化沿用现有 `[data-testid="announcer"]` 的 `aria-live="polite"` 播报，不新增网络请求与存储键。完整键位表、按下 / 松开 / 一次性动作语义与焦点播报规则见 [docs/framework.md](docs/framework.md) 的「键盘与读屏契约」小节；各游戏视图已接入共享键盘监听，触屏与指针手势保持原样。六款完整游戏的仅键盘闭环分别由共享 `tests/e2e/classic-keyboard-cases.ts` 的 `defineClassicKeyboardCases(gameId)`、`tests/e2e/minesweeper-keyboard-cases.ts` 的 `defineMinesweeperKeyboardCases()` 与 `tests/e2e/zhen-sha-keyboard-cases.ts` 的 `defineZhenShaKeyboardCases()` 在桌面 Chromium、Pixel 7 与 mobile-webkit 三端接线验证，均不新增 skip。
- **手柄输入契约**：六款完整游戏共用一份标准手柄契约，只读取标准布局的 d-pad（button 12–15）、左摇杆（轴 0/1，死区 0.5）与 A（button 0）/ X（button 2）/ Y（button 3）/ Start（button 9）：方向键 / 左摇杆对应各游戏原有方向动作；A（button 0）为主按钮（主操作：开始 / 暂停 / 继续 / 硬降 / 发球 / 翻开当前格 / 格挡蓄势与松开棍击），X（button 2）只在扫雷切换插旗，Y（button 3）为重新开始或开始，Start（button 9）为暂停 / 继续（扫雷与镇煞不绑定）；按下 / 松开的动作保留按下 / 松开语义，其余为按下即生效的一次性动作。六款完整游戏连接手柄时的按键与提示分别为：贪食蛇「方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始」；俄罗斯方块「方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始」；2048「方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始」；打砖块「方向键 / 左摇杆左右移动挡板，A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始」；扫雷「方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始」；镇煞「A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始」。连接任意手柄时游戏内出现唯一 `data-testid="gamepad-hint"`，最后一把手柄断开后移除；键盘可同时并用，鼠标与触屏保持原样。单人使用第一个已连接手柄（贪食蛇、2048、打砖块取编号最小的已连接手柄，俄罗斯方块取最先连接的手柄，其余手柄被忽略；扫雷与镇煞任意已连接手柄都能操作当前棋局 / 决斗）；贪食蛇与俄罗斯方块双人同屏一人一个手柄（贪食蛇按已连接手柄编号升序、俄罗斯方块按连接顺序取前两把：手柄 0 = 玩家 1、手柄 1 = 玩家 2；只有一把手柄时玩家 2 仍可用键盘）。完整动作表、按下 / 松开 / 按住语义、双人分座、生命周期、缺失 API 降级与测试覆盖见 [docs/framework.md](docs/framework.md) 的「手柄输入契约」小节；共享常量与连接提示见 `src/share/gamepad-controls.ts` 的 `GAMEPAD_ACTION_BINDINGS`、`GAMEPAD_CONTROLS` 与 `GAMEPAD_HINTS`；六款完整游戏的手柄闭环由共享 `tests/e2e/gamepad-cases.ts` 的 `defineGamepadDesktopCases()` 与 `defineGamepadMobileCases()` 在桌面 Chromium、Pixel 7 与 mobile-webkit 三端接线验证，均不新增 skip。
- **工程化**：TypeScript strict、oxlint（覆盖 `src`、`tests`、`scripts`、`server` 与 `evidence`；error 与 warning 都会失败，warning 经 `--deny-warnings` 升级）+ `scripts/check-boundaries.mjs` 模块边界检查（失败同样返回非 0）、Vitest 单元测试、Playwright 桌面与手机端端到端测试，以及按同样顺序执行检查的 GitHub Actions CI。

框架的契约、生命周期、输入 / 资源 / 渲染约定与 2D/3D 扩展方式见 **[docs/framework.md](docs/framework.md)**。
技术栈选型与候选对比见 **[docs/tech-stack-decision.md](docs/tech-stack-decision.md)**（t1 交付）。

## 大厅

`#/` 是街机厅大厅。首屏（`scrollY = 0`）先给出「街机厅开场」标题「街机厅开场，今天这一局。」与说明六款游戏都已摆上机台的导语，然后是唯一主 CTA「开始《镇煞》」（`data-testid="enter-zhen-sha"`，指向 `#/games/zhen-sha`）；同一个主操作行里的「联机扫雷」与「进入空白画布」是次级链接，不再有第二个主按钮。

hero 视觉列在 featured 卡之前有一行次入口 `.hero-secondary-entries`，正常时钟且六款游戏都已注册时四枚都是原生 `<a>`，顺序固定为：

- **今日一局**：`data-testid="enter-daily"`，指向 `#/daily`，文案是 `今日一局 · 未打` / `今日一局 · 已打`，并带上当天轮到的游戏名；已打 / 未打来自本机当天打卡，不是「历史是否为空」。时钟不可用或当天游戏不在注册表时这一枚省略，其余三枚照常渲染。
- **战绩册**：`data-testid="enter-records"`，指向 `#/records`，文案为 `战绩册 · N 条`（N 是本机战绩条数）。
- **成就墙**：`data-testid="enter-achievements"`，指向 `#/achievements`，文案为 `成就墙 · X/18`（X 是本机已解锁徽章数）。
- **幽灵墙**：`data-testid="enter-ghosts"`，指向 `#/ghosts`，对应 Issue #1134 的入口；它不依赖本机幽灵账本，空账本也会渲染。

次入口行因此同时给出「已打 / 未打」、战绩 N 条与成就 X/18。320×640 下，主 CTA 与这四枚次入口都完整落在首屏（`scrollY = 0`），次入口行排在 featured 卡之前；四枚标签在 320px 宽度换行成至少两行而不是横向滚动，每枚触控高度都不小于 44px。

镇煞 featured 卡（`game-card--feature`）排在次入口行之后，在桌面 1440×1000 首屏内完整可见；游戏大厅网格再列六张游戏卡（贪食蛇、俄罗斯方块、2048、打砖块、扫雷与空白画布），每张卡都链到对应的 `#/games/<id>`。

游戏大厅网格（`#games` 区块）之后是「这个街机厅是怎么造的」入口（`data-testid="enter-about"`），指向公开路由 `#/about`；关于页的「返回大厅」回到 `#/`。

hero 与游戏大厅之间还有「本机幽灵」区块（`data-testid="hub-ghost"`）：只在幽灵账本非空、且最近一条能被 `ghostReplayHref` 编码时渲染，显示最近一条的结果与用时，旁边的「再打一局」（`data-testid="hub-ghost-replay"`）进入那局的回放；账本为空或最近一条无法编码时整块不渲染。渲染条件、存储键与回放行为见下文「幽灵同场」。

这些位置已经有桌面 Chromium、Pixel 7 与 mobile-webkit 三套 Playwright 项目的用例覆盖，本次不新增也不复制 e2e 用例：

- 桌面 Chromium：`tests/e2e/framework.spec.ts`、`tests/e2e/about.spec.ts`、`tests/e2e/hub-today.spec.ts`、`tests/e2e/ghosts.spec.ts`；
- Pixel 7（Chromium mobile）：`tests/e2e/framework.mobile.spec.ts`、`tests/e2e/about.mobile.spec.ts`、`tests/e2e/hub-today.mobile.spec.ts`、`tests/e2e/ghosts.mobile.spec.ts`；
- mobile-webkit（iPhone SE (3rd gen)）：`tests/e2e/framework.mobile.webkit.spec.ts`、`tests/e2e/about.mobile.webkit.spec.ts`、`tests/e2e/hub-today.mobile.webkit.spec.ts`、`tests/e2e/ghosts.mobile.webkit.spec.ts`、`tests/e2e/text-scale.mobile.webkit.spec.ts`。

三组页面用例（`about` / `hub-today` / `ghosts`）都只接线共享断言模块：`about-cases.ts` 的 `defineAboutCases()` 覆盖 `#/about` 往返，`hub-today-cases.ts` 的 `defineHubTodayCases()` 覆盖未打 / 已打与 `战绩册 · N 条` / `成就墙 · X/18`，`ghosts-cases.ts` 的 `defineGhostsCases()` 与 `defineHubGhostEntryCases()` 覆盖幽灵墙入口与「本机幽灵」区块；手机两端的 `framework` 用例共用 `framework-mobile-cases.ts` 的 `defineFrameworkMobileCases()`，桌面 `framework.spec.ts` 单独断言首屏、主 CTA 与 `#/about` 入口。

## 贪食蛇玩法

20 × 20 的棋盘，初始长度 3，向右移动。

| 项目 | 规则 |
| --- | --- |
| 果实 | 随机出现在空格；吃到后蛇增长 1 格、得分 +10 |
| 速度 | 初始每步 150 ms；每吃一个果实减少 6 ms，最低 70 ms |
| 死亡 | 撞墙，或撞到自己的身体 |
| 胜利 | 蛇填满整个棋盘 |
| 最高分 | 按当前难度档记录在浏览器 `localStorage`，键为 `playground:v1:snake.best.<difficulty>`（`difficulty` 为 `easy` / `normal` / `hard`），刷新后仍在；普通档兼容旧键 `playground:v1:snake.highscore` 并取新旧较大值，旧键只读不写不删 |

| 输入 | 行为 |
| --- | --- |
| `↑ ↓ ← →` / `W A S D` | 转向；不能 180° 反向 |
| `空格` / `Enter` | 开始、暂停 / 继续；结束后重开 |
| `P` / `Esc` | 暂停 / 继续 |
| `R` | 立即重开 |
| 触屏 D-pad / 在棋盘上滑动 | 转向；D-pad 中间按钮开始 / 暂停 |
| 手柄（连接时显示 `gamepad-hint`） | 方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始 |

**键盘与读屏契约**：键位使用 `KeyboardEvent.code`：方向键 `ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight` 与 `KeyW` / `KeyA` / `KeyS` / `KeyD` 转向；`Space` / `Enter` 开始、暂停与继续（结束后重开），`KeyP` / `Escape` 暂停 / 继续，`KeyR` 重开。这些经典键位都是按下即生效的一次性动作（`tap`），松开不产生额外动作。焦点、原生激活与播报口径见 [docs/framework.md](docs/framework.md) 的「键盘与读屏契约」小节。

**手柄输入契约**：方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始；这些动作在按下时生效（`tap`），松开不产生额外动作。单人只响应第一个已连接手柄；双人同屏一人一个手柄（按已连接手柄编号升序取前两把：手柄 0 = 玩家 1、手柄 1 = 玩家 2），方向键 / 左摇杆转向，Start 暂停 / 继续与 Y 重新开始由任一已连接手柄共享，A 在双人局中不绑定；只有一把手柄时玩家 2 仍可用键盘。仅连接手柄时出现 `gamepad-hint`，全部断开后移除；键盘可同时并用。完整语义见 [docs/framework.md](docs/framework.md) 的「手柄输入契约」小节。

难度选择器提供简单（`easy`）/ 普通（`normal`）/ 困难（`hard`）三档，默认普通，选中态用 `aria-pressed` 标记，按钮触控高度 44px。本地偏好按游戏键 `playground:v1:snake.difficulty` 记忆：只有显式切档才写入本地偏好，进入、重开或结束一局都不会改写本地偏好；缺失或非法值回退普通。挑战链接携带并固定该局难度（三档均可），打开后按链接档位开局与重开且不覆盖本地偏好；每日一局固定以普通（`normal`）开局，不读取也不改写本地偏好；玩家在这两类对局中显式切档仍按共享规则写入本地偏好。上方规则表数值为普通（`normal`）档默认值，三档差异见 [docs/framework.md](docs/framework.md) 的「共享难度契约」小节。

最高分只写当前档的 `playground:v1:snake.best.<difficulty>`：只有本局得分严格超过当前档已有最高分才写入，平过或更低不写；非法、负值或存储不可用回退 `0`，且不删除任何键。撞墙或自撞结束结算时，只有本局严格超过开局时的当前档纪录并刷新当前档最高分，才显示「新纪录！」与「这局刷新了你的最高分。」，否则显示普通结束文案。挑战与每日对局按开局档位读写当前档最高分，不覆盖本地难度偏好；完整契约见 [docs/framework.md](docs/framework.md) 的「分档最高分」小节。

规则细节、状态机与测试计划见 [docs/snake-design.md](docs/snake-design.md)。

### 双人同屏

贪食蛇支持桌面双人同屏对战：两名玩家在同一块 20 × 20 共享棋盘上各控制一条蛇；桌面支持键盘与手柄两种分座。

| 项目 | 规则 |
| --- | --- |
| 输入 | 玩家 1 使用方向键（`↑ ↓ ← →`），玩家 2 使用 `W A S D`；`P` / `Esc` 暂停 / 继续，`R` 重开；桌面手柄一人一个手柄（按已连接手柄编号升序取前两把：手柄 0 = 玩家 1、手柄 1 = 玩家 2），方向键 / 左摇杆转向，Start 暂停 / 继续，Y 重新开始，A 不绑定；只有一把手柄时玩家 2 仍可用键盘 |
| 判负 | 撞墙、撞自己或撞对方判负 |
| 平局 | 同一 tick 双方都死亡判平局 |
| 速度 | 初始每步 150 ms；每吃一个果实减少 6 ms，最低 70 ms，双方共享同一颗果实 |

- 桌面支持键盘与手柄两种分座：键盘为玩家 1 方向键、玩家 2 `W A S D`，手柄为一人一个手柄（按已连接手柄编号升序取前两把：手柄 0 = 玩家 1、手柄 1 = 玩家 2）；手机 / 窄屏不显示双人入口，也不支持触屏、联机或观战；只有一把手柄时玩家 2 仍可用键盘。
- 双人局不写入单人续玩、最高分、难度偏好、战绩、成就、每日与挑战记录，全程不联网。

完整共享约定见 [docs/framework.md](docs/framework.md) 的「双人同屏共享约定」小节，规则细节见 [docs/snake-design.md](docs/snake-design.md) 的「双人同屏」小节。

## 俄罗斯方块玩法

10 × 20 的棋盘，七种方块从顶部下落，消行得分并提升等级。

| 项目 | 规则 |
| --- | --- |
| 方块 | I / O / T / S / Z / J / L 七种，七袋随机保证每袋各出现一次 |
| 旋转 | 顺时针旋转；贴墙或贴地时尝试小幅踢墙、踢地 |
| 下落 | 初始每格 800 ms；按住 `↓` / `S` 以每格 45 ms 加速下落 |
| 消行得分 | 一次消 1 / 2 / 3 / 4 行得 100 / 300 / 500 / 800 分 × 当前等级 |
| 等级 | 每消 10 行升 1 级，下落间隔每级减少 70 ms，最低 80 ms |
| 结束 | 新方块在出生位置被挡住（堆到顶部） |
| 重开 | 结束后按 `R` 或点击「再来一局」 |
| 最高分 | 按当前难度档记录在浏览器 `localStorage`，键为 `playground:v1:tetris.best.<difficulty>`（`difficulty` 为 `easy` / `normal` / `hard`），刷新后仍在；三档各记各的，没有旧键回退 |

| 输入 | 行为 |
| --- | --- |
| `← →` / `A D` | 左右移动；按住可连续移动 |
| `↑` / `W` | 顺时针旋转 |
| `↓` / `S` | 加速下落；按住可连续下落 |
| `空格` | 硬降到底并立即锁定 |
| `P` / `Esc` | 暂停 / 继续 |
| `R` | 立即重开 |
| 触屏 ← ↻ → / ↓ ⤓ ⏸ | 移动、旋转、加速下落 / 硬降、暂停或继续（窄屏或触屏设备显示） |
| 手柄（连接时显示 `gamepad-hint`） | 方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始 |

**键盘与读屏契约**：`ArrowLeft` / `ArrowRight` / `KeyA` / `KeyD` 左右移动方块，`ArrowUp` / `KeyW` 旋转方块；`ArrowDown` / `KeyS` 是成对的按下 / 松开语义——按下开始加速下落（`press`），松开停止加速下落（`release`）。`Space` 开始 / 继续 / 硬降，`Enter` 开始 / 继续，`KeyP` / `Escape` 暂停 / 继续，`KeyR` 重开。焦点、原生激活与播报口径见 [docs/framework.md](docs/framework.md) 的「键盘与读屏契约」小节。

**手柄输入契约**：方向键 / 左摇杆左右移动方块、向上旋转，向下为按住加速下落、松开停止加速下落（`press` / `release`）；A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始，A / Start / Y 按下即生效（`press`），松开不产生额外动作。单人只响应第一个已连接手柄；双人同屏一人一个手柄（按连接顺序取前两把已连接手柄：手柄 0 = 玩家 1、手柄 1 = 玩家 2），方向键 / 左摇杆按座位移动与旋转，向下按住加速下落、松开停止，A 为该座位硬降，Start 暂停 / 继续与 Y 重新开始由任一已连接手柄共享；只有一把手柄时玩家 2 仍可用键盘。仅连接手柄时出现 `gamepad-hint`，全部断开后移除；键盘可同时并用。完整语义见 [docs/framework.md](docs/framework.md) 的「手柄输入契约」小节。

难度选择器提供简单（`easy`）/ 普通（`normal`）/ 困难（`hard`）三档，默认普通，选中态用 `aria-pressed` 标记，按钮触控高度 44px。本地偏好按游戏键 `playground:v1:tetris.difficulty` 记忆：只有显式切档才写入本地偏好，进入、重开或结束一局都不会改写本地偏好；缺失或非法值回退普通。挑战链接携带并固定该局难度（三档均可），打开后按链接档位开局与重开且不覆盖本地偏好；每日一局固定以普通（`normal`）开局，不读取也不改写本地偏好；玩家在这两类对局中显式切档仍按共享规则写入本地偏好。上方规则表数值为普通（`normal`）档默认值，三档差异见 [docs/framework.md](docs/framework.md) 的「共享难度契约」小节。

最高分只写当前档的 `playground:v1:tetris.best.<difficulty>`：只有本局得分严格超过当前档已有最高分才写入，平过或更低不写；非法、负值或存储不可用回退 `0`，且不删除任何键；俄罗斯方块没有旧单值最高分键。堆到顶结束结算时，只有本局严格超过开局时的当前档纪录并刷新当前档最高分，才显示「新纪录！」与「这局刷新了你的最高分。」，否则显示「堆到顶了」。挑战与每日对局按开局档位读写当前档最高分，不覆盖本地难度偏好；完整契约见 [docs/framework.md](docs/framework.md) 的「分档最高分」小节。

端到端测试通过 hash 路由后的 query `?debug=1`（例如 `/#/games/tetris?debug=1`；开发服务器默认启用，生产构建需要在路由后显式带上）读取只读状态并固定首块 / 初始棋盘；正常入口不会出现调试 UI。

### 双人同屏

俄罗斯方块支持桌面双人同屏对战：两块独立 10 × 20 棋盘，两名玩家各用一套键位同时下落方块；桌面支持键盘与手柄两种分座。

| 项目 | 规则 |
| --- | --- |
| 输入 | 玩家 1 使用方向键移动 / 旋转 / 软降 + `空格` 硬降；玩家 2 使用 `W A S D` 移动 / 旋转 / 软降 + `Enter` 硬降；`P` / `Esc` 暂停 / 继续，`R` 重开；桌面手柄一人一个手柄（按连接顺序取前两把已连接手柄：手柄 0 = 玩家 1、手柄 1 = 玩家 2），方向键 / 左摇杆按座位移动与旋转、向下按住加速下落 / 松开停止，A 为该座位硬降，Start 暂停 / 继续与 Y 重新开始由任一已连接手柄共享；只有一把手柄时玩家 2 仍可用键盘 |
| 攻击 | 一次消 2 / 3 / 4 行向对手发送 1 / 2 / 4 行垃圾行；消 1 行不攻击 |
| 垃圾行 | 每行 9 个实心格 + 1 个空洞 |
| 判负 | 堆到顶判负 |
| 平局 | 同一 tick 双方都死亡判平局 |

- 桌面支持键盘与手柄两种分座：手柄为一人一个手柄（按连接顺序取前两把已连接手柄：手柄 0 = 玩家 1、手柄 1 = 玩家 2）；手机 / 窄屏不显示双人入口；只有一把手柄时玩家 2 仍可用键盘。
- 双人局不写入单人续玩、最高分、难度偏好、战绩、成就、每日、挑战与幽灵记录，全程不联网。

完整共享约定见 [docs/framework.md](docs/framework.md) 的「双人同屏共享约定」小节。

## 2048 玩法

![2048 游玩中](docs/screenshots/after-2048-playing-desktop.png)

4 × 4 的棋盘，开局随机放置初始方块，每次向一个方向滑动，相同的数字相撞后合并翻倍。

| 项目 | 规则 |
| --- | --- |
| 起始 | 开局随机放置 2 个方块（2 或 4） |
| 移动 | 一次只向一个方向滑动，所有方块尽量靠向该方向 |
| 合并 | 相邻的相同数字合并为两倍；一次移动中每个方块最多参与一次合并 |
| 生成 | 每次有效移动后在随机空格生成一个 2 或 4 |
| 计分 | 每次合并后的数值累加到得分；有效移动不额外加分 |
| 结束 | 棋盘填满，且四个方向都没有可移动或可合并的方块 |
| 重开 | 结束后按 `R` 或点击「再来一局」；重开后得分归零 |
| 最高分 | 按当前难度档记录在浏览器 `localStorage`，键为 `playground:v1:2048.best.<difficulty>`（`difficulty` 为 `easy` / `normal` / `hard`），刷新后仍在；普通档兼容旧键 `playground:v1:2048.best` 并取新旧较大值，旧键只读不写不删 |

| 输入 | 行为 |
| --- | --- |
| `↑ ↓ ← →` / `W A S D` | 向对应方向滑动并合并 |
| 在棋盘上滑动 | 手指或鼠标滑动，方向与手势一致 |
| `R` | 开始 / 重新开始 |
| 手柄（连接时显示 `gamepad-hint`） | 方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始 |

**键盘与读屏契约**：`ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight` 与 `KeyW` / `KeyS` / `KeyA` / `KeyD` 向对应方向滑动；`Space` / `Enter` 开始与继续，`KeyP` / `Escape` 暂停 / 继续，`KeyR` 开始 / 重新开始。这些经典键位在按下时生效（`tap`），松开不产生额外动作。焦点、原生激活与播报口径见 [docs/framework.md](docs/framework.md) 的「键盘与读屏契约」小节。

**手柄输入契约**：方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始；这些动作在按下时生效（`press`），松开不产生额外动作，按住不会重复滑动。单人只响应第一个已连接手柄。仅连接手柄时出现 `gamepad-hint`，全部断开后移除；键盘可同时并用。完整语义见 [docs/framework.md](docs/framework.md) 的「手柄输入契约」小节。

难度选择器提供简单（`easy`）/ 普通（`normal`）/ 困难（`hard`）三档，默认普通，选中态用 `aria-pressed` 标记，按钮触控高度 44px。本地偏好按游戏键 `playground:v1:2048.difficulty` 记忆：只有显式切档才写入本地偏好，进入、重开或结束一局都不会改写本地偏好；缺失或非法值回退普通。挑战链接携带并固定该局难度（三档均可），打开后按链接档位开局与重开且不覆盖本地偏好；每日一局固定以普通（`normal`）开局，不读取也不改写本地偏好；玩家在这两类对局中显式切档仍按共享规则写入本地偏好。上方规则表数值为普通（`normal`）档默认值，三档差异见 [docs/framework.md](docs/framework.md) 的「共享难度契约」小节。

最高分只写当前档的 `playground:v1:2048.best.<difficulty>`：只有本局得分严格超过当前档已有最高分才写入，平过或更低不写；非法、负值或存储不可用回退 `0`，且不删除任何键。无路可走结束结算时，只有本局严格超过开局时的当前档纪录并刷新当前档最高分，才显示「新纪录！」与「这局刷新了你的最高分。」，否则显示「无路可走」。挑战与每日对局按开局档位读写当前档最高分，不覆盖本地难度偏好；完整契约见 [docs/framework.md](docs/framework.md) 的「分档最高分」小节。

2048 同样通过 hash 路由后的 query `?debug=1`（例如 `/#/games/2048?debug=1`；开发服务器默认启用，生产构建需要在路由后显式带上）安装调试接缝：只读状态、用 `board=2,2,.,./...` 指定初始棋盘、用 `seed=135` 指定生成随机数（缺省或非法值回退 `1`），以及 e2e 专用的 `destroy()` 销毁入口；绘制像素断言还会带 `renderer=canvas` 固定 Canvas 渲染器。正常入口不显示调试 UI。

## 打砖块玩法

![打砖块游玩中](docs/screenshots/after-breakout-playing-desktop.png)

480 × 720 的逻辑球场，10 列砖块每两行一个颜色档位（共 4 档）；移动挡板接住小球，打光砖块过关。

| 项目 | 规则 |
| --- | --- |
| 挡板 | 在球场底部左右移动，接住小球并改变反弹角度；键盘、鼠标与触屏都能控制 |
| 砖块 | 每关 10 列，第 1 关 4 行；每两行一个颜色档位（共 4 档），越靠下的档位颜色越暖 |
| 计分 | 每击碎一块砖 +10 分 |
| 生命 | 初始 3 条；小球落出球场底部扣 1 条命，挡板接住下一球继续 |
| 过关 | 打光当前关所有砖块；下一关砖块行数 +1（最多 8 行）、球速 +40（上限 680） |
| 结束 | 三条命用完，显示本局得分、到达关卡与重开入口 |
| 重开 | 结束后按 `R` 或点击「再来一局」；重开后得分、生命与关卡全部复位 |
| 最高分 | 按当前难度档记录在浏览器 `localStorage`，键为 `playground:v1:breakout.best.<difficulty>`（`difficulty` 为 `easy` / `normal` / `hard`），刷新后仍在；三档各记各的，没有旧键回退 |

| 输入 | 行为 |
| --- | --- |
| `← →` / `A D` | 左右移动挡板；按住可连续移动 |
| `空格` / `Enter` | 开始、漏球后继续发球、过关后进入下一关 |
| `R` | 立即重新开始 |
| 在球场上拖动 / 按住左右两侧 | 触屏或鼠标拖动挡板（窄屏或触屏设备显示提示） |
| 手柄（连接时显示 `gamepad-hint`） | 方向键 / 左摇杆左右移动挡板，A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始 |

**键盘与读屏契约**：`ArrowLeft` / `ArrowRight` 与 `KeyA` / `KeyD` 是成对的按下 / 松开语义——按下开始左右移动挡板（`press`），松开停止移动（`release`）；`ArrowUp` / `ArrowDown` / `KeyW` / `KeyS` 保留键位但不移动挡板。`Space` / `Enter` 开始、发球与继续，`KeyP` / `Escape` 暂停 / 继续，`KeyR` 重开。焦点、原生激活与播报口径见 [docs/framework.md](docs/framework.md) 的「键盘与读屏契约」小节。

**手柄输入契约**：方向键 / 左摇杆左右为按住移动挡板、松开停止移动（`press` / `release`）；A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始，A / Start / Y 按下即生效（`press`），松开不产生额外动作。单人只响应第一个已连接手柄。仅连接手柄时出现 `gamepad-hint`，全部断开后移除；键盘可同时并用。完整语义见 [docs/framework.md](docs/framework.md) 的「手柄输入契约」小节。

难度选择器提供简单（`easy`）/ 普通（`normal`）/ 困难（`hard`）三档，默认普通，选中态用 `aria-pressed` 标记，按钮触控高度 44px。本地偏好按游戏键 `playground:v1:breakout.difficulty` 记忆：只有显式切档才写入本地偏好，进入、重开或结束一局都不会改写本地偏好；缺失或非法值回退普通。挑战链接携带并固定该局难度（三档均可），打开后按链接档位开局与重开且不覆盖本地偏好；每日一局固定以普通（`normal`）开局，不读取也不改写本地偏好；玩家在这两类对局中显式切档仍按共享规则写入本地偏好。上方规则表数值为普通（`normal`）档默认值，三档差异见 [docs/framework.md](docs/framework.md) 的「共享难度契约」小节。

最高分只写当前档的 `playground:v1:breakout.best.<difficulty>`：只有本局得分严格超过当前档已有最高分才写入，平过或更低不写；非法、负值或存储不可用回退 `0`，且不删除任何键；打砖块没有旧单值最高分键。三条命用完结算时，只有本局严格超过开局时的当前档纪录并刷新当前档最高分，才显示「新纪录！」与「这局刷新了你的最高分。」，否则显示「生命用完了」。挑战与每日对局按开局档位读写当前档最高分，不覆盖本地难度偏好；完整契约见 [docs/framework.md](docs/framework.md) 的「分档最高分」小节。

打砖块同样通过 hash 路由后的 query `?debug=1`（例如 `/#/games/breakout?debug=1`；开发服务器默认启用，生产构建需要在路由后显式带上）安装调试接缝：只读状态、用 `bricks=row,col;...` 固定砖块、用 `ball=x,y,vx,vy` 固定球、用 `lives` / `level` / `seed` / `speed` 固定初始状态、用 `steps=<n>` 在开始后以固定步长精确推进 n 个固定步后暂停主循环（仅截图确定性使用），以及 e2e 专用的 `destroy()` 销毁入口；绘制像素断言还会带 `renderer=canvas` 固定 Canvas 渲染器。正常入口不显示调试 UI。

## 扫雷玩法

![扫雷游玩中](docs/screenshots/after-minesweeper-playing-desktop.png)

默认是 9 × 9 的棋盘，开局隐藏 10 颗雷；翻开全部安全格即获胜。选择其他难度或自定义行列雷数后，会按新配置重建为待开始状态。

| 难度 | 棋盘 | 雷数 |
| --- | --- | --- |
| 初级（默认） | 9 × 9 | 10 |
| 中级 | 16 × 16 | 40 |
| 高级 | 16 × 30 | 99 |
| 自定义 | 5–30 行 × 5–30 列 | 1 ≤ 雷数 < 行 × 列，且要放得下首点安全区 |

| 项目 | 规则 |
| --- | --- |
| 棋盘 | 默认初级 9 × 9 / 10 雷；切换难度或提交自定义后按所选配置重建 |
| 难度选择 | 三档预设按钮用 `aria-pressed` 标记当前档；自定义配置恰好等于某档时同步该档选中态，否则不选中任何预设 |
| 自定义校验 | 非法行列或雷数（如雷数等于格子数、尺寸越界）只在 `role=alert` 错误区显示中文原因，不改动当前棋局与计时 |
| 安全开局 | 第一次翻开的格子及其八个邻居不会布雷 |
| 翻开 | 翻开空格会连锁展开周围没有相邻雷的区域；数字表示周围八格的雷数 |
| 插旗 | 右键在未翻开的格子上插旗 / 取消旗，剩余雷数随之变化；旗子数量可以超过雷数 |
| 结束 | 翻开地雷立即失败；翻开全部安全格获胜 |
| 计时 | 第一次翻开开始计时，结束或重开后停止 / 归零 |
| 重开 | 结束遮罩或侧栏「重开」按钮按当前配置重置整局 |
| 最高用时 | 获胜后把本局用时记入本机最高用时榜；三档预设固定顺序展示，自定义棋盘按配置单列，只保留更短用时；失败局不记录，重开与切换难度不清空榜单；「清空记录」清空整张榜，无记录时按钮保持可见但禁用 |

| 输入 | 行为 |
| --- | --- |
| 左键点击格子 | 翻开格子；点已翻开的格子无效果 |
| 右键点击格子 | 插旗 / 取消旗，并阻止浏览器右键菜单 |
| 触屏轻点格子 | 翻开格子；一次轻点只产生一次翻开 |
| 触屏长按格子（约 0.5 秒） | 插旗 / 取消旗；长按期间移动超过阈值、滚动或指针取消都会放弃本次长按，避免误触 |
| 侧栏「初级 / 中级 / 高级」 | 立即按该难度重建待开始棋盘，停止旧计时并取消待触发的长按 |
| 侧栏「开始自定义」 | 合法配置重建棋盘；非法配置显示错误，当前棋局与计时不变 |
| 侧栏「清空记录」 | 立即清空本机最高用时榜并回到空态，通过读屏播报确认；无记录时按钮禁用 |
| 「重开」/「再来一局」 | 按当前配置重新开始整局 |
| 「返回大厅」 | 回到首页 |
| 手柄（连接时显示 `gamepad-hint`） | 方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始 |

**键盘与读屏契约**：方向键 `ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight` 移动棋盘焦点，`Enter` / `Space` 翻开当前格，`KeyF` 切换插旗（`tap`）；焦点、原生激活与播报口径见 [docs/framework.md](docs/framework.md) 的「键盘与读屏契约」小节。

**手柄输入契约**：方向键 / 左摇杆每次按下移动一格棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始；这些动作按下即生效（`press`），松开只清理按键状态、不触发新动作，按住不会连续移动，不绑定暂停动作。任意已连接手柄都能操作当前棋局。仅连接手柄时出现 `gamepad-hint`，全部断开后移除；键盘可同时并用。完整语义见 [docs/framework.md](docs/framework.md) 的「手柄输入契约」小节。

扫雷用原生 DOM 网格渲染（`engine: 'dom'`），不加载任何 2D 引擎；它同样通过 hash 路由后的 query `?debug=1`（例如 `/#/games/minesweeper?debug=1`）安装调试接缝：只读状态、用 `rows` / `cols` / `mineCount` / `safeFirst` 指定棋盘（缺省为 9 × 9 / 10 雷 / 首点安全，非法值回退初级）、用 `mines=row,col;...` 固定雷盘（分号分隔单元格，数量必须等于 `mineCount`）、`seed` 固定随机数（缺省、空串、非数字或非有限值回退为 1，只有显式 `seed=0` 才是 0），以及 e2e 专用的 `destroy()` 销毁入口。正常入口不显示调试 UI，也不暴露调试 API。

难度选择在侧栏「难度」卡片：三档预设按钮以 `aria-pressed` 表示当前档，自定义表单接受 5–30 行、5–30 列与正整数雷数。预设和合法自定义都走同一条重建路径：停止旧计时器、取消待触发长按、隐藏结束遮罩、重置计时 / HUD，并在焦点原本位于遮罩内时把它移到当前预设或「开始自定义」按钮；非法自定义只更新 `role=alert` 错误区，不重建棋局也不停表。

侧栏「最高用时」卡片读取 `src/games/minesweeper/scores.ts` 的本地成绩表：三档预设按初级 / 中级 / 高级固定顺序展示，没有记录的档位显示 `—`；自定义棋盘按行 × 列 / 雷数 / 首点策略各自单列，只列出有记录的配置。整张榜为空时显示「还没有记录」，此时「清空记录」按钮保持可见但禁用，避免布局跳动。获胜瞬间写入本局用时并立即重绘，失败局不写入；同一局只写一次，重开与切换难度只重新读取榜单，不会清空记录。点击「清空记录」会立即清空整张榜、重绘空态并通过现有 announcer 播报，只删除扫雷成绩键，同一存储中的其它游戏成绩与设置保持不变；清空后按钮回到禁用态。成绩保存在本机 `localStorage`（`minesweeper.scores`，带版本号并对损坏 / 旧版本数据回退为空榜），不跨设备同步。

触屏长按会抑制浏览器上下文菜单和文本选择，棋盘与格子也设置了 `touch-action: manipulation` 与 `user-select: none`。

#### 扫雷窄屏布局契约

以下 7 条是扫雷窄屏布局的唯一契约；文档、e2e 与验收共用同一组视口，新增宽度按第 7 条处理，不再逐条开单。

1. **最低支持视口 320×640**：320px 与 `src/styles/app.css` 的 `html { min-width: 320px }` 一致，640px 是最低保证高度；高度 <640 的视口不保证首屏完整。
2. **格子尺寸**：9×9 棋盘在宽度 ≥340px 且高度 ≥640px 时每格 ≥36×36px；宽度 320–339px 是几何降级区间，保证每格 ≥34×34px（320px 下约 34.2px）。9×36px 已经占满 324px，再加上棋盘边框与 gap 无法放进 320px，因此这一区间不承诺 36px。
3. **首屏入口**：矩阵内每个视口的首屏必须包含返回大厅、剩余雷数、计时器、touch-hint 与 `mobile-restart-button`（重开入口），且页面不横向滚动。
4. **覆盖矩阵**：Chromium 8 个视口为 320×640、340×700、349×700、360×640、360×740、375×667、400×700、412×839；WebKit 4 个视口为 320×640、360×640、375×667、412×839。四个视口都断言重开入口在首屏内，320×640 与 412×839 的既有断言未放宽。
5. **矩阵外边界**：未列入矩阵的组合（例如 375×640、400×667）即使命中短窄间距查询，也不承诺重开入口在首屏内；这是明确的契约边界，不是回归。
6. **大棋盘降级**：列数 >9 的大棋盘只有 9×9 享受 ≥36px 触控目标保证；大棋盘在窄屏按比例缩小并显示中文降级提示（#86），建议横屏或改用更小的棋盘，页面不横向滚动。
7. **新宽度规则**：后续新增视口宽度若落在既有媒体查询 / 尺寸公式内，按同一规则处理并补对应 e2e，不再逐条开单；超出规则范围的组合记录为已知限制。

宽度 ≤400px 且高度 ≤700px 的短窄视口还会压缩游戏内纵向间距；其中 340–400px 宽且高度 ≤667px 的短屏会再收紧一次（边界 340×667，目标 360×640 / 375×667），使 320×640、360×640、375×667 与 400×700 的重开入口完整进入首屏。新增的收紧不影响高度 ≥700px 的 340×700 / 349×700 / 400×700 布局、360×740 或宽度 >400px 的桌面 / 平板布局。

## 镇煞玩法

镇煞是纯 DOM 决斗：轻点格挡杀招，按住蓄势，破防后松手棍击。

| 输入 | 行为 |
| --- | --- |
| `Space` / `Enter` 按下 | 格挡并开始蓄势（`press`） |
| `Space` / `Enter` 松开 | 蓄势完成后棍击；短按只格挡（`release`） |
| 轻点 / 长按 / 松手 | 指针与触屏手势，分别对应格挡、蓄势与棍击 |
| 手柄（连接时显示 `gamepad-hint`） | A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始 |

**键盘与读屏契约**：`Space` 与 `Enter` 各自都有按下（`press`）与松开（`release`）两项：按下格挡并开始蓄势，松开时蓄势后棍击、短按只格挡；不定义单独的 `tap` 动作。焦点、原生激活与播报口径见 [docs/framework.md](docs/framework.md) 的「键盘与读屏契约」小节。

**手柄输入契约**：A 格挡 / 蓄势 / 棍击：按下格挡并开始蓄势、松开后蓄势完成则棍击、短按只格挡（`press` / `release`）；Y 按下重新开始（`press`），松开不产生额外动作；不绑定暂停动作。任意已连接手柄都能操作当前决斗；A 在交互控件获得焦点时不触发，原生激活仍由键盘 / 指针完成。仅连接手柄时出现 `gamepad-hint`，全部断开后移除；键盘可同时并用。完整语义见 [docs/framework.md](docs/framework.md) 的「手柄输入契约」小节。

## 联机扫雷

**当前状态：入口已接线。** `src/app/app.ts` 已按 online 路由渲染，`src/app/online-route.ts` 懒加载 `mountOnlineRoom`：`#/online/minesweeper` 用于创建或加入房间，`?room=<roomId>` 深链会预填房间号，离开路由时销毁房间视图并中止加载，加载失败可重试。房间服务、房间页组件与系列赛契约均在本仓库实现，并有单测与 e2e 覆盖。

联机扫雷由静态站点与独立房间服务组成，本机一次启动两者：

```bash
npm run demo
```

`npm run demo` 就是 `package.json` 的 `scripts.demo`（`node scripts/run-demo.mjs`）：`dist/` 不存在时会先构建，再用 `vite preview` 在 `http://127.0.0.1:8080` 提供 `dist/`，同时启动监听 `127.0.0.1:8787` 的房间服务，并让站点把 `/ws` 代理到该服务；已有 `dist/` 时直接复用，改过代码需先 `npm run build`。Docker 方式等价：`docker compose up -d --build`，`compose.yaml` 默认发布同样的 8080 站点与 8787 房间服务。只启动房间服务用 `npm run server:room`（`tsx server/room/main.ts`）。

现在，`#/online/minesweeper` 是创建或加入房间的入口：房主用分享链接 `#/online/minesweeper?room=<roomId>` 邀请对手，对手打开链接后房间号已预填，填入昵称并提交「加入房间」后才进入房间；一个房间只有两个座位。

系列赛按三局两胜进行，`room_state.series` 的字段与参数由 [docs/minesweeper-online-design.md](docs/minesweeper-online-design.md) 的 `design:series` 契约固定：第 1 局由房主先手，之后每局轮换先手；任一方先到 2 胜即结束，否则最多打满 3 局（平局记录但不加分）。服务端跨局记分与先手轮换已在房间层实现；客户端系列比分展示契约在 `src/games/minesweeper/online/client/series.ts`，房间页已接入系列比分 UI：`series-score` / `series-round` / `series-status` 由 `src/games/minesweeper/online/client/room-view.ts` 渲染，进行中与结算共用同一个系列比分区块。

已知限制：

- 仅支持 2 人同房，暂无观战、匹配或额外座位。
- 没有账号、排行榜与持久化：房间与系列比分只存在于房间服务进程内，进程重启即丢失。
- 公网发布与真人试玩尚未进行（#542、#557）。

## 空白画布

空白画布仍然可以这样玩：

- `↑ ↓ ← →` 或 `W A S D` 移动光标；
- 鼠标点击 / 拖动，或用手指点击 / 拖动；
- 「重置位置」回到画布中心；「返回大厅」回到首页。

## 保存战报与只读深链

除镇煞外，贪食蛇、俄罗斯方块、2048、打砖块与扫雷的结算遮罩都使用共享「保存战报」按钮：点击后把本局摘要导出为 1080×1440 PNG。镇煞是唯一例外，结算只保留原有的「保存战绩符」，不接共享保存按钮，也不会出现第二个保存控件。

战报还可以通过只读深链打开：`#/report/<game>/<code>`。合法链接渲染共享战报卡，并提供「再玩一局」（回到该游戏）与「返回大厅」两个入口；链接非法或不完整时页面显示「战报链接不可用」，只保留返回大厅。深链只携带战报摘要，不读取本机存档、最高分或时钟。

320×640 是最低支持视口：上述五款共享保存游戏的结算遮罩里，保存按钮完整位于首屏内；战报深链页不横向滚动，合法页的「再玩一局」与「返回大厅」两个 CTA 都保持 ≥44px 的触控高度。

战报保存的 Before / After 截图来源见 [docs/screenshots/README.md](docs/screenshots/README.md) 的「#633–#636 战报保存 Before/After 来源」索引；共享战报卡的数据契约、渲染、深链编解码与错误分类见 [docs/framework.md](docs/framework.md) 的「共享战报卡约定」。相关 e2e 覆盖见本文「浏览器覆盖范围」：桌面 Chromium、Pixel 7 与 mobile-webkit 三套项目共用同一份战报用例；其中 2048 战报场景显式覆盖空存储 4 分新纪录（「新纪录！」/「这局刷新了你的最高分。」/「最高 4 分」）与预置更高 normal 档纪录时「无路可走」（「最高 64 分」）两种结算。

## 挑战链接

结算后可以把本局变成挑战链接，邀请朋友在同一局上比一比。链接格式是 `#/games/<id>?challenge=<code>`：`<id>` 是游戏 id，`<code>` 是整条挑战的分享码，携带游戏、seed、开局配置与挑战者已完成的战报卡。只有六款完整游戏可以被挑战：贪食蛇（`snake`）、俄罗斯方块（`tetris`）、2048（`2048`）、打砖块（`breakout`）、扫雷（`minesweeper`）与镇煞（`zhen-sha`）；空白画布、战报占位与未知游戏都不提供挑战链接。

分享码是版本化 JSON 经无填充 base64url 与 UTF-8 编码，`CHALLENGE_LINK_VERSION = 1`，编码后 code 上限为 `CHALLENGE_LINK_MAX_CODE_LENGTH = 1024` 个字符；卡内标题与时间文本字段另限 64 个 UTF-16 单元（`CHALLENGE_LINK_MAX_TEXT_LENGTH`）。

打开挑战链接后会按同一个 seed 与开局配置复现同一局，并把朋友的战报卡带到结算页比较。扫雷是唯一 lower-is-better 的游戏：`primaryNumber` 是完成用时秒数，越小越好；其余五款比分数，越大越好。

四款难度游戏（贪食蛇、俄罗斯方块、2048 与打砖块）的挑战链接携带并固定该局难度（简单（`easy`）/ 普通（`normal`）/ 困难（`hard`）三档），打开后按链接档位开局与重开且不覆盖本地难度偏好；玩家在挑战对局中显式切档仍按共享规则写入本地偏好；结算后发出的挑战链接携带实际进行档位，三档差异见 [docs/framework.md](docs/framework.md) 的「共享难度契约」小节。

空 code、损坏 code、非挑战游戏与跨游戏 code 都不会阻止进入游戏，而是回退普通随机开局，并在页面上用 `challenge-notice` 说明原因（例如「挑战码已损坏」「链接属于另一款游戏」）。

真人试玩入口与记录模板见 [docs/challenge-link-test.md](docs/challenge-link-test.md)（3 条真人记录由 #749 填写，模板本身不预填结论）；挑战结果的 Before / After 截图来源见 [docs/screenshots/README.md](docs/screenshots/README.md) 的「挑战结果 Before/After 来源」索引，证据文件在 [evidence/plan-751/](evidence/plan-751/README.md)。编解码、开局配置、路由三态与比较方向的实现契约见 [docs/framework.md](docs/framework.md) 的「挑战链接」小节。

## 战绩册与本地记录

完成一局后，六款完整游戏会把本局战报卡追加到本机「战绩册」（`#/records`）；大厅 hero 的「战绩册」入口也可直接进入（桌面与 320×640 首屏均可见）。整份列表只存在一个带命名空间的本地键 `playground:v1:report.history`（`REPORT_HISTORY_STORAGE_KEY = 'report.history'` 再加 `playground:v1:` 前缀），内容为 `{ version: 1, entries: [{ at, card }] }`，页面按保存时间从新到旧展示。

`#/records` 始终渲染「本机最高分」区（战绩为空与非空都渲染）：按四款难度游戏（贪食蛇、俄罗斯方块、2048、打砖块）× 三档（简单、普通、困难）展示 12 个非负整数，每项带稳定 `records-best-<gameId>-<difficulty>` testid 与中文游戏名 / 档位标签。

- 最多保留 30 条（`REPORT_HISTORY_LIMIT`），超出后丢弃最旧的记录。
- 按卡片内容去重：同一张卡（游戏、结果、主 / 附加数字、时间文本与强调色都相同）再次写入会被忽略，即使保存时间不同也不会新增一条。
- 最高分区只经 `src/share/best-scores.ts` 只读读取：12 个值来自 `playground:v1:<gameId>.best.<difficulty>`（四款难度游戏 × 三档）；普通档遵守旧键 `snake.highscore` / `2048.best` 回退并取新旧较大值，简单 / 困难档不读旧键，俄罗斯方块 / 打砖块没有旧键；缺失、非法或负值显示 `0`；页面不写入任何最高分键、不读时钟、不联网。
- 「清空战绩」只删除 `playground:v1:report.history` 这一个键，音效开关、最近游玩与各游戏最高分等其它键保持不变；刷新后清空结果仍然生效。旧版本、损坏 JSON 或非法字段会被视为空列表并移除该键，页面不会因此报错。「本机最高分」区与各游戏最高分键同样不受影响。
- 每条记录链接到只读战报深链 `#/report/<game>/<code>`；打开后「再玩一局」回到同一款游戏的 `#/games/<game>`（例如记录页点开贪食蛇战报再点「再玩一局」会回到贪食蛇），「返回大厅」回到 `#/`。深链本身不读取本机存档，战绩册也不会因打开战报而写回记录。
- 战绩册上的「导入存档」确认层遵守同一套模态契约：打开时背景 `inert`、Tab / Shift+Tab 只在「取消」「确认导入」之间循环，Esc / 取消 / 路由变化都会取消并清理，取消与成功后焦点回到「导入存档」，成功由 `role="status"` 播报「已导入 N 个键」；详见下文「存档导出与导入」。
- 导入存档成功后重绘并更新最高分区。

三套 Playwright 项目跑同一组战绩册用例：桌面 `tests/e2e/records.spec.ts` 与 `tests/e2e/records-record.spec.ts`、Chromium 手机 `tests/e2e/records.mobile.spec.ts` 与 `tests/e2e/records-record.mobile.spec.ts`、WebKit 手机 `tests/e2e/records.mobile.webkit.spec.ts` 与 `tests/e2e/records-record.mobile.webkit.spec.ts`。桌面与两个手机入口共用 `tests/e2e/records-cases.ts`（记录页流程）、`tests/e2e/records-record-cases.ts`（固定胜利写入一条记录）与 `tests/e2e/records-page.ts`（seed、网络探针、深链与清空断言）。

`records-cases.ts` 的用例覆盖：战绩为空与非空时都始终渲染「本机最高分」区，12 个 `records-best-<gameId>-<difficulty>` 值与中文游戏名 / 档位标签展示正确；320×640 下无横向滚动，12 个值不与动作控件或战绩列表重叠，既有 CTA 触控高度 ≥44px；「清空战绩」只删除 `playground:v1:report.history` 且最高分区与最高分键不受影响；刷新后值仍保留；全程零 fetch / XHR / WebSocket。

## 存档导出与导入

战绩册（`#/records`）的「导出存档」把本机 `playground:v1:` 命名空间下的全部本地数据（战绩册、每日打卡与连续天数、各游戏最高分、最近游玩与设置等）导出为一个 UTF-8 JSON 文件；「导入存档」选择同一应用导出的文件后整份还原。导出与导入都只读写浏览器本地存储，全程不发起 `fetch` / XHR / WebSocket 请求，也不需要账号或服务器。

各游戏最高分包括 12 个分档键 `playground:v1:<gameId>.best.<difficulty>`（贪食蛇、俄罗斯方块、2048、打砖块 × 简单 / 普通 / 困难）；旧键 `playground:v1:snake.highscore` / `playground:v1:2048.best` 若存在也按原样导出 / 导入，导入后只作为普通档回退并与新键取较大值，其余档位不读旧键。

文件格式与版本：`{ format: "playground-arcade-save", version: 1, app: "playground-arcade", exportedAt: <毫秒时间戳>, keys: { "<完整的 localStorage 键>": "<字符串值>" } }`。`format` / `version` / `app` 三者必须完全匹配，`keys` 只能包含 `playground:v1:` 前缀的键，值必须是字符串；同一份键与时间戳总是序列化成同样的字节。下载名为 `playground-arcade-save-YYYYMMDD-HHMMSS.json`，上限为 512 KiB（524288 字节）与 200 个键。

导入只做整份还原，不做合并：选择文件后会先完整校验，校验失败、取消或按 Esc 时本机数据一个字节都不改；确认后先删除当前所有 `playground:v1:` 键，再写入文件里的键，其它命名空间的键不读也不删。确认框会写明「将用存档里的 N 个键整份覆盖本机数据」，并提示导入会删除本机当前的战绩、每日记录与最高分且无法撤销。

确认层按可访问性契约工作：打开时 `#app` 为 `inert`，Tab / Shift+Tab 只在「取消」与「确认导入」之间循环，背景控件既不能获得焦点也不会留在无障碍树里；Esc、点「取消」或任何路由变化（浏览器后退、`hashchange`、页面内「返回大厅」）都会关闭并取消导入，移除 `document` 上的 keydown 监听、恢复背景原有的 `inert` 状态，`playground:v1:` 键逐字节不变。取消后焦点回到「导入存档」；确认成功后页面先重绘，焦点落在新的「导入存档」按钮，并由 `role="status"`（`aria-live="polite"` 语义）播报「已导入 N 个键」。确认层打开期间再次选择文件、以及成功后再导入，都只保留一层 `role="alertdialog"`。

清站点数据或换设备的步骤：

1. 旧设备打开 `#/records`，点「导出存档」得到 JSON 文件，用你信任的方式（例如本机文件或加密云盘）带到新设备。
2. 新设备（或清空站点数据后的同一浏览器）打开 `#/records`，点「导入存档」，选择该文件。
3. 在确认框中核对键数后点「确认导入」；「取消」、Esc 或离开页面都会放弃导入并保持本机数据不变。
4. 导入成功后设置页的动画偏好、音效开关、音量与正文大小（`playground:v1:settings.motion` / `settings.sound` / `settings.volume` / `settings.textScale`）立即生效，无需刷新；打开或切到 `#/records` / `#/daily` 即可看到还原的战绩、最高分与连续天数。

限制：只还原 `playground:v1:` 命名空间内的键；不会合并两台设备的记录，也不能只挑一款游戏或某一天导入，后一次导入会覆盖前一次；格式、版本或应用标记不匹配、含越界键、损坏 JSON、超过 512 KiB 或 200 个键的文件会被拒绝；浏览器禁用本地存储时导出 / 导入按钮会禁用并说明原因；没有云端同步、账号或跨设备自动迁移，清除站点数据前没有导出就无法找回。

真人跨设备迁移的核对模板见 [docs/save-transfer-test.md](docs/save-transfer-test.md)（3 个空记录段由 #906 填写，模板本身不预填结论）。

## 每日一局

大厅「今日一局」入口与 `#/daily` 都进入同一个「每日一局」页面：入口直接显示当天轮到的游戏名与今天是否已打（`今日一局 · 未打` / `今日一局 · 已打`），点进去可以查看已打时的成绩与连续天数。

当天游戏、seed 与固定开局配置均由本机 `YYYY-MM-DD` 日期键经 `dailyPlanFor(date)` 决定：六款游戏按 `DAILY_GAME_IDS` 顺序逐日轮换，同一天永远得到同一款游戏、同一个 seed 与同一份固定开局配置。页面与共享模块都不读时钟、不掷随机数，也不发起网络请求。

四款难度游戏（贪食蛇、俄罗斯方块、2048 与打砖块）的每日一局固定以普通（`normal`）难度开局，开局与结算不读取也不改写本地难度偏好；玩家在每日对局中显式切档仍按共享规则写入本地偏好；详见 [docs/framework.md](docs/framework.md) 的「共享难度契约」小节。

`#/daily` 的主 CTA 把当天日期以 `?daily=<YYYY-MM-DD>` 透传到 `#/games/<id>`，例如 `#/games/zhen-sha?daily=2026-12-08`。`?daily=` 只作当天身份，不改变 seed 与开局配置：它让结算知道这局属于哪一天，从而只写那一天的打卡；参数损坏或不属于当天轮换时回退普通随机开局，并在页面上提示原因。

`#/daily` 有三种状态：未打时显示当天游戏与「开打今天这一局」；已打时显示当天保存的战报卡、成绩与「连续 N 天」；非法日期（注入的当天日期不是真实自然日时，防御分支）显示日期不可用与返回大厅。大厅入口只显示当天游戏名与「未打 / 已打」，具体成绩与连续天数仍由页面展示。

打卡记录保存在本机，每天只记首条：重放不覆盖，同一天刷新或再次结算也保留第一次写入的成绩；跨到次日再打一局，连续天数就会连起来，漏掉一天则从下一天重新计数。320×640 下未打状态的首屏内能看到当天游戏、状态与主 CTA；所有 CTA 的触控高度都不小于 44px，全程零网络请求。

实现契约与三态解析见 [docs/framework.md](docs/framework.md) 的「每日一局」小节。

## 幽灵同场

镇煞打完一局后可以把这局录成「幽灵」发给朋友：结算页的「复制幽灵链接」把本局的开局节奏、每个动作的绝对固定 tick 与结果编码成 `#/games/zhen-sha?ghost=<code>`。朋友打开后，页面在自己的这一局旁边用第二个引擎并行回放你的影子；`?ghost=` 与每日一局的 `?daily=`、挑战链接的 `?challenge=` 正交，可以同时出现，幽灵不会替换本地的 seed / 难度配置；回放双方共用录制局的开局节奏（`firstTelegraphTicks`）。镇煞的标准开局集合是 180 / 270 tick；链接里的开局节奏不是这两个值（例如 1 或 240 tick）时，本局不会加载幽灵，页面按本地开局照常进行。同一每日种子下打完的一局同样可以这样录制：幽灵自带录制局的开局节奏，朋友的第一下与你同谱面对齐。

大厅（`#/`）会把本机账本里最近留下的一道影子做成「本机幽灵」区块：账本非空时只显示最近一条的结果（胜利 / 失败）与用时，旁边的「再打一局」直接打开那局的 `?ghost=` 回放；账本为空，或最近一条无法被 `ghostReplayHref` 编码时整块不渲染，不会留下死链。区块本身是 `data-testid="hub-ghost"`，入口是普通的 `data-testid="hub-ghost-replay"` 链接，不自动聚焦，也不会与结算动作组里的挑战 / 保存控件抢焦点。大厅 hero 次入口行还有一个 `data-testid="enter-ghosts"` 的「幽灵墙」入口，href 由 `ghostsHref()` 生成 `#/ghosts`，空账本也渲染，`#/ghosts` 页面仍懒加载；该入口的 320×640 首屏断言由 `tests/e2e/ghosts-cases.ts` 的 `defineHubGhostEntryCases()` 在桌面 Chromium、Pixel 7 与 mobile-webkit 三端共享覆盖（#1195）。

幽灵账本只有一个存储键：`playground:v1:ghost.history`。`GhostLedger` 把整份 `{ version: 1, entries }` 放在这个键里，只保留镇煞的录制（`game: 'zhen-sha'`），并且有两条上限：最多 20 条（`GHOST_LEDGER_LIMIT`），整份 payload 通常不超过 32768 个 UTF-8 字节（`GHOST_LEDGER_MAX_BYTES`）；超限时从最旧的一条开始淘汰，但至少保留最新一条——单条合法录制本身超过 32768 B 时，payload 会超过该预算。个别非法条目（非镇煞、时间字段不可用、超出录制契约、重复 fingerprint）在读回时被跳过；整份 JSON 损坏、版本不认识或 `entries` 不是数组时无法解析，退回空账本并清掉该键。`#/ghosts` 幽灵墙是这个账本的只读投影（除二次确认清空与账本自愈外不写存储）：按保存时间最新在前列出每条幽灵的日期、结果与用时，可编码的每行都用 `ghostReplayHref` 链回同一局的 `?ghost=` 回放，无法编码的条目降级为不可点并说明「这条幽灵无法生成回放链接」；空账本显示「还没有幽灵」并说明去镇煞结算留下第一道幽灵。清空是页内二次确认：第一次点击只展开确认，确认后只删除 `playground:v1:ghost.history`，战绩册、每日记录、成就与其它 `playground:v1:` 键都不受影响，页面原地回到空态并通过 `aria-live` 播报。幽灵墙（除清空外）与大厅「本机幽灵」都只读本机账本，不改路由、不读账号、不联网；回放入口是幽灵墙每行的「再打一局」、结算动作里的「再打这个影子」/「复制幽灵链接」与大厅区块的「再打一局」。

`?ghost=` 链接只属于镇煞，且只在桌面 / 手机浏览器内本地回放，不读账号；回放与普通一局一样在结算时写本机战绩，全程零 fetch / XHR / WebSocket。观战时画布上多一柄半透明金棍与剪影，`data-testid="ghost-row"` 与 `data-testid="ghost-status"` 实时给出不依赖颜色的文案：落后时显示「幽灵领先，你在追」，反超后显示「你已反超幽灵」并且幽灵消失，比分持平时显示「与幽灵并驾齐驱」，幽灵完赛或本地结束后显示「幽灵已完赛」「本局已结束」。结算时 `ghost-compare` 显示具体差值，例如「你比他快 0.5 秒」「慢 0.5 秒」「他先倒下」或「并列」；录制模式的结算在「复制幽灵链接」旁新增「再打这个影子」（`data-testid="ghost-replay"`，文案常量 `GHOST_REPLAY_LABEL`）：「再打这个影子」把本局直接变回放，两者共用同一个 `ghost-action` 包裹，replay href 由 `ghostReplayHref` 生成、与复制链接编码的是同一局。回放模式只比较、不提供这两个动作，分享动作与挑战按钮、保存战绩符并排在结算动作组里；重开 / 离开 / destroy 时两个动作一起清理。仍在录制上限内的长局同样能生成链接；万一编码失败（或录制本身超出上限、无法冻结），结算页不会留下可点的死链：可分享动作要么整块不出现，要么两个动作一起隐藏并显示稳定的「本局录制无效，无法生成链接」或「本局录制过长，无法生成链接」，结算与保存战绩符照常可用。

空 code、损坏 code、跨游戏 code 与开局节奏不是 180 / 270 的 code 都不会阻止开局：页面用 `ghost-notice` 说明原因（例如「链接里没有幽灵记录」「幽灵记录已损坏」「这款游戏不支持幽灵同场」「这局幽灵的开局节奏不是镇煞标准开局」），本地按普通 / 每日 / 挑战开局照常进行，幽灵不参与回放，主游戏与结算不受影响。非标准开局在路由层以 `non-standard-opening` 拒绝，`validateGhostRun` 的线格式范围不变。桌面 Chromium 的录制 → 复制 → 新上下文回放 → 差值闭环由 `tests/e2e/zhen-sha-ghost.spec.ts` 覆盖，并在同一份用例里断言全程零 fetch / XHR / WebSocket 且无 console error；同一文件还覆盖录制结算「再打这个影子」与「复制幽灵链接」并存、回放模式两者都不出现。大厅空账本 / 非空账本、点击与键盘 Enter 进入最近一局，以及 320×640 无横向滚动且回放入口 ≥44px，由 `tests/e2e/ghosts-cases.ts` 覆盖，桌面 `tests/e2e/ghosts.spec.ts`、Pixel 7 `tests/e2e/ghosts.mobile.spec.ts` 与 WebKit `tests/e2e/ghosts.mobile.webkit.spec.ts` 三处都只接线；契约、路由三态、回放会话、对比文案与分享动作见 [docs/framework.md](docs/framework.md) 的「幽灵同场」小节。

**已知限制**：幽灵同场只属于镇煞，标准开局只接受 180 / 270 tick，其它开局只显示 `ghost-notice`、按本地开局继续；幽灵链接可以复制分享，但回放只在本机浏览器内有效，不读账号、不上传网络，本机账本也不跨设备同步；回放只比较、不写幽灵账本。录制 / 链接上限、单条录制超预算时仍保留最新一条，以及 WebKit 不等于 iOS Safari（iOS 渲染仍需人工验收）见下文「已知限制」。

大厅的三条「本机幽灵」用例由 `defineHubGhostEntryCases()` 定义，桌面 `tests/e2e/ghosts.spec.ts`、Pixel 7 `tests/e2e/ghosts.mobile.spec.ts` 与 WebKit `tests/e2e/ghosts.mobile.webkit.spec.ts` 共同接线；三条用例都在首次导航前调用同一个 `installNetworkProbe(page)`，并在结尾用 `expectZeroNetwork` 断言全程零 fetch / XHR / WebSocket，同时保留原有的 console error 断言。

## 成就墙

完成一局后，六款完整游戏（贪食蛇、俄罗斯方块、2048、打砖块、扫雷与镇煞）都会推进本机成就进度；打开 `#/achievements`，或从大厅的「成就墙 · X/18」入口、战绩册（`#/records`）操作区的「成就墙」入口，都能查看成就墙。

成就墙共 18 枚徽章：六款游戏各「首局」（完成 1 局）与「十局」（完成 10 局）两枚，共 12 枚；再加 6 枚全局徽章——「六款全能」（六款各完成至少 1 局）、「十局成就」（累计 10 局）、「五十局成就」（累计 50 局）与「三日打卡 / 十日打卡 / 三十日打卡」（每日一局累计打卡 3 / 10 / 30 天）。页面按六款游戏加「全局」分组，摘要显示「已解锁 X / 18」；每枚徽章的状态与进度都由同一份进度纯函数 `evaluateAchievements` 计算。

整份进度只存在一个本地键 `playground:v1:achievement.progress`（`ACHIEVEMENT_PROGRESS_STORAGE_KEY = 'achievement.progress'` 再加 `playground:v1:` 前缀），载荷为 `{version:1, plays, dailyDays}`：`version` 固定为 1（`ACHIEVEMENT_PROGRESS_VERSION`），`plays` 记录六款游戏各自的完成局数，`dailyDays` 记录每日一局累计打卡天数。进度只增不减：每完成一局把对应游戏计数 +1，每日一局只在当天首条打卡被接受时把 `dailyDays` +1，重放、刷新或重复导入同一份存档都不会让计数回退。

成就进度与战绩册是两份独立数据：清空战绩（删除 `playground:v1:report.history`）不会删除、重置或降低 `achievement.progress`；清空后打开成就墙，已解锁徽章与各游戏计数保持原样。

`achievement.progress` 位于 `playground:v1:` 命名空间内，所以会随存档整份往返：导出的 `keys` 原样包含这个键，导入时按整份覆盖写回同一个键，成就墙随后显示导出前的 18 枚徽章状态，键值逐字节一致。

成就墙在 320×640 最低支持视口下不横向滚动，摘要与第一个分组完整位于首屏；返回大厅的链接保持 ≥44px 的触控高度，窄屏下铺满整行。页面不读时钟、不写存储、不发起网络请求，也不安装 `window.__playground`。

结算页当场显示本局新解锁徽章与下一枚还差多少：本局新解锁的徽章逐条以「新解锁：<徽章名>」列出（一局可同时解锁多枚），同一区块的 `achievement-next` 行显示「下一枚：<徽章名>，还差 N 局 / 天 / 款」；本局没有新解锁时仍显示下一枚进度，18 枚徽章全部解锁后改为「18 枚徽章已全部解锁」。成就墙顶部显示下一枚徽章：`下一枚徽章` 区块列出同一枚徽章的标题、解锁条件与「还差 N 局 / 天 / 款」，全部解锁后同样显示「18 枚徽章已全部解锁」。纯规则模块 `src/share/achievement-feedback.ts` 只返回稳定单位键 `rounds` / `days` / `games`，不包含任何用户可见文案；「局 / 天 / 款」只由唯一单位文案表 `src/share/achievement-copy.ts` 的 `achievementUnitLabel` 映射，结算页反馈与成就墙都通过该表渲染单位。

六款完整游戏（贪食蛇、俄罗斯方块、2048、打砖块、扫雷与镇煞）的续玩由共享 `tests/e2e/snake-resume-cases.ts`、`tests/e2e/tetris-resume-cases.ts`、`tests/e2e/2048-resume-cases.ts`、`tests/e2e/breakout-resume-cases.ts`、`tests/e2e/minesweeper-resume-cases.ts` 与 `tests/e2e/zhen-sha-resume-cases.ts` 覆盖（共享存储 seed、localStorage 读写删审计与逐字节快照比对 helper 为 `tests/e2e/resume-cross-mode.ts`）：桌面 Chromium、Pixel 7 与 mobile-webkit 的三套游戏入口只接线同一模块，断言刷新后「继续上一局」/「重新开始」双入口与唯一 `data-action="primary"`、继续后恢复引擎 / HUD / 分数 / 进度 / 难度并可继续操作、结算清除本游戏 run 键且重进无提示、重新开始只删本键并新开一局，以及 320×640 两按钮在视口内、不重叠且触控高度 ≥44px；六款游戏还都在三个项目断言挑战局（镇煞另含幽灵回放）不读写删任何 `.run` 键且无续玩入口、损坏 `.run` 自愈只删本键且其它 `playground:v1:` 键逐字节不变、`?daily=<不匹配日期>` 不显示续玩入口也不改写或删除原键。

贪食蛇、俄罗斯方块、2048、打砖块、扫雷与镇煞的结算成就反馈由共享 `tests/e2e/settlement-achievement-cases.ts` 覆盖：桌面 Chromium、Pixel 7 与 mobile-webkit 的三套游戏入口只接线同一模块，逐款断言预置 0 / 1 局进度完成一局后的新解锁徽章、`achievement-next` 下一枚文案、刷新后进度保留且不重复计数、重复同步 / 重绘只产生一个 `achievement-feedback` 节点，以及 320×640 无横向滚动、反馈块不遮挡 ≥44px 结算动作、动作按钮触控高度 ≥44px；扫雷保留 320×640 / 44px / 零网络首屏断言，镇煞保留 375×667 三动作首屏断言与既有结算动作，2048 既有成就结算断言保留。

实现契约见 [docs/framework.md](docs/framework.md) 的「成就进度」小节。

## 续玩未完成的一局

六款完整游戏（贪食蛇、俄罗斯方块、2048、打砖块、扫雷与镇煞）都会把进行中的一局保存在本机 `playground:v1:<gameId>.run`：刷新页面或重新进入同一款游戏时，若存在可继续的本机快照，开始层会出现「继续上一局」与「重新开始」两个按钮。继续会恢复离开时的引擎、棋盘 / 进度、分数 / 用时与难度等状态；重新开始只删除当前游戏的快照并新开一局。每款游戏只保留一份未完成快照，同一款游戏开始新局会覆盖旧快照。

每日一局只在当天可续：`?daily=<YYYY-MM-DD>` 的日期与快照信封里的日期一致，且没有挑战 / 幽灵参数时才会出现续玩入口；翻到另一天、打开旧日期的链接或日期与已存快照不匹配时，不显示「继续上一局」，也不会改写或删除原来的每日快照。挑战链接 `?challenge=` 与镇煞幽灵回放 `?ghost=` 不读取、不写入、不删除任何 `.run` 键，因此不会出现续玩入口，也不会顶掉已有的未完成局。

结算（胜利 / 失败 / 无路可走）、重新开始，以及贪食蛇 / 俄罗斯方块 / 2048 / 打砖块切换难度档位都会清除当前游戏的未完成快照；清除只影响本游戏自己的 `.run` 键。损坏或不合法的快照在下次进入时只删除本游戏这个键，其它 `playground:v1:` 键保持不变。续玩快照位于 `playground:v1:` 命名空间内，会随「导出存档 / 导入存档」整份往返：导出后导入，重新进入游戏仍可继续导入时的未完成一局。

实现契约见 [docs/framework.md](docs/framework.md) 的「续玩快照契约」小节。

## 命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动 Vite 开发服务器（默认 `http://localhost:5173`） |
| `npm run build` | 先执行 `tsc --noEmit`，再产出静态 `dist/` |
| `npm run preview` | 本地预览生产构建 |
| `npm run demo` | `dist/` 不存在时先构建，然后同时启动静态站点（默认 `http://127.0.0.1:8080`）与独立房间服务（默认 `127.0.0.1:8787`），站点把 `/ws` 代理到房间服务；对应 `scripts.demo`（`node scripts/run-demo.mjs`），端口与 `docker compose up -d --build` 共用同一契约 |
| `npm run server:room` | 只启动独立房间服务（`tsx server/room/main.ts`，默认端口 8787，可用 `PORT` 覆盖） |
| `npm run ci:container` | 用固定 Playwright 镜像在当前工作树内按调用者 uid/gid 跑 CI，默认顺序为 `install` → `install:pre-commit` → `pre-commit` → `typecheck` → `lint` → `test:unit` → `verify:doc-counts` → `verify:screenshots:doc-dims` → `verify:screenshots:sha256` → `verify:screenshots:webkit` → `build` → `check:pages-build` → `check:pwa` → `check:budget` → `check:budget-docs` → `check:score-baseline` → `score`；`install` 只在依赖缺失或 lock 标记不一致时执行 `npm ci`；`install:pre-commit` 从仓库内 `scripts/precommit/` 的离线资产（`manifest.json` 逐文件校验 `get-pip.py` 与 `wheelhouse/*.whl` 的 `sha256`）离线安装固定 `pre-commit==4.7.0`、不访问 `bootstrap.pypa.io`，`pre-commit` 跑 `--all-files --show-diff-on-failure`；`test:unit` 同时写 `test-results/vitest-report.json`，`verify:doc-counts` 用 `--report` 复用该报告；`build` 后的六项门禁（含 `score`）读取 `dist/`；`--e2e` 追加 `test:e2e` → `check:e2e-flakes`；WebKit 窄屏 smoke 为远端专属例外，不在本地入口；`--steps` 只跑列出的步骤，`--dry-run` 只打印 docker 命令；仓库外本地源用 `CI_PRE_COMMIT_SOURCE_DIR` 覆盖并以只读挂载传入；容器产物归宿主用户所有 |
| `npm run deps:worktree` | 为生成的工作树建立或复用共享 `node_modules` 缓存（`<workRoot>/.node_modules-cache/<lockHash>/node_modules`），并用硬链接接入当前工作树，避免每棵树重复安装依赖；`--status` / `--dry-run` 只读，`--prune` 清理无引用的缓存 |
| `npm run reclaim:root-owned` | 回收工作树根目录下 root 拥有的产物（常见为 `dist/`、`test-results/`、`node_modules/.vite/` 等全部命中路径）：先在宿主统计，再在固定容器内把命中路径 `chown` 给调用者；`--root <path>` 指定根目录（默认 `$HOME/dsh-3090/work`），`--dry-run` 只统计 |
| `npm run plan:check-scope` | 校验拆解计划的子任务范围：读取 `.plan/tasks.json`（可用第一个位置参数覆盖路径），按 `scripts/lib/generated-artifacts.mjs` 的生成产物清单检查 1..6 条子任务（issue 格式、id / 依赖、scope 非空且合法、无依赖环）；任务 scope 精确列出仓库中存在的 `X.mjs` 或 `X.js`、且同目录存在 `X.d.mts` 声明文件时，必须同时覆盖该 `X.d.mts`（目录前缀同时覆盖两者时不报错），文件存在性以仓库根（CLI 当前工作目录）为准；命中 `commit=with-change` 产物但 scope 缺路径时退出 1，并打印缺失路径与该产物的同步 / 校验命令；覆盖方式按 `scopeCoverage` 区分：`scopeCoverage='self'` 的 `e2e-test-counts` 必须由命中任务自身 scope 覆盖全部 paths，不能交给下游收尾任务，触及 `tests/e2e/` 或 `playwright.config.ts` 的任务必须在自身 scope 显式列出全部 e2e 计数路径（`README.md`、`docs/framework.md`、`docs/snake-design.md`、`tests/unit/e2e-doc-counts.test.ts`、`tests/unit/browser-coverage-docs.test.ts`、`tests/unit/snake-design-docs.test.ts`），`scopeCoverage='self-or-downstream'` 的其他 with-change 产物可由命中任务自身或 `depends_on` 传递闭包内的收尾同步任务覆盖；`commit=never` 的单测计数（含 `docs/snake-design.md`）只提示「CI 生成、PR 不提交」；预算数字与基线精确字节同样是 `commit=never` 生成产物（由 `npm run budget:docs:write` 按 `dist/` 生成、PR 只生成不提交、合入 main 后由 `doc-counts-sync` 写回），`check:budget-docs` 与 `check:score-baseline` 仍是防漂移校验命令但不再要求 scope 覆盖；任务验收标准 `acceptance` 要求跑通 `test:unit`（含「单测」）或 `ci:container` 时对应该任务 scope 命中的全部 `commit=with-change` 产物；命中时该任务必须在自身 scope 覆盖对应产物的全部 paths，与 `scopeCoverage='self'` 同口径，不能由 `depends_on` 下游收尾任务代缴；未要求这些检查时仍按各产物自身的 `scopeCoverage` 规则覆盖。退出码 0 通过、1 规则不满足、2 文件缺失 / 坏 JSON / 用法错误；实现见 `scripts/check-plan-scope.mjs`，`-h` / `--help` 打印完整用法 |
| `npm run typecheck` | 只做 TypeScript 类型检查 |
| `npm run test:unit` | Vitest 单元测试 |
| `npm run docs:counts:write` | 单测计数唯一入口：默认跑一次 `npm run test:unit` 并读取 Vitest JSON 报告，或用 `--report <vitest.json>` 复用已有报告；把实测 `numTotalTests` 写入 `README.md`、`docs/framework.md`、`docs/snake-design.md` 三处计数与 `docs/score-baseline.json` 的 `unitTests`，只改数字、其余字节不动，重复跑无 diff；子任务不再修改这些计数 |
| `npm run budget:docs:write` | 预算文档与基线字节唯一入口：按 `dist/` 实测值把 README「验证」段的 Entry JS（原始 / gzip）、All JS chunks、CSS、Zhen Sha view JS chunk 名与 gzip 体积，以及 `docs/framework.md` 第 14 节的 Entry / All JS / Zhen Sha gzip 数字写入工作区，并写回 `docs/score-baseline.json` 的 `entryGzipBytes` / `totalJsGzipBytes` 精确字节；这是 `commit=never` 生成产物，PR 的 CI 工作区准备步骤 `Generate budget docs` 只生成不提交，合入 main 后由 `doc-counts-sync` 写回 main；只改生成数字，重复跑无 diff |
| `npm run verify:doc-counts` | 校验三份文档记录的单测计数与 Vitest 实测 `numTotalTests` 一致；基线 `docs/score-baseline.json` 的 `unitTests` 由 `npm run score` 复核 |
| `npm run sync:zhen-sha-size` | 重新生成 `docs/zhen-sha-production-size.json`：滚动快照统计 `src/games/zhen-sha/` 下所有非测试源文件（含仅被测试引用的 `boss-chart-adapter.ts`），漂移时 `npm run test:unit` 失败并提示重跑本命令；`docs/zhen-sha-kill-gate.md` 的历史评估表冻结于 `43c9ab1`（4 个文件 / 1,416 行），不随引擎 PR 回写，两者口径不同 |
| `npm run score` | 运行 score 时先执行 `npm run build`（`check:budget` 读取 `dist/`，因此干净检出上无需手动预构建），再汇总六条校验并与 `docs/score-baseline.json` 对比：默认打印「指标 / 当前值 / 基线值 / 差值」表格，并在末尾输出一行 `SCORE_JSON <json>`；任一指标退化时退出 1，指标变好只报差值、不自动更新基线；`npm run score -- --update` 用当前值重建基线（快照不完整时拒绝写入并退出 2） |
| `npm run test:e2e` | 先构建，再用 `vite preview` 跑全部 Playwright 项目（Chromium 桌面 / Pixel 7 + `mobile-webkit`） |
| `npm run test:e2e:webkit` | 先构建，再只跑 `mobile-webkit` 项目（iPhone SE (3rd gen)）：framework 手机端、扫雷 WebKit 冒烟、触屏手势 / 触屏难度表单、贪食蛇 / 俄罗斯方块 / 2048 / 打砖块的手机端用例，每日一局手机端（大厅「今日一局」入口 / `#/daily` 未打与已打两态 / `?daily=` 透传 / 连续天数 / 320×640 与 44px CTA / 零网络），战报手机端（5 款共享「保存战报」下载 1080×1440 PNG，其中 2048 显式覆盖空存储新纪录与预置更高 normal 档纪录时「无路可走」两种结算 / 镇煞唯一「保存战绩符」/ 5 条合法与 11 条非法深链 / 320×640 首屏与 44px CTA），战绩册手机端（记录页 seed / 深链 / 再玩一局 / 清空只删本键，以及固定胜利写入一条记录），成就墙手机端（预置进度摘要 / 18 枚徽章 / 记录页入口 / 导出导入往返），镇煞结算页（结算层命中内容 / 三动作首屏 / 触屏保存 1080×1440 PNG），`#/ghosts` 幽灵墙与大厅「本机幽灵」共享用例（预置账本最新在前 / 空态 / 回放 / 二次确认只删 `playground:v1:ghost.history` / 320×640 与 44px / 零网络），PWA 离线入口（在线预热 / 断网冷启动 / 缓存清单完整 / 不缓存 `/ws`），2048 READY 两跑字节守卫，以及 320×640 / 360×640 / 375×667 / 412×839 窄屏契约 |
| `npm run lint` | oxlint（覆盖 `src`、`tests`、`scripts`、`server` 与 `evidence`；error 与 warning 都会失败，warning 经 `--deny-warnings` 升级）+ `scripts/check-boundaries.mjs` 模块依赖方向检查（失败同样返回非 0） |
| `npm run check:pwa` | 构建后运行（`npm run build`）：校验 `dist/pwa-build.json` 的 precache 列表、`fileCount` 与 `cacheName` 同当前 `dist/` 扫描一致，并断言 `dist/sw.js` 没有未替换的 `__PWA_` 占位符；产物漂移或缺失时退出 1 |
| `npm run check:budget` | 检查体积门禁：入口不含引擎标记（Phaser.Game/Scene/AUTO、THREE.）且 ≤50 KB gzip，`dist/assets` 全部 JS chunk 合计 ≤180 KB gzip，`dist/assets/zhen-sha-view-*.js` 合计 ≤35 KB gzip。0 个匹配视为失败并提示先 `npm run build`，多个匹配按合计判定；所有 gzip 数字由 `node:zlib` 的 `gzipSync` 默认级别测得，Vite build 打印的 gzip 不是门禁输入 |
| `npm run check:budget-docs` | 构建后运行（`npm run build`）：把 README「验证」段的 Entry JS（原始 / gzip）、All JS chunks、CSS、Zhen Sha view JS chunk 名与 gzip 体积，以及 `docs/framework.md` 第 14 节的 Entry / All JS / Zhen Sha gzip 数字，逐项与 `dist/` 实测值比对；任一项不一致时非 0 退出并指出文档路径 |
| `npm run check:score-baseline` | 构建后运行（`npm run build`）：把 `dist/` 的入口与全部 JS chunk 精确 gzip 字节数（`entryGzipBytes` / `totalJsGzipBytes`）与 `docs/score-baseline.json` 比较，两个字段必须完全相等；`npm run score` 的 KB 四舍五入会隐藏几字节的基线漂移。任一字段不一致时退出 1，并打印字段 / 实测 / 基线 / 差值，提示用 `npm run score -- --update` 重建基线；`dist/` 缺失、基线缺失或损坏时退出 2 |
| `npm run screenshots` | 构建后生成 `docs/screenshots/` 中的界面截图；其中 `after-blank-desktop.png` / `after-blank-mobile.png` 已分别被 desktop / mobile 固定环境 sha256 清单收录，宿主命令会在写第一张空白图前被写前护栏拒绝并提示 `npm run screenshots:container -- screenshots`。Chromium 的 hub 图未被清单收录且先于空白图写盘，所以失败的宿主运行也会改写 `after-hub-desktop.png`；容器命令还会写出 `after-hub-desktop.png` / `after-hub-mobile.png`，提交前都用 `git checkout -- docs/screenshots/after-hub-*.png` 还原 |
| `npm run screenshots:webkit` | 构建后用 WebKit 生成大厅与空白画布的 375×667 手机截图；两张图已被固定环境 sha256 清单收录，宿主命令会在写出前被拒绝，重拍用 `npm run screenshots:container -- screenshots:webkit` |
| `npm run screenshots:snake` | 生成贪食蛇 Before / After 截图（开发服务器 + 固定首果；游玩图固定 seed / tick）；ready / gameover 桌面图与手机图为 #14 历史证据，脚本默认跳过并警告，确需重建时只能在固定容器内用 `npm run screenshots:container -- screenshots:snake --allow-historical-overwrite`，并同步 `capture-sha256-manifest.json` 条目（若收录）；对照口径见 `docs/screenshots/README.md` 的「历史 After 证据与当前构建不一致（Issue #137）」 |
| `npm run screenshots:snake:webkit` | 用开发服务器 + WebKit 生成贪食蛇手机 ready 截图（Issue #342 的落定口径：同一 READY 场景一次性预热页先于提交页；提交页等待 READY 标题计算色与零动画，经 `settleWebkitReadyPaint` 滚动往返、D-pad 取景与 `repaintWebkitReadyOverlay` 遮罩重绘后，以 `{ stable: true }` 连续两帧逐字节一致原子落盘，不稳定直接抛错）；该图已被固定环境 sha256 清单收录，宿主命令会在写出前被拒绝，重拍用 `npm run screenshots:container -- screenshots:snake:webkit` |
| `npm run screenshots:2048` | 构建后生成 2048 大厅与 ready / playing / gameover 截图；ready 桌面整页图与手机图为历史证据，脚本默认跳过并警告，确需重建时只能在固定容器内用 `npm run screenshots:container -- screenshots:2048 --allow-historical-overwrite`，并同步 `capture-sha256-manifest.json` 条目（若收录）；对照口径见 `docs/screenshots/README.md` 的「历史 After 证据与当前构建不一致（Issue #137）」 |
| `npm run screenshots:2048:before` | 用 `BASE_URL` 指定的 main 预览生成 2048 Before 截图 |
| `npm run screenshots:2048:webkit` | 构建后用 WebKit 生成 2048 ready / playing / gameover 手机截图；playing / gameover 已被固定环境 sha256 清单收录，ready 自 Issue #374 起有意移出逐字节清单。三条路径都先打开同一 READY 场景的一次性预热页；playing / gameover 从 fresh page 采样直到整幅 bytes 的 sha256 等于清单条目（最多 20 次，否则不写盘直接失败；有意改图传 `--allow-new-bytes`），并在截图前重绘共享页眉 / 同帧重建页眉与结算卡背板（Issue #341 t3）；ready 保留滚动往返 + overlay 重绘接缝与 `{ stable: true }` 连续两帧门禁，单页写入并用 playing 条目校验固定环境（Issue #374）。宿主命令会在首个写盘前被清单护栏拒绝，重拍用 `npm run screenshots:container -- screenshots:2048:webkit` |
| `npm run screenshots:breakout` | 构建后生成打砖块大厅与 ready / playing / levelclear / gameover 截图；ready / levelclear / gameover 桌面整页图与 ready / gameover 手机图为历史证据，脚本默认跳过并警告，确需重建时只能在固定容器内用 `npm run screenshots:container -- screenshots:breakout --allow-historical-overwrite`，并同步 `capture-sha256-manifest.json` 条目（若收录）；对照口径见 `docs/screenshots/README.md` 的「历史 After 证据与当前构建不一致（Issue #137）」 |
| `npm run screenshots:breakout:before` | 用 `BASE_URL` 指定的 main 预览生成打砖块 Before 截图 |
| `npm run screenshots:breakout:webkit` | 构建后用 WebKit 生成打砖块 ready / playing / levelclear / gameover 手机截图；四张均已收录固定环境 sha256 清单（ready 走首屏重绘接缝），宿主命令会在 ready 前被写前护栏拒绝，重拍用 `npm run screenshots:container -- screenshots:breakout:webkit` |
| `npm run screenshots:minesweeper` | 构建后生成扫雷大厅、桌面玩法与 Pixel 7 手机玩法截图；4 张桌面与 4 张手机玩法图为 #61 历史证据，脚本默认跳过并警告，确需重建时只能在固定容器内用 `npm run screenshots:container -- screenshots:minesweeper --allow-historical-overwrite`，并同步 `capture-sha256-manifest.json` 条目（若收录）；对照口径见 `docs/screenshots/README.md` 的「历史 After 证据与当前构建不一致（Issue #137）」 |
| `npm run screenshots:minesweeper:webkit` | 构建后用 WebKit 生成扫雷 ready / playing / lost / won 手机截图；ready 保留一次性预热页 + 滚动往返 + 整幅连续两帧接缝，并从 fresh page 采样直到整幅 bytes 的 sha256 等于清单条目（Issue #341 t4，最多 20 次，否则不写盘直接失败；有意改图传 `--allow-new-bytes`），playing / won 在首次揭示前重绘共享页眉，lost 在损失 overlay 背板重绘后同帧重建页眉与损失卡背板（Issue #341 t3）；playing / lost / won 同样走 fresh page 的清单字节重采样。四张均已按固定环境收录 `capture-sha256-manifest.json`，宿主重跑会在 ready 前被写前护栏拒绝，刷新必须用 `npm run screenshots:container -- screenshots:minesweeper:webkit` |
| `npm run screenshots:minesweeper:webkit-before` | 用 `BASE_URL` 指定的触屏改动前基线生成 WebKit 手机 Before 截图（需外部基线，不提交 Before 文件） |
| `npm run screenshots:minesweeper:touch-before` | 用 `BASE_URL` 指定的触屏改动前基线生成手机扫雷 Before 截图 |
| `npm run screenshots:minesweeper:narrow` | 构建后生成 360×740 扫雷窄屏 ready 截图 |
| `npm run screenshots:minesweeper:narrow-before` | 用 `BASE_URL` 指定的窄屏改动前基线生成 360×740 Before 截图 |
| `npm run screenshots:minesweeper:webkit-narrow` | 构建后用 WebKit 生成 320×640 / 360×640 / 375×667 / 412×839 窄屏矩阵截图 |
| `npm run screenshots:minesweeper:webkit-narrow-before` | 用 `BASE_URL` 指定的 `d6aeb3d` 基线生成同一 WebKit 窄屏矩阵 Before 截图 |
| `npm run screenshots:minesweeper:min` | 构建后生成 320×640 最低支持宽度 ready 截图 |
| `npm run screenshots:minesweeper:min-before` | 用 `BASE_URL` 指定的窄屏改动前基线生成 320×640 Before 截图 |
| `npm run screenshots:minesweeper:restart` | 构建后生成 320×640 扫雷 ready 截图，并保留重开入口在首屏内的状态 |
| `npm run screenshots:minesweeper:restart-before` | 用 `BASE_URL` 指定的短窄布局改动前基线生成 320×640 Before 截图 |
| `npm run screenshots:minesweeper:short` | 构建后生成 360×640 与 375×667 的短窄视口 ready 截图 |
| `npm run screenshots:minesweeper:short-before` | 用 `BASE_URL` 指定的短窄视口修复前基线生成 360×640 / 375×667 Before 截图 |
| `npm run screenshots:minesweeper:large` | 构建后生成 320×640 / 360×640 的 16×30 大棋盘提示截图 |
| `npm run screenshots:minesweeper:large-before` | 用 `BASE_URL` 指定的大棋盘提示改动前基线生成 320×640 / 360×640 Before 截图 |
| `npm run screenshots:minesweeper:scores` | 构建后生成扫雷最高用时榜的桌面与 320×640 手机 After 截图；两张图是 #45 子任务 1 的历史证据，当前 UI 已含「清空记录」，脚本默认拒绝覆盖；该脚本的 #45 拒绝逻辑保持独立，确需重生成时建议在固定容器内用 `npm run screenshots:container -- screenshots:minesweeper:scores --allow-historical-overwrite`，并同步更新文档、整页尺寸与 `capture-sha256-manifest.json` 条目（若收录） |
| `npm run screenshots:minesweeper:scores:webkit` | 构建后用 WebKit 生成 320×640 最高用时榜 After 截图；该图已被固定环境 sha256 清单收录，宿主命令会在写出前被拒绝，重拍用 `npm run screenshots:container -- screenshots:minesweeper:scores:webkit`；有意修改榜单 UI 时在同一固定容器命令后加 `--allow-new-bytes`，写盘后按漂移清单同步 `capture-sha256-manifest.json` 与文档 |
| `npm run screenshots:minesweeper:scores-before` | 用 `BASE_URL` 指定的改动前基线生成最高用时榜 Before 截图 |
| `npm run screenshots:minesweeper:scores-clear` | 构建后生成带「清空记录」入口的最高用时榜 After 截图 |
| `npm run screenshots:minesweeper:scores-clear-before` | 用 `BASE_URL` 指定的「清空记录」改动前基线生成 Before 截图 |

**容器 CI 与工作树依赖（#520）**：容器默认以 root 写产物，宿主用户删不掉 `dist/`、`test-results/`、`node_modules/.vite/`；每棵生成工作树各复制一份 `node_modules` 会让占用随任务数线性增长。`ci:container` 以调用者 uid/gid 运行，`deps:worktree` 用同一 lock 指纹共享依赖，`reclaim:root-owned` 在清理前归还 root 产物。边界：宿主侧 prepare 不在本仓库内，部署侧仍需调用这些脚本；命令不会自动执行。

扫雷截图脚本不再提供通用 `--before` 模式：显式传入会报错并以非零状态退出；`touch-before` / `narrow-before` / `min-before` / `restart-before` / `large-before` 等模式保留，分别指向各自的历史基线。

游戏与界面截图脚本新增了 `--webkit` 家族的命令（`capture-baseline.mjs` 仍只用于基线仓库状态）；Chromium 模式的命令、文件名与输出保持不变。WebKit 模式使用 `iPhone SE (3rd gen)` 设备模拟（375×667，DPR 2，深色，`reducedMotion: reduce`；成绩榜为 320×640），窄屏矩阵按 320×640 / 360×640 / 375×667 / 412×839 显式覆盖视口。脚本日志会为每张图打印 `engine / viewport / theme` 记录，来源表见 [docs/screenshots/README.md](docs/screenshots/README.md)。注意：`screenshots:webkit` / `screenshots:snake:webkit` / `screenshots:2048:webkit` / `screenshots:breakout:webkit` / `screenshots:minesweeper:webkit` / `screenshots:minesweeper:scores:webkit` 在宿主上会在清单收录的 `after-hub-webkit.png` / `after-snake-webkit.png` / `after-blank-webkit.png` / `after-2048-playing-webkit.png` / `after-2048-gameover-webkit.png` / `after-breakout-playing-webkit.png` / `after-breakout-ready-webkit.png` / `after-breakout-levelclear-webkit.png` / `after-breakout-gameover-webkit.png` / `after-minesweeper-ready-webkit.png` / `after-minesweeper-playing-webkit.png` / `after-minesweeper-lost-webkit.png` / `after-minesweeper-won-webkit.png` / `after-minesweeper-scores-webkit.png` 前被写前护栏拒绝；刷新这些已收录证据必须用 `npm run screenshots:container -- <target>`（见下一段）。`after-2048-ready-webkit.png` 自 Issue #374 起不在逐字节清单内，但 `screenshots:2048:webkit` 在写它之前仍用已收录的 playing 条目校验固定 `webkit` 环境，所以宿主命令也会在写 ready 前被拒绝。Chromium 的宿主 `npm run screenshots` 同样会在写出 `after-blank-desktop.png` 前被 desktop 清单拒绝（`after-blank-mobile.png` 归属 mobile 清单），重拍用 `npm run screenshots:container -- screenshots`；该命令写出的 hub 图提交前需还原。

清单收录的 WebKit 证据（`docs/screenshots/capture-sha256-manifest.json`）与 Chromium 空白画布证据（`docs/screenshots/capture-sha256-manifest-desktop.json` / `capture-sha256-manifest-mobile.json`）在写盘前还有环境护栏：`captureScreenshot` 会发现清单集合并按文件找到所属清单，再用产生该图的上下文目标比对清单里的 source / target / DPR / 平台 / 镜像 tag+digest / EGL 变量 / 字体包版本；宿主重跑或指纹不一致时在写出任何字节前非零退出，并给出期望 / 实际指纹与固定容器重拍命令，目标 PNG 保持不变。因此宿主 `npm run screenshots` 会在写 `after-blank-desktop.png` 前被 desktop 清单拒绝；确需刷新时只能用 `npm run screenshots:container -- <target>`。固定容器内指纹一致但新哈希与清单不同时，捕获会打印必须同步清单 `sha256` / `provenance` 与 `docs/screenshots/README.md` 的 checklist，并在所属清单更新前让 `npm run verify:screenshots:sha256` 继续失败。未收录的截图不受影响。详见 [docs/screenshots/README.md](docs/screenshots/README.md) 的「已提交证据 sha256 清单与校验」。

首次运行端到端测试前需要安装 Chromium 与 WebKit 两个引擎：

```bash
npx playwright install chromium webkit
```

`mobile-webkit` 项目使用 WebKit，因此本机不能只装 Chromium。CI 的 `verify` job 不再执行这条安装：它直接运行在固定 tag + digest 的官方 Playwright 镜像里，Chromium、WebKit 与系统依赖已随镜像预装；本机首次运行仍按上面的命令安装。CI 镜像 pin、升级清单与回退路径见 [docs/screenshots/README.md](docs/screenshots/README.md) 的「固定捕获环境」与 [docs/ci-flaky-policy.md](docs/ci-flaky-policy.md) 第 5 节。

## 目录结构

```text
index.html                 页面壳入口
src/
  main.ts                  创建应用并挂载路由
  app/
    app.ts                 站点页头 / 页脚、Hash 路由、加载 / 错误态、音效开关
    hub.ts                 大厅视图（游戏卡片与 #/about 入口）
    router.ts              #/ 与 #/games/:id 的解析
  core/
    game.ts                GameModule / GameHandle / GameServices 契约
    storage.ts             带命名空间与容错的 localStorage
    audio.ts               WebAudio 合成音效（无音频资源）
    input.ts               方向键映射、方向状态、归一化与边界钳制
    dom.ts                 DOM 查询、文本更新与 HTML 转义
  engine/
    canvas2d.ts            引擎无关的 Canvas 2D 运行时（按需加载，全部 2D 游戏已使用）
  games/
    registry.ts            游戏注册表（只含元数据与懒加载入口）
    snake/
      engine.ts            纯规则引擎（移动 / 转向 / 食物 / 碰撞 / 计分 / 状态机）
      engine.test.ts       Vitest 单元测试
      scene.ts             Canvas 2D 绘制与输入
      snake-view.ts        HUD、覆盖层、按钮、D-pad、滑动与最高分
      index.ts             GameModule 元数据与懒加载入口
      snake.css            游戏页样式（随游戏 chunk 加载）
    tetris/
      engine.ts            纯规则引擎（方块 / 旋转 / 碰撞 / 消行 / 计分 / 状态机）
      engine.test.ts       Vitest 单元测试
      scene.ts             Canvas 2D 绘制与键盘输入
      tetris-view.ts       HUD、覆盖层、触屏按钮与测试接缝
      palette.ts           七种方块的配色
      index.ts             GameModule 元数据与懒加载入口
      tetris.css           游戏页样式（随游戏 chunk 加载）
    2048/
      engine.ts            纯规则引擎（滑动 / 合并 / 计分 / 生成 / 状态机）
      engine.test.ts       Vitest 单元测试
      scene.ts             Canvas 2D 绘制 4×4 棋盘与方块
      view.ts              HUD、开始 / 结束 / 重开遮罩、键盘、滑动与测试接缝
      index.ts             GameModule 元数据与懒加载入口
      2048.css             游戏页样式（随游戏 chunk 加载）
    breakout/
      engine.ts            纯规则引擎（挡板 / 碰撞 / 计分 / 扣命 / 关卡 / 状态机）
      engine.test.ts       Vitest 单元测试
      geometry.ts          逻辑球场到响应式画布的投影与指针映射
      geometry.test.ts     球场投影 / 指针映射单元测试
      palette.ts           分层砖块与球场配色
      scene.ts             Canvas 2D 绘制球场、砖块、挡板与球
      view.ts              HUD、开始 / 漏球 / 过关 / 结束遮罩、键盘、触屏与测试接缝
      index.ts             GameModule 元数据与懒加载入口
      breakout.css         游戏页样式（随游戏 chunk 加载）
    minesweeper/
      engine.ts            纯规则引擎（布雷 / 翻开 / 插旗 / 计时 / 状态机）
      engine.test.ts       Vitest 单元测试
      difficulty.ts        难度预设、配置匹配与自定义难度解析
      difficulty.test.ts   难度预设 / 自定义解析单元测试
      scores.ts            本地最高用时存储（版本化、按预设 / 自定义棋盘分桶、损坏数据容错）
      scores.test.ts       最高用时存取 / 分桶 / 容错单元测试
      view.ts              DOM 网格、难度选择、最高用时榜、HUD、结束遮罩、左右键 / 触屏与测试接缝
      index.ts             GameModule 元数据与懒加载入口
      minesweeper.css      游戏页样式（随游戏 chunk 加载）
    blank/                 空白游戏示例（元数据、Canvas 2D 场景、DOM 外壳）
  styles/app.css           全站样式与响应式布局
public/
  games/blank/orb.svg      示例资源，演示预加载与加载失败回退
tests/e2e/                 Playwright 桌面 / 手机端用例（含 2048、打砖块、扫雷）
docs/
  framework.md             框架使用说明
  snake-design.md          贪食蛇规则、状态机、结构与测试计划
  tech-stack-decision.md   t1 选型决策（候选对比、版本基线、2D/3D 扩展）
  screenshots/             截图与来源说明
```

依赖方向是单向的：

```text
app   → core
app   → games/registry → games/<game>/index（仅元数据）
games/<game>/* → core
games/<game>/scene → 对应引擎（动态 import）
```

`core/` 不导入任何游戏或引擎；引擎只出现在游戏的懒加载 chunk 中。

## 新增一个游戏

本仓库从 Issue #11 起步：一套可以继续扩展的网页游戏工程骨架，以及第一款完整游戏「贪食蛇」。Issue #19、#24、#27、#33 先后接入了「俄罗斯方块」「2048」「打砖块」与「扫雷」，Issue #250 接入了第六款完整游戏「镇煞」。空白画布保留为框架示例。

1. 新建 `src/games/<id>/index.ts`，导出 `GameModule`：编写 `meta`，在 `mount()` 内动态 `import()` 自己的视图。
2. 新建场景 / 逻辑 / DOM 外壳。2D 游戏复用 `src/engine/canvas2d.ts` 的 `createCanvas2D()`；完整玩法参考 `src/games/snake/`（规则与渲染分离、最高分、触屏与测试）、`src/games/tetris/`（旋转 / 消行 / 等级、触屏按钮与调试接缝）、`src/games/2048/`（数字合并、键盘 + 滑动与固定初始棋盘）、`src/games/breakout/`（固定步长模拟、触屏拖动挡板与固定初始状态）、`src/games/minesweeper/`（纯 DOM 网格、左右键与固定雷盘）和 `src/games/zhen-sha/`（镇煞：纯 DOM 轻点 / 长按 / 松手手势、结算战绩符与测试；hash 路由后加 `?debug=1`（例如 `#/games/zhen-sha?debug=1`）安装调试接缝，用 `seed` 固定种子（缺省或非法值回退 `1`），用 `inputs=block@180,charge@541,strike@542` 指定绝对 tick 动作计划（非法条目逐条忽略），用 `step(n)` 手动固定步进，并通过 `window.__playground` 暴露 `getState` / `input` / `step` / `restart` / `destroy`）；其中扫雷与镇煞是 2 款纯 DOM 参考，其余四款使用 Canvas 2D 运行时；最小示例参考 `src/games/blank/`。
3. 在 `src/games/registry.ts` 的 `games` 数组里注册；大厅会自动出现一张卡片。
4. 需要新资源时放到 `public/games/<id>/`，在场景里用运行时 `loadImage()` 按需加载。

更完整的步骤、契约示例和 3D（Three.js）接入清单见 [docs/framework.md](docs/framework.md)。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 语言 | TypeScript 7（strict） |
| 构建 / 开发服务器 | Vite 8 |
| 页面壳 | 原生 DOM + CSS，无 UI 框架 |
| 2D 渲染 | 自研 Canvas 2D 运行时（按游戏懒加载） |
| DOM 游戏 | 原生 DOM + CSS（扫雷与镇煞，不加载引擎） |
| 3D 引擎 | Three.js（首个 3D 游戏时接入） |
| 单元测试 | Vitest |
| 端到端测试 | Playwright（Chromium + WebKit；桌面、Pixel 7、iPhone SE (3rd gen)） |

2D 游戏把规则与渲染分离：纯逻辑放 `engine.ts` / `logic/` 并先写单测，`scene.ts` 只负责通过 Canvas 2D 运行时绘制与输入；DOM 游戏则由 `view.ts` 直接渲染并复用同一份纯逻辑。3D 游戏在 `mount()` 内创建 `WebGLRenderer` 和相机，沿用相同的路由、存储、音效和销毁契约。

## 验证

当前提交已在本地通过：

```bash
npm run typecheck    # 通过
npm run lint         # 通过（oxlint 覆盖 src、tests、scripts、server 与 evidence；error 与 warning 都会失败，warning 经 --deny-warnings 升级；另跑 scripts/check-boundaries.mjs，失败返回非 0）
npm run test:unit    # 10702 个用例（含 skipped，覆盖六个游戏规则 / 视图 / 调试、截图与证据契约、CI 工作流、lint 与文档契约等）
npm run build        # 通过
npm run check:budget # 通过，实际输出：
# Entry JS: 93.92 KB (28.78 KB gzip)
# All JS chunks: 174.40 KB gzip (2D game budget 180 KB)
# CSS: 36.40 KB gzip
# Zhen Sha view JS: zhen-sha-view-DXi3xULM.js 16.13 KB gzip (per-game budget 35 KB)
# Budget check OK: shell is engine-free and within the 2D download budget.
npm run check:budget-docs # 通过（README「验证」段与 docs/framework.md 第 14 节均与 dist 实测一致）
npm run check:score-baseline # 通过（docs/score-baseline.json 的 entryGzipBytes / totalJsGzipBytes 与 dist 实测逐字节相等）
npm run score        # 通过（全部指标未退化；打印「指标 / 当前值 / 基线值 / 差值」表与末行 SCORE_JSON；退化退出 1，变好只报差值）
npm run test:e2e     # 773 passed（桌面 335 + 手机 223 + WebKit 215）
```

CI 的 `verify` job 会在 `Bundle budget` 之后、`End-to-end tests` 之前先运行 `Generate budget docs`（`npm run budget:docs:write`），把按 `dist/` 实测的预算数字与基线精确字节写入工作区（只生成不提交），再运行 `npm run check:budget-docs` 与 `npm run check:score-baseline`，最后运行 `npm run score`（见上文「CI 检查顺序」）。`Score baseline bytes` 只读 `dist/` 与 `docs/score-baseline.json`，要求 `entryGzipBytes` / `totalJsGzipBytes` 两个精确字节字段与实测完全相等，不传 `--update`、不设 `continue-on-error`。`Score baseline` 只与 `docs/score-baseline.json` 对比：不会运行 `npm run score -- --update`，因此 `verify` job 不会提交或更新基线（`Generate doc test counts` 只改写工作区的 `unitTests`，`Generate budget docs` 只改写工作区的预算数字与基线精确字节，两者都不提交）；基线退化或损坏时 job 直接失败。单测计数由 `npm run docs:counts:write` 生成，README「验证」段与 `docs/framework.md` 第 14 节的预算数字及 `docs/score-baseline.json` 的精确字节由 `npm run budget:docs:write` 按 `dist/` 生成；这两类 `commit=never` 生成产物在 PR 只生成不提交，合入 main 后 `doc-counts-sync` 只提交 `README.md`、`docs/framework.md`、`docs/snake-design.md`、`docs/score-baseline.json` 四个生成产物文件（含单测计数、预算数字与基线字节），把它们写回 main。score 内部的 `verify:doc-counts` 默认会再跑一次单测（见 [docs/framework.md](docs/framework.md) 第 13 节），这是它现有的采集语义。

截图证据的夜间复现由 [.github/workflows/capture-repro.yml](.github/workflows/capture-repro.yml) 按清单集合（`docs/screenshots/capture-sha256-manifest*.json`）的 `command` 连续两跑并逐份校验环境指纹；当前 3 份清单 / 16 个 capture 派生 7 个 target / 14 次捕获，Chromium 桌面 + 手机空白图共用同一条 `screenshots` 命令但分别匹配 desktop / mobile 清单。独立的并发负载闸门由 [.github/workflows/capture-repro-load.yml](.github/workflows/capture-repro-load.yml) 对三个受影响的 WebKit target 重复至少 4 跑并注入宿主 CPU 负载。失败信息与重拍步骤见 [docs/screenshots/README.md](docs/screenshots/README.md) 的「夜间固定容器两跑复现与排障」与「并发负载截图复现」；两个 workflow 都不提交、不改清单。

CI 的 passed / flaky / failed 口径、PR 稳定性门禁范围、每日 `flake-watch` 巡检、固定镜像与回退边界见 [docs/ci-flaky-policy.md](docs/ci-flaky-policy.md) 第 2–5 节；截图捕获与 CI 共用的镜像 pin、升级清单见 [docs/screenshots/README.md](docs/screenshots/README.md) 的「固定捕获环境」。

端到端覆盖：大厅与游戏卡片、大厅只保留一行通往 `#/about` 的「这个街机厅是怎么造的」入口（框架区、三步跑起来与占位卡已移出大厅）、进入 / 返回 / 重进、最近游玩时间（进入 → 返回大厅 → 刷新后保留）、未知游戏与未知路径、音效偏好持久化、方向键与 WASD、修饰键快捷键不劫持、鼠标点击与拖动、重置后键盘仍可用、仅容器变化时的缩放、快速切换时丢弃晚到 mount、页面隐藏时离开仍能完整销毁、监听器清理、手机触屏与横向溢出检查；贪食蛇的开始 / 暂停 / 重开、吃果实与增长、撞墙死亡、各档最高分展示与切档即时切换、新纪录只写当前档键且不碰其它档与旧键、普通档旧键回退取大、刷新后最高分仍在、P / Esc / R、滑动转向、页面隐藏自动暂停、手机 D-pad 与手机端重开；俄罗斯方块的从大厅进入 / 返回、键盘移动与旋转、硬降消行计分、暂停 / 继续、各档最高分展示与切档、新纪录只写当前档键且不碰其它档与旧键、刷新后最高分仍在、堆顶结束与重开、R 重开，以及手机端触屏按钮操作与手机端结束 / 重开；2048 的从大厅进入 / 返回、方向键与 WASD 合并计分、各档最高分展示与切档即时切换、当前档新纪录只写当前档键且不碰其它档与旧键、普通档旧键回退取大、空存储下固定棋盘新纪录结算（「新纪录！」/「这局刷新了你的最高分。」/「最高 4 分」）、预置更高当前档纪录时无路可走结算、重开 / R 重开、READY 时 R 直接开始、URL `seed` 进入引擎后的确定性落子（同 seed 重挂载一致、不同 seed 不同）、canvas 像素确认棋盘与方块确实被绘制，以及就绪定时器与 destroy 后键盘 / 可见性 / 指针监听的清理；手机端滑动合并、新纪录与无路可走两种结算与横向溢出检查；战报场景的 2048 同样显式覆盖空存储 4 分新纪录（「新纪录！」/「这局刷新了你的最高分。」/「最高 4 分」）与预置更高当前档纪录时「无路可走」（「最高 64 分」）两种结算；打砖块的从大厅进入 / 返回、键盘与 A/D 移动挡板、非终砖击中立即计分、各档最高分展示与切档、当前档新纪录只写当前档键且不碰其它档、刷新后最高分仍在、固定砖块过关后加速、Space 开始 / 过关继续、R 与侧栏重开、窗口失焦暂停并在恢复焦点后继续、连续三次漏球扣命至 game over 后重开、canvas 像素确认分层砖块 / 挡板 / 球被绘制、destroy 后键盘 / 指针（含 cancel / lostpointercapture）/ 可见性监听与就绪定时器、调试接缝清理，以及手机端触屏拖动挡板与横向溢出检查；扫雷的从大厅进入 / 返回、固定雷盘首开、左键翻开、右键插旗与取消旗（剩余雷数同步变化）、格子可见文本（数字 / ⚑ / ✹ 与重开清空）、踩雷结束并展示全部雷、翻开全部安全格获胜、结束后焦点进入遮罩、重开后焦点回到重开按钮、Enter 翻开聚焦格、畸形调试雷盘回退到固定随机盘、重开后的 data-revealed 清理、遮罩与侧栏重开、用时显示、胜利后最高用时立即出现并在刷新后保留、失败局不写入、空榜时「清空记录」按钮禁用、点击清空后榜单立即回到空态且刷新仍为空（同一存储中的其它游戏 / 设置键保留），以及 destroy 与路由离开后的棋盘监听器、计时器、mountSignal 与调试接缝清理；手机端扫雷的轻点翻开、长按插旗 / 取消（真实 WebKit 触摸形状下 pointerdown / pointerup 用 touch pointerId 2、release click 用 pointerId 1 的 mouse 事件，长按未插旗格只插旗，长按已插旗格只解除一次旗标且不翻开、不改变状态）、移动 / 滚动 / 取消长按、取消后下一次轻点仍可翻开、按住超过 1.2 秒后松手不误翻、按住时重开 / destroy 取消待触发的长按、第二个指针不清除首个指针的 click 抑制、重开后焦点落在首屏可见的重开按钮、触屏踩雷 / 胜利与手机布局无横向溢出、最长自定义最高用时标签不产生横向溢出；手机端扫雷另在 320×640 / 340×700 / 349×700 / 360×640 / 360×740 / 375×667 / 400×700 / 412×839 视口逐一断言 81 格最小尺寸、无横向溢出、HUD / 返回大厅 / touch-hint 在首屏内，并对重开入口断言完整位于首屏（x + width ≤ 视口宽、y + height ≤ 视口高）；边界用例另断言 340×667 / 400×667 收紧，340×668 / 320×640 保持基础短窄间距，401×667 回落到桌面间距。

扫雷难度选择的桌面用例覆盖三档预设的 81 → 256 → 480 格、10 → 40 → 99 雷、棋盘摘要 / HUD / 计时归零与旧棋局清空；合法自定义 12×12/20 重建 144 格，配置等于预设时同步 `aria-pressed`、否则不选中任何预设；非法雷数、首点安全区容量不足、尺寸越界、空值和小数只显示中文 `role=alert` 错误，棋盘、状态、插旗与计时器保持不变；重启会清掉过期错误并把表单恢复为当前配置；Enter 从数字输入提交合法 / 非法配置走同一条校验路径；重复切换用 interval / listener 探针断言无计时器或监听器泄漏；结束遮罩持有焦点时用 `requestSubmit()` 触发重建，分别断言焦点落到当前预设与自定义提交按钮。手机用例在 412×839 与 320×640 视口用触控 tap 输入并提交预设和自定义表单，断言三档预设与提交按钮的 44px 触控目标、无横向溢出，并在 320×640 下切到 16×30 高级棋盘验证最窄格与右下角格子仍可点按。大棋盘提示另在 320×640 / 360×640 下覆盖 16×30 高级棋盘与 10×12 自定义棋盘：提示可见且包含 ≥36px / 横屏 / 更小棋盘文案、格数正确、无横向溢出、右下角格子 tap 后进入「进行中」，切回 9×9 后提示隐藏；桌面 1440×1000 断言 16×16 / 16×30 宽屏下提示隐藏。

### CI 检查顺序

`verify` job 直接运行在固定 tag + digest 的官方 Playwright 镜像里（内置 Chromium、WebKit 与系统依赖，不再在运行时安装浏览器），按以下顺序执行，`timeout-minutes` 为 45；`Unit tests` 失败不会短路其后的独立门禁：后续门禁仍继续执行并各自汇报结果，整个 workflow 仍因 `Unit tests` 失败而失败。工作流在 push 到 `main` 与 `pull_request` 时触发；`pull_request` 显式监听 `opened`、`synchronize`、`reopened`、`edited`，其中 `edited` 让只更新 PR 描述（不推送提交）也能重新执行 `verify`。PR 证据门禁 `pr-evidence-links` 是独立的 `pull_request` 专用 job，不在 `verify` 的编号列表内，也不与 `verify` 互相设置 `needs` 依赖：它失败不会短路 `verify` 的 typecheck、lint、单测、构建与后续门禁，但整个 workflow 仍会因该 job 失败而失败（不设 `continue-on-error`）：

1. `Run pre-commit checks`
2. `Typecheck`
3. `Lint and module boundaries`
4. `Unit tests`
5. `Verify doc test counts`
6. `Screenshot doc dimensions`
7. `Screenshot evidence sha256 manifest`
8. `Production build`
9. `Pages build check`
10. `PWA artifacts`
11. `Bundle budget`
12. `Budget docs`
13. `Score baseline bytes`
14. `Score baseline`
15. `End-to-end tests`
16. `Check target e2e flakes`
17. `WebKit narrow screenshot smoke test`

检查开始前先 checkout、固化容器内 `safe.directory`、`npm ci` 并安装 `pre-commit==4.7.0`。`pr-evidence-links` 独立 job 仅在 `pull_request` 事件运行，先 checkout 与 setup-node（Node 24），再执行 `PR evidence links` 步骤（`npm run check:pr-evidence-links -- --check-urls`）；该步骤通过 `GITHUB_TOKEN`（workflow 顶层权限 `pull-requests: read`）读取 PR 正文与改动文件，重跑时会通过 GitHub API 读取最新 PR 正文而不是只依赖可能过期的事件负载，对 UI/证据类 PR 校验 Before/After 证据链接并要求每个证据 URL 返回 HTTP 200，缺少证据或引用 `agent/...` 等可变分支时失败并输出具体缺失分组或 URL，符合 AGENTS.md §5 的固定 commit SHA 或 `main` 链接通过；非 UI/证据类 PR 跳过。该 job 不设置 `continue-on-error`，也不与 `verify` 设置 `needs`，因此证据门禁失败不会短路 `verify` 的后续门禁：`verify` 仍会跑完 typecheck、lint、单测、构建与后续门禁，而整个 workflow 仍因该 job 失败而失败。`Unit tests` 之后先运行 `Generate doc test counts`：PR 只生成不提交，只把实测计数写进工作区，供 `Verify doc test counts` 与 `Score baseline` 使用；合入 main 后 `doc-counts-sync` 重跑生成与校验，连同预算数字与基线精确字节一起只提交 `README.md`、`docs/framework.md`、`docs/snake-design.md`、`docs/score-baseline.json` 四个生成产物文件。`Production build` 之后先运行 `Pages build check`（`node scripts/check-pages-build.mjs --dist dist`）：它直接校验这次默认 base `/` 的 PR 构建产物（index 资源、precache、manifest、`sw.js` 占位符与绝对社交预览契约），因此合并前就能暴露部署期才会出现的失败；`deploy-pages.yml` 仍以 `PAGES_BASE_PATH=/playground/` 构建、并在上传前运行同一条 CLI，作为合并后的真实发布验证。随后校验 PWA 产物：`PWA artifacts` 运行 `npm run check:pwa`，要求 `dist/sw.js` 与 `dist/pwa-build.json` 同当前 `dist/` 扫描一致、`sw.js` 没有未替换的 `__PWA_` 占位符，再进入预算与基线检查。`Bundle budget` 之后、`Budget docs` 之前运行 `Generate budget docs`（`npm run budget:docs:write`）：它按 `dist/` 把 README「验证」段与 `docs/framework.md` 第 14 节的预算数字和 `docs/score-baseline.json` 的 `entryGzipBytes` / `totalJsGzipBytes` 精确字节写入工作区，是 `commit=never` 生成产物的 CI 工作区准备步骤，PR 只生成不提交；合入 main 后由 `doc-counts-sync` 写回 main。`Score baseline bytes` 只读 `dist/` 与 `docs/score-baseline.json`，要求两个精确字节字段与实测完全相等，不传 `--update`、不设 `continue-on-error`；`Score baseline` 只对比 `docs/score-baseline.json`，不传 `--update`；`verify` job 不会提交或更新基线（`Generate doc test counts` 只改写工作区的 `unitTests`，`Generate budget docs` 只改写工作区的预算数字与基线精确字节，两者都不提交），基线退化（含基线损坏）会让 job 直接失败。`flake-watch` 是独立的每日巡检（30 分钟预算），不在 PR 关键路径上。

### PR 证据门禁与非视觉改动声明

`pr-evidence-links` 允许在 PR 描述里为清单内的 view/scene 源文件声明纯非视觉的回调 / 信号改动：用单独一行写 `Non-visual change: <path> — <reason>`，与 `scripts/lib/pr-evidence-links.mjs` 的 `NON_VISUAL_DECLARATION_SYNTAX` 一致（可写成 Markdown 列表项，围栏代码块内的示例不算声明）。只有 `scripts/lib/pr-evidence-links.mjs` 的 `NON_VISUAL_SRC_TEST_PAIRS` 清单内列出的 view/scene 源文件可声明（例如 `src/games/2048/scene.ts` 配对同目录 `src/games/2048/scene.test.ts`、`src/games/zhen-sha/zhen-sha-view.ts` 配对同目录 `src/games/zhen-sha/zhen-sha-view.test.ts`）；源文件必须出现在本次 `changedFiles`，且同一个 PR 必须同时改动其同目录配对单测；理由不能为空；每个源文件只能声明一次。绘制 / 布局 / 配色 / 文案 / 视觉反馈改动即使在清单内也仍需 Before/After 证据，有效的非视觉声明只豁免被声明的源文件，同一 PR 的其他 UI/证据路径仍按 AGENTS.md §5 要求校验固定 commit SHA 或 `main` 的 Before/After 证据链接。格式错误（`malformed`）、未在清单内（`source-not-paired`）、空理由（`empty-reason`）、重复声明（`duplicate`）、声明未改动文件（`source-not-changed`）或缺配对单测（`missing-paired-test`）都属于无效声明，`npm run check:pr-evidence-links` 会退出 1 并逐条打印行号、代码与原因。`tests/unit/pr-evidence-links-docs.test.ts` 守卫 AGENTS.md §5 与本节的声明契约。

### 浏览器覆盖范围

扫雷窄屏首屏契约与 framework、扫雷触屏手势 / 触屏难度表单、贪食蛇、俄罗斯方块、2048、打砖块、每日一局、战报与挑战闭环的手机端用例、`#/about` 闭环，以及 PWA 离线入口现在由 Chromium 与 WebKit 两套 Playwright 模拟共同验证；这些用例复用同一份共享用例模块，触摸滑动 / 拖动也不再依赖 Chromium 专用的 CDP 注入：

四款经典游戏（贪食蛇 / 俄罗斯方块 / 2048 / 打砖块）的仅键盘闭环由共享 `tests/e2e/classic-keyboard-cases.ts` 的 `defineClassicKeyboardCases(gameId)` 提供：桌面 `tests/e2e/snake.spec.ts`、`tests/e2e/tetris.spec.ts`、`tests/e2e/2048.spec.ts`、`tests/e2e/breakout.spec.ts`，Pixel 7 `tests/e2e/snake.mobile.spec.ts`、`tests/e2e/tetris.mobile.spec.ts`、`tests/e2e/2048.mobile.spec.ts`、`tests/e2e/breakout.mobile.spec.ts` 与 mobile-webkit `tests/e2e/snake.mobile.webkit.spec.ts`、`tests/e2e/tetris.mobile.webkit.spec.ts`、`tests/e2e/2048.mobile.webkit.spec.ts`、`tests/e2e/breakout.mobile.webkit.spec.ts` 三端各只接线调用同一模块（共 12 条）。每条从 `?debug=1` 确定性开局，断言路由挂载后保留游戏 READY 主按钮焦点、键盘开始 / 一次有效操作 / KeyP 暂停与继续、结束与结算 announcer 播报、结算动作可由 Tab 聚焦并用 Enter 激活、焦点不落在隐藏元素、全程零 fetch / XHR / WebSocket 且无 console error；共享模块不新增 skip。

扫雷与镇煞的仅键盘闭环同样由共享模块在三端接线：桌面 `tests/e2e/minesweeper.spec.ts` / `tests/e2e/zhen-sha.spec.ts`、Pixel 7 `minesweeper.mobile.spec.ts` / `zhen-sha.mobile.spec.ts` 与 mobile-webkit `tests/e2e/minesweeper.mobile.webkit.spec.ts` / `tests/e2e/zhen-sha.mobile.webkit.spec.ts` 只接线 `tests/e2e/minesweeper-keyboard-cases.ts` 的 `defineMinesweeperKeyboardCases()` 与 `tests/e2e/zhen-sha-keyboard-cases.ts` 的 `defineZhenShaKeyboardCases()`。扫雷覆盖仅键盘起步、方向键移动与边界钳制、KeyF 插旗 / 取消、Enter / Space 翻开且只触发一次、固定 seed 通关、320×640 无横向滚动与零网络；镇煞覆盖仅键盘格挡 / 蓄势 / 棍击打到结算、短按只格挡、聚焦交互控件保留原生激活、repeat 不重复触发、固定步长 `?debug=1` 键盘通关、375×667 三动作首屏与既有结算动作回归、零 fetch / XHR / WebSocket 且无 console error。六款完整游戏的仅键盘闭环在三端均不新增 skip。

六款完整游戏的共享手柄闭环由 `tests/e2e/gamepad-cases.ts` 的 `defineGamepadDesktopCases()` 与 `defineGamepadMobileCases()` 提供：桌面 `tests/e2e/gamepad.spec.ts` 经标准映射假手柄（17 按键 / 4 轴）覆盖六款游戏从 READY 起步与完整一局、贪食蛇 / 俄罗斯方块单人及双人（双柄与单柄加键盘）、暂停 / 继续 / 重开、提示连接 / 断开与键盘等价状态 / 存储逐字节一致，全程零 fetch / XHR / WebSocket 且无 console error；Pixel 7 `tests/e2e/gamepad.mobile.spec.ts` 与 mobile-webkit `tests/e2e/gamepad.mobile.webkit.spec.ts` 只接线同一手机模块，确认无手柄时不显示手柄提示、既有触屏 / 键盘入口与 320×640 无横向溢出不回归，三端均不新增 skip。

贪食蛇双人同屏的三端 e2e 由共享 `tests/e2e/snake-duel-cases.ts` 提供：桌面 `tests/e2e/snake.spec.ts` 接线 `defineSnakeDuelDesktopCases()`，从普通入口 `snake-duel-start` 进入双人局，方向键与 WASD 分别驱动玩家 1 与玩家 2，覆盖玩家 1 胜、玩家 2 胜、平局三种结算文案、「再来一局」重开与返回大厅，全程零 fetch / XHR / WebSocket 且无 console error，并证明预置的 `snake.run`、12 个分档最高分键、难度偏好、`report.history`、`achievement.progress`、`daily.history`、`ghost.history` 逐字节不变、双人局不出现续玩提示、返回大厅后单人续玩入口仍在；`tests/e2e/snake.mobile.spec.ts` 与 `tests/e2e/snake.mobile.webkit.spec.ts` 接线同模块 `defineSnakeDuelMobileCases()`，断言 `snake-duel-start` 不可见、320×640 无横向滚动且单人 D-pad 不回归。

2048 的 reload / 同路由重开覆盖：`tests/e2e/2048-helpers.ts` 的 `open2048` 在页面已位于 2048 路由时先给旧调试 API 打 `__open2048Stale` 标记，再用 `history.replaceState` 只替换 hash 后调用 `page.reload()` 强制加载新文档，并轮询确认 `window.__playground` 属于新挂载实例；手机共享用例 `tests/e2e/2048-mobile-cases.ts` 在 reload 后同路由重开前标记旧文档 / 旧实例，随后断言旧文档 / 旧实例不残留且新实例的 board / seed / score / status 就绪；桌面 `tests/e2e/2048.spec.ts` 的两条 reload 后同路由重开用例保留新实例的 board / seed / score / status / best / 难度档断言；回归用例 `tests/e2e/2048-open-instance.spec.ts` 覆盖旧文档 / 旧实例不残留、`MERGE_BOARD` 与首次 `ArrowLeft` 得 8 分。`tests/unit/browser-coverage-docs.test.ts` 中的 2048 同路由重开守卫锁定上述旧文档 / 旧实例标记、`history.replaceState` 后的 `page.reload()` 新文档加载与就绪断言，删减或弱化任一标记或断言都会失败。

**PWA 离线语义**（#873）：

1. **首次在线访问才建立缓存**：首次必须在线访问，并等到 Service Worker 安装完成、控制页面后，缓存才可用于断网冷启动；首次就断网冷启动不可用，必须先在线打开一次。
2. **离线可玩范围**：六款游戏（贪食蛇 / 俄罗斯方块 / 2048 / 打砖块 / 扫雷 / 镇煞）与 `#/daily` 在断网后冷启动可玩，路由所需 chunk 随安装预缓存，不要求先逐条路由在线访问。
3. **联机扫雷只降级**：`#/online/minesweeper` 断网只显示降级提示，不自动恢复重连；恢复不在本单范围。
4. **更新语义**：新版本安装完成并进入等待状态后，页面显示「新版本已就绪」提示；用户点「刷新升级」才向等待中的 worker 发送 `PWA_SKIP_WAITING` 消息并让它调用 `skipWaiting`，且只重载当前标签页；「稍后」只在当前页面会话隐藏提示，其他标签页不自动重载；`cacheName` 变化仍是版本信号；刷新升级后六款游戏续玩可恢复，离线冷启动不退化，且不新增存储键或页面请求。
5. **不缓存范围**：`/ws`、非 GET 请求与跨域请求都不缓存。

三套入口 `tests/e2e/pwa-offline.spec.ts`（桌面 Chromium）、`tests/e2e/pwa-offline.mobile.spec.ts`（Pixel 7）与 `tests/e2e/pwa-offline.mobile.webkit.spec.ts`（WebKit）只接线，全部断言共用 `tests/e2e/pwa-offline-cases.ts`；Playwright WebKit 通过不等于真实 iOS Safari 的离线验收，WebKit 入口若必须 `test.skip`，要在测试文件写明 skip 原因并注明真实 iOS 需人工验收。

真实 Service Worker 更新提示由桌面 `tests/e2e/pwa-update.spec.ts`、Chromium 手机 `tests/e2e/pwa-update.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/pwa-update.mobile.webkit.spec.ts` 三个入口只接线，全部断言共用 `tests/e2e/pwa-update-cases.ts` 的 `definePwaUpdateCases()`：测试静态服务夹具 `tests/e2e/pwa-update-server.ts` 先提供真实生产构建产物作为 v1，再用真实 Service Worker 模板与 `scripts/generate-pwa.mjs` 生成带新缓存名的 v2，断言提示仅在真实等待更新时出现、文案与两个按钮可访问且命中区域 ≥44×44、1440×1000 与 320×640 无横向滚动且不遮挡「设置」/ announcer / 主要游戏控件、出现不抢焦点且 Tab 可达并离开两按钮、「稍后」不换班不刷新且刷新后等待更新仍在则再次提示、「刷新升级」立即禁用且只重载一次并切到 v2 缓存，另覆盖真实升级后六款游戏普通与每日续玩入口恢复精确状态、挑战与幽灵不读写任何 `.run` 键、双标签页仅点击标签重载一次而另一标签退出等待态且不改写 `playground:v1:` 键并在手动刷新后切到新版本、无等待更新时离线冷启动不提示，以及升级到 v2 缓存后六款游戏与 `#/daily` 仍可离线冷启动，全程零页面 fetch / XHR / WebSocket 与零 console error，三端均不新增 skip。

存档导出 / 导入由三套入口覆盖同一组流程：桌面 `tests/e2e/save-transfer.spec.ts`、Chromium 手机 `tests/e2e/save-transfer.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/save-transfer.mobile.webkit.spec.ts`；三个入口只接线，全部断言共用 `tests/e2e/save-transfer-cases.ts` 的 `defineSaveTransferCases()`。覆盖上下文 A 预置 `report.history` / `daily.history` / `snake.highscore` 并在真实设置页修改 `playground:v1:settings.volume` / `settings.motion` / `settings.sound` 后从 `#/records` 导出，再在全新空上下文导入并读回 `#/records`、`#/settings` 设置页还原、`#/daily` 连续天数与最高分，以及损坏 / 越界文件被拒绝且 storage 不变、全程零 fetch / XHR / WebSocket。Chromium 桌面与 Pixel 7 必须通过；WebKit 若受下载或文件选择 API 限制可显式 `test.skip` 并写明具体原因与真实 Safari 需人工验收，不得把 skip 写成通过。

其中存档往返覆盖 12 个 `playground:v1:<gameId>.best.<difficulty>` 键（四款难度游戏 × 简单 / 普通 / 困难）的导出；同一份存档在全新上下文导入后这些键值逐字节一致，`#/records` 的 12 个 `records-best-<gameId>-<difficulty>` 值逐项还原。仅含旧 `snake.highscore` / `2048.best` 的旧存档只让贪食蛇与 2048 普通档显示旧值，其余 10 个档位为 `0`；非法 / 负值显示 `0`；导出 / 导入 / 回读全程零 fetch / XHR / WebSocket。

导入确认层的可访问性由桌面 `tests/e2e/save-import-a11y.spec.ts` 与 Chromium 手机 `tests/e2e/save-import-a11y.mobile.spec.ts` 覆盖，两个入口只接线，全部断言共用 `tests/e2e/save-import-a11y-helpers.ts` 的 `defineSaveImportA11yCases()`：打开后背景 `#app` 为 `inert` 且 Tab / Shift+Tab 只在「取消」「确认导入」之间循环（焦点被强制移到对话框外也会被拉回）；Esc、取消、浏览器后退、`hashchange` 与页面内「返回大厅」都会关闭并取消确认层、移除 `document` 的 keydown 监听、恢复背景 `inert` 且 `playground:v1:` 键逐字节不变；取消后焦点回到「导入存档」，成功重绘后焦点落在新的「导入存档」按钮并由 `role="status"` 播报「已导入 N 个键」；确认层打开期间再次选择文件、以及成功后再导入，都只有一层 `alertdialog`，全程零 fetch / XHR / WebSocket。

`#/about` 闭环由三套入口 `tests/e2e/about.spec.ts`（桌面 Chromium）、`tests/e2e/about.mobile.spec.ts`（Pixel 7）与 `tests/e2e/about.mobile.webkit.spec.ts`（WebKit）只接线，全部断言共用 `tests/e2e/about-cases.ts` 的 `defineAboutCases()`：从大厅「这个街机厅是怎么造的」入口进入 `#/about`，断言「共享框架做了什么」「三步跑起来」与 `about-next-game` 占位卡，再点「返回大厅」回到 `#/`；同一条用例还断言入口与返回链接 ≥44px、320×640 无横向滚动、全程零 fetch / XHR / WebSocket（探针先自检）且无 console error。

`#/settings` 闭环由三套入口 `tests/e2e/settings.spec.ts`（桌面 Chromium）、`tests/e2e/settings.mobile.spec.ts`（Pixel 7）与 `tests/e2e/settings.mobile.webkit.spec.ts`（WebKit）只接线，全部断言共用 `tests/e2e/settings-cases.ts` 的 `defineSettingsCases()`：从大厅顶栏 `enter-settings` 进入 `#/settings`，断言默认音效 on / 音量 100 / 动画 system、`settings-home` 返回大厅、控件可访问名称与 ≥44px 触控目标、320×640 无横向滚动、全程零 fetch / XHR / WebSocket（探针先自检）且无 console error；把音量改 50、动画改「始终减弱」、音效改 off 后断言 `playground:v1:settings.volume` / `settings.motion` / `settings.sound` 写入并在刷新后保持，顶栏 `sound-toggle` 的 `aria-pressed` 与 `settings-sound` 双向同步；覆盖 motion=system/reduce × 媒体 no-preference/reduce 下的根元素 `data-motion` 与代表性过渡，并用 `page.addInitScript` 注入可观测 `AudioContext` 桩断言音量 50 的 gain 峰值为 100 的一半、音量 0 不产生振荡器。正文大小档位（`html[data-text-scale]` 与 16 / 20 / 24 px 根字号）由 `src/app/app.test.ts` 与 `tests/unit/settings-page.test.ts` 单测断言；设置页正文大小控件与页面适配由后续单负责。
正文大小 `large`（20px 根字号）/ `xlarge`（24px 根字号）的全站 e2e 矩阵由共享 `tests/e2e/text-scale-cases.ts` 的 `defineTextScaleCases()` 定义，桌面 `tests/e2e/text-scale.spec.ts`、Pixel 7 `tests/e2e/text-scale.mobile.spec.ts` 与 WebKit `tests/e2e/text-scale.mobile.webkit.spec.ts` 三处只接线：在 1440×1000 与 320×640 两个视口逐页覆盖大厅（hero、今日一局、游戏卡、本机幽灵、关于与在线入口）、关于、设置、战绩册、成就墙、每日一局（未打 / 已打 / 非法日期）、幽灵墙（空 / 非空 / 清空确认）、合法与不可用战报深链、未知路由与懒加载路由的加载态，断言根字号镜像与三档镜像、抽样文字 computed font-size 随档位增大、无横向滚动、关键容器与按钮不裁切不遮挡且命中区 ≥44px、全程零 fetch / XHR / WebSocket 与零 console error；标准 16px 档既有断言保持不变。
游戏页的 `large` / `xlarge` 矩阵由共享 `tests/e2e/game-text-scale-cases.ts` 的 `defineGameTextScaleCases()` 定义，桌面 `tests/e2e/game-text-scale.spec.ts`、Pixel 7 `tests/e2e/game-text-scale.mobile.spec.ts` 与 WebKit `tests/e2e/game-text-scale.mobile.webkit.spec.ts` 三处只接线：覆盖贪食蛇、俄罗斯方块、2048、打砖块、扫雷、镇煞各自可用的 ready / playing / paused / resume / settlement 状态与联机扫雷的入口 / 等待 / 对局 / 系列比分 / 结算，断言根字号、抽样字号、无横向滚动、关键控件 ≥44px 且不裁切不遮挡不重叠、画布逻辑尺寸与像素/棋盘格数不变、单机与联机入口零 fetch / XHR / WebSocket 且无 console error；`normal` 档仅作基线测量，既有 16px 断言不改动。


`#/settings` 的清空本机数据闭环由桌面 `tests/e2e/clear-local-data.spec.ts`、Chromium 手机 `tests/e2e/clear-local-data.mobile.spec.ts` 与 WebKit 手机 `tests/e2e/clear-local-data.mobile.webkit.spec.ts` 只接线，全部断言共用 `tests/e2e/clear-local-data-cases.ts` 的 `defineClearLocalDataCases()`：首次导航前预置全部已知 `playground:v1:` 键（六款游戏最高分 / 难度 / 可恢复续玩、战绩、每日、成就、幽灵、设置与最近游玩）及非前缀对照键，断言不确认 / 取消 / Escape 不改任何键值，取消 / Escape 不删任何键；确认前等待 Service Worker 就绪并预置一个带已知内容的标记 Cache Storage 缓存，记录 `caches.keys()` 与标记缓存内容，断言取消 / Escape、确认后与刷新后缓存清单和标记缓存内容保持不变；确认后只清 `playground:v1:` 前缀、非前缀原样保留，状态区播报清空数量、确认按钮禁用、无 console error、零 fetch / XHR / WebSocket 且不刷新 / 不导航，并立即恢复设置页默认值（音效 on / 音量 100 / 动画 system / 正文大小 标准）与顶栏 `sound-toggle` 同步，不新增存储键或网络请求；`html[data-motion]` 清空后立即回到 `system` 与 `html[data-text-scale]` 清空后立即回到 `normal` 仅由 `src/app/app.test.ts` 单测断言（e2e 未覆盖这两个属性）；刷新后仍为空，大厅每日 / 战绩 / 成就 / 幽灵 / 最近游玩入口为空态，六款游戏打开无旧续玩与旧最高分并恢复默认难度、扫雷无旧成绩、镇煞显示新手提示、设置恢复音量 100 / 音效 on / 动画 system 且顶栏喇叭可用；并断言 320×640 与 1440×1000 无横向滚动、按钮命中区 ≥44px、确认区可键盘操作且焦点可见。

设置的 Before/After 真实截图证据索引在 [docs/screenshots/README.md](docs/screenshots/README.md) 的「设置页与顶栏设置入口 Before/After 来源（Issue #2030 / 子任务 t0）」、「设置页默认态与调整后状态 Before/After 来源（Issue #2031 / 子任务 t2）」与「设置页「清空本机数据」Before/After 来源（Issue #2135 / 子任务 t0）」等节，以及 [evidence/plan-2029/README.md](evidence/plan-2029/README.md)（减弱动画 CSS 根属性镜像）、[evidence/plan-2030/README.md](evidence/plan-2030/README.md)（设置页与顶栏设置入口）、[evidence/plan-2031/README.md](evidence/plan-2031/README.md)（设置页默认态与调整后状态）、[evidence/plan-2051/README.md](evidence/plan-2051/README.md)（应用外壳动画生效值）与 [evidence/plan-2135/README.md](evidence/plan-2135/README.md)（设置页清空本机数据）；`tests/unit/settings-docs.test.ts` 守卫上述 README、`docs/framework.md` 对应小节与 `src/core/game.ts` 的 `GameServices.reduceMotion` 注释，删改任一必需事实都会失败；当前还锁定清空本机数据只清本机 `localStorage` 的 `playground:v1:` 前缀且不清 Service Worker 缓存、取消 / Escape 不删任何键、默认值音效开 / 音量 100 / 动画跟随系统 / 正文大小标准并即时同步外壳、不新增存储键或网络请求，以及主题 / 键位自定义仍不做。

- Chromium：`mobile`（Pixel 7）项目运行 `tests/e2e/minesweeper.mobile.spec.ts` 的 8 视口矩阵，覆盖 320×640、340×700、349×700、360×640、360×740、375×667、400×700、412×839，全部断言重开入口完整位于首屏；该 spec 的窄屏边界用例另用计算样式钉住短窄查询的 min-width / max-width / max-height 三个边界，以及 401×667 回落到基础间距。`mobile` 项目还运行 `tests/e2e/report-card.mobile.spec.ts` 的战报手机端用例（其中 2048 显式覆盖空存储新纪录与预置更高 normal 档纪录时「无路可走」两种结算），与 WebKit 共用 `tests/e2e/report-card-mobile-cases.ts`；也运行 `tests/e2e/records.mobile.spec.ts` 与 `tests/e2e/records-record.mobile.spec.ts` 的战绩册用例，分别与 WebKit 共用 `tests/e2e/records-cases.ts` 与 `tests/e2e/records-record-cases.ts`；还运行 `tests/e2e/daily.mobile.spec.ts` 的每日一局手机端用例，与桌面入口 `tests/e2e/daily.spec.ts` 及 WebKit 入口共用 `tests/e2e/daily-cases.ts`；也运行 `tests/e2e/pwa-offline.mobile.spec.ts` 的 PWA 离线入口用例，与桌面入口 `tests/e2e/pwa-offline.spec.ts` 及 WebKit 入口共用 `tests/e2e/pwa-offline-cases.ts` 的 `definePwaOfflineCases()`；也运行 `tests/e2e/achievements.mobile.spec.ts` 的成就墙共享用例，与桌面入口 `tests/e2e/achievements.spec.ts` 及 WebKit 入口 `tests/e2e/achievements.mobile.webkit.spec.ts` 共用 `tests/e2e/achievements-cases.ts` 的 `defineAchievementCases()`。`chromium`（桌面 1440×1000）项目继续覆盖桌面交互，不运行该手机矩阵；`tests/e2e/save-import-a11y.spec.ts` 在桌面运行导入确认层的可访问性用例，`mobile` 项目的 `tests/e2e/save-import-a11y.mobile.spec.ts` 在 Pixel 7 上运行同一组用例，两个入口共用 `tests/e2e/save-import-a11y-helpers.ts`；`tests/e2e/report-card.spec.ts` 另在桌面运行 5 款共享保存与镇煞唯一保存控件（其中 2048 显式覆盖空存储 4 分新纪录与预置更高 normal 档纪录时无路可走两种结算），以及 5 条合法 / 11 条非法战报深链，布局与下载 helper 由 `tests/e2e/report-card-page.ts` 提供；`tests/e2e/records.spec.ts` 与 `tests/e2e/records-record.spec.ts` 在桌面运行同一组战绩册用例，`tests/e2e/daily.spec.ts` 在桌面运行每日一局闭环。`tests/e2e/achievements-page.spec.ts` 在桌面运行成就墙空进度冒烟（摘要 / 18 枚徽章 / 1440×1000 与 320×640 无横向滚动 / 空进度下零网络与零 `playground:v1:` 写入）。`tests/e2e/achievements-entry.spec.ts` 在桌面运行入口与卡片进度闭环（从 `#/records` 点击「成就墙」进入 `#/achievements` 再回大厅，核对六张卡的 `成就 n/2` 与预置进度 0/2 / 1/2 / 2/2 一致、`blank` 不出现该行、最近游玩行仍在；1440×1000 与 320×640 下入口和卡片均无横向滚动，全程零 fetch / XHR / WebSocket）。`tests/e2e/challenge.spec.ts` 在桌面运行挑战闭环的 2 条用例，`mobile` 项目的 `tests/e2e/challenge.mobile.spec.ts` 与 WebKit 手机入口 `tests/e2e/challenge.mobile.webkit.spec.ts` 都只调用共享模块 `tests/e2e/challenge-cases.ts` 的 `defineChallengeCases()`，三套入口不复制断言。镇煞幽灵同场的桌面闭环另由 `tests/e2e/zhen-sha-ghost.spec.ts` 覆盖：固定 tick 录制 → 结算同时出现「再打这个影子」与「复制幽灵链接」，回放链接等于复制链接的 `?ghost=` hash → 全新 browser context 打开 `?ghost=` → 领先 / 反超文案与绘制 → 结算「你比他快 0.5 秒」/「他先倒下」；回放模式结算只有对比、不出现这两个动作；空 / 损坏 / 跨游戏 code 只显示 `ghost-notice`，主游戏照常可玩，全程零 fetch / XHR / WebSocket 且无 console error。`#/ghosts` 幽灵墙由桌面 `tests/e2e/ghosts.spec.ts`、Pixel 7 `tests/e2e/ghosts.mobile.spec.ts` 与 WebKit 入口 `tests/e2e/ghosts.mobile.webkit.spec.ts`（iPhone SE (3rd gen) 375×667）覆盖，三处都调用共享 `tests/e2e/ghosts-cases.ts` 的 `defineGhostsCases()` 与 `defineHubGhostEntryCases()`：预置账本按 at 倒序显示日期 / 结果 / 用时，空态说明如何留下第一道幽灵，点「再打一局」进入 `?ghost=` 并出现 `ghost-row`；大厅空账本不渲染 `hub-ghost`，预置账本后只显示最近一条结果 / 用时，点击或键盘 Enter 进入该局 `?ghost=` 并出现 `ghost-row`，320×640 无横向滚动且大厅回放入口 ≥44px；二次确认只删除 `playground:v1:ghost.history`，320×640 无横向滚动且「再打一局」「清空」≥44px，全程零 fetch / XHR / WebSocket 且无 console error。大厅的三条「本机幽灵」用例（`defineHubGhostEntryCases()`，由桌面 `tests/e2e/ghosts.spec.ts`、Pixel 7 `tests/e2e/ghosts.mobile.spec.ts` 与 WebKit `tests/e2e/ghosts.mobile.webkit.spec.ts` 接线）在首次导航前调用同一个 `installNetworkProbe(page)`，并在结尾用 `expectZeroNetwork` 断言全程零 fetch / XHR / WebSocket，同时保留原有的 console error 断言。
- WebKit：`mobile-webkit` 项目（`iPhone SE (3rd gen)`，`webkit` 引擎）运行以下 spec：
  - `tests/e2e/framework.mobile.webkit.spec.ts`：框架手机端大厅与空白画布触屏用例，复用 `tests/e2e/framework-mobile-cases.ts`。
  - `tests/e2e/about.mobile.webkit.spec.ts`：`#/about` 闭环（大厅入口 → 关于页 → 返回大厅、入口与返回链接 44px、320×640 无横向滚动、零网络且无 console error），复用 `tests/e2e/about-cases.ts` 的 `defineAboutCases()`；桌面入口为 `tests/e2e/about.spec.ts`，Chromium 手机入口为 `tests/e2e/about.mobile.spec.ts`。
  - `tests/e2e/hub-today.mobile.webkit.spec.ts`：大厅次入口的「今日」进度——固定 2026-12-08 的今天，在应用启动前用 `page.addInitScript` 预置 `playground:v1:daily.history` / `playground:v1:report.history` / `playground:v1:achievement.progress`，分别断言「今日一局 · 未打 / 战绩册 · 0 条 / 成就墙 · 0/18」（只另存别的日期）与「今日一局 · 已打 / 战绩册 · 2 条 / 成就墙 · 7/18」两种状态；三个入口都是普通 `<a>`（`#/daily` / `#/records` / `#/achievements`），320×640 无横向滚动且触控高度 ≥44px，复用 `tests/e2e/hub-today-cases.ts` 的 `defineHubTodayCases()`；桌面入口为 `tests/e2e/hub-today.spec.ts`，Chromium 手机入口为 `tests/e2e/hub-today.mobile.spec.ts`。
  - `tests/e2e/minesweeper.webkit.spec.ts`：WebKit 冒烟，确认默认棋盘可启动且无横向溢出。
  - `tests/e2e/minesweeper.mobile.webkit.spec.ts`：轻点翻开、长按插旗 / 取消、双指针抑制、取消长按、按住时重开 / destroy、重开后的焦点等触屏手势，以及对长按未插旗 / 已插旗格只切换一次旗标且不翻开的断言，复用 `tests/e2e/minesweeper-mobile-touch-cases.ts`，并接线共享 `tests/e2e/settlement-achievement-cases.ts` 的 `defineMinesweeperSettlementAchievementCases()`；键盘闭环由共享 `tests/e2e/minesweeper-keyboard-cases.ts` 的 `defineMinesweeperKeyboardCases()` 覆盖（仅键盘从 READY 起步、方向键移动与边界钳制、KeyF 插旗 / 取消不翻开、Enter / Space 翻开且只触发一次、固定 seed 完整通关、320×640 无横向滚动与零网络，并回归 500ms 长按 / 右键插旗 / 44px 触控目标与首屏契约），桌面 `tests/e2e/minesweeper.spec.ts`、Chromium 手机入口与 WebKit 手机入口都只接线同一模块；Chromium 的 8 视口矩阵与短窄查询边界仍只在该 spec 的 Chromium 入口。
  - `tests/e2e/minesweeper.difficulty.mobile.webkit.spec.ts`：触屏难度预设、自定义表单校验与大棋盘提示，复用 `tests/e2e/minesweeper-difficulty-mobile-cases.ts`。
  - `tests/e2e/minesweeper.narrow.webkit.spec.ts`：320×640、360×640、375×667、412×839 视口矩阵。四个视口都断言 81 格最小尺寸、无横向溢出，剩余雷数 / 计时器 / 返回大厅 / touch-hint 与重开入口在首屏内；环境假设用例还记录真实 tap 的 pointerdown / pointerup / click，断言 pointerdown 的 touch id 与 release click 的 mouse id 不同，并断言注入事件与真实形状一致；360×640 / 375×667 的短窄首屏入口由 Chromium 与 WebKit 两套矩阵共同断言，不再单独跟踪。
  - `tests/e2e/snake-pixels.mobile.webkit.spec.ts`：贪食蛇三端共享的 canvas 像素用例——READY 棋盘 / 蛇头 / 蛇身 / 固定果实 / 叶片，以及移动后与吃固定果实后的像素签名变化，复用 `tests/e2e/snake-pixels.ts` 的 `defineSnakePixelCases()`；桌面入口为 `tests/e2e/snake-pixels.spec.ts`，Chromium 手机入口为 `tests/e2e/snake-pixels.mobile.spec.ts`，三端只接线不复制断言。
  - `tests/e2e/snake.mobile.webkit.spec.ts`：贪食蛇手机端的 D-pad 触屏、方向键与触屏混用、暂停、死亡与重开，复用 `tests/e2e/snake-mobile-cases.ts`；另与桌面和 Chromium 手机入口接线共享 `tests/e2e/snake-duel-cases.ts`，手机断言 `snake-duel-start` 不可见、320×640 无横向滚动，桌面覆盖双人入口 / 控制 / 三种结算 / 存储隔离。
  - `tests/e2e/tetris.mobile.webkit.spec.ts`：俄罗斯方块手机端的触屏按钮移动 / 旋转 / 暂停 / 硬降、堆顶结束与重开，复用 `tests/e2e/tetris-mobile-cases.ts`。
  - `tests/e2e/2048.mobile.webkit.spec.ts`：2048 手机端从 READY 遮罩滑动开始、合并计分、新纪录与无路可走两种结算与无横向溢出，复用 `tests/e2e/2048-mobile-cases.ts`；触摸滑动由跨引擎指针事件 helper 注入；另接线 `tests/e2e/2048-resume-cases.ts` 的 `define2048ResumeCases()` 三端共享续玩用例。
  - `tests/e2e/breakout.mobile.webkit.spec.ts`：打砖块手机端拖动挡板到右半场与无横向溢出，复用 `tests/e2e/breakout-mobile-cases.ts`；触摸拖动由同一个跨引擎指针事件 helper 注入；另接线 `tests/e2e/breakout-resume-cases.ts` 的 `defineBreakoutResumeCases()` 三端共享续玩用例。
  - `tests/e2e/challenge.mobile.webkit.spec.ts`：挑战闭环手机端——固定 seed 结算发起挑战、复制链接、全新页面重放同一局并完成「你 / 朋友 / 胜」比较，再挑战链接对应刚打完的局；非法与跨游戏 code 回退普通开局并说明原因；主 CTA ≥44px、320×640 无横向滚动、全程零 fetch / XHR / WebSocket、挑战页不安装 `window.__playground`，复用 `tests/e2e/challenge-cases.ts`；桌面入口为 `tests/e2e/challenge.spec.ts`，Chromium 手机入口为 `tests/e2e/challenge.mobile.spec.ts`。
  - `tests/e2e/daily.mobile.webkit.spec.ts`：每日一局手机端——固定 2026-12-08 时钟下大厅「今日一局」进入 `#/daily`、当天 seed 经 `?daily=` 透传、固定胜利只写一次打卡，时钟推进到次日轮换到贪食蛇并形成连续 2 天，重放不覆盖当天首次写入；另断言 320×640 首屏、44px CTA、全程零 fetch / XHR / WebSocket 与损坏存储回退，复用 `tests/e2e/daily-cases.ts`；桌面入口为 `tests/e2e/daily.spec.ts`，Chromium 手机入口为 `tests/e2e/daily.mobile.spec.ts`。
  - `tests/e2e/pwa-offline.mobile.webkit.spec.ts`：PWA 离线入口——固定时钟下在线预热 `/`、六款游戏与 `#/daily` 并等待 Service Worker 控制，再断网冷启动大厅、每日一局、Canvas 2D / DOM 游戏、六款游戏逐个开局与联机房间离线提示，逐例断言当前构建缓存、预缓存清单完整且不缓存 `/ws`，复用 `tests/e2e/pwa-offline-cases.ts`；桌面入口为 `tests/e2e/pwa-offline.spec.ts`，Chromium 手机入口为 `tests/e2e/pwa-offline.mobile.spec.ts`，三套入口只接线不复制断言。
  - `tests/e2e/report-card.mobile.webkit.spec.ts`：战报手机端 5 款共享「保存战报」结算（点击下载并校验 1080×1440 PNG；2048 显式覆盖空存储新纪录与预置更高 normal 档纪录时「无路可走」两种结算）、镇煞唯一「保存战绩符」、5 条合法 / 11 条非法深链，以及 320×640 下保存按钮完整在首屏、深链页无横向滚动且两个 CTA ≥44px，复用 `tests/e2e/report-card-mobile-cases.ts`；桌面深链入口为 `tests/e2e/report-card.spec.ts`，两处共用 `tests/e2e/report-card-page.ts`。
  - `tests/e2e/records.mobile.webkit.spec.ts`：战绩册记录页的 seed、新到旧列表、`#/report/<game>/<code>` 深链、再玩一局回同款游戏、320×640 首屏与「清空战绩」只删本键，复用 `tests/e2e/records-cases.ts` 与 `tests/e2e/records-page.ts`；桌面入口为 `tests/e2e/records.spec.ts`。
  - `tests/e2e/records-record.mobile.webkit.spec.ts`：镇煞固定胜利在 `playground:v1:report.history` 只写入一条记录，结算与重开不走 fetch / XHR，复用 `tests/e2e/records-record-cases.ts` 与 `tests/e2e/records-page.ts`；桌面入口为 `tests/e2e/records-record.spec.ts`。
  - `tests/e2e/save-transfer.mobile.webkit.spec.ts`：存档导出 / 导入手机端——上下文 A 预置战绩、每日打卡与最高分后从 `#/records` 导出，全新空上下文导入并读回记录、连续天数与最高分，损坏 / 越界文件被拒绝且 storage 不变、全程零网络；复用 `tests/e2e/save-transfer-cases.ts`；桌面入口为 `tests/e2e/save-transfer.spec.ts`，Chromium 手机入口为 `tests/e2e/save-transfer.mobile.spec.ts`，WebKit 若受下载或文件选择 API 限制可显式 `test.skip` 并写明原因与真实 Safari 需人工验收。
  - `tests/e2e/settings.mobile.webkit.spec.ts`：设置页闭环手机端——顶栏进入 `#/settings`、默认音效 on / 音量 100 / 动画 system、三项修改与刷新保持、顶栏 `sound-toggle` 与 `settings-sound` 双向同步、motion=system/reduce × 媒体 no-preference/reduce 的根元素 `data-motion` 与减弱过渡、可观测 `AudioContext` 桩下音量 50 的 gain 峰值为 100 的一半且音量 0 不产生振荡器、320×640 无横向滚动与 ≥44px 触控目标、全程零网络且无 console error，复用 `tests/e2e/settings-cases.ts` 的 `defineSettingsCases()`；桌面入口为 `tests/e2e/settings.spec.ts`，Chromium 手机入口为 `tests/e2e/settings.mobile.spec.ts`。
  - `tests/e2e/clear-local-data.mobile.webkit.spec.ts`：清空本机数据闭环手机端——预置全部 `playground:v1:` 键后验证不确认 / 取消 / Escape 原样保留，确认只清前缀、播报清空数量、禁用确认按钮、零网络且不刷新，刷新后大厅与六款游戏 / 设置回默认，320×640 与 1440×1000 无横向滚动、≥44px 触控目标与键盘可见焦点，复用 `tests/e2e/clear-local-data-cases.ts` 的 `defineClearLocalDataCases()`；桌面入口为 `tests/e2e/clear-local-data.spec.ts`，Chromium 手机入口为 `tests/e2e/clear-local-data.mobile.spec.ts`。
  - `tests/e2e/achievements.mobile.webkit.spec.ts`：成就墙手机端——预置进度渲染摘要与 18 枚徽章、从 `#/records` 进入 `#/achievements`、六张大厅卡的 `成就 n/2`、真实镇煞结算推进成就、导出 / 导入往返保持徽章状态、清空战绩不降进度，复用 `tests/e2e/achievements-cases.ts` 的 `defineAchievementCases()`；桌面入口为 `tests/e2e/achievements.spec.ts`，Chromium 手机入口为 `tests/e2e/achievements.mobile.spec.ts`，三套入口只接线不复制断言。
  - `tests/e2e/ghosts.mobile.webkit.spec.ts`：幽灵墙与大厅「本机幽灵」手机端——预置账本按保存时间最新在前显示日期 / 结果 / 用时、空态说明、点「再打一局」进入 `?ghost=` 并出现 `ghost-row`；大厅空账本不渲染 `hub-ghost`、非空时只显示最近一条并可点击 / 键盘 Enter 回放、二次确认只删除 `playground:v1:ghost.history`、320×640 无横向滚动且目标 ≥44px、全程零 fetch / XHR / WebSocket 且无 console error，复用 `tests/e2e/ghosts-cases.ts` 的 `defineGhostsCases()` 与 `defineHubGhostEntryCases()`；桌面入口为 `tests/e2e/ghosts.spec.ts`，Chromium 手机入口为 `tests/e2e/ghosts.mobile.spec.ts`，三套入口只接线不复制断言。
  - `tests/e2e/zhen-sha.mobile.webkit.spec.ts`：镇煞固定胜利结算——结算层可见且 elementFromPoint 采样命中结算内容而非 sticky 页眉；结算卡与重开 / 保存战绩符 / 返回大厅三个动作完整落在 iPhone SE 375×667 首屏内，触控目标 ≥44px 且无横向滚动；触屏轻点保存战绩符下载非空 1080×1440 PNG，并确认 object URL 最终释放；并接线共享 `tests/e2e/settlement-achievement-cases.ts` 的 `defineZhenShaSettlementAchievementCases()`；键盘闭环由共享 `tests/e2e/zhen-sha-keyboard-cases.ts` 的 `defineZhenShaKeyboardCases()` 覆盖（仅键盘格挡 / 蓄势 / 棍击打到结算、短按只格挡、聚焦交互控件保留原生激活、`repeat` 不重复触发、固定步长 `?debug=1` 键盘通关、375×667 三动作首屏与既有结算动作回归、全程零 fetch / XHR / WebSocket 且无 console error），桌面 `tests/e2e/zhen-sha.spec.ts`、Chromium 手机入口 `tests/e2e/zhen-sha.mobile.spec.ts` 与 WebKit 手机入口都只接线同一模块。
- Chromium 8 视口与 WebKit 4 视口矩阵的归属保持不变；截图脚本也提供 WebKit 模式，命令与引擎 / 视口 / 主题记录见 [docs/screenshots/README.md](docs/screenshots/README.md)，Chromium 模式无回归。

```bash
npx playwright install chromium webkit  # 首次安装 Chromium 与 WebKit
npm run test:e2e                        # 构建后跑全部项目：Chromium 桌面 + Pixel 7 + mobile-webkit
npm run test:e2e:webkit                 # 只跑 mobile-webkit（iPhone SE (3rd gen)）
```

### WebKit 模拟与真实 iOS Safari 的差异

Playwright 的 WebKit 是 Linux 上的 WebKit 构建，不等于 iOS Safari。实测差异与处理方式：

- **动态地址栏与 `dvh`**：Playwright 不模拟 iOS 动态地址栏的伸缩；`100dvh` 直接等于模拟视口内高（与 Chromium 一致）。真实 Safari 地址栏收起 / 展开仍会改变首屏高度，需要真机验收。
- **安全区**：iPhone SE (3rd gen) 模拟下 `env(safe-area-inset-*)` 恒为 0px，刘海 / Home 指示条安全区没有被模拟；依赖安全区的布局只能靠真机验收。
- **字体度量**：Linux WebKit 的回退字体让「返回大厅」文本比 Chromium 宽约 3%（68.33px vs 66.45px）。契约断言元素边界而不是固定文本宽度，因此两引擎都通过；真实 iOS 系统字体仍可能不同。
- **触屏媒体查询**：`any-pointer: coarse` 在两套模拟下都命中，touch-hint 与紧凑重开入口都会渲染；真实设备的指针能力与手感仍需人工确认。
- **长按 / 双指针 / 滑动 / 拖动注入**：Playwright 没有跨引擎的「保持按住」触摸 API，WebKit 也没有 CDP；`scripts/lib/touch-input.mjs` 是 e2e 与截图脚本共用的唯一触摸注入实现，release-click 的固定形状由该模块的 `releaseTouchClick` 统一提供（pointer id 1、`pointerType: 'mouse'`、`detail: 1`、`buttons: 0`），`touchLongPress` 与 e2e 的 `endTouch({ click: true })` 都调用它；`tests/e2e/touch-input.ts` 只保留 Playwright `Page` / `Locator` 手势适配层并 re-export 其常量、类型与 `dispatchTouchPointerEvent`，两者在 Chromium 与 WebKit 两端统一派发同语义的 `PointerEvent`（pointerdown / pointermove / pointercancel / pointerup 与 release click），所以测试与截图都不再依赖 `newCDPSession` 或 `Input.dispatchTouchEvent`。产品代码不分叉，差异只在测试 / 截图注入层；真实轻点仍用 `page.touchscreen.tap`，WebKit 环境假设用例会记录真实 tap 的 pointerdown / pointerup / click，断言 pointerdown 的 touch id 2 与 release click 的 mouse id 1、pointerType 差异，并断言注入事件与真实形状一致，防止注入形状与引擎实际行为漂移。
- **真实 iOS**：CI 没有 iOS Safari 或真机，触屏手感、安全区与渲染像素仍需人工验收；WebKit 模拟通过不代表 iOS Safari 已完全兼容。2048 与 breakout 的手机端 spec 也已在两引擎运行；共享保存、镇煞结算与战报深链的三套项目用例（桌面 Chromium、Pixel 7 与 mobile-webkit）也已覆盖保存下载、非法深链与 320×640 布局；截图脚本的 WebKit 模式覆盖大厅、空白画布、扫雷（含窄屏矩阵与成绩榜）、贪食蛇、2048 与打砖块的稳定场景，均使用同一 iPhone SE (3rd gen) 设备模拟。

## 部署（GitHub Pages）

站点地址为 <https://yeahdongcn-mk2.github.io/playground/>，Pages 开通后可用，由每次 push 到 `main` 触发的 [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml) 自动构建与发布：`build` job 先构建站点并校验产物没有越出 `/playground/`，再上传 artifact；`deploy` job 用 `actions/deploy-pages@v4` 把 artifact 发布到 Pages。本仓库不声称站点现在可以访问。

构建与校验命令与工作流一致，本地可直接复制执行：

```bash
PAGES_BASE_PATH=/playground/ npm run build
PAGES_BASE_PATH=/playground/ node scripts/check-pages-build.mjs --dist dist
```

两条示例命令都不额外传 `--base`，base 只由 `PAGES_BASE_PATH` 决定：`vite.config.ts` 用它设置 Vite `base`，PWA 的 manifest、precache 清单与 Service Worker 注册也按同一来源适配；构建本身仍是仓库现有的 `npm run build` 脚本，工作流不额外传 bundler 参数。`check-pages-build.mjs` 只读 `dist/`，校验页面资源、预缓存与 web app manifest 的 URL 都在 `/playground/` 内，失败时退出非 0。

**唯一人工前置**：在仓库 Settings → Pages → Source 选择「GitHub Actions」。若尚未开通，`deploy` job 会在 `actions/deploy-pages@v4` 报 HTTP 404（`Not Found: Ensure GitHub Pages has been enabled`），工作流保持失败变红，不静默跳过；遇到这个失败先检查 Pages 是否已开通。

开通后的复核步骤：

1. `gh run list --workflow deploy-pages.yml` 确认 push `main` 的运行结论；
2. `gh run view <run-id> --log` 检查 `deploy` job 的输出；
3. 打开 <https://yeahdongcn-mk2.github.io/playground/> 走一遍六款游戏；
4. 断网冷启动验证 PWA 离线入口与预缓存；
5. 连续两次 push `main`，确认两次都能重复部署。

## 已知限制

- 目前有贪食蛇、俄罗斯方块、2048、打砖块、扫雷与镇煞六款完整游戏；空白画布用于演示框架的输入与渲染能力。
- 键盘与读屏：各游戏视图已接入共享键盘监听，共享键位 / 焦点 / 播报口径保持不变，触屏与指针手势原样保留；这套口径不新增网络请求与存储键。
- 手柄按标准布局（d-pad + 左摇杆 + A / X / Y / Start）读取，无自定义键位 / 震动 / 非标准布局映射 / 菜单导航；不支持手柄模拟原生按钮点击（不派发键盘或点击事件），交互控件上的原生激活仍由键盘 / 指针完成。
- 只有连接手柄时才出现 `gamepad-hint`（最后一把手柄断开后移除）；手机在没有手柄时界面与现在完全一致，不做手机专用手柄布局或提示；站点公开仍受 #1049 限制。
- 每款完整游戏只保留一份未完成对局：同一款游戏开始新局、结算、重新开始或切换难度档位会覆盖或清除旧快照，不提供多存档位。
- 续玩快照只保存在当前浏览器本机，不跨设备自动同步；需要迁移时只能通过「导出存档 / 导入存档」手动往返。
- 设置（音量 0–100、动画跟随系统 / 始终减弱、音效开关、正文大小标准 / 大 / 特大）只保存在当前浏览器本机的 `playground:v1:settings.volume` / `settings.motion` / `settings.sound` / `settings.textScale` 四个键中，默认值依次为 `100` / `system` / `on` / `normal`，缺失或非法值回退默认且不写回；默认跟随系统的既有行为不变，只有主动选择「始终减弱」或系统 `prefers-reduced-motion: reduce` 命中时才减弱动画；没有账号、云同步或跨设备自动同步，可通过「导出存档 / 导入存档」往返并在导入后立即生效，全程无网络请求。清空本机数据只清本机 `localStorage` 的 `playground:v1:` 前缀且不清 Service Worker 缓存，不触碰其他应用数据；需二次确认、不提供撤销，确认前不删键，取消 / Escape 不删任何键并只收起确认区、把焦点归还入口；确认后立即恢复默认值音效开 / 音量 100 / 动画跟随系统 / 正文大小标准并同步外壳，不新增存储键或网络请求。主题 / 键位自定义仍不做。
- 贪食蛇固定 20×20，没有穿墙、障碍物、特殊道具或在线排行榜；最高分只保存在本机浏览器。
- 贪食蛇双人同屏：桌面支持键盘与手柄两种分座（键盘为玩家 1 方向键、玩家 2 `W A S D`；手柄一人一个手柄，手柄 0 = 玩家 1、手柄 1 = 玩家 2，只有一把手柄时玩家 2 仍可用键盘）；手机 / 窄屏没有双人入口，双人局不进记录与成就，也不写入单人续玩、最高分、难度偏好、每日与挑战数据。
- 俄罗斯方块固定 10×20，没有暂存（hold）、多块预览、T-spin 计分或在线排行榜。
- 俄罗斯方块双人同屏：桌面支持键盘与手柄两种分座（手柄一人一个手柄，手柄 0 = 玩家 1、手柄 1 = 玩家 2，只有一把手柄时玩家 2 仍可用键盘）；手机 / 窄屏没有双人入口，双人局不进记录与成就。
- 2048 固定 4×4，没有撤销、存档读档或在线排行榜；最高分只保存在本机浏览器。
- 打砖块固定 480×720 逻辑球场与 10 列砖块，没有道具、多球或在线排行榜；难度由三档难度参数（生命、挡板宽度与球速）以及随关卡增加的砖块行数与球速决定。
- 扫雷提供初级 / 中级 / 高级三档预设与 5–30 行、5–30 列的自定义棋盘，但没有撤销、问号标记、道具或在线排行榜；最高用时只在本地浏览器保存（不跨设备），手机端轻点翻开、长按插旗 / 取消旗，桌面右键行为保留。
- 镇煞幽灵同场只属于镇煞：标准开局只接受 180 / 270 tick，非标准开局只显示 `ghost-notice` 并照常按本地开局进行；幽灵链接可以复制分享，但回放只在本机浏览器内有效，不读账号、不上传网络，本机账本也不跨设备同步；回放只比较、不写幽灵账本。单局录制上限为 2048 个输入 / 72000 tick / 600000 ms，编码后的 code 最长 32768 字符；本机账本 `playground:v1:ghost.history` 最多保留 20 条，整份 payload 通常不超过 32768 B，但单条合法录制本身超预算时仍保留最新一条（此时 payload 会超过 32768 B）。Playwright WebKit 是 Linux 上的模拟 WebKit，不等于 iOS Safari（不模拟动态地址栏与安全区），幽灵墙、大厅「本机幽灵」与回放的 iOS 渲染仍需人工验收。
- 3D（Three.js）只预留契约与目录路径，参考实现要等首个 3D 游戏接入。
- 手机端使用 Playwright 的 Chromium / WebKit 设备模拟：扫雷窄屏契约、framework 手机端、扫雷触屏手势 / 触屏难度表单以及贪食蛇、俄罗斯方块、2048、打砖块、幽灵墙 / 大厅「本机幽灵」与战报保存 / 深链的手机端 spec 已覆盖两引擎，但 WebKit 不等于 iOS Safari（不模拟动态地址栏与安全区），真实触屏手感与 iOS 渲染仍需人工验收。截图脚本的 WebKit 模式覆盖大厅、空白画布、扫雷（含窄屏矩阵与成绩榜）、贪食蛇、2048 与打砖块的稳定场景；俄罗斯方块只有 e2e 覆盖、没有截图脚本。窄屏契约的边界是最低视口 320×640（高度 <640 不保证）、矩阵外组合（如 375×640、400×667）不承诺首屏重开，以及列数 >9 的大棋盘只按比例缩小并显示中文降级提示（#86）、不再保证 36px。
- 扫雷使用原生 DOM 网格，不加载任何 2D 引擎；俄罗斯方块与打砖块已迁到 Canvas 2D 运行时，旧 Phaser 适配层与依赖已移除，当前没有游戏引用它。
- 构建不再产出 Phaser chunk；大厅首屏和纯 DOM 游戏都不包含引擎。

## 快速开始

要求 Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`（受 jsdom 30 的 Node engines 约束）与 npm 10+。

```bash
npm install
npm run dev
```

打开 <http://localhost:5173>，点击「开始《镇煞》」直接开玩；也可以在大厅选择「贪食蛇」「俄罗斯方块」「2048」「打砖块」「扫雷」，或点「进入空白画布」查看框架示例。

### 本地 pre-commit

CI 在类型检查、lint、单测与构建之前会先用 pre-commit 检查全仓库。建议首次克隆后安装同版本的钩子，让这些问题在提交前本地就能发现：

```bash
pip install pre-commit==4.7.0
pre-commit install
pre-commit run --all-files
```

本地 `ci:container` 的 `install:pre-commit` 不再访问 `bootstrap.pypa.io`：默认从仓库内 `scripts/precommit/` 的离线资产安装固定 `pre-commit==4.7.0`，其中 `manifest.json` 记录 `get-pip.py` 与 `wheelhouse/*.whl` 的 `sha256`，容器启动前逐文件校验，容器内用本地 `get-pip.py` 与 `wheelhouse/` 离线安装。需要改用仓库外的本地源时，用 `CI_PRE_COMMIT_SOURCE_DIR` 指向包含同一 `manifest.json`、`get-pip.py` 与 `wheelhouse/` 的目录；仓库内路径映射到 `/work`，仓库外宿主目录以只读挂载传入容器。远端 CI 的 `verify` job 仍按 `.github/workflows/ci.yml` 的 `Install pre-commit` 下载 get-pip.py 并安装 `pre-commit==4.7.0`，行为与缓存键不变。

pre-commit 固定为 `4.7.0`，与 `.github/workflows/ci.yml` 的安装命令和缓存键保持一致。升级时请同步更新 CI 的安装命令与缓存键、离线资产与 `scripts/precommit/manifest.json`、`.pre-commit-config.yaml` 顶部注释、`docs/ci-flaky-policy.md` 的安装说明以及本节指引，然后运行 `npm run test:unit` 防止版本漂移。
