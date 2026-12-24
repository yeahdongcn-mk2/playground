# 2048 终局结算遮罩 Before / After 证据（Issue #1472 t1 / PR #1471）

本目录是 PR #1471（2048 终局结算遮罩边缘视口修复）的 Before / After 真实浏览器视觉证据线，覆盖 1440×1000、1280×720、1024×768、861×800、768×640、667×375 与 320×640 七个视口。

- **Before 基线**：`df15daf31bccac31b871c3d913b68b01f1eba09e`（`df15daf3`，PR #1471 合并前的最新 main，含 #1469）。终局遮罩只在 `(max-width: 860px), (max-height: 720px)` 提升为视口固定层；861×800、1024×768 与 1440×1000 的遮罩留在方形舞台内，结算卡（含成就反馈和挑战对比块）高于舞台时被 `overflow: hidden` 裁切，且遮罩不是滚动容器，无法滚到底部。产品树 sha256：`f50d23fb958e3ea1389fb82d5709df407368b1b4bc1fd88e2517b447c6022d5e`（161 文件）。
- **After 产品提交**：`e725bb76efd10dadc15c75a110097160832a0229`（`e725bb76`，PR #1471 的 squash 合并提交；产品树与历史 PR 分支提交 `955d01c70a7ad571dc8bcbd1e6a35bc2cd5743c6` 逐字节一致，2048 终局结算层的产品实现与 main 经 #1486 合入的修复等价并沿用 main 更严格的契约测试，本 PR 保留桌面侧栏重启 e2e 与证据线）。终局遮罩在任何视口都是纵向 flex 滚动容器（卡片放得下时居中、放不下时从顶部开始滚动），只有 `<=860px` 宽或 `<=720px` 高的窗口仍提升为视口固定层；861×800、1024×768 与 1440×1000 保留舞台内遮罩并允许纵向滚动，桌面侧栏与重开按钮不被覆盖。产品树 sha256：`3bcc212d9f06c08c36e17e7d139239ffa067b971817314aea41e5fea8794d411`（161 文件）。证据来自两棵固定归档树（Before `df15daf3`、After `e725bb76`），不是当前工作树：当前 `main` 可能已有后续产品改动，复采与 provenance 校验一律以按固定 commit 展开的归档树为准。后续证据 / 文档 / 测试提交不改产品源码，After 产品树仍与 `e725bb76`（以及历史分支提交 `955d01c7`）逐字节一致。
- **场景**：`#/games/2048?debug=1&seed=135&board=...&challenge=<固定好友卡>`，预置成就进度 `2048` 9 局、每日打卡 2 天；点「开始游戏」后按一次 `ArrowLeft` 合并成无路可走的终局。结算遮罩显示「新纪录！」、本局新解锁「2048·十局」「十局成就」与下一枚「贪食蛇·首局，还差 1 局」、保存战报、发起挑战、挑战对比块与重开按钮（含对比块时卡片高约 616px，高于 861×800 的 416px 舞台、1024×768 的 399px 舞台与 1440×1000 的 480px 舞台，确保覆盖「放不下时可滚动」路径）。
- **采集环境**：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`），真实 Chromium headless，深色主题、`reducedMotion: reduce`、`zh-CN`、UTC、DPR 1；两版产品树均由 `vite build` + `scripts/generate-pwa.mjs` 真实构建并由 `vite preview` 提供，不是 mockup。
- **复采命令**：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1472-t1-before .plan/plan-1472-t1-after
git archive df15daf3 | tar -x -C .plan/plan-1472-t1-before
git archive e725bb76 | tar -x -C .plan/plan-1472-t1-after
npm run screenshots:container -- evidence/plan-1472-t1/capture.mjs \
  --after-commit e725bb76efd10dadc15c75a110097160832a0229
```

`--after-commit` 必须等于固定 After 归档 commit 的完整 40 位 SHA（`e725bb76efd10dadc15c75a110097160832a0229`）；传入其他 commit 会在构建前报错，报错指向固定的 `e725bb76` 归档而不是把传入 commit 当作固定归档，provenance 也只记录固定归档 commit。两棵归档树都必须在 `vite build` 前通过固定产品树 sha256 与 161 文件校验；当前工作树的产品树不参与校验，因此可在任意当前 `main` 工作树上复采。脚本在写出任何 PNG / 报告前断言：Before 产品树 sha256 固定为 `f50d23fb958e3ea1389fb82d5709df407368b1b4bc1fd88e2517b447c6022d5e`（161 文件），After 产品树 sha256 固定为 `3bcc212d9f06c08c36e17e7d139239ffa067b971817314aea41e5fea8794d411`（161 文件），只校验 Before / After 两棵固定归档树而不比较当前工作树；每个视口都真实到达终局、成就反馈与挑战对比块可见、按钮高度 ≥44px、无横向滚动、进度写入 10 局。Before 在 861×800 / 1024×768 / 1440×1000 断言 `overflow-y: visible`、尝试滚到底后 `scrollTop` 仍为 0 且卡片底部落在舞台裁切区外；After 断言卡片顶部在 `scrollTop: 0` 可见、滚到底后卡片底部（含对比块）进入舞台 / 视口内且 `scrollTop > 0`，861×800 / 1024×768 / 1440×1000 的 `document.elementFromPoint` 在侧栏重开按钮中心命中按钮本身（未被遮罩拦截），窄 / 矮视口仍为 `position: fixed` + `z-index: 30` 舞台。逐项断言与几何数据见 [`capture-report.json`](./capture-report.json)。

## 桌面宽屏 1440×1000

| Before（`df15daf3`） | After（`e725bb76`） |
| --- | --- |
| ![Before 1440×1000](./before-2048-gameover-1440x1000.png) | ![After 1440×1000](./after-2048-gameover-1440x1000.png) |

After 在舞台内滚动（`scrollTop` 0 → 170）；侧栏重开按钮保持可点击，没有被全视口遮罩覆盖。

### 1280×720

| Before（`df15daf3`） | After（`e725bb76`） |
| --- | --- |
| ![Before 1280×720](./before-2048-gameover-1280x720.png) | ![After 1280×720](./after-2048-gameover-1280x720.png) |

### 1024×768

| Before（`df15daf3`） | After（`e725bb76`） |
| --- | --- |
| ![Before 1024×768](./before-2048-gameover-1024x768.png) | ![After 1024×768](./after-2048-gameover-1024x768.png) |

### 861×800

| Before（`df15daf3`） | After（`e725bb76`） |
| --- | --- |
| ![Before 861×800](./before-2048-gameover-861x800.png) | ![After 861×800](./after-2048-gameover-861x800.png) |

### 768×640

| Before（`df15daf3`） | After（`e725bb76`） |
| --- | --- |
| ![Before 768×640](./before-2048-gameover-768x640.png) | ![After 768×640](./after-2048-gameover-768x640.png) |

### 667×375

| Before（`df15daf3`） | After（`e725bb76`） |
| --- | --- |
| ![Before 667×375](./before-2048-gameover-667x375.png) | ![After 667×375](./after-2048-gameover-667x375.png) |

### 320×640

| Before（`df15daf3`） | After（`e725bb76`） |
| --- | --- |
| ![Before 320×640](./before-2048-gameover-320x640.png) | ![After 320×640](./after-2048-gameover-320x640.png) |

### 861×800 与 1024×768 滚到底部（After）

After 把舞台内遮罩滚到底后，成就反馈、行动按钮与挑战对比块完整可达：

| 1024×768 顶部 | 1024×768 滚到底 | 861×800 顶部 | 861×800 滚到底 |
| --- | --- | --- | --- |
| ![1024×768 顶部](./after-2048-gameover-1024x768.png) | ![1024×768 滚到底](./after-2048-gameover-1024x768-scrolled-bottom.png) | ![861×800 顶部](./after-2048-gameover-861x800.png) | ![861×800 滚到底](./after-2048-gameover-861x800-scrolled-bottom.png) |

## 断言摘要

- **Before 裁切**：861×800、1024×768、1440×1000 在 Before 下 `overflow-y: visible`，卡片高 616.17px，底部超出舞台（如 1024×768 舞台 399.36px、可视高 397.36px），把遮罩 `scrollTop` 设为最大值后仍为 0，对比块与卡片底部不可达。
- **After 可滚动**：同一三个视口在 After 下 `position: absolute`、`overflow-y: auto`、`stage z-index: auto`，滚到底后 `scrollTop` 分别为 170 / 251 / 234px，卡片底部进入舞台内。
- **固定层保留**：320×640、667×375、768×640、1280×720 仍为 `position: fixed; inset: 0; z-index: 40`、舞台 `z-index: 30`；667×375 与 320×640 卡片高于视口时可通过固定层滚动（`scrollTop` 265 / 58px）。
- **侧栏可用**：861×800、1024×768、1440×1000 的重开按钮中心 `elementFromPoint` 命中按钮本身；1440×1000 的遮罩不再覆盖侧栏。

PNG 尺寸与 sha256：

| 文件 | 阶段 | 视口 | 状态 | PNG 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| `before-2048-gameover-1440x1000.png` | before | 1440x1000 | gameover top (scrollTop 0) | 1440×1000 | 381742 | `8cd18243444c1d2c9e4433efa4dab09386614452ec13b0bdb5ac478138c420b4` |
| `before-2048-gameover-1280x720.png` | before | 1280x720 | gameover top (scrollTop 0) | 1280×720 | 355066 | `9d21a06030ea8c9f86b3611e34efdca81bf86f2f0283aec7022112189d543549` |
| `before-2048-gameover-1024x768.png` | before | 1024x768 | gameover top (scrollTop 0) | 1024×768 | 262293 | `457c2736550f034331e044cb49731420131ceefa14bee6ebf367cab870641f64` |
| `before-2048-gameover-861x800.png` | before | 861x800 | gameover top (scrollTop 0) | 861×800 | 256275 | `52c6669c6b6f323b86a2a628d7e4b274740cf6097687eeb7f53472ac47e229b9` |
| `before-2048-gameover-768x640.png` | before | 768x640 | gameover top (scrollTop 0) | 768×640 | 223144 | `8e5b670457586187e348504d68bdbc97f30e241f25098dd2bc2663a9aea93b2a` |
| `before-2048-gameover-667x375.png` | before | 667x375 | gameover top (scrollTop 0) | 667×375 | 137014 | `ee5536ecdeb952f4a33fd3348c2036caa3af66e813d9ac920efbaf0de084bf7d` |
| `before-2048-gameover-320x640.png` | before | 320x640 | gameover top (scrollTop 0) | 320×640 | 98763 | `944859d2164573e273b846242a1d576c5a2bcfd83ee493672d9d50eda49ce38c` |
| `after-2048-gameover-1440x1000.png` | after | 1440x1000 | gameover top (scrollTop 0) | 1440×1000 | 381744 | `89cd91ab31c990bcb5fd1528887bd885294a19c31f25dec6c3415b863fadd171` |
| `after-2048-gameover-1280x720.png` | after | 1280x720 | gameover top (scrollTop 0) | 1280×720 | 355066 | `9d21a06030ea8c9f86b3611e34efdca81bf86f2f0283aec7022112189d543549` |
| `after-2048-gameover-1024x768.png` | after | 1024x768 | gameover top (scrollTop 0) | 1024×768 | 262293 | `457c2736550f034331e044cb49731420131ceefa14bee6ebf367cab870641f64` |
| `after-2048-gameover-1024x768-scrolled-bottom.png` | after | 1024x768 | gameover scrolled to overlay bottom | 1024×768 | 227880 | `015214b8d0aed13777b866f01d90fab04ff767812de7a2ab81945d5ffdc8cd5c` |
| `after-2048-gameover-861x800.png` | after | 861x800 | gameover top (scrollTop 0) | 861×800 | 256137 | `ecf444907c650846d256d27f9bbd0ca22201dd2495c45f6cc0380e3b3f6042b2` |
| `after-2048-gameover-861x800-scrolled-bottom.png` | after | 861x800 | gameover scrolled to overlay bottom | 861×800 | 224177 | `262f6e9b73d9eb01396fac612f7e1201aaf27b10021de3dd84829e8d3dcd4d18` |
| `after-2048-gameover-768x640.png` | after | 768x640 | gameover top (scrollTop 0) | 768×640 | 223144 | `8e5b670457586187e348504d68bdbc97f30e241f25098dd2bc2663a9aea93b2a` |
| `after-2048-gameover-667x375.png` | after | 667x375 | gameover top (scrollTop 0) | 667×375 | 137014 | `ee5536ecdeb952f4a33fd3348c2036caa3af66e813d9ac920efbaf0de084bf7d` |
| `after-2048-gameover-320x640.png` | after | 320x640 | gameover top (scrollTop 0) | 320×640 | 98763 | `944859d2164573e273b846242a1d576c5a2bcfd83ee493672d9d50eda49ce38c` |
