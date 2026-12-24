# #1269 t1 俄罗斯方块难度选择器 Before / After 证据

同一场景、同一主题、同一初始状态的真实构建截图，用于证明俄罗斯方块视图接入三档难度选择器后普通入口的 READY 画面变化，以及 320×640 下选择器不横向溢出且触控高度 ≥44px。

- **Before**：main 基线 `3b556a49ab49dde302585df575a463c64077b802`
  - 产品树摘要 `5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f`（151 个文件）
  - 此时 `tetris-view.ts` 忽略 `start.config.difficulty`，侧栏没有难度选择器。
- **After**：改动 commit `bb046fb788c33acedd56050796539da06f171dfe`
  - 产品树摘要 `81eee012c61cdc9533de1d98babbb289fffdd894aa475fc91c50730dc0c69cce`（156 个文件）
  - 侧栏新增 `data-testid="difficulty-selector"`（「简单」「普通」「困难」），默认选中「普通」，`aria-pressed` 单选，普通档手感与基线逐项一致。
  - 该 commit 是 PR #1281 在 `origin/main` 上的 squash 合并提交，产品树与历史 PR 分支提交 `eb5b4519` 逐字节一致；在视图内重建引擎、不改引擎公共 API，并补齐选择器焦点与加载期状态。历史分支提交只作 provenance 说明，不再作为复现 pin。
- **场景**：`#/games/tetris?debug=1&seed=135&piece=T&board=<固定棋盘>`，READY 遮罩状态，深色主题，`prefers-reduced-motion: reduce`，`zh-CN`，`UTC`，DPR 1，`scrollY = 0`。
- **环境**：固定捕获容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，Chromium，`data-testid="desktop"` 目标（`DPR 1`）。

## Before / After 对照

| 阶段 | 视口 | 文件 | 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- | --- |
| Before | 1440x1000 | [`before-tetris-ready-1440x1000.png`](before-tetris-ready-1440x1000.png) | 1440×1000 | 341497 B | `aa9a402b688867389d84878d25cf94a1e916e098113e83eefbde08a3167f428e` |
| Before | 320x640 | [`before-tetris-ready-320x640.png`](before-tetris-ready-320x640.png) | 320×640 | 131872 B | `31b3de0e1b47492686fc0a93c6e74451c20b2cc18e08073d8a40445e54a8f3cf` |
| After | 1440x1000 | [`after-tetris-ready-1440x1000.png`](after-tetris-ready-1440x1000.png) | 1440×1000 | 326521 B | `ac34bbd434a38e962e32a0b5d51ac7bf8c277cdbcfa5bc579b07d927f03d4531` |
| After | 320x640 | [`after-tetris-ready-320x640.png`](after-tetris-ready-320x640.png) | 320×640 | 129127 B | `564cf72c23a4ed58e3de98fa6860821672d5c8be6a29c3a78dd150935c1a2930` |

字节数与 hash 以 [`capture-report.json`](capture-report.json) 为准；该报告还记录每个视口的 READY 文本、HUD（得分 0 / 等级 1 / 消行 0）、无横向溢出（`overflow = 0`）、画布位置、以及 After 的选择器结构：

- 根节点 `role="group"`，三个原生 `button type="button"`，文案依次为「简单」「普通」「困难」；
- 仅「普通」按钮 `aria-pressed="true"`；
- 320×640 下三枚按钮均为 44px 高，横向范围 31–289px，完整落在 320px 视口内。

## 复现

1. 在宿主把两个固定 commit 导出到被 `.plan/` 忽略的临时目录（链接工作树的 `.git` 不在容器挂载内，所以用 `git archive`）：

```bash
mkdir -p .plan/plan-1269-tetris-before .plan/plan-1269-tetris-after
git archive 3b556a49ab49dde302585df575a463c64077b802 | tar -x -C .plan/plan-1269-tetris-before
git archive bb046fb788c33acedd56050796539da06f171dfe | tar -x -C .plan/plan-1269-tetris-after
```

2. 通过固定截图入口运行捕获脚本（会自动链接共享 `node_modules`、为两棵树各自构建并启动 preview）：

```bash
npm run screenshots:container -- evidence/plan-1269-tetris/capture.mjs
```

脚本会校验两棵产品树的摘要 / 文件数 / 源码标记、READY 状态、HUD、无横向溢出、画布几何与 PNG 尺寸，记录每张 PNG 的 sha256，再原子写入 `capture-report.json`（四张 PNG 由捕获运行时直接落盘，上表的 sha256 可与文件逐字节核对）；任一校验失败都会以非零退出。
