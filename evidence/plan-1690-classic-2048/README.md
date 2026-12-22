# 2048 操作面板与键盘暂停闭环 Before / After 证据（Issue #1690）

本目录是 Issue #1690 在最新 `main` 上重落 2048 键盘闭环（取代冲突的旧 PR #1740）的真实构建截图证据。改动把 `src/games/2048/view.ts` 的操作面板 `<kbd>` 改由共享 `src/share/keyboard-controls.ts` 的 `keyboardKeycapFor` / `keyboardKeycapsFor('2048')` 驱动，新增「空格 / Enter 开始 / 继续」与「P / Esc 暂停 / 继续」两行，并补齐 `P` / `Esc` 暂停与继续的键盘闭环。

- **Before 基线**：`9cd2abae4877eaff0b2b40a1585fc665993e63fc`（`main`）。操作面板只有方向键 / 触屏 / `R` 三行；按 `P` 没有暂停行为，状态保持「进行中」。
- **After 变更**：`64b0516d839445f0f1210a0b8b42395af957d708`（本任务产品提交；`src/games/2048/view.ts` 在该提交后未再变化，证据于 `f7e7a398dea6261c35be3e0c84a1992d403923ef` 重新采集）。操作面板 5 行，方向键帽仍按 `W A S D` 排列；同一「开始 + ArrowLeft 合并 + P」场景显示「已暂停」并播报「游戏已暂停」。

两棵提交源码树都由宿主 `git archive` 取出，经 `vite build` 与 `generate-pwa.mjs` 真实生产构建后由 `vite preview` 提供页面；采集脚本在构建前按 `src/games/2048/view.ts` 的 sha256 钉住两棵树（Before `3d1b1348b7974773dafdf18b629f8a77186ef8c871e5ab0612202eee8c41bf40`，After `157edaaf9b09cae677264a7ca861ae1738dca849a5190e846640733bd62991d5`），漂移即拒绝采集。

## 同一采集场景

- 页面：`#/games/2048?debug=1&board=<board>&seed=135`
- 主题 / 动效 / 语言 / 时区 / 时钟：dark / `prefers-reduced-motion: reduce` / `zh-CN` / `UTC` / 固定 `2026-12-22T12:00:00Z`
- 视口：桌面 Chromium `1440×1000`（DPR 1，截取视口）；手机 Chromium `320×640`（DPR 2、移动端 touch，整页截图，PNG 宽 640）
- 引擎：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` 的 Chromium 156.0.8078.80
- 断言：状态 / `data-status` / 得分 / announcer / overlay 显隐 / 操作面板逐行键帽与动作文案 / 视口 / 无横向溢出 / 0 个页面错误；每张 PNG 实际尺寸与 sha256 也写入 [`capture-report.json`](capture-report.json)

| 场景 | 操作 | Before 可观察结果 | After 可观察结果 |
| --- | --- | --- | --- |
| `ready` | 打开 `?debug=1&board=2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.&seed=135`，停在 READY | 状态「准备开始」，面板 3 行（方向键 / 触屏 / `R`） | 状态相同，面板 5 行，新增「空格 Enter 开始 / 继续」与「P Esc 暂停 / 继续」 |
| `paused` | 打开 `?debug=1&board=2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.&seed=135`，按 `ArrowLeft` 开始并合并（得分 60），再按 `KeyP` | 状态保持「进行中」（`data-status="playing"`），announcer 为「游戏开始」，得分 60，overlay 隐藏 | 状态变为「已暂停」（`data-status="paused"`），announcer 为「游戏已暂停」，得分 60，overlay 隐藏 |

## 文件清单

### Before（`9cd2abae`）

| 场景 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| ready | desktop-1440x1000 | [`before-2048-ready-desktop-1440x1000.png`](before-2048-ready-desktop-1440x1000.png) | 1440×1000 | 381154 | `7625863edc06c474d609c49cdd464b428ab74bdc099db408b2895b4529e54ada` |
| paused | desktop-1440x1000 | [`before-2048-paused-desktop-1440x1000.png`](before-2048-paused-desktop-1440x1000.png) | 1440×1000 | 270585 | `e3e75630970d90c3916f6f348f9283dc16df9de1dff5a6308b0982ea3cc53a81` |
| ready | mobile-320x640 | [`before-2048-ready-mobile-320x640.png`](before-2048-ready-mobile-320x640.png) | 640×3088 | 536868 | `4b6ec1bc9045dff865d0e0920f2024232c147e08cfa2d71de93468d89458462c` |
| paused | mobile-320x640 | [`before-2048-paused-mobile-320x640.png`](before-2048-paused-mobile-320x640.png) | 640×3088 | 378135 | `adfda928b9826025495fbb2ec66dd23490e4a373d79ff1df7cacc2631de0e957` |

### After（`64b0516d`）

| 场景 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| ready | desktop-1440x1000 | [`after-2048-ready-desktop-1440x1000.png`](after-2048-ready-desktop-1440x1000.png) | 1440×1000 | 352741 | `0111149f9f99d482a42dffb4ece1de0521c496317be9bdb62a0d496d9374f377` |
| paused | desktop-1440x1000 | [`after-2048-paused-desktop-1440x1000.png`](after-2048-paused-desktop-1440x1000.png) | 1440×1000 | 241243 | `e01f50487a18a38e1a80cd67b5dbdb5cf0cdaff25d2fb98cc114c37ddc3da4b0` |
| ready | mobile-320x640 | [`after-2048-ready-mobile-320x640.png`](after-2048-ready-mobile-320x640.png) | 640×3326 | 546256 | `d4a7de3a96571f40c5f4cd81ca9ae620cf73080ddbb4e5b31e2efbb97d7da950` |
| paused | mobile-320x640 | [`after-2048-paused-mobile-320x640.png`](after-2048-paused-mobile-320x640.png) | 640×3326 | 387225 | `0eb046a425c1d372af7e9e831aa6e1f0998dc5b80ff0d68c865c86094f3e0b1c` |

## 采集与验证

采集脚本：[`capture.mjs`](capture.mjs)。从包含本目录的工作树复现（两个归档源码树放在 gitignored 的 `.plan/` 下）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1690-classic-2048-before .plan/plan-1690-classic-2048-after
git archive 9cd2abae4877eaff0b2b40a1585fc665993e63fc | tar -x -C .plan/plan-1690-classic-2048-before
git archive 64b0516d839445f0f1210a0b8b42395af957d708 | tar -x -C .plan/plan-1690-classic-2048-after
npm run screenshots:container -- evidence/plan-1690-classic-2048/capture.mjs
```
