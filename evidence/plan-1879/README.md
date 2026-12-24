# 六款游戏卡手柄提示 Before / After 证据（Issue #1879 / 子任务 t1）

本目录是 Issue #1879 子任务 t1 的真实浏览器视觉证据：产品改动在六款完整游戏的
`meta.controls` 末尾各追加一条 `手柄：...` 提示后，大厅 `#/` 中六张游戏卡
（`[data-testid="game-card-<id>"]` 的 `.game-card-genre`）的 Before / After 对比。
两棵产品树都由宿主 `git archive` 从 main 可达基线 `dac430ba` 固定取出（After 再应用
仓库内补丁 [`after-product.patch`](./after-product.patch)），在固定 Playwright 容器内
各自执行真实 `vite build` + `generate-pwa.mjs`，再由 `vite preview` 提供页面；截图由
真实 Chromium 从同一桌面视口裁出目标卡片，不是 mockup。

- **Before 基线**：`dac430ba0d6582d9d1f5a31579eb0f542fdca607`（`dac430ba`，`origin/main` 可达）。六张卡片只显示原有 controls 文案，不含手柄提示。
- **After 变更**：`dac430ba0d6582d9d1f5a31579eb0f542fdca607`（`origin/main` 可达基线）加仓库内补丁 [`after-product.patch`](./after-product.patch)，重建历史 PR 分支产品提交 `b21ce77827baa6f12bf594f139aa4c7e561336fd`（`b21ce778`）的同一产品树。六张卡片保留原有 controls 文案，并在末尾追加一条与 `GAMEPAD_HINTS` 一致的 `手柄：...` 提示。
- **历史提交说明**：`b21ce778` 是本 PR 分支的产品 / 预算文档 / 单测提交，不是 `origin/main` 的祖先；按 Issue #1908 约定只保留为 provenance 说明，不再作为 `git archive` 复现 pin 或源码链接来源。
- **不可变源码链接**（均指向 `origin/main` 可达基线 `dac430ba`）：
  - Before [`src/games/snake/index.ts`](https://github.com/yeahdongcn-mk2/playground/blob/dac430ba0d6582d9d1f5a31579eb0f542fdca607/src/games/snake/index.ts)
  - Before [`src/games/tetris/index.ts`](https://github.com/yeahdongcn-mk2/playground/blob/dac430ba0d6582d9d1f5a31579eb0f542fdca607/src/games/tetris/index.ts)
  - Before [`src/games/2048/index.ts`](https://github.com/yeahdongcn-mk2/playground/blob/dac430ba0d6582d9d1f5a31579eb0f542fdca607/src/games/2048/index.ts)
  - Before [`src/games/breakout/index.ts`](https://github.com/yeahdongcn-mk2/playground/blob/dac430ba0d6582d9d1f5a31579eb0f542fdca607/src/games/breakout/index.ts)
  - Before [`src/games/minesweeper/index.ts`](https://github.com/yeahdongcn-mk2/playground/blob/dac430ba0d6582d9d1f5a31579eb0f542fdca607/src/games/minesweeper/index.ts)
  - Before [`src/games/zhen-sha/index.ts`](https://github.com/yeahdongcn-mk2/playground/blob/dac430ba0d6582d9d1f5a31579eb0f542fdca607/src/games/zhen-sha/index.ts)
  - 卡片渲染 [`src/app/hub.ts`](https://github.com/yeahdongcn-mk2/playground/blob/dac430ba0d6582d9d1f5a31579eb0f542fdca607/src/app/hub.ts)
  - 共享手柄契约 [`src/share/gamepad-controls.ts`](https://github.com/yeahdongcn-mk2/playground/blob/dac430ba0d6582d9d1f5a31579eb0f542fdca607/src/share/gamepad-controls.ts)
  - After 的六款游戏 `index.ts` 与三款已有 `index.test.ts` 变更见仓库内零上下文补丁 [`after-product.patch`](./after-product.patch)；`src/app/hub.ts` 与 `src/share/gamepad-controls.ts` 两棵树内容一致，未在补丁中改动。

`origin/main` 上没有产品树与 `b21ce778` 完全相同的 squash 合并提交，因此按 #1908
约定，After 改为 main 可达基线 `dac430ba` 加仓库内可复现补丁 `after-product.patch`
（sha256 `7e2913e086e83d972ee2582f9545aad08b6dcb39a91e7481e7acad89ca934827`，
包含六款游戏的 `src/games/<id>/index.ts` 与贪食蛇 / 俄罗斯方块 / 2048 的
`src/games/<id>/index.test.ts` 的零上下文 unified diff，应用时带 `--unidiff-zero`）；
应用后产品树摘要为
`2b0555bfd018c2bf220456e52bd27fee091c6e1b91a8d4dc2e8228061443fa02`（178 个产品文件），
与历史 `b21ce778` 的产品树逐字节一致。历史提交只保留为 provenance 说明，不再作为
复现 pin。已提交 PNG 的字节、尺寸与 sha256 未变。

## 固定产品树与 provenance

`capture.mjs` 在构建前按六款游戏的 `index.ts`、`src/app/hub.ts` 与
`src/share/gamepad-controls.ts` 的 sha256 钉住两棵归档树，并校验 `after-product.patch`
的 sha256 与两棵产品树的确定性摘要（[`scripts/lib/product-tree-provenance.mjs`](../../scripts/lib/product-tree-provenance.mjs)，178 个产品文件）：Before `65bfcf2edf3b815fbb149076a3d3000194b7d9ddb4ddd2bc1883a5efc7423047`，After `2b0555bfd018c2bf220456e52bd27fee091c6e1b91a8d4dc2e8228061443fa02`（与历史 `b21ce778` 相同），漂移即拒绝采集：

| 阶段 | 产品基线 | 补丁 | 归档根目录 |
| --- | --- | --- | --- |
| Before | `dac430ba0d6582d9d1f5a31579eb0f542fdca607` | — | `.plan/plan-1879-before` |
| After | `dac430ba0d6582d9d1f5a31579eb0f542fdca607` | `evidence/plan-1879/after-product.patch` | `.plan/plan-1879-after` |

| 游戏 | Before `index.ts` sha256 | After `index.ts` sha256 |
| --- | --- | --- |
| 贪食蛇（`snake`） | `054bc3662dc0e9e69e5e114aa9ea5622046da0a870df3a988ea78fc71da50805` | `358ea5e2d0a35aebf6d718a5c652b7973ca907a159008670506d00d22556ad2d` |
| 俄罗斯方块（`tetris`） | `75c36e6421a5db019d0b1e2b0a87047b87475e7df3d03d6dac003bccdd27e559` | `c9e3ccf86fc274cc686bb923d4fa579fe1886b32eb052c2cb13986898b08f149` |
| 2048（`2048`） | `6629292aae0b2d3c879f8d9368f5c7ac698a42506a9487cbea92a5a6cae6de4f` | `20df570b766677ce552407a88148c0b6499815203848efc5d8101fb24d0b89ee` |
| 打砖块（`breakout`） | `ea131ae7eb0e6748fe2b34c9cee00546b3bb8005a5245ebe1ede45f91b3c8ae0` | `9b0c29c7eb3536ad6c6d73d78b60f4b6705fff3cbc39a81e74378e269531862c` |
| 扫雷（`minesweeper`） | `74d6cb564bc411c5fbe112f3a5ae320413d15293ad4faf27846df3bae195598e` | `a88f144e3483e7e5802839775443a5cccb86674735c727e8af862779068d5146` |
| 镇煞（`zhen-sha`） | `de5a897207996da2a316e8a1d1e09e27d8fc03d8a4b7cde2da8f4512cdcff057` | `23203042277f7573c0fa60d48115ddeb5101844bbd2472d1e4b24c389abc2fa8` |

`src/app/hub.ts` 两阶段 sha256 均为
`e06db95bf058052ff7bf414d73c94ce13c4ab63136e7f3c4ecaf7361cdf3c78a`；
`src/share/gamepad-controls.ts` 两阶段 sha256 均为
`feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119`。

## 六款游戏 After 追加的手柄提示

| 游戏 | `手柄：` 后的文案（等于 `GAMEPAD_HINTS`） |
| --- | --- |
| 贪食蛇（`snake`） | 方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始 |
| 俄罗斯方块（`tetris`） | 方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始 |
| 2048（`2048`） | 方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始 |
| 打砖块（`breakout`） | 方向键 / 左摇杆左右移动挡板，A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始 |
| 扫雷（`minesweeper`） | 方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始 |
| 镇煞（`zhen-sha`） | A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始 |

## 同一采集场景

- 页面：大厅 `#/`
- 场景：每张卡片单独新开页面，把目标 `[data-testid="game-card-<id>"]` 顶部滚动到视口顶部下方 96 CSS px（页面底部不足以继续滚动时由浏览器夹取，例如 Before 的扫雷卡顶部停在 134px）
- 截图裁切：视口 `1440×1000` 内，取目标卡片 bounding box 向四周各扩 16 CSS px 后裁切（`page.screenshot({ clip })`，仍来自同一真实页面与视口；只裁掉相邻卡片，不修改 DOM 或样式）
- 主题 / 动效 / 语言 / 时区：`colorScheme: dark`、`prefers-reduced-motion: reduce`、`locale: zh-CN`、`timezoneId: UTC`
- 视口：桌面 Chromium `1440×1000`（DPR 1）
- 引擎：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` 的 Chromium `156.0.8078.80`
- 断言：卡片可见且完整位于视口内、`href="#/games/<id>"`、无横向溢出、0 个页面错误；Before 的 `.game-card-genre` 精确等于原 controls 文案且不含 `手柄：`，After 精确等于原 controls 文案加一条与 `GAMEPAD_HINTS` 一致的 `手柄：...`，且卡片文本同时包含原有 controls 与手柄提示；report 中的 `controlsBefore` / `controlsAfter` / `gamepadHintBefore` / `gamepadHintAfter` 均由实际探测到的 `state.cardGenre` / `state.cardText` 派生，不是由阶段常量直接赋值；每张 PNG 的实际尺寸、字节数、sha256、裁切框与页面探测状态都写入 [`capture-report.json`](capture-report.json)。

## 截图清单

| 文件 | 阶段 | 场景 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-hub-snake-card-desktop-1440x1000.png` | Before | 贪食蛇卡片（`#/games/snake`） | 367×616 | 100945 | `c582dc32d6d9d714b22c03f7da56646712dc38970b9260070e319a407c17a69b` |
| `before-hub-tetris-card-desktop-1440x1000.png` | Before | 俄罗斯方块卡片（`#/games/tetris`） | 367×616 | 106962 | `ab4ee09dff9923339cb3b1e552086a936e235fa3d399c9f401853bdd9316808c` |
| `before-hub-2048-card-desktop-1440x1000.png` | Before | 2048卡片（`#/games/2048`） | 367×616 | 96657 | `2ec2e0c931d9d82871c940a01cc64f9361aca3b95445b91be53b46f2c8a2f5d9` |
| `before-hub-breakout-card-desktop-1440x1000.png` | Before | 打砖块卡片（`#/games/breakout`） | 367×616 | 94420 | `39d652911b7cb7bb07db43a76088ddfd7c245e8d648a52d9057cac357d29a253` |
| `before-hub-minesweeper-card-desktop-1440x1000.png` | Before | 扫雷卡片（`#/games/minesweeper`） | 367×593 | 106383 | `d4d7717f464062a5d1270b3f5fa47bfeefe986a36071419550261973c3760d9e` |
| `before-hub-zhen-sha-card-desktop-1440x1000.png` | Before | 镇煞卡片（`#/games/zhen-sha`） | 553×478 | 133721 | `1d09d22bf417c6bd85e20259eb97fc5fdb854cffbe57ea20366b170e13a23000` |
| `after-hub-snake-card-desktop-1440x1000.png` | After | 贪食蛇卡片（`#/games/snake`） | 367×685 | 113604 | `9a301ec88f8f248fa432b9341b5838e2a5763f072eb18b34e8e2d5bff0b62bca` |
| `after-hub-tetris-card-desktop-1440x1000.png` | After | 俄罗斯方块卡片（`#/games/tetris`） | 367×685 | 120936 | `7aa6439501227d1b6284de0a6a6856d250330aed6ac18833befb5007b17064b8` |
| `after-hub-2048-card-desktop-1440x1000.png` | After | 2048卡片（`#/games/2048`） | 367×685 | 109248 | `8bc37b8c9b7f505b5bc44cbfa07501f11eb1c89f725a322af6c2b8ab9913fa8d` |
| `after-hub-breakout-card-desktop-1440x1000.png` | After | 打砖块卡片（`#/games/breakout`） | 367×685 | 108690 | `95c44402bc0e58ad81e4b99cebdf9a8a74c51621bca9693dff3684fde06125e0` |
| `after-hub-minesweeper-card-desktop-1440x1000.png` | After | 扫雷卡片（`#/games/minesweeper`） | 367×639 | 118758 | `089a796a570d42d97e83576568d27f973ba50b79715387dc487be7778c16aaaf` |
| `after-hub-zhen-sha-card-desktop-1440x1000.png` | After | 镇煞卡片（`#/games/zhen-sha`） | 553×501 | 143007 | `6996d1a2871c573c3c01e3b6585d67e373991af0575b1a3c59c162bd4a005777` |

## 复采步骤

`.plan/` 是流程产物（已在 `.gitignore` 中），不入库；容器看不到 git 元数据，
所以先在宿主展开两棵固定树：

```bash
rm -rf .plan/plan-1879-before .plan/plan-1879-after
mkdir -p .plan/plan-1879-before .plan/plan-1879-after
git archive dac430ba0d6582d9d1f5a31579eb0f542fdca607 | tar -x -C .plan/plan-1879-before
git archive dac430ba0d6582d9d1f5a31579eb0f542fdca607 | tar -x -C .plan/plan-1879-after
git apply --unidiff-zero --directory=.plan/plan-1879-after evidence/plan-1879/after-product.patch
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1879/capture.mjs
```

两棵归档树都由 `origin/main` 可达的 `dac430ba` 展开，仅含 `origin/main` 的干净克隆
即可复现；After 再应用仓库内补丁 `after-product.patch` 重建历史 `b21ce778` 的同一
产品树。历史提交只保留为 provenance 说明，不出现在复现命令中。

守卫单测：[`tests/unit/evidence-plan-1879.test.ts`](../../tests/unit/evidence-plan-1879.test.ts)。

## 截图

### 贪食蛇

Before（`dac430ba`，无手柄提示）：

![Before 贪食蛇卡片](before-hub-snake-card-desktop-1440x1000.png)

After（`dac430ba` + `after-product.patch`，追加手柄提示）：

![After 贪食蛇卡片](after-hub-snake-card-desktop-1440x1000.png)

### 俄罗斯方块

Before（`dac430ba`，无手柄提示）：

![Before 俄罗斯方块卡片](before-hub-tetris-card-desktop-1440x1000.png)

After（`dac430ba` + `after-product.patch`，追加手柄提示）：

![After 俄罗斯方块卡片](after-hub-tetris-card-desktop-1440x1000.png)

### 2048

Before（`dac430ba`，无手柄提示）：

![Before 2048 卡片](before-hub-2048-card-desktop-1440x1000.png)

After（`dac430ba` + `after-product.patch`，追加手柄提示）：

![After 2048 卡片](after-hub-2048-card-desktop-1440x1000.png)

### 打砖块

Before（`dac430ba`，无手柄提示）：

![Before 打砖块卡片](before-hub-breakout-card-desktop-1440x1000.png)

After（`dac430ba` + `after-product.patch`，追加手柄提示）：

![After 打砖块卡片](after-hub-breakout-card-desktop-1440x1000.png)

### 扫雷

Before（`dac430ba`，无手柄提示）：

![Before 扫雷卡片](before-hub-minesweeper-card-desktop-1440x1000.png)

After（`dac430ba` + `after-product.patch`，追加手柄提示）：

![After 扫雷卡片](after-hub-minesweeper-card-desktop-1440x1000.png)

### 镇煞

Before（`dac430ba`，无手柄提示）：

![Before 镇煞卡片](before-hub-zhen-sha-card-desktop-1440x1000.png)

After（`dac430ba` + `after-product.patch`，追加手柄提示）：

![After 镇煞卡片](after-hub-zhen-sha-card-desktop-1440x1000.png)
