# 打砖块终局结算遮罩 Before / After 证据（Issue #1446 t1 / PR #1467）

本目录是 PR #1467（`agent/plan-1446-t0`）在评审意见 4972525294 / 4972525430 要求下补充的真实浏览器视觉证据：
打砖块 `levelclear` / `gameover` 终局遮罩从只在 `@media (max-width: 560px)` 生效，改为所有视口都成为视口级固定可滚动层。
所有截图均由固定 Playwright 容器内的真实 Chromium headless 对两棵固定产品树构建后的页面拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`91ba0db8117db49ae19f74964e77eb02b30f9850`（`91ba0db8`，评审点名的基线 main）。终局遮罩定位为舞台内 `position: absolute`（`z-index: 3`），只有宽 ≤560px 才提升为固定层；667×375 的 `levelclear` / `gameover` 结算卡被 2:3 且 `overflow: hidden` 的舞台完全裁掉动作按钮。
- **After 改动 revision**：`91ba0db8117db49ae19f74964e77eb02b30f9850`（`91ba0db8`，main 可达基线）+ 仓库内补丁 [`after-product.patch`](./after-product.patch)（重建历史 PR #1467 产品改动提交 `4b1cee9b` 的同一产品树）。`origin/main` 上没有产品树与 `4b1cee9b` 完全相同的 squash 合并提交（`15c15493` 还包含其他游戏的后续改动），因此历史提交只作 provenance 说明，不再作为复现 pin。
- **本次证据提交**：只新增 `evidence/plan-1446-t1/`、`docs/screenshots/README.md` 索引与 `tests/unit/evidence-plan-1446-t1.test.ts`，不改产品源码；`after-product-tree.json` 证明 After 产品树（基线 + 补丁）与历史 `4b1cee9b` 逐字节一致（`capture-report.json` 的 `afterBuildTree.productTreeSha256` 与 After 摘要相同）。
- **Before 产品树**：`git archive 91ba0db8`，摘要 `0c065ab6bf85f8d237524a73fb2a8561043b0e0c07809260faa06bb551b1995f`（161 文件）。
- **After 产品树**：`git archive 91ba0db8` + [`after-product.patch`](./after-product.patch)（sha256 `806bb29e9a88ce14970b0c4f14d766c244ab264aee3b248045d61227dc95c661`），摘要 `44cc1fc987e1f9d6edcb36ff787860456401d71cf76415f95f8efad8007e91a0`（161 文件）。
- **采集环境**：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`）内真实 Chromium 156.0.8078.80；深色主题、`reducedMotion: reduce`、`zh-CN`、UTC、DPR 1；视口截图（`fullPage: false`）。
- **场景**：两阶段都在 `#/games/breakout?debug=1&...` 进入同一结算状态，并预置同一成就进度 `playground:v1:achievement.progress`（`breakout` 9 局、每日 2 天）。`levelclear` 用 `?bricks=0,0&ball=...` 清空第 1 关；`gameover` 用 `?lives=1&ball=240,740,0,50` 耗尽生命，双方都渲染保存战报、发起挑战；`gameover` 还渲染新解锁「打砖块·十局」「十局成就」与下一枚成就反馈。
- **视口**：评审要求的 768×640、667×375、1280×720、1024×768、861×800 与一个宽屏 1440×1000。
- **复采命令**（在宿主展开固定归档后，经固定容器执行）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1446-before .plan/plan-1446-after
git archive 91ba0db8 | tar -x -C .plan/plan-1446-before
git archive 91ba0db8 | tar -x -C .plan/plan-1446-after
git apply --unidiff-zero --directory=.plan/plan-1446-after evidence/plan-1446-t1/after-product.patch
npm run screenshots:container -- evidence/plan-1446-t1/capture.mjs
```

两棵固定树都从 `origin/main` 可达的 `91ba0db8` 展开，After 再应用仓库内补丁 `after-product.patch` 重建历史 `4b1cee9b` 的同一产品树。采集脚本在写入任何 PNG / 报告前校验两棵产品树的摘要与阶段源码标记；After 分支逐视口断言遮罩为 `position: fixed` 且覆盖整个视口、`z-index: 40` 高于粘性站点头部（`z-index: 20`）、`overflow-y: auto`、结算卡不被舞台裁切、无横向滚动，并把每个动作按钮滚入视口后断言可见高度 ≥44px 且中心点不被其他元素遮挡。667×375 的 After `gameover` 还额外拍摄了滚动到底的 `after-gameover-667x375-scrolled.png`。完整逐项断言与几何数据见 [`capture-report.json`](./capture-report.json)。

## 关键实测差异

- 667×375 `gameover`：Before 遮罩为舞台内 `absolute`、`stageClippedCard=true`，三个动作按钮在视口内可见高度都是 `0px` 且被舞台裁切覆盖；After 遮罩为铺满 667×375 视口的 `fixed` 层，`maxScroll=78px`，滚动后三个按钮可见高度均为 `45.55px`、不被遮挡；`after-gameover-667x375-scrolled.png` 记录滚动到底的状态。
- 667×375 `levelclear`：Before 同样裁掉全部动作按钮（可见高度 `0px`）；After 固定层 `maxScroll=35px`，三个按钮滚动后全部可达（`45.55px`）。
- 768×640：Before 遮罩停在舞台内；`levelclear` 的「发起挑战」按钮只有 `42.94px` 可见且超出视口，`gameover` 结算卡被舞台裁切；After 均为铺满视口的固定层，三个按钮 `45.55px` 可见且不被遮挡。
- 1280×720：Before `gameover` 结算卡被舞台裁切（`stageClippedCard=true`）；After 固定层完整显示，按钮均可达。
- 1024×768、861×800、1440×1000：Before 遮罩仍局限在舞台内（视觉上是舞台卡片而非整屏遮罩），After 统一为整屏固定层；1440×1000 是评审点名的宽屏场景，After 整屏铺满且卡片居中，无裁切、无横向滚动。

## levelclear（过关结算）Before / After

| 视口 / 主题 | Before（基线 `91ba0db8`） | After（`91ba0db8` + 补丁） |
| --- | --- | --- |
| 768×640 / 深色 | ![Before levelclear 768x640](./before-levelclear-768x640.png) | ![After levelclear 768x640](./after-levelclear-768x640.png) |
| 667×375 / 深色 | ![Before levelclear 667x375](./before-levelclear-667x375.png) | ![After levelclear 667x375](./after-levelclear-667x375.png) |
| 1280×720 / 深色 | ![Before levelclear 1280x720](./before-levelclear-1280x720.png) | ![After levelclear 1280x720](./after-levelclear-1280x720.png) |
| 1024×768 / 深色 | ![Before levelclear 1024x768](./before-levelclear-1024x768.png) | ![After levelclear 1024x768](./after-levelclear-1024x768.png) |
| 861×800 / 深色 | ![Before levelclear 861x800](./before-levelclear-861x800.png) | ![After levelclear 861x800](./after-levelclear-861x800.png) |
| 1440×1000 / 深色 | ![Before levelclear 1440x1000](./before-levelclear-1440x1000.png) | ![After levelclear 1440x1000](./after-levelclear-1440x1000.png) |

## gameover（生命用完结算）Before / After

| 视口 / 主题 | Before（基线 `91ba0db8`） | After（`91ba0db8` + 补丁） |
| --- | --- | --- |
| 768×640 / 深色 | ![Before gameover 768x640](./before-gameover-768x640.png) | ![After gameover 768x640](./after-gameover-768x640.png) |
| 667×375 / 深色 | ![Before gameover 667x375](./before-gameover-667x375.png) | ![After gameover 667x375](./after-gameover-667x375.png) |
| 1280×720 / 深色 | ![Before gameover 1280x720](./before-gameover-1280x720.png) | ![After gameover 1280x720](./after-gameover-1280x720.png) |
| 1024×768 / 深色 | ![Before gameover 1024x768](./before-gameover-1024x768.png) | ![After gameover 1024x768](./after-gameover-1024x768.png) |
| 861×800 / 深色 | ![Before gameover 861x800](./before-gameover-861x800.png) | ![After gameover 861x800](./after-gameover-861x800.png) |
| 1440×1000 / 深色 | ![Before gameover 1440x1000](./before-gameover-1440x1000.png) | ![After gameover 1440x1000](./after-gameover-1440x1000.png) |

### 667×375 gameover After 滚动到底

![After gameover 667x375 滚动到底](./after-gameover-667x375-scrolled.png)

## PNG 尺寸、字节数与 sha256

| 文件 | 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- |
| `after-gameover-1024x768.png` | 1024×768 | 318617 | `cb44733d9a9ce034660e667a329f3de90cf67b95b60c56bb7a189cce1644fe6e` |
| `after-gameover-1280x720.png` | 1280×720 | 349721 | `0100bf69f801dd7ef5c17b8123c45bfe0f6c470a043fd8d8be161ff92972c2d3` |
| `after-gameover-1440x1000.png` | 1440×1000 | 442462 | `e6eebff97f7c95e79d268a9b1188350d0d122ab4b8dc7d16694d97311b693e66` |
| `after-gameover-667x375-scrolled.png` | 667×375 | 148840 | `a400d89a401c97e8dea23f031d24deeaa562cce4feae20b3406fe1ffb8f7cae7` |
| `after-gameover-667x375.png` | 667×375 | 145633 | `de07bd11e1c471473db3b46bddb9936c704c5ed3cafe911226aaf9a086f04507` |
| `after-gameover-768x640.png` | 768×640 | 223863 | `a1a44f3cc4db91f51c7a077e13c6173e4c4a0791d166fb9120e4a4901df7f197` |
| `after-gameover-861x800.png` | 861×800 | 284493 | `09b41e85257b3467c671c6966d83ff134ba57f49b404f16847ea4a7ccbbcd544` |
| `after-levelclear-1024x768.png` | 1024×768 | 305883 | `7d2df0d8444c81d39947c1abbd904951fff401eadae9f886adf2feaf63903023` |
| `after-levelclear-1280x720.png` | 1280×720 | 334649 | `a26cdcc33811e7592d60e05f4cf71420aa0c00e1436321d1ce9f4500795d6dd5` |
| `after-levelclear-1440x1000.png` | 1440×1000 | 420532 | `3d579db0ce7899f9ece9f05e4f842051bd25674c7e2f0e7bd4db3ff458d92e69` |
| `after-levelclear-667x375.png` | 667×375 | 149856 | `dad1cb47da3f6e7c23ac2ebc89069dc693f7f71734186526cd74d6456c21a4f1` |
| `after-levelclear-768x640.png` | 768×640 | 217380 | `1ed80b32d2f08eaf2c273620df4f0c12035f6ddf69ee03e951da929b1954c402` |
| `after-levelclear-861x800.png` | 861×800 | 272505 | `dfc2ef2b61495b98603a96c1ed9676bf33ae40df936a350013b41ec063e0c7e2` |
| `before-gameover-1024x768.png` | 1024×768 | 269105 | `9ff77d0029056461efe2e1c597da27c32c50c0d9ca9461777302df782c784e84` |
| `before-gameover-1280x720.png` | 1280×720 | 277672 | `7c38409861d00d46fe29c8d774ce56c965a2236c985ba06ba1028ce744427397` |
| `before-gameover-1440x1000.png` | 1440×1000 | 366928 | `1bb2440b1a66e995e3d7a69d09729a7c6b82424435c3ea5eaf9f34d9b5cececf` |
| `before-gameover-667x375.png` | 667×375 | 123365 | `3bb3d91525cf9062ebf265e8364f7b80a102c8828aff39fa7278763672500d6b` |
| `before-gameover-768x640.png` | 768×640 | 202001 | `adc6d35883bd2bb8a04ed66beffabe959e5489a5bd586604850a7893c3b931de` |
| `before-gameover-861x800.png` | 861×800 | 256723 | `aca5a516389ab9ec9708f70e93b89624ae17df298a2ea4c79ba319e625fd4e9a` |
| `before-levelclear-1024x768.png` | 1024×768 | 264078 | `16aa9f93f9722de346ae250fd7d8126b259543dc18e4985019ff031d9b2a3798` |
| `before-levelclear-1280x720.png` | 1280×720 | 275577 | `30bd6a6d262bbf57c5fcc883c12d04d955709f5b15a24bd8811164b0071a6588` |
| `before-levelclear-1440x1000.png` | 1440×1000 | 351821 | `9b2179b33ded3d99e38866cdc1158b08a6c810bf18c7dd11d1f59f105bee288b` |
| `before-levelclear-667x375.png` | 667×375 | 122971 | `053620a9145fbf8252fc6d873148e589259c3298bb29a64dd2b93bb8474bd3ba` |
| `before-levelclear-768x640.png` | 768×640 | 204456 | `8c18a83b744c82253fcc0f51599c00a1aebedce9f0128e59aa6107ac899b9532` |
| `before-levelclear-861x800.png` | 861×800 | 250461 | `0aa8669c38410dd500d57e48ab5ddeab23fca7c4ea3ae98c99078b3bf72451d8` |

结构守卫是 `tests/unit/evidence-plan-1446-t1.test.ts`：它锁定本目录文件清单、25 张 PNG 的尺寸 / 字节数 / sha256、README 对每张 PNG 的链接、Before / After 提交与产品树摘要、报告中的断言与布局量测，以及 `docs/screenshots/README.md` 的索引；不复制 PNG 进 `docs/screenshots/`，不改既有截图清单或历史 PNG。
