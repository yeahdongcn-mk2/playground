# 打砖块操作面板与键盘暂停闭环 Before / After 证据（Issue #1690 t1）

本目录是 Issue #1690 第 0 条子任务（t1）键盘面板与暂停闭环改动要求的真实构建截图证据。改动把 `src/games/breakout/view.ts` 的操作面板 `<kbd>` 改由共享 `src/share/keyboard-controls.ts` 的 `keyboardKeycapFor` / `keyboardKeycapsFor('breakout')` 驱动，新增「`P` / `Esc` 暂停 / 继续」一行并给键帽加 `data-code`，同时在场景层补齐 `KeyP` / `Escape` 暂停与继续、`data-status="paused"`、共享 announcer 播报以及暂停遮罩与继续按钮。

- **Before 基线**：`9cd2abae4877eaff0b2b40a1585fc665993e63fc`（`main`）。操作面板只有「方向键 / 空格 Enter / `R` / 触屏」四行，`<kbd>` 为手写文案且没有 `data-code`；按 `P` 没有暂停行为，状态保持「进行中」，遮罩隐藏。
- **After 变更**：`758eb59c604a3be2f9daa9c8fa74d57925acce3c`（本任务产品提交）。操作面板 5 行，新增「`P` / `Esc` 暂停 / 继续」，9 个 `<kbd>` 都带共享表对应的 `data-code`；同一「开始 + 按 `P`」场景显示「已暂停」（`data-status="paused"`）、`PAUSED` 遮罩、继续按钮并播报「游戏已暂停」。本证据提交只更新证据目录、守卫单测与预算/基线文档，不改产品运行时代码，因此最终 head 的构建输入与 `758eb59c` 一致。

两棵提交源码树都由宿主 `git archive` 取出，经 `vite build` 与 `generate-pwa.mjs` 真实生产构建后由 `vite preview` 提供页面；采集脚本在构建前按操作面板、场景、样式与共享键位契约源码的 sha256 钉住两棵树（Before 尚无 `keyboard-controls.ts`），漂移即拒绝采集：

| 阶段 | 提交 | `view.ts` sha256 | `scene.ts` sha256 | `breakout.css` sha256 | `app.css` sha256 | `keyboard-controls.ts` sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| Before | `9cd2abae4877eaff0b2b40a1585fc665993e63fc` | `139b211b6dc775606238e1fde34155491c6c32ee817f547eadfe0fd8a96442e1` | `0221a935a2d5aa45e970b638103bcc1074660e975e36f33d511d132f4cef1c7e` | `795d461800764cdcef272a615d70fae8b2fa555cfa7a86543a8db316232019a8` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` | — |
| After | `758eb59c604a3be2f9daa9c8fa74d57925acce3c` | `f4146fadeb5b7c63e10e2e57d30af8a312c83a4bf39f715eb31425fce3de9339` | `aa8caf1cffb2728694848260ef5b4cb3fee507831d2b5e4943c35103e16b823a` | `795d461800764cdcef272a615d70fae8b2fa555cfa7a86543a8db316232019a8` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` | `b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a` |

## 同一采集场景

- 页面：`#/games/breakout?debug=1&seed=99&steps=0`
- 主题 / 动效 / 语言 / 时区 / 时钟：dark / `prefers-reduced-motion: reduce` / `zh-CN` / `UTC` / 固定 `2026-12-22T12:00:00Z`
- 视口：桌面 Chromium `1440×1000`（DPR 1，截取视口）；手机 Chromium `320×640`（DPR 2、移动端 touch，整页截图，PNG 宽 640）
- 引擎：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` 的 Chromium 156.0.8078.80
- 断言：状态 / `data-status` / 得分 / 生命 / 关卡 / announcer / overlay 显隐与文案 / 主按钮文案 / 操作面板逐行键帽与动作文案 / `data-code` 集合 / 视口 / 无横向溢出 / 0 个页面错误；每张 PNG 实际尺寸、字节与 sha256 也写入 [`capture-report.json`](capture-report.json)

> 复现说明：8 张 PNG 由固定容器中的真实构建采集。重拍时即使源码树、视口与场景状态完全不变，PNG 的压缩编码字节也可能与已提交版本不同（解码后的像素可完全一致），因此本目录以提交的 PNG 与 [`capture-report.json`](capture-report.json) 记录的字节、sha256 为准，守卫单测严格校验这些提交字节。

| 场景 | 操作 | Before 可观察结果 | After 可观察结果 |
| --- | --- | --- | --- |
| `ready` | 打开 debug 对局，停在 READY | 状态「待开始」，面板 4 行，`data-code` 为 0 个 | 状态相同，面板 5 行，新增「P Esc 暂停 / 继续」，9 个键帽都有 `data-code` |
| `paused` | 打开 debug 对局，按 `Space` 发球并等待固定步 `steps=0` 完成，再按 `KeyP` | 状态保持「进行中」（`data-status="running"`），announcer 为「游戏开始」，遮罩隐藏 | 状态变为「已暂停」（`data-status="paused"`），announcer 为「游戏已暂停」，遮罩显示 `PAUSED` / 「已暂停」/「按 P、Esc、空格或点击按钮继续。」，主按钮为「继续游戏」并持有焦点 |

> 备注：`ready` 记录的 `primaryFocused` 如实反映真实页面焦点；应用路由会在 `game.mount` 后聚焦路由视图，覆盖 view 层的 ready 主按钮初始焦点（view 层焦点由单测覆盖，应用层顺序见 follow-up #1767）。`paused` 记录的继续主按钮在桌面与手机视口都持有焦点。

## 文件清单

### Before（`9cd2abae`）

| 场景 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| ready | desktop-1440x1000 | [`before-breakout-ready-desktop-1440x1000.png`](./before-breakout-ready-desktop-1440x1000.png) | 1440×1000 | 357622 | `59d8d1bbf81a160cfdb2f56763eee8058c1284abfff31830fc9be730284ba5f1` |
| paused | desktop-1440x1000 | [`before-breakout-paused-desktop-1440x1000.png`](./before-breakout-paused-desktop-1440x1000.png) | 1440×1000 | 247026 | `0682e13ca9836309881cba8ceea01f4909d859a93bcdc0dbb075efeb4324612e` |
| ready | mobile-320x640 | [`before-breakout-ready-mobile-320x640.png`](./before-breakout-ready-mobile-320x640.png) | 640×3652 | 584038 | `4c320b3fc513e8601d1f18341cf86319687fea0d240af6499d3d40db934ff69c` |
| paused | mobile-320x640 | [`before-breakout-paused-mobile-320x640.png`](./before-breakout-paused-mobile-320x640.png) | 640×3652 | 400611 | `c58e83624e7d93010425304ff3b2bc726981087b2993fa642f11e2e2871e65c8` |

### After（`758eb59c`）

| 场景 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| ready | desktop-1440x1000 | [`after-breakout-ready-desktop-1440x1000.png`](./after-breakout-ready-desktop-1440x1000.png) | 1440×1000 | 336966 | `181c587c2b0bb8db37fc0028a65aeb1be2450c45808508757548b177970c11a0` |
| paused | desktop-1440x1000 | [`after-breakout-paused-desktop-1440x1000.png`](./after-breakout-paused-desktop-1440x1000.png) | 1440×1000 | 330245 | `ee065ad96cd9125689d359ccd4a882b9412d777d23c2a1c28a35b47ae50662d1` |
| ready | mobile-320x640 | [`after-breakout-ready-mobile-320x640.png`](./after-breakout-ready-mobile-320x640.png) | 640×3770 | 594336 | `b58ca04e9b626c7afebf8e9ef3fb0fdf0f4af6b765fc4a0e201c4c467b9f5fcf` |
| paused | mobile-320x640 | [`after-breakout-paused-mobile-320x640.png`](./after-breakout-paused-mobile-320x640.png) | 640×3770 | 580189 | `fde45bbf20b4507de242beb850adefc1f4fb9d32387d2eb3cc4cc120b961d280` |

## 守卫与复现

守卫单测：[`tests/unit/evidence-plan-1690-classic-breakout.test.ts`](../../tests/unit/evidence-plan-1690-classic-breakout.test.ts) 校验本目录文件清单、README 链接与尺寸/字节/sha256、PNG 非空与 IHDR 尺寸、`capture-report.json` 的 Before/After 归属和源码 sha256 记录一致。

采集脚本：[`capture.mjs`](capture.mjs)。从包含本目录的工作树复现（两个归档源码树放在 gitignored 的 `.plan/` 下）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1690-classic-breakout-before .plan/plan-1690-classic-breakout-after
git archive 9cd2abae4877eaff0b2b40a1585fc665993e63fc | tar -x -C .plan/plan-1690-classic-breakout-before
git archive 758eb59c604a3be2f9daa9c8fa74d57925acce3c | tar -x -C .plan/plan-1690-classic-breakout-after
npm run screenshots:container -- evidence/plan-1690-classic-breakout/capture.mjs
```
