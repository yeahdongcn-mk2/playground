# Issue #1204 work0-t3 — 贪食蛇 Canvas 2D 迁移 Before/After 证据

本目录是贪食蛇从 Phaser 迁到 Canvas 2D 运行时（`src/engine/canvas2d.ts`）的视觉回归证据：同一固定首屏 READY 场景、同一深色主题与视口，分别在 `main` 基线（Phaser）和本分支（Canvas 2D）的真实构建上截图。

- **基线 commit（Before）**：`56fc6fbc4a431f4598515e7ac54448d291200dde`（`main`，Phaser 版贪食蛇）
- **变更 commit（After）**：`7ee4c9bb4c88c28ecbb2313ceb545e62a277594c`（本分支产品改动，贪食蛇 Canvas 2D 场景与视图）
- **场景**：`#/games/snake?debug=1&food=11,10`（固定首个果实，READY 首屏）
- **状态**：READY 遮罩首屏（标题「吃掉果实，别撞墙」、kicker「READY」、`data-status="ready"`）
- **主题 / 环境**：dark、`prefers-reduced-motion: reduce`、locale `zh-CN`、timezone `UTC`；Chromium 桌面 DPR 1、手机 DPR 2（`isMobile` + `hasTouch`）
- **视口**：桌面 1440×1000、手机 320×640
- **复现命令**：`npm run screenshots:container -- evidence/plan-1204-snake/capture.mjs --after-commit 7ee4c9bb4c88c28ecbb2313ceb545e62a277594c`

| 视口 | Before（Phaser） | After（Canvas 2D） |
| --- | --- | --- |
| 1440×1000 | `before-snake-ready-1440x1000.png` | `after-snake-ready-1440x1000.png` |
| 320×640 | `before-snake-ready-320x640.png` | `after-snake-ready-320x640.png` |

## 差异与断言

截图之外，`capture.mjs` 在每张图前检查 READY 标题 / kicker / 状态、页头 eyebrow 与横向溢出，并把结果写入 `capture-report.json`：

- Before 页头 eyebrow 仍带「Phaser 4」，After 已去掉，变为「2D · 街机」；除此之外棋盘、蛇、果实、遮罩与 HUD 沿用原逻辑和原配色。
- After 的两档视口都通过真实 Canvas 2D 上下文读取棋盘像素，断言底色、棋盘底色、蛇头、蛇身、果实、叶片与眼睛的调色板颜色均存在；空白画布或换错引擎都会失败。
- Before 的 Phaser 使用 WebGL 画布，没有可读的 2D 上下文，因此 Before 只记录画布尺寸并用真实截图留存视觉证据；After 记录 2D 像素计数与占比。
- 手机档 Before 的 Phaser 画布 backing store 为 294×294，After 在 DPR 2 下为 588×588，CSS 尺寸与截图视口一致；桌面档两者画布 backing store 均为 678×678。
- 两档均断言无横向溢出。

## 复现

Before 树是基线 commit 的 `git archive`（容器内不挂载 linked worktree 的 git 目录，需在宿主准备）：

```bash
mkdir -p .plan/plan-1204-snake-before
git archive 56fc6fbc4a431f4598515e7ac54448d291200dde \
  | tar -x -C .plan/plan-1204-snake-before
npm run screenshots:container -- evidence/plan-1204-snake/capture.mjs \
  --after-commit 7ee4c9bb4c88c28ecbb2313ceb545e62a277594c
```

脚本在容器内用 Vite 分别构建 Before / After 两棵树，依次启动 `vite preview`，用固定场景截图并写出本目录的 PNG 与 `capture-report.json`；基线源码 / 分支源码、像素、状态、溢出或 eyebrow 任一断言失败都会非零退出。
