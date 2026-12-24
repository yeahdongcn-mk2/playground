# PR #1740 评审修复 Before / After 截图证据（#1690/t3）

本目录是 [PR #1740](https://github.com/yeahdongcn-mk2/playground/pull/1740) 评审修复的真实浏览器截图证据，对应源 Issue #1690 的第 2 条子任务（t3，2048 操作面板接入共享键盘契约并补齐键盘闭环）。

评审要求对比修复前的真实界面与修复后的真实界面。这里固定同一场景、视口、主题、语言、时区和时钟，分别从两个不可变 revision 的生产源码启动 Vite 开发服务器，由固定 Playwright 容器内的 Chromium 采集：

- **Before 基线**：`3a3f4e7176f06a837404ced44a5667964bab6ec3`（PR #1740 分支的基线 `main`，含合并的 PR #1731）。操作面板只有方向键 / 触屏 / `R` 三行；没有空格 / Enter 开始 / 继续行与 `P` / Esc 暂停 / 继续行；`P` 键在后台没有暂停逻辑。
- **After 修复**：`cd9f75c942502e9019313b30e2c48d28ff0e3798`（`origin/main` 可达的 PR #1740 squash 合并提交，产品树与历史 PR 分支提交 `07384377dff20d61bc3f3d285abc16b23f8a58b1`（仅作 provenance 说明，不再用于复现命令）一致）。操作面板由 `src/share/keyboard-controls.ts` 的共享契约生成，新增「空格 Enter 开始 / 继续」与「P Esc 暂停 / 继续」两行；方向键帽仍按 `W A S D` 排列；`P` 键把进行中的一局切到「已暂停」。

Before / After 两个 revision 的截图文件都在本目录内；PR 描述中的证据链接固定到包含本目录的证据提交 SHA，不使用分支名。

## 场景与可见结果

两个场景共用 `#/games/2048` 路由、`seed=135`、深色主题、zh-CN、UTC、固定时钟 `2026-12-22T12:00:00Z`、`reducedMotion: reduce`、DPR 1 与 Chromium 156。

| 场景 | 操作 | Before 可观察结果 | After 可观察结果 |
| --- | --- | --- | --- |
| `ready` | 打开 `?debug=1&board=2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.&seed=135`，停在 READY | 状态「准备开始」，overlay 显示「合并出 2048」，面板 3 行（方向键 / 触屏 / `R`） | 状态与 overlay 相同，面板 5 行，新增「空格 Enter 开始 / 继续」与「P Esc 暂停 / 继续」；方向行仍显示 `↑ ↓ ← → / W A S D` |
| `paused` | 打开 `?debug=1&board=2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.&seed=135`，按 `ArrowLeft` 开始并合并（得分 60），再按 `KeyP` | 没有暂停逻辑：状态保持「进行中」，announcer 保持「游戏开始」，得分 60，overlay 隐藏 | 状态变为「已暂停」，announcer 为「游戏已暂停」，得分保持 60，overlay 隐藏；面板 5 行 |

桌面视口 `1440×1000` 截取视口区域；窄视口 `320×640` 使用整页截图，确保操作面板完整可见（新增两行后整页高度从 1544 变为 1663，宽度不变）。

## 文件清单

所有截图的尺寸、字节数、sha256、页面探测结果与采集环境也记录在 [`capture-report.json`](capture-report.json)。

### Before（基线 `3a3f4e71`）

| 场景 | 视口 | 文件 | 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| ready | 1440×1000 | [`before-2048-ready-1440x1000.png`](before-2048-ready-1440x1000.png) | 1440×1000 | 391193 | `acd500bedf861bd4f621e1e8407eb594998042b3629091032b2ab41827dc0a52` |
| ready | 320×640 整页 | [`before-2048-ready-320x640.png`](before-2048-ready-320x640.png) | 320×1544 | 196104 | `8e52121daddc1486b982f820ce2fffa0774b8f34468ee5f1e4a0cf4627646122` |
| paused | 1440×1000 | [`before-2048-paused-1440x1000.png`](before-2048-paused-1440x1000.png) | 1440×1000 | 270585 | `e3e75630970d90c3916f6f348f9283dc16df9de1dff5a6308b0982ea3cc53a81` |
| paused | 320×640 整页 | [`before-2048-paused-320x640.png`](before-2048-paused-320x640.png) | 320×1544 | 142576 | `ccff776248f36df07767ef7b2ef196537b79c06eb771113bd77fb322e8526bba` |

### After（修复 `cd9f75c9`）

| 场景 | 视口 | 文件 | 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| ready | 1440×1000 | [`after-2048-ready-1440x1000.png`](after-2048-ready-1440x1000.png) | 1440×1000 | 363417 | `7a91bb6cbd9ae6deea6c8022978583ca6df0ea798902ccbfde8fb01fe7cdbd7c` |
| ready | 320×640 整页 | [`after-2048-ready-320x640.png`](after-2048-ready-320x640.png) | 320×1663 | 200734 | `0075b2d20bb6591a2f9e8e525f7256ae4977c4614444afae448646a15126c87a` |
| paused | 1440×1000 | [`after-2048-paused-1440x1000.png`](after-2048-paused-1440x1000.png) | 1440×1000 | 241235 | `c23df55279eb7ba3e07ba36acc1bb4f8340f107bb098f9d156989ffb02d80f87` |
| paused | 320×640 整页 | [`after-2048-paused-320x640.png`](after-2048-paused-320x640.png) | 320×1663 | 147434 | `a46506623cb9539a97be5c0d0daf40b457aba057b7ef421a103e9a80b28cf165` |

## 采集与验证

采集脚本：[`capture.mjs`](capture.mjs)。脚本先校验归档源码的 phase 标记（Before 不含 `keyboardPanelHtml` 且保留旧 `<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>`；After 含共享面板、`DIRECTION_LETTER_CODES = ['KeyW', 'KeyA', 'KeyS', 'KeyD']` 与 `keyboardCodeFor`），避免把旧树或错树误标成某一阶段。

每张截图写入前都会对真实页面断言：

- 状态文本、得分、announcer、overlay 显隐与场景预期一致；
- 操作面板的每一行键帽与动作文案逐项匹配该 phase 的预期（Before 3 行 / After 5 行）；
- 视口尺寸、PNG 实际宽高与整页/视口模式一致，且无横向溢出、无页面 error / console error；
- 截图通过 `captureScreenshot(..., { stable: true })` 采稳定帧并记录 sha256；两张 Before 与两张 After 截图均非空白，页面对比存在预期可见差异。

固定采集环境：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，`linux/amd64`，Chromium `156.0.8078.80`，`CAPTURE_TARGET=desktop`，DPR 1，dark，zh-CN，UTC，reduced motion。

从包含本目录的工作树复现（两个归档源码树放在 gitignored 的 `.plan/` 下）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1690-fix-0-2048-before .plan/plan-1690-fix-0-2048-after
git archive 3a3f4e7176f06a837404ced44a5667964bab6ec3 | tar -x -C .plan/plan-1690-fix-0-2048-before
git archive cd9f75c942502e9019313b30e2c48d28ff0e3798 | tar -x -C .plan/plan-1690-fix-0-2048-after
npm run screenshots:container -- evidence/plan-1690-fix-0-2048/capture.mjs --phase before
npm run screenshots:container -- evidence/plan-1690-fix-0-2048/capture.mjs --phase after
```

## 守卫

守卫单测：[`tests/unit/evidence-plan-1690-fix-0-2048.test.ts`](../../tests/unit/evidence-plan-1690-fix-0-2048.test.ts) 校验本目录文件清单、PNG 尺寸 / 字节 / sha256、README 表格、`capture-report.json` provenance、面板行与状态，以及复现 pin 从 `origin/main` 可达。
