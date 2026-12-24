# #1134 t0 次入口行前移至首屏 Before / After 证据

本目录是 Issue #1134 t0「把大厅次入口行移到 featured card 之前，让幽灵墙入口进入
320×640 首屏」的 Before / After 视觉证据，是上一层 t1 入口证据的同场景补充。
6 张 PNG 全部来自固定 Playwright 容器内真实 Chromium headless 的生产构建捕获，
**不是 mockup**；没有裁切、拼接或手绘。Before 与 After 使用同一路由 `#/`、同一
固定时钟、同一空账本、同一组上下文参数与同一落定条件，唯一差别是产品构建。

## 两个固定提交

| 车道 | 产品提交 | 说明 |
| --- | --- | --- |
| Before | `e1dc1625e6ac9bbfb493fe23c89fe74042aef9ea`（`e1dc1625`） | 本任务开始时的已合入 main：幽灵墙入口已存在，但 `.hero-secondary-entries` 行仍排在 featured card 之后，320×640 首屏内看不到 `enter-ghosts`。 |
| After | `351efa8f558d12a6a37d71f473d964fc58551290`（`351efa8f`） | PR #1191 在 `origin/main` 上的 squash 合并提交，产品树与历史 PR 分支提交 `01b5824f` 逐字节一致：次入口行移到 `.hero-visual` 内 featured card 之前，视觉顺序与 DOM 顺序一致（没有 `order` 覆盖）。 |

两棵树都由 `git archive` 展开成固定产品树后独立构建；After 的截图不构建当前
checkout 的未提交状态。证据文件本身在 After 产品提交之后加入，不参与 Vite 构建，
因此采集到的 After 构建只由 `351efa8f` 的产品源码决定；历史分支提交 `01b5824f` 只作 provenance 说明，不再作为复现 pin。

| 产品树 | 提交 | `computeProductTreeDigest` sha256 |
| --- | --- | --- |
| Before | `e1dc1625e6ac9bbfb493fe23c89fe74042aef9ea` | `085b7c0630cd1af64776b81a6d82894c1b9536ec9eafaa0ec684f77ee90f5c51` |
| After | `351efa8f558d12a6a37d71f473d964fc58551290` | `c1d6adbd2dfeb02445b3aa0d41150f70fedae92ab2e0a62f5b72717c369db29e` |

脚本在 `vite build` 之前校验产品树摘要与 `src/app/hub.ts` 的 hero 标记，并断言
Before 的次入口行在 featured card 之后、After 的在之前；旧树、错提交或产品树漂移
都会在构建前失败。

## 场景与断言

同一场景是 `#/` 大厅 hero 的首屏，`window.scrollY = 0`，不滚动、不裁切。固定上下文：

- 固定时钟 `2026-12-12T12:00:00Z`，时区 UTC，当天 `share/daily` 轮换到「打砖块」；
- 空账本（不写 `playground:v1:ghost.history`），因此不渲染「本机幽灵」区块，
  但 `enter-ghosts` 始终存在；
- 深色主题、`reducedMotion: reduce`、`locale: zh-CN`、DPR 1；
- 视口 1440×1000、375×667、320×640；
- 等待条件：`goto` 等 `networkidle` → `#hero-title` 可见 →
  `document.fonts.ready` → 300ms settle。

每张截图前都断言：无 page error、恰好一个 h1、`scrollY = 0`、无横向滚动、次入口行
恰好 4 个孩子、每枚入口是原生 `<a>` 且 href 分别为 `#/daily` / `#/records` /
`#/achievements` / `#/ghosts`、触控高度均 ≥44px。`hero-visual` 的子节点顺序必须
两态各自正确：Before 是 `[featured card, row]`，After 是 `[row, featured card]`。
After 额外断言 `enter-ghosts` 在三个视口首屏内且未被遮挡，并逐个视口点击进入
`#/ghosts`（幽灵墙页面可见、无 page error）。

| 视口 | 阶段 | `hero-visual` 顺序 | 次入口行 y / 高 | `enter-ghosts` y / bottom | 首屏内 |
| --- | --- | --- | --- | --- | --- |
| 1440×1000 | Before | `[card, row]` | `631` / `99.09` | `684.55` / `730.09` | 是 |
| 1440×1000 | After | `[row, card]` | `172.05` / `99.09` | `225.59` / `271.14` | 是 |
| 375×667 | Before | `[card, row]` | `1004.03` / `95.09` | `1053.58` / `1099.13` | **否** |
| 375×667 | After | `[row, card]` | `526.98` / `95.09` | `576.53` / `622.08` | 是 |
| 320×640 | Before | `[card, row]` | `989.53` / `95.09` | `1039.08` / `1084.63` | **否** |
| 320×640 | After | `[row, card]` | `512.48` / `95.09` | `562.03` / `607.58` | 是 |

320×640 与 375×667 两档的次入口行在四个入口下折成两行（行高 95.09），这正是
After 首屏内需要的高度余量；1440×1000 的视觉栏较窄，四个入口同样折成两行，
Before/After 行高一致，只有行与 card 的相对顺序变了。所有行的单枚入口高度都是
`45.546875px`，`scrollWidth === clientWidth`。

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | sha256 |
| --- | --- | --- | --- |
| `before-hero-1440x1000.png` | Before | 1440×1000 / 1440×1000 | `1381918d1a62df40d5fd6430ec29e98919c7e8e1278f315c53d36dd69007a81b` |
| `after-hero-1440x1000.png` | After | 1440×1000 / 1440×1000 | `f77cc11680d908959f97ef48332998c9ac1d5a80156fd0fdea837a72472b43aa` |
| `before-hero-375x667.png` | Before | 375×667 / 375×667 | `7e7443ad9907e0b7fb6919f01acaedd192fcd8115ef735ca9dd70a6d7c28222a` |
| `after-hero-375x667.png` | After | 375×667 / 375×667 | `265232a56134b297e45718834403e4970319770cdb95501c820cc4a5afabc01a` |
| `before-hero-320x640.png` | Before | 320×640 / 320×640 | `b1f891281f0a65b6863c2c85fc7ae1e5d7e185f8bb407be132f08e3e66b53a3e` |
| `after-hero-320x640.png` | After | 320×640 / 320×640 | `42e52fa2bf2bb04c99529298fc495684f873e20940e5a2e7e660a7a02f8e54c3` |

完整断言、DOM 顺序、每个入口的矩形、行矩形与每张图的 sha256 见
`capture-report.json`（表中的 320×640 行以该文件为准）。

## 像素差异范围

对已提交的 Before/After PNG 按相同视口逐像素比较，非零差异像素的包围盒（CSS px）
只落在 hero 视觉区：

- `320×640`：`x=0–320, y=486–640`（首屏内可见的次入口行与 featured card 顶部）；
- `375×667`：`x=0–375, y=509–667`；
- `1440×1000`：`x=805–1440, y=143–848`（视觉栏内行与 card 换位）。

其余区域逐像素相同：页头、街机文案、主 CTA 与页面背景都没有被这次移动改变。

## 截图

### 320×640（验收主视口）

Before：`scrollY = 0` 的首屏只有街机文案与主 CTA；次入口行在
`y = 989.53`，`enter-ghosts` 的 top 是 `1039.08`，远在 640px 首屏之外。

![Before 320x640：次入口行在 featured card 之后，首屏内看不到幽灵墙入口](before-hero-320x640.png)

After：同一首屏，次入口行移到 featured card 之前，`enter-ghosts` 的 bottom 是
`607.58 < 640`，四枚入口完整在首屏内。

![After 320x640：次入口行进入首屏，幽灵墙入口可见](after-hero-320x640.png)

### 375×667

Before：`enter-ghosts` 的 top 是 `1053.58`，仍在 667px 首屏之外。

![Before 375x667：幽灵墙入口在首屏之外](before-hero-375x667.png)

After：`enter-ghosts` 的 bottom 是 `622.08 < 667`，完整在首屏内。

![After 375x667：幽灵墙入口在首屏内](after-hero-375x667.png)

### 1440×1000

桌面两态都在首屏内；Before 的行在 featured card 之后，After 的行在之前，行本身与
入口文案不变。

![Before 1440x1000：次入口行在 featured card 之后](before-hero-1440x1000.png)

![After 1440x1000：次入口行在 featured card 之前](after-hero-1440x1000.png)

## 复采命令

`--after-commit` 必填，且必须是本目录固定的、`origin/main` 可达的 After 产品提交；容器入口会先在宿主
执行声明预检并自动展开缺失的固定产品树，因此干净工作树可以直接运行：

```sh
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1134/t0-first-screen/capture.mjs \
  --after-commit 351efa8f558d12a6a37d71f473d964fc58551290
```

宿主不能运行预检时可手工展开（`.plan/` 已被 gitignore，不提交）：

```sh
mkdir -p .plan/plan-1134-t0-before .plan/plan-1134-t0-after
git archive e1dc1625e6ac9bbfb493fe23c89fe74042aef9ea | tar -x -C .plan/plan-1134-t0-before
git archive 351efa8f558d12a6a37d71f473d964fc58551290 | tar -x -C .plan/plan-1134-t0-after
npm run screenshots:container -- evidence/plan-1134/t0-first-screen/capture.mjs \
  --after-commit 351efa8f558d12a6a37d71f473d964fc58551290
```

重复运行会重写 6 张 PNG 与 `capture-report.json`；固定容器内截图逐字节可复现。

## 验证边界

- 截图是视口捕获，不是整页长图：只证明这三个视口在 `scrollY = 0` 的首屏状态，
  不覆盖 DPR 2 的手机像素密度差异，也不替代单测与 e2e。
- 本 PR 的浏览器首屏验证以本目录的真实 Chromium 捕获为准；`tests/e2e/` 里
  #1191 越界加入的 320×640 首屏断言已移除，共享 e2e 的同一断言已由 #1195 在
  `tests/e2e/ghosts-cases.ts` 的 `defineHubGhostEntryCases()` 中覆盖。
- 本目录只增加证据、文档与复采脚本，不改产品源码；Before 从已合入 main 重放，
  不是拿当前 checkout 冒充。
