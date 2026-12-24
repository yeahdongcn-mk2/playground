# 2048 手柄输入与连接提示 Before / After 证据（Issue #1876，t3）

本目录是 Issue #1876 第 3 条子任务（2048 接入手柄）在固定容器里出的真实浏览器
Before / After 证据：同一个调试棋盘、同一个视口与主题下，向页面注入一只已连接的
标准手柄（`navigator.getGamepads` 返回 index 0、`mapping: "standard"` 的手柄），
比较 `main` 基线与本分支变更后页面的可见结果。

- **Before 基线**：`3d82e8f6f0cf3b87a7cc9902443e321a53b9b503`（`main`）。2048 尚未
  订阅 `GameServices.gamepad`：注入标准手柄后页面没有 `data-testid="gamepad-hint"`；
  在 READY 发送方向键（左）与 Start，界面仍是「准备开始」、分数 0。
- **After 变更**：`3d82e8f6f0cf3b87a7cc9902443e321a53b9b503`（`origin/main` 可达基线）
  加仓库内补丁 [`after-product.patch`](./after-product.patch)，重建历史 PR 分支产品提交
  `4fcaa682060e5c471da2db7e06a26e9e4e52baef`（本子任务实现提交）的同一产品树。
  2048 通过共享 `GamepadRuntime` 消费手柄动作：READY 下方向左即开始并合并到 60 分，
  Start 进入暂停；连接期间在既有操作面板内渲染唯一一处
  `data-testid="gamepad-hint"`，文案来自 `gamepadHintFor('2048')`：
  「方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始」。
  断开后该元素移除，未连接手柄时不存在（由 `src/games/2048/view.test.ts` 覆盖）。

`origin/main` 上没有产品树与 `4fcaa682` 完全相同的 squash 合并提交（`ba5c36b2` 还包含
期间俄罗斯方块手柄改动），因此按 #1908 约定，After 改为 main 可达基线 `3d82e8f6`
加仓库内可复现补丁 `after-product.patch`（sha256
`4f530d73b493f85fd348e341b71dca4a46150c7b43d86e2cb33d5ff89a296437`，包含
`src/games/2048/view.ts` 与 `src/games/2048/view.test.ts` 的零上下文 unified diff，
应用时带 `--unidiff-zero`）；应用后产品树摘要为
`94e8c215f2bcbe7fd91cccca726cd4ffa93bf5a0cb988e9cac06c1f8e225a5fa`（178 个产品文件），
与历史 `4fcaa682` 的产品树逐字节一致。历史提交只保留为 provenance 说明，不再作为
复现 pin。已提交 PNG 的字节、尺寸与 sha256 未变。

两棵产品树由宿主 `git archive` 取出同一 main 可达基线 `3d82e8f6`，After 再应用
`after-product.patch`，经 `vite build` 与 `generate-pwa.mjs` 真实生产构建后由
`vite preview` 提供页面；采集脚本在构建前按实际决定输入与提示的源码 sha256 钉住
两棵树，漂移即拒绝采集。

## 源码钉住（构建前校验 sha256）

| 文件 | Before（`3d82e8f6`） | After（`3d82e8f6` + `after-product.patch`） |
| --- | --- | --- |
| `src/games/2048/view.ts` | `157edaaf9b09cae677264a7ca861ae1738dca849a5190e846640733bd62991d5` | `88a1ee591518443e5dc62941b402a171fbed1673f40467ebac5401518ecf20ae` |
| `src/games/2048/scene.ts` | `668fc386ee55ba5f95e20e7379b1258b1bfc794d30d0dd3e0e89f1f8af35da27` | `668fc386ee55ba5f95e20e7379b1258b1bfc794d30d0dd3e0e89f1f8af35da27` |
| `src/games/2048/2048.css` | `80c21bcf98ef85c2d9571cd1593ee148b69e4d40b43816b1567355bd5dac3130` | `80c21bcf98ef85c2d9571cd1593ee148b69e4d40b43816b1567355bd5dac3130` |
| `src/styles/app.css` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` |
| `src/share/gamepad-controls.ts` | `feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119` | `feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119` |
| `src/core/gamepad.ts` | `30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c` | `30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c` |
| `src/app/app.ts` | `ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de` | `ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de` |

## 同一采集场景

- 页面：`#/games/2048?debug=1&board=<board>&seed=135`
- 主题 / 动效 / 语言 / 时区 / 时钟：dark / `prefers-reduced-motion: reduce` /
  `zh-CN` / `UTC` / 固定 `2026-12-22T12:00:00Z`
- 视口：桌面 Chromium `1440×1000`（DPR 1，截取视口）；手机 Chromium
  `320×640`（DPR 2、移动端 touch，整页截图，截图宽度 640）
- 手柄注入：页面脚本运行前覆盖 `navigator.getGamepads()`，返回一只 index 0、
  `connected: true`、`mapping: "standard"` 的标准手柄；按键按共享契约映射
  （A=0、Y=3、Start=9、左=14）。动作通过真实轮询路径（`requestAnimationFrame`）
  按下再松开，不触碰游戏内部状态。

| 场景 | 棋盘 | 手柄动作 | Before 期望 | After 期望 |
| --- | --- | --- | --- | --- |
| `ready` | `2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.` | 无（仅连接手柄） | 准备开始，分数 0，无 `gamepad-hint` | 准备开始，分数 0，唯一一处 `gamepad-hint` 在操作面板内 |
| `paused` | `2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.` | 左（开始 + 合并），Start（暂停） | 手柄动作被忽略：仍准备开始，分数 0，无提示 | 先进行中并得 60 分，再显示已暂停；唯一一处 `gamepad-hint` 在操作面板内 |

两个阶段都断言：提示元素恰好 0（Before）或 1（After）处、文案与共享契约一致、
位于 `.game-2048-panel` 内、视口尺寸正确、`horizontalOverflow === 0` 且页面无
`pageerror` / console error。640×3326 的 Before 手机整页截图与 640×3428 的
After 截图相比，高度增加来自连接提示本身，水平溢出仍为 0；未连接手柄时
`view.test.ts` 断言 DOM 中不存在该元素。

## 截图与校验值

| 文件 | 像素 | 字节 | sha256 |
| --- | --- | --- | --- |
| `before-2048-gamepad-ready-desktop-1440x1000.png` | 1440×1000 | 353809 | `f6e44a57c1291710d6f1f1ce7132612c59a916fe6a27fa01265cfe054afe2fcb` |
| `before-2048-gamepad-paused-desktop-1440x1000.png` | 1440×1000 | 349074 | `f26e676c15f388917c4b12d8c8f10a1d6ebe5e75af1c39f2994ff1b34ba97eb2` |
| `before-2048-gamepad-ready-mobile-320x640.png` | 640×3326 | 547493 | `b099a92025e6d065fb756c4ccd2f386ac53751bf1368c83a40cc616676164f51` |
| `before-2048-gamepad-paused-mobile-320x640.png` | 640×3326 | 542836 | `7a9a291c7b98071c9e8314caf904290acfada077e27e33291f3b6afc57925de0` |
| `after-2048-gamepad-ready-desktop-1440x1000.png` | 1440×1000 | 344147 | `85e1bdeed84ff81dbebfd3368411cf02df73e5c5b53b853dcd4bdf8236db8aae` |
| `after-2048-gamepad-paused-desktop-1440x1000.png` | 1440×1000 | 231272 | `55fac88d3752107dbd7e414e39d1fd117139a3d4a4c0b27b7626c85cefb936bf` |
| `after-2048-gamepad-ready-mobile-320x640.png` | 640×3428 | 562026 | `85b628c5994496b2a334288c5522ad90a51ef0681030a92c20c828d93734ef46` |
| `after-2048-gamepad-paused-mobile-320x640.png` | 640×3428 | 401615 | `8143804161399b7baa1df16c5d7da19933e5277a9517d68a25ab6649584b7f45` |

完整探针读数、浏览器版本（Chromium 156.0.8078.80）、环境指纹与阶段端口见
[`capture-report.json`](capture-report.json)。

## 复采命令

以下命令在仓库根目录、已安装依赖的 Linux 主机上执行；先准备两棵源码归档树
（容器看不到 `.git`），再经固定 Playwright 容器入口采集：

```bash
mkdir -p .plan/plan-1876-2048-before .plan/plan-1876-2048-after
git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1876-2048-before
git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1876-2048-after
git apply --unidiff-zero --directory=.plan/plan-1876-2048-after evidence/plan-1876/2048/after-product.patch
npm run screenshots:container -- evidence/plan-1876/2048/capture.mjs
```

两棵归档树都由 `origin/main` 可达的 `3d82e8f6` 展开，仅含 `origin/main` 的干净克隆
即可复现；After 再应用仓库内补丁 `after-product.patch` 重建历史 `4fcaa682` 的同一
产品树。历史提交只保留为 provenance 说明，不出现在复现命令中。

采集脚本：`evidence/plan-1876/2048/capture.mjs`；默认 preview 端口为 `4748` / `4749`，
可用 `PREVIEW_PORT` 覆盖。采集脚本会在构建前校验上表全部源码 sha256，并校验
Before / After 的探针状态与整页尺寸，任一不一致都会失败退出。
