# 贪食蛇终局结算遮罩 Before / After 视觉证据（Issue #1480）

本目录是 Issue #1480 的真实浏览器 Before / After 视觉证据：贪食蛇终局结算遮罩
从「仅 `max-width: 560px` 时是视口级固定可滚动层，更宽视口仍是舞台内
`position: absolute` 层」改为「任意视口下都无条件成为覆盖视口的固定可滚动层」。
所有截图均由固定 Playwright 容器内的真实 Chromium headless 对两棵固定产品树
构建后的页面拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`3ff4bec16af328a32052906438fff843bbec6fc6`（`3ff4bec1`，PR #1452
  合并提交 `60ac6b45` 的父提交，即 #1452 合入之前）。终局遮罩只在
  `@media (max-width: 560px)` 内为 `position: fixed; inset: 0; z-index: 40` 的
  `overflow-y: auto` 视口层；`width > 560px` 的视口仍是舞台内 `position: absolute`
  层（`z-index: 3`），被 `overflow: hidden` 的方形舞台约束。
- **After 改动 revision（产品提交）**：`efcb38ec4e56e1254e8b36a9017d9f30799812ce`
  （`efcb38ec`，PR #1469 的产品 head commit），squash 合并为 main 提交
  `685d87ea1671b406b6b69afb3e72dd64cfd366b7`（`685d87ea`，重新落地贪食蛇终局结算遮罩修复并覆盖边缘视口）。
  两个 commit 的产品树逐字节一致（`git diff efcb38ec 685d87ea` 为空）；`685d87ea` 可从
  main 到达，而 `efcb38ec` 只是 PR 分支提交，因此两棵归档树固定到 `685d87ea`，报告同时用
  `afterProductCommit: efcb38ec…` 标注产品 head commit。
  `gameover` / `won` 遮罩在所有视口下均为 `position: fixed; inset: 0; z-index: 40`
  的 `overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain` 视口级
  可滚动层；结算卡 `margin-block: auto`，舞台 `z-index: 30` 高于粘性头部
  `.site-header` 的 `z-index: 20`。
- **本次证据提交**：新增 `evidence/plan-1480/` 与只读守卫
  `tests/unit/evidence-plan-1480.test.ts`；不改产品源码 `src/`，不改其他既有截图，
  不改 e2e 或预算 / 计数文档。
- 采集脚本：[`capture.mjs`](./capture.mjs)
- 采集报告（含逐项断言、几何、滚动可达性与 PNG 尺寸 / 字节 / sha256）：
  [`capture-report.json`](./capture-report.json)
- 只读结构守卫：[`tests/unit/evidence-plan-1480.test.ts`](../../tests/unit/evidence-plan-1480.test.ts)

## 固定产品树与源码锁定

两棵产品树都在构建前由 `capture.mjs` 调用
`scripts/lib/product-tree-provenance.mjs` 校验整体产品树 digest，并额外锁定
`src/games/snake/snake.css` 与 `src/games/snake/snake-view.ts` 的 sha256；任一
漂移或缺失都会在构建前失败，不会覆盖现有 PNG 与报告。证据来自两棵固定归档树
（Before `3ff4bec1`、After `685d87ea`），不是当前工作树：当前 `main` 可能已有
后续产品改动，复采与 provenance 校验一律以按固定 commit 展开的归档树为准。

| 阶段 | 产品提交 | 简短 | 产品树 digest | 文件数 | `snake.css` sha256 | `snake-view.ts` sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| Before | `3ff4bec16af328a32052906438fff843bbec6fc6` | `3ff4bec1` | `0c065ab6bf85f8d237524a73fb2a8561043b0e0c07809260faa06bb551b1995f` | 161 | `f014fd9dab7051d16c61a20b49eb51d4a38f8d10c3aa14d7092f4297bc28cb83` | `658938fa0023c068d70a17260ed95f7baa420fc12507fa9e3cdfbe15bf901676` |
| After | `685d87ea1671b406b6b69afb3e72dd64cfd366b7`（产品 head `efcb38ec4e56e1254e8b36a9017d9f30799812ce`，同一产品树） | `685d87ea` / `efcb38ec` | `f50d23fb958e3ea1389fb82d5709df407368b1b4bc1fd88e2517b447c6022d5e` | 161 | `631123bc19648f2d747bfa412d5b8d728c1758132989f7909e0313717cd0b4da` | `45863f2004b5c22fbf4d3fa71b53e6237fb9761c97e593207d743fb33fb2b554` |

## 采集环境与同一场景

- **采集环境**：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内真实 Chromium headless `156.0.8078.80`；`source=container`、
  `target=desktop`、`engine=chromium`、DPR 1、`theme=dark`（深色主题）、
  `reducedMotion: reduce`、`zh-CN`、UTC；视口截图（`fullPage: false`）。
- **同一场景**：两阶段都打开 `#/games/snake?debug=1&food=0,0`，等待真实
  `ready` 状态后按 `Space` 开局，再按 `ArrowUp` 让贪食蛇撞上顶墙，进入同一
  `gameover` 结算（标题「撞上了」）；两阶段都在 `localStorage` 预置同一成就进度
  `playground:v1:achievement.progress`（`snake` 9 局、其余 0 局、每日 2 天），
  结算后真实写入第 10 局并显示「新解锁：贪食蛇·十局」「新解锁：十局成就」
  「下一枚：俄罗斯方块·首局，还差 1 局」，以及「再来一局 / 保存战报 / 发起挑战」
  三个动作按钮。
- **等待条件**：两阶段都等待真实结算状态、标题、成就反馈行、保存战报与发起挑战
  按钮出现，等待落定帧后才截图；断言页面无 `console.error` / `pageerror`。
- 产品构建由 `vite build` 完成并用 `vite preview` 提供，两棵树分别构建、分别起
  preview，不使用 mock 页面或静态 HTML。

## 视口清单

验收要求至少覆盖的 5 个视口（> 560px，在 Before 基线下均为舞台内绝对定位层）：

| 视口 | 在 #1452 宽/高组合断点中的含义 | Before（`3ff4bec1`） | After（`685d87ea`） |
| --- | --- | --- | --- |
| 768×640 | 宽 ≤860 且高 ≤720 | 舞台内 `absolute`，不覆盖视口 | 视口级 `fixed` 可滚动层 |
| 667×375 | 宽 ≤860 且高 ≤720 | 舞台内 `absolute`，卡片位于首屏之外 | 视口级 `fixed` 可滚动层，`maxScroll=29px` |
| 1280×720 | 仅高 ≤720 命中 | 舞台内 `absolute`，卡片底部超出 720 视口 | 视口级 `fixed` 可滚动层 |
| 860×900 | 仅宽 ≤860 命中 | 舞台内 `absolute`，不覆盖视口 | 视口级 `fixed` 可滚动层 |
| 861×721 | 宽 >860 且高 >720（不命中旧断点） | 舞台内 `absolute`，不覆盖视口 | 视口级 `fixed` 可滚动层（无条件修复覆盖） |

另含两个补充对照视口：

- **320×640**：Before 已被旧 `max-width: 560px` 规则命中为固定层，After 保持固定层；
  两张 PNG 尺寸、字节数与 sha256 完全一致，是不变对照。
- **1440×1000**：旧宽/高组合断点同样不命中；Before 为舞台内绝对层（卡片未裁切），
  但 After `685d87ea`（产品 head `efcb38ec`）的无条件固定层把它也改为覆盖全视口的固定层。因此它作为
  宽屏补充对照保留，Before/After 画面不同，不是字节不变对照。

## 遮罩几何与滚动可达性断言

`capture-report.json` 为每张图记录 `layout`（遮罩 / 舞台 / 头部 / 卡片的计算样式与
几何）和 `after` 阶段的 `reachability`（滚动可达性测量）；所有断言均为 `pass: true`。

- **通用**：无页面错误、`data-status="gameover"`、标题「撞上了」、hash 一致、三个
  结算动作按钮（`primary` / `report-save-button` / `challenge-button`）与三行成就
  反馈（`achievement-unlocked-snake.ten` / `achievement-unlocked-plays-10` /
  `achievement-next`）存在。
- **Before**：宽度 ≤560px 时断言 `position: fixed`、覆盖视口、`z-index: 40`、
  `overflow-y: auto`；宽度 >560px 时断言 `position: absolute`、不覆盖视口、
  `z-index: 3`、舞台 `overflow: hidden`，且遮罩盒完全位于舞台盒内。实际几何（例如
  768×640 下遮罩 `734×734`、舞台 `736×736`、卡片 y 433.5–813.67；667×375 下卡片
  y 383–763.17 完全在首屏之下）记录在报告里。
- **After**：所有 7 个视口断言遮罩 `position: fixed` 并覆盖整个视口、`z-index: 40`、
  `display: flex; flex-direction: column; align-items: center;
  justify-content: flex-start`、`overflow-x: hidden; overflow-y: auto;
  overscroll-behavior: contain`；舞台 `z-index: 30` 高于头部 `z-index: 20`；文档与
  遮罩横向溢出均为 0。
- **After 滚动可达性**：把三行成就反馈与三个按钮逐项 `scrollIntoView` 后断言元素
  在视口内、可见高度等于自身高度、命中测试落在元素本身（无遮挡），按钮高度且可见
  高度均 ≥44px；667×375 下遮罩 `maxScroll=29px`（需滚动才能看到卡片底部），其余
  视口 `maxScroll=0px`。遮罩滚动指标与布局探针一致。

## 固定容器复采命令

```bash
npm run deps:worktree
mkdir -p .plan/plan-1480-before .plan/plan-1480-after
git archive 3ff4bec1 | tar -x -C .plan/plan-1480-before
git archive 685d87ea | tar -x -C .plan/plan-1480-after
npm run screenshots:container -- evidence/plan-1480/capture.mjs
```

`.plan/` 已在 `.gitignore` 中，两棵展开的归档与临时截图目录都不入库。

## 全部 Before / After PNG 契约

14 张 PNG（7 视口 × Before/After）。下表的尺寸、字节数与 sha256
与 `capture-report.json` 及守卫测试的硬编码期望一致：

| 文件 | 阶段 | 视口 | 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `after-snake-settlement-1280x720.png` | after | 1280x720 | 1280×720 | 353238 | `14b5779c1947d87e9a346faafeb6880e0b21c00ffccd82b84a866398d150777f` |
| `after-snake-settlement-1440x1000.png` | after | 1440x1000 | 1440×1000 | 447998 | `63bbce9777f5324b5e75bceeba783e29f87cec40eb0b47325e3a88d88bbe9fd5` |
| `after-snake-settlement-320x640.png` | after | 320x640 | 320×640 | 116290 | `6bff936afdb6c4486896cbc703e5a113270a6ad1b602243fbe2d84a65488d881` |
| `after-snake-settlement-667x375.png` | after | 667x375 | 667×375 | 141824 | `596f841c1b6aadc79fc85dd4020998a03ce7a58a4b585a73877ac89ec9a2fd3e` |
| `after-snake-settlement-768x640.png` | after | 768x640 | 768×640 | 219757 | `796fe2b84806dda20a97c83777dbef5f06263e26e987330d6ff9cfff5d4f17be` |
| `after-snake-settlement-860x900.png` | after | 860x900 | 860×900 | 280807 | `293c1c203c0b0c72e4ddbc0bb66745a100b6aa1a372f8267874bd10496b966ba` |
| `after-snake-settlement-861x721.png` | after | 861x721 | 861×721 | 271059 | `7bc19b4a275963f2699ac8482cf271153296c977880f3be35dce2389154a5c07` |
| `before-snake-settlement-1280x720.png` | before | 1280x720 | 1280×720 | 313034 | `1d1cf4565474036eace16e7249e4c3c857899c6ef6c5a567a6b13dca21d43fcc` |
| `before-snake-settlement-1440x1000.png` | before | 1440x1000 | 1440×1000 | 385580 | `7b5083e258a5e48c2ec36fd9e26c9a999de9fdde5e2d564842c0559c4bd03620` |
| `before-snake-settlement-320x640.png` | before | 320x640 | 320×640 | 116290 | `6bff936afdb6c4486896cbc703e5a113270a6ad1b602243fbe2d84a65488d881` |
| `before-snake-settlement-667x375.png` | before | 667x375 | 667×375 | 112008 | `b9e874673843e938527a4acc9edceae3ba702ed322c2589cea2b31f46524cffc` |
| `before-snake-settlement-768x640.png` | before | 768x640 | 768×640 | 195350 | `fe1e0bd1faee2500c7fb57d939011478640f758ee997b8f63f948c58941e72d1` |
| `before-snake-settlement-860x900.png` | before | 860x900 | 860×900 | 285521 | `9ccc5095299ebb3252bf71b1795bf8ad060c3fcb570cd6db39c22e4902f048ce` |
| `before-snake-settlement-861x721.png` | before | 861x721 | 861×721 | 254381 | `851fb872506f18c0f2c6f1d94a6077e85a5b6e06a644542ff774a1888fe451b5` |

## 7 视口 Before / After 画面

| 视口 / 主题 | Before（`3ff4bec1`） | After（`685d87ea`） |
| --- | --- | --- |
| 768x640 | ![Before 768x640](./before-snake-settlement-768x640.png) | ![After 768x640](./after-snake-settlement-768x640.png) |
| 667x375 | ![Before 667x375](./before-snake-settlement-667x375.png) | ![After 667x375](./after-snake-settlement-667x375.png) |
| 1280x720 | ![Before 1280x720](./before-snake-settlement-1280x720.png) | ![After 1280x720](./after-snake-settlement-1280x720.png) |
| 860x900 | ![Before 860x900](./before-snake-settlement-860x900.png) | ![After 860x900](./after-snake-settlement-860x900.png) |
| 861x721 | ![Before 861x721](./before-snake-settlement-861x721.png) | ![After 861x721](./after-snake-settlement-861x721.png) |
| 320x640（不变对照，Before/After 字节完全一致） | ![Before 320x640](./before-snake-settlement-320x640.png) | ![After 320x640](./after-snake-settlement-320x640.png) |
| 1440x1000（宽屏补充对照；旧宽/高断点不命中，但 685d87ea 的无条件固定层仍使它变化） | ![Before 1440x1000](./before-snake-settlement-1440x1000.png) | ![After 1440x1000](./after-snake-settlement-1440x1000.png) |

## 守卫与边界

- `tests/unit/evidence-plan-1480.test.ts` 只读校验：本目录恰好包含 14 张 PNG、
  `README.md`、`capture.mjs` 与 `capture-report.json`；逐张校验 PNG 签名 / IHDR
  尺寸 / 字节数 / sha256 与报告、README 一致；校验报告契约（固定环境、场景、
  验收视口清单、Before/After 断言、遮罩几何与滚动可达性）；校验 5 个验收视口的
  Before/After 均存在且不同、320×640 为字节一致的不变对照；校验 README 的相对链接
  与基线 / After 产品提交 `efcb38ec` / squash 合并 `685d87ea` 标注；校验报告
  `afterProductCommit`、`provenance.after.productTreeMatchesMerge` 与固定树 / 真实构建守卫。
- 守卫不启动浏览器或容器、不构建、不写仓库文件。
