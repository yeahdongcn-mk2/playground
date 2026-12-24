# Issue #1204 work0-t3 — 贪食蛇 Canvas 2D 迁移 Before/After 证据

本目录是贪食蛇从 Phaser 迁到 Canvas 2D 运行时（`src/engine/canvas2d.ts`）的视觉回归证据：同一固定首屏 READY 场景、同一深色主题与视口，分别在 `main` 基线（Phaser）和本分支（Canvas 2D）的真实构建上截图。

- **基线 commit（Before）**：`56fc6fbc4a431f4598515e7ac54448d291200dde`（`main`，Phaser 版贪食蛇；产品树摘要 `b64757f33eb2b6b3265038c27299b22c12a76faa73292a13fa57c534da3bce9f`，152 个文件）
- **变更基线（After）**：`812dced86986193f8c273239f58b270cad813c0d`（`main` 上的贪食蛇 Canvas 2D squash 合并提交）加本目录内 [`after-product.patch`](./after-product.patch)，重建出历史 PR 分支产品树（摘要 `b189b1c19e3e1f8997a9db59c75fd70bf1d299035ef1b46d515da548ad7aff51`，152 个文件）
- **场景**：`#/games/snake?debug=1&food=11,10`（固定首个果实，READY 首屏）
- **状态**：READY 遮罩首屏（标题「吃掉果实，别撞墙」、kicker「READY」、`data-status="ready"`）
- **主题 / 环境**：dark、`prefers-reduced-motion: reduce`、locale `zh-CN`、timezone `UTC`；Chromium 桌面 DPR 1、手机 DPR 2（`isMobile` + `hasTouch`）
- **视口**：桌面 1440×1000、手机 320×640
- **复现命令**：`npm run screenshots:container -- evidence/plan-1204-snake/capture.mjs --after-commit 812dced86986193f8c273239f58b270cad813c0d`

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

历史 PR 分支提交 `7ee4c9bb4c88c28ecbb2313ceb545e62a277594c`（`7ee4c9bb`）在 `origin/main` 上没有产品树完全相同的 squash 提交：main 的 `812dced8` 与它只差 `src/games/snake/snake-view.ts` 末尾一个空行。按 Issue #1908，After 改用 main 可达的 `812dced8` 加仓库内 `after-product.patch`（sha256 `9332d3a484676672e84aaaa7c5d3fd112afd2138d3c8d16cd22432929bf020ed`）重建精确产品树；`7ee4c9bb` 只保留为历史说明，不再是复采 pin。

## 复现

Before / After 树都在宿主上用 main 可达提交的 `git archive` 加补丁准备（容器内不挂载 linked worktree 的 git 目录）：

```bash
mkdir -p .plan/plan-1204-snake-before .plan/plan-1204-snake-after
git archive 56fc6fbc4a431f4598515e7ac54448d291200dde \
  | tar -x -C .plan/plan-1204-snake-before
git archive 812dced86986193f8c273239f58b270cad813c0d \
  | tar -x -C .plan/plan-1204-snake-after
git apply --directory=.plan/plan-1204-snake-after \
  evidence/plan-1204-snake/after-product.patch
npm run screenshots:container -- evidence/plan-1204-snake/capture.mjs \
  --after-commit 812dced86986193f8c273239f58b270cad813c0d
```

脚本在容器内用 Vite 分别构建 Before / After 两棵树，依次启动 `vite preview`，用固定场景截图并写出本目录的 PNG 与 `capture-report.json`；基线源码 / 分支源码、像素、状态、溢出或 eyebrow 任一断言失败都会非零退出。
