# 2048 终局结算遮罩 Before / After 证据（Issue #1446/t1，第 3 轮）

本目录是 #1446/t1 第 3 轮验收要求的真实浏览器 Before / After 视觉证据：
`gameover` 结算卡与共享成就反馈（两个解锁 + 下一枚）、保存战报、发起挑战、
挑战对比块和重开动作在验收视口下完整可达，不被 `overflow: hidden` 的方形舞台裁切。
2048 的产品修复已随 PR #1486 合入 main，本目录以修复前 main 为 Before 基线、
第 3 轮分支产品提交为 After 重新采集可复核证据。

- **Before 基线 commit**：`1334c4a7194b2a8303f677c6bc7dcf46f00a389d`（`1334c4a7`，main 在
  PR #1486 之前：`gameover` 遮罩只在 `@media (max-width: 860px), (max-height: 720px)`
  内提升为固定可滚动层，宽高均大于 860/720 时仍是舞台内 `position: absolute; overflow: visible`
  的网格层）。
- **After 改动 revision（产品提交）**：`17141b545a6b32ba7a8ba3f2c190cb6459ef352b`（`17141b54`，
  含已合入的 2048 修复与第 3 轮 breakout 修复：任意视口下 `gameover` 遮罩都是纵向 flex
  滚动容器，宽高均大于 860/720 时保留舞台内滚动层以保留桌面侧栏重开，窄/矮视口提升为
  视口级固定滚动层）。
- **采集环境**：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内真实 Chromium `156.0.8078.80`，`source=container`、`target=desktop`、
  DPR 1、深色主题、`reducedMotion: reduce`、`zh-CN`、UTC；视口截图（`fullPage: false`）。
- **同一场景**：两阶段都在 `#/games/2048?debug=1&seed=135&board=...&challenge=...`
  进入确定性无路可走终局（标题「新纪录！」），并在 `localStorage` 预置同一成就进度
  （2048 9 局、其余 0 局、每日 2 天）；结算后显示「新解锁：2048·十局」「新解锁：十局成就」
  「下一枚：贪食蛇·首局，还差 1 局」、保存战报、发起挑战、挑战对比块与重开按钮。
- **视口**：320×640、667×375、768×640、844×390、861×800、1024×768、1280×720、
  1440×1000，共 8 个；After 另附 1024×768 与 861×800 滚到底截图。

## 复采命令

```bash
npm run deps:worktree
mkdir -p .plan/plan-1446-r3-2048-before .plan/plan-1446-r3-2048-after
git archive 1334c4a7 | tar -x -C .plan/plan-1446-r3-2048-before
git archive 17141b54 | tar -x -C .plan/plan-1446-r3-2048-after
npm run screenshots:container -- evidence/plan-1446-r3-2048/capture.mjs \
  --after-commit 17141b545a6b32ba7a8ba3f2c190cb6459ef352b
```

脚本在构建前校验 Before 产品树摘要 `8c6b6219…`、After 归档与工作树产品树摘要一致
（After 摘要 `b789625d…`），随后经 `vite build` + PWA 生成、`vite preview` 与真实
Chromium 采集。完整逐项断言、几何、滚动与可达性数据见
[`capture-report.json`](./capture-report.json)（18 张 PNG，全部断言通过）。

## 关键实测差异

- **1024×768 / 861×800**：Before 遮罩为舞台内 `position: absolute; overflow-y: visible`，
  滚到底 `scrollTop` 恒为 0，结算卡底部落在舞台裁切区外；After 变为舞台内可滚动 flex 层，
  滚到底 `scrollTop` 分别为 251 / 234，卡片底部与挑战对比块完整进入舞台。
- **1440×1000**：After 舞台内滚动 `scrollTop` 为 170，桌面侧栏重开按钮中心
  `elementFromPoint` 命中按钮本身，宽高均 >860/720 时的桌面侧栏行为未回退。
- **320×640 / 667×375 / 768×640 / 844×390 / 1280×720**：Before/After 均为视口级固定
  滚动层；按钮可见高度 ≥44px，全部动作与反馈行可滚动到达且无遮挡。
- 所有 8 个视口 After 的文档与遮罩横向溢出均为 0；失败断言为 0。

## 8 视口 Before / After 对照

| 视口 / 主题 | Before（`1334c4a7`） | After（`17141b54`） |
| --- | --- | --- |
| 320×640 / 深色 | ![Before 320x640](./before-2048-gameover-320x640.png) | ![After 320x640](./after-2048-gameover-320x640.png) |
| 667×375 / 深色 | ![Before 667x375](./before-2048-gameover-667x375.png) | ![After 667x375](./after-2048-gameover-667x375.png) |
| 768×640 / 深色 | ![Before 768x640](./before-2048-gameover-768x640.png) | ![After 768x640](./after-2048-gameover-768x640.png) |
| 844×390 / 深色 | ![Before 844x390](./before-2048-gameover-844x390.png) | ![After 844x390](./after-2048-gameover-844x390.png) |
| 861×800 / 深色 | ![Before 861x800](./before-2048-gameover-861x800.png) | ![After 861x800](./after-2048-gameover-861x800.png) |
| 1024×768 / 深色 | ![Before 1024x768](./before-2048-gameover-1024x768.png) | ![After 1024x768](./after-2048-gameover-1024x768.png) |
| 1280×720 / 深色 | ![Before 1280x720](./before-2048-gameover-1280x720.png) | ![After 1280x720](./after-2048-gameover-1280x720.png) |
| 1440×1000 / 深色 | ![Before 1440x1000](./before-2048-gameover-1440x1000.png) | ![After 1440x1000](./after-2048-gameover-1440x1000.png) |

After 舞台内滚动到底状态：

- 1024×768：![After 1024x768 scrolled](./after-2048-gameover-1024x768-scrolled-bottom.png)
- 861×800：![After 861x800 scrolled](./after-2048-gameover-861x800-scrolled-bottom.png)
