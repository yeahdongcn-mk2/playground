# Snake control-panel keycaps Before / After（PR #1738 / Issue #1690 t1 评审修复）

本目录是 PR #1738 评审意见第 4 条要求的 Before / After 视觉证据。改动路径 `src/games/snake/snake-view.ts` 的操作面板由共享 `src/share/keyboard-controls.ts` 的 `keyboardKeycapFor` / `keyboardKeycapsFor('snake')` 驱动，可见键帽文案与基线逐字一致，因此两张 PNG 在相同场景 / 视口 / 主题 / 状态下字节完全相同；差异在 DOM 与行为：After 的 13 个 `<kbd>` 均带共享 `data-code`，键盘闭环与播报行为由 `src/games/snake/scene.test.ts` 与 `src/games/snake/snake-view.test.ts` 覆盖。

- Before 基线（`main`）：`87c21ecdcbfb31d7c574c82c9138398b9c26ad7f`
  - `src/games/snake/snake-view.ts` sha256 `fb53a263b7cd31744537a3c2026242199708b97856b9b982f8846ea208004b01`
  - 面板 `<kbd>` 手写文案，无 `data-code`（`sharedDataCodeCount: 0`）
- After 变更提交（`origin/main` 可达的 PR #1738 squash 合并提交，产品树与历史 PR 分支提交 `0bb00fd21a6700a3de1d87c18caa2a6a2bb7e033`（仅作 provenance 说明，不再用于复现命令）一致）：`65ede0cda997507f9a016092fdb60b3103b8594c`
  - `src/games/snake/snake-view.ts` sha256 `05badd9794ffda644d0317a40b4a14da1b4a814853c37be9cddccfe61c2a5f0f`
  - 面板键帽来自共享表，13 个 `<kbd>` 均带 `data-code`（`sharedDataCodeCount: 13`）

## 同一采集场景

- 真实构建：从两个提交的 `git archive` 树各自 `vite build` + `generate-pwa.mjs`，容器内 `vite preview` 提供页面
- 页面：`#/games/snake?debug=1&food=11,10`（ready 状态，固定首果）
- 主题 / 动效 / 语言 / 时区：dark / `prefers-reduced-motion: reduce` / `zh-CN` / `UTC`
- 视口：
  - 桌面 Chromium `1440×1000`（DPR 1），整页 `1440×1246`
  - 手机 Chromium `320×640`（DPR 2，移动端 touch），整页 `640×3728`
- 引擎：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` 的 Chromium 156
- 断言：`status=ready`、ready 覆盖层可见、操作面板可见、13 个键帽顺序为 `↑ ← ↓ → W A S D 空格 Enter P Esc R`、无横向溢出、0 个页面错误；Before 无 `data-code`、After 13 个 `data-code`

## Before

| 文件 | PNG 尺寸 | sha256 |
| --- | --- | --- |
| [before-snake-controls-desktop-1440x1000.png](before-snake-controls-desktop-1440x1000.png) | 1440×1246 | `cedd59cdb419e053356ba86b575457af1d28abb9e21fb0bba0bb8575ddd23842` |
| [before-snake-controls-mobile-320x640.png](before-snake-controls-mobile-320x640.png) | 640×3728 | `4553ded772220e18030fef84f38384dc7f73ff23a2096a66244038f5ad6e3e05` |

## After

| 文件 | PNG 尺寸 | sha256 |
| --- | --- | --- |
| [after-snake-controls-desktop-1440x1000.png](after-snake-controls-desktop-1440x1000.png) | 1440×1246 | `cedd59cdb419e053356ba86b575457af1d28abb9e21fb0bba0bb8575ddd23842` |
| [after-snake-controls-mobile-320x640.png](after-snake-controls-mobile-320x640.png) | 640×3728 | `4553ded772220e18030fef84f38384dc7f73ff23a2096a66244038f5ad6e3e05` |

完整状态与断言见 [capture-report.json](capture-report.json)。

## 复现

在宿主准备两个提交的 archive 树（容器看不到 git 元数据）：

```bash
rm -rf .plan/plan-1690-fix-0-before .plan/plan-1690-fix-0-after
mkdir -p .plan/plan-1690-fix-0-before .plan/plan-1690-fix-0-after
git archive 87c21ecdcbfb31d7c574c82c9138398b9c26ad7f | tar -x -C .plan/plan-1690-fix-0-before
git archive 65ede0cda997507f9a016092fdb60b3103b8594c | tar -x -C .plan/plan-1690-fix-0-after
npm run screenshots:container -- evidence/plan-1690-fix-0/capture.mjs
```

脚本在构建前校验两棵树的 `src/games/snake/snake-view.ts` sha256，漂移即拒绝采集；依赖通过共享 `node_modules` 链接复用，不复制依赖。

## 守卫

守卫单测：[`tests/unit/evidence-plan-1690-fix-0.test.ts`](../../tests/unit/evidence-plan-1690-fix-0.test.ts) 校验本目录文件清单、PNG 尺寸 / sha256、README 表格、`capture-report.json` provenance、键帽 `data-code` 状态，以及复现 pin 从 `origin/main` 可达。
