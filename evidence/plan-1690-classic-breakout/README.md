# 打砖块操作面板与键盘暂停闭环 Before / After 证据（Issue #1690 t1）

本目录是 Issue #1690 第 0 条子任务（t1）键盘面板与暂停闭环改动要求的真实构建截图证据。改动把 `src/games/breakout/view.ts` 的操作面板 `<kbd>` 改由共享 `src/share/keyboard-controls.ts` 的 `keyboardKeycapFor` / `keyboardKeycapsFor('breakout')` 驱动，新增「`P` / `Esc` 暂停 / 继续」一行并给键帽加 `data-code`，同时在场景层补齐 `KeyP` / `Escape` 暂停与继续、`data-status="paused"`、共享 announcer 播报以及暂停遮罩与继续按钮。`src/app/app.ts` 另在 `game.mount` 与联机房间挂载后仅在当前焦点不在路由视图内时才聚焦视图，保留游戏视图给 ready 主按钮设置的初始焦点（follow-up #1767）。

- **Before 基线**：`9cd2abae4877eaff0b2b40a1585fc665993e63fc`（`main`）。操作面板只有「方向键 / 空格 Enter / `R` / 触屏」四行，`<kbd>` 为手写文案且没有 `data-code`；按 `P` 没有暂停行为，状态保持「进行中」，遮罩隐藏；应用路由在 `game.mount` 后无条件聚焦路由视图，`ready` 的主按钮不持有焦点。
- **After 变更**：`46026c88548e67a2fc80097c8543f713e45b6959`（固定历史归档树，`origin/main` 可达的 squash 合并提交，产品树与历史 PR 分支提交 `93c2af37782671bde0459954bd8bf00675ddc3e3`（仅作 provenance 说明，不再用于复现命令）一致；包含 `5c4502f0` 的 ready 主按钮焦点修复与 `eb7e5795` 的等价合并，`src/app/app.ts` 另接入共享手柄服务下发，不改变本页可见行为）。操作面板 5 行，新增「`P` / `Esc` 暂停 / 继续」，9 个 `<kbd>` 都带共享表对应的 `data-code`；同一「开始 + 按 `P`」场景显示「已暂停」（`data-status="paused"`）、`PAUSED` 遮罩、继续按钮并播报「游戏已暂停」；路由挂载后保留视图内焦点，`ready` 与 `paused` 的主按钮在桌面与手机视口都持有焦点。

两棵提交源码树都由宿主 `git archive` 取出，经 `vite build` 与 `generate-pwa.mjs` 真实生产构建后由 `vite preview` 提供页面；采集脚本在构建前按操作面板、场景、样式、共享键位契约与 `src/app/app.ts` 源码的 sha256 钉住两棵归档树（Before 尚无 `keyboard-controls.ts`），漂移即拒绝采集：

| 阶段 | 提交 | `view.ts` sha256 | `scene.ts` sha256 | `breakout.css` sha256 | `app.css` sha256 | `keyboard-controls.ts` sha256 | `app.ts` sha256 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Before | `9cd2abae4877eaff0b2b40a1585fc665993e63fc` | `139b211b6dc775606238e1fde34155491c6c32ee817f547eadfe0fd8a96442e1` | `0221a935a2d5aa45e970b638103bcc1074660e975e36f33d511d132f4cef1c7e` | `795d461800764cdcef272a615d70fae8b2fa555cfa7a86543a8db316232019a8` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` | — | `632f8dacbf07eb77fdcab3a65d2fcd80c25c5c5c509ea2e639dd18cf0e3f4ad7` |
| After | `46026c88548e67a2fc80097c8543f713e45b6959` | `f4146fadeb5b7c63e10e2e57d30af8a312c83a4bf39f715eb31425fce3de9339` | `aa8caf1cffb2728694848260ef5b4cb3fee507831d2b5e4943c35103e16b823a` | `795d461800764cdcef272a615d70fae8b2fa555cfa7a86543a8db316232019a8` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` | `b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a` | `ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de` |

## 同一采集场景

- 页面：`#/games/breakout?debug=1&seed=99&steps=0`
- 主题 / 动效 / 语言 / 时区 / 时钟：dark / `prefers-reduced-motion: reduce` / `zh-CN` / `UTC` / 固定 `2026-12-22T12:00:00Z`
- 视口：桌面 Chromium `1440×1000`（DPR 1，截取视口）；手机 Chromium `320×640`（DPR 2、移动端 touch，整页截图，PNG 宽 640）
- 引擎：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` 的 Chromium 156.0.8078.80
- 断言：状态 / `data-status` / 得分 / 生命 / 关卡 / announcer / overlay 显隐与文案 / 主按钮文案与焦点 / 操作面板逐行键帽与动作文案 / `data-code` 集合 / 视口 / 无横向溢出 / 0 个页面错误；每张 PNG 实际尺寸、字节与 sha256 也写入 [`capture-report.json`](capture-report.json)

> 复现说明：8 张 PNG 由固定容器中的真实构建采集。重拍时即使源码树、视口与场景状态完全不变，PNG 的压缩编码字节也可能与已提交版本不同（解码后的像素可完全一致），因此本目录以提交的 PNG 与 [`capture-report.json`](capture-report.json) 记录的字节、sha256 为准，守卫单测严格校验这些提交字节。

| 场景 | 操作 | Before 可观察结果 | After 可观察结果 |
| --- | --- | --- | --- |
| `ready` | 打开 debug 对局，停在 READY | 状态「待开始」，面板 4 行，`data-code` 为 0 个，主按钮为「开始游戏」但不持有焦点 | 状态相同，面板 5 行，新增「P Esc 暂停 / 继续」，9 个键帽都有 `data-code`，主按钮为「开始游戏」并持有焦点 |
| `paused` | 打开 debug 对局，按 `Space` 发球并等待固定步 `steps=0` 完成，再按 `KeyP` | 状态保持「进行中」（`data-status="running"`），announcer 为「游戏开始」，遮罩隐藏 | 状态变为「已暂停」（`data-status="paused"`），announcer 为「游戏已暂停」，遮罩显示 `PAUSED` / 「已暂停」/「按 P、Esc、空格或点击按钮继续。」，主按钮为「继续游戏」并持有焦点 |

> 备注：`ready` 与 `paused` 记录的 `primaryFocused` 来自真实页面的 `document.activeElement`。Before 的 `ready` 主按钮不持有焦点：应用路由会在 `game.mount` 后聚焦路由视图，覆盖 view 层的初始焦点（follow-up #1767）；After 修复后仅当焦点不在当前视图内时才聚焦视图，因此 `ready` 与 `paused` 的主按钮在桌面与手机视口都持有焦点。

## 文件清单

### Before（`9cd2abae`）

| 场景 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| ready | desktop-1440x1000 | [`before-breakout-ready-desktop-1440x1000.png`](./before-breakout-ready-desktop-1440x1000.png) | 1440×1000 | 357622 | `59d8d1bbf81a160cfdb2f56763eee8058c1284abfff31830fc9be730284ba5f1` |
| paused | desktop-1440x1000 | [`before-breakout-paused-desktop-1440x1000.png`](./before-breakout-paused-desktop-1440x1000.png) | 1440×1000 | 247026 | `0682e13ca9836309881cba8ceea01f4909d859a93bcdc0dbb075efeb4324612e` |
| ready | mobile-320x640 | [`before-breakout-ready-mobile-320x640.png`](./before-breakout-ready-mobile-320x640.png) | 640×3652 | 584038 | `4c320b3fc513e8601d1f18341cf86319687fea0d240af6499d3d40db934ff69c` |
| paused | mobile-320x640 | [`before-breakout-paused-mobile-320x640.png`](./before-breakout-paused-mobile-320x640.png) | 640×3652 | 400611 | `c58e83624e7d93010425304ff3b2bc726981087b2993fa642f11e2e2871e65c8` |

### After（`46026c88`）

| 场景 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| ready | desktop-1440x1000 | [`after-breakout-ready-desktop-1440x1000.png`](./after-breakout-ready-desktop-1440x1000.png) | 1440×1000 | 337602 | `40f1da0ff6a58e0fd7f7bad0bd10c0a08428d3c07bab4467a87b74338aa5ae49` |
| paused | desktop-1440x1000 | [`after-breakout-paused-desktop-1440x1000.png`](./after-breakout-paused-desktop-1440x1000.png) | 1440×1000 | 330245 | `ee065ad96cd9125689d359ccd4a882b9412d777d23c2a1c28a35b47ae50662d1` |
| ready | mobile-320x640 | [`after-breakout-ready-mobile-320x640.png`](./after-breakout-ready-mobile-320x640.png) | 640×3770 | 595628 | `f888674ec8e399765097da2a65ad0caae9ea1201b66927875f37c8dcf869ba8b` |
| paused | mobile-320x640 | [`after-breakout-paused-mobile-320x640.png`](./after-breakout-paused-mobile-320x640.png) | 640×3770 | 580189 | `fde45bbf20b4507de242beb850adefc1f4fb9d32387d2eb3cc4cc120b961d280` |

## 守卫与复现

守卫单测：[`tests/unit/evidence-plan-1690-classic-breakout.test.ts`](../../tests/unit/evidence-plan-1690-classic-breakout.test.ts) 校验本目录文件清单、README 链接与尺寸/字节/sha256、PNG 非空与 IHDR 尺寸、`capture-report.json` 的 Before/After 归属和源码 sha256 记录一致。

### 源码钉住范围

本目录的源码哈希只作为历史 provenance 保留在 README 的源码哈希表、[`capture-report.json`](capture-report.json) 的 `provenance` 与 [`capture.mjs`](capture.mjs) 对归档树的 sha256 校验中，用来锁定固定 Before / After 归档树（`9cd2abae` 与 `46026c88`）：采集脚本在构建前仍按这些哈希拒绝漂移的归档树，PNG 尺寸与 sha256 校验也保持不变。

上表的 `src/games/breakout/view.ts`、`src/games/breakout/scene.ts`、`src/games/breakout/breakout.css`、`src/styles/app.css`、`src/share/keyboard-controls.ts` 与 `src/app/app.ts` 的 sha256 只属于固定 Before / After 归档树（`9cd2abae` 与 `46026c88`）的历史 provenance：采集脚本构建前校验的是两棵归档树里的这些文件，其 sha256 不随当前工作树变化。历史 PR 分支提交 `93c2af37782671bde0459954bd8bf00675ddc3e3` 仅作 provenance 说明，不再出现在复现命令中。

当前产品源码不再钉在历史 After 哈希上：上述 `src/games/breakout/view.ts`、`src/games/breakout/scene.ts`、`src/games/breakout/breakout.css`、`src/styles/app.css`、`src/share/keyboard-controls.ts` 与 `src/app/app.ts` 会继续随功能演进。继续要求当前源码与 `46026c88` 逐字节相同会让任何触及这些文件的改动都红测；按 #1892 的建议，参考 #1889 与 #1890 对 `src/app/app.ts` 的同类处理，本守卫只保留历史归档证据校验，不再对当前 `src/` 产品源码做 sha256 比较。

后续打砖块视图、场景、样式与共享键位契约改动（例如手柄输入接线）以及 app 外壳改动（例如 `GameServices` 接线）无需重采本目录证据或同步守卫；键盘操作面板、暂停闭环与手柄输入由 [`src/games/breakout/view.test.ts`](../../src/games/breakout/view.test.ts)、[`src/games/breakout/scene.test.ts`](../../src/games/breakout/scene.test.ts) 与 [`src/games/breakout/gamepad.test.ts`](../../src/games/breakout/gamepad.test.ts) 覆盖，挂载后的 ready 主按钮焦点行为由 [`src/app/app.test.ts`](../../src/app/app.test.ts) 覆盖。仅修改上述打砖块或 app 产品源码的 PR 仍按现有 UI 路径规则在正文提供固定到 commit SHA 的 Before / After 证据链接，但不再被迫改动 `evidence/**`。

采集脚本：[`capture.mjs`](capture.mjs)。从包含本目录的工作树复现（两个归档源码树放在 gitignored 的 `.plan/` 下）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1690-classic-breakout-before .plan/plan-1690-classic-breakout-after
git archive 9cd2abae4877eaff0b2b40a1585fc665993e63fc | tar -x -C .plan/plan-1690-classic-breakout-before
git archive 46026c88548e67a2fc80097c8543f713e45b6959 | tar -x -C .plan/plan-1690-classic-breakout-after
npm run screenshots:container -- evidence/plan-1690-classic-breakout/capture.mjs
```
