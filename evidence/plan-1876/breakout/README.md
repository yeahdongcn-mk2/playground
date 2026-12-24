# 打砖块手柄输入与连接提示 Before / After 证据（Issue #1876，t4）

本目录是 Issue #1876 第 4 条子任务（打砖块接入手柄）在固定容器里出的真实浏览器
Before / After 证据：同一个调试球场、同一个视口与主题下，向页面注入一只已连接的
标准手柄（`navigator.getGamepads` 返回 index 0、`mapping: "standard"` 的手柄），
比较 `main` 基线与本分支变更后页面的可见结果。

- **Before 基线**：`66247d67693a92673e99701f32f1ce1f3ed90a95`（`origin/main` 可达历史提交）。打砖块尚未
  订阅 `GameServices.gamepad`：注入标准手柄后页面没有 `data-testid="gamepad-hint"`；
  在 READY 按 A（开始）与 Start（暂停）都被忽略，界面仍是「待开始」，分数 0。
- **After 变更**：`8b03f8b052cdb38e944f19c94abe497be98a453b`（`origin/main` 上的
  squash 合并提交）。其产品树与历史 PR 分支提交 `ea5d8849feecca8ffc0e424c99074cec3229eb0a`
  （合并当时 `main` 后的本子任务实现与预算同步提交）逐字节相同；历史提交只保留为
  provenance 说明，不再作为复现 pin。打砖块通过共享 `GamepadRuntime` 消费手柄动作：
  READY 下 A 开始并发球，Start 进入暂停；连接期间在既有操作面板内渲染唯一一处
  `data-testid="gamepad-hint"`，文案来自 `gamepadHintFor('breakout')`：
  「方向键 / 左摇杆左右移动挡板，A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始」。
  断开后该元素移除，未连接手柄时不存在（由 `src/games/breakout/gamepad.test.ts`
  与 `src/games/breakout/view.test.ts` 覆盖）。

两棵提交源码树都由宿主 `git archive` 取出，经 `vite build` 与 `generate-pwa.mjs`
真实生产构建后由 `vite preview` 提供页面；采集脚本在构建前按实际决定输入与提示的
源码 sha256 钉住两棵树，漂移即拒绝采集。After 归档提交 `8b03f8b0` 与历史
`ea5d8849` 的产品树摘要均为
`1c9fd1c9f15169cc70770b3c8bd3bf9e4ec44573dca5f74f3678c101568733bf`（178 个产品文件）。

## 源码钉住（构建前校验 sha256）

| 文件 | Before（`66247d67`） | After（`8b03f8b0`） |
| --- | --- | --- |
| `src/games/breakout/view.ts` | `f4146fadeb5b7c63e10e2e57d30af8a312c83a4bf39f715eb31425fce3de9339` | `ce5a5b96292516e9292030c6e3ef67594128469221cd43159b4ec029c30ee9d0` |
| `src/games/breakout/scene.ts` | `aa8caf1cffb2728694848260ef5b4cb3fee507831d2b5e4943c35103e16b823a` | `55f3d78878c19b42823dbbb818782cb14f7cfba2ac41cf3ca81a7166d49ecb69` |
| `src/games/breakout/breakout.css` | `795d461800764cdcef272a615d70fae8b2fa555cfa7a86543a8db316232019a8` | `795d461800764cdcef272a615d70fae8b2fa555cfa7a86543a8db316232019a8` |
| `src/styles/app.css` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` |
| `src/share/gamepad-controls.ts` | `feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119` | `feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119` |
| `src/core/gamepad.ts` | `30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c` | `30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c` |
| `src/app/app.ts` | `ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de` | `ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de` |

## 同一采集场景

- 页面：`#/games/breakout?debug=1&seed=99`
- 主题 / 动效 / 语言 / 时区 / 时钟：dark / `prefers-reduced-motion: reduce` /
  `zh-CN` / `UTC` / 固定 `2026-12-22T12:00:00Z`
- 视口：桌面 Chromium `1440×1000`（DPR 1，截取视口）；手机 Chromium
  `320×640`（DPR 2、移动端 touch，整页截图，截图宽度 640）
- 手柄注入：页面脚本运行前覆盖 `navigator.getGamepads()`，返回一只 index 0、
  `connected: true`、`mapping: "standard"` 的标准手柄；按键按共享契约映射
  （A=0、Y=3、Start=9、左=14、右=15）。动作通过真实轮询路径
  （`requestAnimationFrame`）按下再松开，不触碰游戏内部状态。

| 场景 | 手柄动作 | Before 期望 | After 期望 |
| --- | --- | --- | --- |
| `ready` | 无（仅连接手柄） | 待开始，分数 0，无 `gamepad-hint` | 待开始，分数 0，唯一一处 `gamepad-hint` 在操作面板内 |
| `paused` | A（开始发球），Start（暂停） | 手柄动作被忽略：仍待开始，分数 0，无提示 | 先进行中，再显示已暂停；唯一一处 `gamepad-hint` 在操作面板内 |

两个阶段都断言：提示元素恰好 0（Before）或 1（After）处、文案与共享契约一致、
位于 `.breakout-panel` 内且紧跟既有 `.breakout-hint` 段落、视口尺寸正确、
`horizontalOverflow === 0` 且页面无 `pageerror` / console error。Before 手机整页
截图为 640×3770，After 为 640×3872，高度增加来自连接提示本身，水平溢出仍为 0；
未连接手柄时 `gamepad.test.ts` 断言 DOM 中不存在该元素。

## 截图与校验值

| 文件 | 像素 | 字节 | sha256 |
| --- | --- | --- | --- |
| `before-breakout-gamepad-ready-desktop-1440x1000.png` | 1440×1000 | 337602 | `40f1da0ff6a58e0fd7f7bad0bd10c0a08428d3c07bab4467a87b74338aa5ae49` |
| `before-breakout-gamepad-paused-desktop-1440x1000.png` | 1440×1000 | 337602 | `40f1da0ff6a58e0fd7f7bad0bd10c0a08428d3c07bab4467a87b74338aa5ae49` |
| `before-breakout-gamepad-ready-mobile-320x640.png` | 640×3770 | 595628 | `f888674ec8e399765097da2a65ad0caae9ea1201b66927875f37c8dcf869ba8b` |
| `before-breakout-gamepad-paused-mobile-320x640.png` | 640×3770 | 595628 | `f888674ec8e399765097da2a65ad0caae9ea1201b66927875f37c8dcf869ba8b` |
| `after-breakout-gamepad-ready-desktop-1440x1000.png` | 1440×1000 | 332274 | `2bb3a52d9971d48e23a1b848af30518658de5e7186f69cfbfc629aca0d4524b3` |
| `after-breakout-gamepad-paused-desktop-1440x1000.png` | 1440×1000 | 325607 | `b05ae5ad9198ae8b6f0c1eff507c76181454fd0c4128856d35fc02cf0aea6012` |
| `after-breakout-gamepad-ready-mobile-320x640.png` | 640×3872 | 613275 | `a1d6b0d99c744e9c890c2c379bdb8977e58b7bbb3788df56eac51b883ca9a73b` |
| `after-breakout-gamepad-paused-mobile-320x640.png` | 640×3872 | 598836 | `4c32e3c438eec83da297f35365138e7ef53a6b9f1373f237fb80a4a0145d3fa7` |

完整探针读数、浏览器版本（Chromium 156.0.8078.80）、环境指纹与阶段端口见
[`capture-report.json`](capture-report.json)。

## 复采命令

以下命令在仓库根目录、已安装依赖的 Linux 主机上执行；先准备两棵源码归档树
（容器看不到 `.git`），再经固定 Playwright 容器入口采集：

```bash
mkdir -p .plan/plan-1876-breakout-before .plan/plan-1876-breakout-after
git archive 66247d67693a92673e99701f32f1ce1f3ed90a95 | tar -x -C .plan/plan-1876-breakout-before
git archive 8b03f8b052cdb38e944f19c94abe497be98a453b | tar -x -C .plan/plan-1876-breakout-after
npm run screenshots:container -- evidence/plan-1876/breakout/capture.mjs
```

两棵归档树都由 `origin/main` 可达的提交展开，仅含 `origin/main` 的干净克隆即可复现；
历史提交 `ea5d8849` 只保留为 provenance 说明，不出现在复现命令中。

采集脚本：`evidence/plan-1876/breakout/capture.mjs`；默认 preview 端口为 `4870` / `4871`，
可用 `PREVIEW_PORT` 覆盖。采集脚本会在构建前校验上表全部源码 sha256，并校验
Before / After 的探针状态与整页尺寸，任一不一致都会失败退出。
