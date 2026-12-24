# #1134 t1 大厅「幽灵墙」入口 Before / After 证据（rebase 到 #1151 大厅）

> **t0 补充**：同一 Issue 的 t0「把次入口行移到 featured card 之前，让幽灵墙入口
> 进入 320×640 首屏」的 Before / After 证据在
> [`t0-first-screen/`](t0-first-screen/README.md)。那份证据在已合入 main 上把行
> 从 card 之后移到之前，分别采 320×640、375×667 与 1440×1000 首屏；本文件保留下方
> t1「新增幽灵墙入口」的原始对照，两者是同一 Issue 的不同子任务，不要互相覆盖。

本目录是 Issue #1134 t1 子任务（大厅次入口行的「幽灵墙」入口；t0 之前该行在手机上
位于首屏下方）的 Before / After 视觉证据。8 张 PNG 全部来自固定 Playwright 容器内真实 Chromium headless 的生产构建
捕获，**不是 mockup**，没有裁切、拼接或手绘；Before 与 After 使用同一组上下文参数
（深色、`reducedMotion: reduce`、`zh-CN`、UTC、固定时钟、空账本），唯一差别是产品
构建。

本次证据在 PR #1139 rebase 到 #1151（`977777c2`）之后重拍：#1151 把大厅首屏改成
街机厅开场，文案与 CTA 在前、featured card 与次入口行在后，所以 Before 基线也从
旧的 `7446236a` 换成 rebase 后的 `origin/main`，Before/After 的产品差异仍然只有
「幽灵墙」这一枚次入口。

## 两个固定提交

| 车道 | 产品提交 | 说明 |
| --- | --- | --- |
| Before | `977777c26c31bcb76b10c51e399ff5fab42a66f4`（`977777c2`） | rebase 后的 `origin/main`：大厅次入口行只有「今日一局」与「战绩册」两枚链接。 |
| After | `977777c26c31bcb76b10c51e399ff5fab42a66f4`（`977777c2`，main 可达基线）+ 仓库内补丁 [`after-product.patch`](./after-product.patch) | 补丁把产品树重建为历史 PR 分支产品提交 `5a916e0396d53276edbadf95d4f677d2450544c8`（`5a916e03`）的同一棵树：同一行追加「幽灵墙 →」，指向 `#/ghosts`。 |

两棵树都由 `git archive 977777c26c31bcb76b10c51e399ff5fab42a66f4` 展开成固定产品树后独立构建；After 的截图不构建当前
checkout 的未提交状态。`origin/main` 上没有产品树与 `5a916e03` 完全相同的 squash 合并
提交（PR #1139 的 squash 合并提交 `f8163500` 还带入了较新的 `public/social-preview.png`），
因此 After 改为 main 可达基线 `977777c2` 加仓库内补丁 `after-product.patch`
（sha256 `3e62483941d5fa2902b56008d9ad010efbf6ab1c4bf72f1e7df4e6d5811d422e`）重建同一产品树；`5a916e03` 只保留为历史产品提交说明，不再
作为复现 pin。脚本用两棵树的 `.origin-commit`、产品树摘要（Before
`bfa3db504057a3fac968321bd47918b5e6da86986de7a34acc0a953a4baf1f4d`，After
`b2fd9b21d46fab013feea95ce3753e850a789d2ce5c91066fffd2a78bbca5cce`）与
`hub.ts` / `router.ts` / `app.css` 的三处源码标记分别确认「没有入口」和「有入口」状态，
标记或摘要不符会在构建前退出。

## 场景与断言

主场景：空账本大厅 `#/`（fresh browser context，`localStorage` 没有
`playground:v1:ghost.history`），固定时钟 `2026-12-12T12:00:00Z` 让「今日一局」在
两个车道都轮换到打砖块，三种视口（1440×1000、320×640、390×844）各采一次快照。

最坏宽度场景：同一空账本大厅、320×640、固定时钟 `2026-12-10T12:00:00Z`，让「今日
一局」轮换到六款游戏里标题最长的俄罗斯方块（5 个字）。这一组专门证明三枚入口在
最宽日题下仍同排、不换行。

- **Before**：`enter-ghosts` 数量为 0，正文不出现「幽灵墙」；次入口行只有
  `enter-daily`、`enter-records` 两枚链接；空账本因此不渲染「本机幽灵」区块。
- **After**：`enter-ghosts` 唯一，`href="#/ghosts"`，是原生 `<a>`（无
  `tabindex` / `aria-disabled`），与「今日一局」「战绩册」同处
  `.hero-visual` 内的 `.hero-secondary-entries` wrapper，顺序为
  daily → records → ghosts；空账本仍渲染该入口，「本机幽灵」区块依旧按账本条件
  渲染（本组是空账本，故不出现）。
- **320×640 / 390×844**：三枚入口同排，每枚单行高 `45.55px`（44–48px 带内），
  `scrollWidth == clientWidth`（无横向滚动），featured card 宽度与 Before 一致
  （320 宽下 `296px`，390 宽下 `366px`）。#1140/#1151 之后大厅在手机上先排街机
  文案与主 CTA，次入口行落在首屏之外，因此这两档在截图前把次入口行滚动到视口中央
  （320×640 的 `scrollY=692`、390×844 的 `scrollY=609`，Before/After 相同）；
  1440×1000 保持 `scrollY=0`。行本身仍完整落在视口内，没有任何横向裁切。After
  实测行 box：
  - 320×640 打砖块：`x=28.31, y=297.53, width=263.38, bottom=343.08`；
  - 320×640 俄罗斯方块：`x=16.06, width=287.88, right=303.94`，仍在 320px 视口内；
  - 390×844 打砖块：`x=63.31, width=263.38, right=326.69`，仍在 390px 视口内。
- **1440×1000**：次入口行不换行，featured card 宽度与 Before 完全一致
  （`520px`），第三枚入口没有挤压 featured card；After 行 box 为
  `x=958.06, y=631, width=360.97, height=45.55`，仍在首屏内。

实现上，≤420px 的紧凑规则把这一行变成 `flex-wrap: nowrap` 并收紧
`padding-inline` / `gap`。320px 需要 4px 的 inline padding，按最宽日题留出余量；
把断点覆盖到 420px 是为了让常见 390px 手机在最宽日题下也不会把第三枚入口折到第二
行；上面 390×844 的实测行 box 是这一档唯一直接采样的依据。

这是对计划文字「只补 ≤380px 的紧凑横向间距」的一次偏离：实现取了 420px，因此
381–420px（390/414 宽手机）的「今日一局」「战绩册」「幽灵墙」也会从默认 18px
padding 收紧到 4px。上面的 390×844 对照就是这一档的 Before/After 证据：三枚入口
仍同排、单行 45.55px、无横向滚动，featured card 宽度不变。另有一条
`min-width: 861px and max-width: 1080px` 的窄两列规则保持单行，由 e2e 的 900px
断言覆盖（本目录不额外采图）。

这些断言由 `capture.mjs` 在两阶段各自的 PNG 发布前执行；任一不符会删除临时图并
非 0 退出，不会覆盖已提交证据。断言包括每枚入口的高度必须落在 `44px…48px` 的
单行带内，因此「flex 收缩导致胶囊文字换行、行高变成 ~69px」这种回归会直接失败，
而不只是看顶部坐标。逐视口的完整状态（包括 box、href、行顺序、滚动位置与滚动宽度）
记录在 `capture-report.json`。

对已提交的 8 张 PNG 按场景做逐像素比较，非零差异像素的包围盒（CSS px）为：

- `breakout-1440x1000`：`x=958–1319, y=631–677`，与 After 次入口行 box 重合；
- `breakout-320x640`：`x=28–292, y=298–343`，同样与次入口行 box 重合；
- `breakout-390x844`：`x=63–327, y=399–445`，同样与次入口行 box 重合；
- `tetris-320x640`：`x=16–304, y=298–343`，同样与次入口行 box 重合。

四组其余像素完全一致：第三枚入口没有移动 featured card、街机文案、游戏网格或其它
区块，视觉差异只落在这行次入口上。

## 采集上下文

| 项目 | Before | After |
| --- | --- | --- |
| 引擎 | Chromium `156.0.8078.80`（固定 Playwright 容器） | 同左 |
| 颜色主题 | `colorScheme: 'dark'` | 同左 |
| 动效 | `reducedMotion: 'reduce'` | 同左 |
| 语言 / 时区 | `locale: 'zh-CN'`、`timezoneId: 'UTC'` | 同左 |
| 时钟 | 主场景 `2026-12-12T12:00:00Z`（打砖块）；最坏宽度场景 `2026-12-10T12:00:00Z`（俄罗斯方块） | 同左 |
| 桌面视口 | 1440×1000，DPR 1（PNG 1440×1000），`scrollY=0` | 同左 |
| 手机视口 | 320×640，DPR 2（PNG 640×1280，触控 / mobile 上下文），行滚动到视口中央（`scrollY=692`） | 同左 |
| 手机视口（420px 断点带） | 390×844，DPR 2（PNG 780×1688，触控 / mobile 上下文），行滚动到视口中央（`scrollY=609`） | 同左 |
| 等待条件 | `networkidle` → `document.fonts.ready` → 首个 `h1` 可见 → 2 帧 + 300ms 落定 | 同左 |

固定容器镜像：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`。
采集端口：`4226`。

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | sha256 |
| --- | --- | --- | --- |
| `before-hub-ghosts-entry-breakout-1440x1000.png` | Before（`977777c2`） | 1440×1000 / 1440×1000 | `d81651689820aed801484991da3bbdcdb79d42a09ff803ba9fc01839a6ed458c` |
| `after-hub-ghosts-entry-breakout-1440x1000.png` | After（`977777c2` + 补丁） | 1440×1000 / 1440×1000 | `ba8721f1f55b4f05b6bb369dc44bdfd6e9197da9619b9e169c84b6c0036f5581` |
| `before-hub-ghosts-entry-breakout-320x640.png` | Before（`977777c2`） | 320×640 / 640×1280 | `822672505aeaebadaae01743e90de048fd5904042b08e10546ac90eb488986b7` |
| `after-hub-ghosts-entry-breakout-320x640.png` | After（`977777c2` + 补丁） | 320×640 / 640×1280 | `a384dcea3190404ab01dc05dd876284a994a86f114d3a2e31e9f9d83175348eb` |
| `before-hub-ghosts-entry-breakout-390x844.png` | Before（`977777c2`） | 390×844 / 780×1688 | `36216bdfd2ed4f186c7fccdbca6e6a5c3734b21d24a73aad6ea10032e6fabf40` |
| `after-hub-ghosts-entry-breakout-390x844.png` | After（`977777c2` + 补丁） | 390×844 / 780×1688 | `d4feddf96e0981504c1d7a131dfd2b4c03a3969ae6164452d03240b6cf4b6dfd` |
| `before-hub-ghosts-entry-tetris-320x640.png` | Before（`977777c2`） | 320×640 / 640×1280 | `bb394c9970ce2dcc45f7b71f01c3dba26c2b84151cbf17534bb407e9efca977e` |
| `after-hub-ghosts-entry-tetris-320x640.png` | After（`977777c2` + 补丁） | 320×640 / 640×1280 | `dc4dce870e30c8dab62e15460278ed08c4e0b628de7e5d5b3953b7f0981529ec` |

## 1440×1000 对照（打砖块）

Before：空账本大厅，次入口行只有「今日一局」「战绩册」。

![Before 1440x1000：大厅次入口行只有今日一局与战绩册](before-hub-ghosts-entry-breakout-1440x1000.png)

After：同一场景，次入口行追加第三枚「幽灵墙 →」（`#/ghosts`），featured card
宽度不变。

![After 1440x1000：大厅次入口行多了幽灵墙入口](after-hub-ghosts-entry-breakout-1440x1000.png)

## 320×640 对照（打砖块，主场景）

Before：320×640 空账本大厅，次入口行两枚链接（截图已把行滚动到视口中央）。

![Before 320x640：大厅次入口行只有今日一局与战绩册](before-hub-ghosts-entry-breakout-320x640.png)

After：同一视口与滚动位置，三枚入口同排、触控目标均 ≥44px，无横向滚动。

![After 320x640：三枚次入口同排且无横向滚动](after-hub-ghosts-entry-breakout-320x640.png)

## 390×844 对照（打砖块，381–420px 断点带）

Before：390×844 空账本大厅，两枚次入口链接（默认 18px padding）。

![Before 390x844：大厅次入口行只有今日一局与战绩册](before-hub-ghosts-entry-breakout-390x844.png)

After：同一场景，三枚入口在 `max-width: 420px` 紧凑规则下仍同排、无横向滚动。

![After 390x844：三枚次入口在 420px 断点带内仍同排](after-hub-ghosts-entry-breakout-390x844.png)

## 320×640 对照（俄罗斯方块，最宽日题）

Before：标题为 5 个字的俄罗斯方块，两枚入口仍同排。

![Before 320x640：最宽日题下两枚入口同排](before-hub-ghosts-entry-tetris-320x640.png)

After：同一最宽日题，三枚入口仍同排、单行高度 45.55px，行右缘 `303.94 < 320`。

![After 320x640：最宽日题下三枚入口仍同排](after-hub-ghosts-entry-tetris-320x640.png)

## 复采

在仓库根目录准备两个固定产品树（`.plan/` 已被 gitignore，不提交）：

```sh
mkdir -p .plan/plan-1134-before .plan/plan-1134-after
git archive 977777c26c31bcb76b10c51e399ff5fab42a66f4 | tar -x -C .plan/plan-1134-before
git archive 977777c26c31bcb76b10c51e399ff5fab42a66f4 | tar -x -C .plan/plan-1134-after
git apply --unidiff-zero --directory=.plan/plan-1134-after evidence/plan-1134/after-product.patch
printf '%s\n' 977777c26c31bcb76b10c51e399ff5fab42a66f4 > .plan/plan-1134-before/.origin-commit
printf '%s\n' 977777c26c31bcb76b10c51e399ff5fab42a66f4 > .plan/plan-1134-after/.origin-commit
ln -s ../../node_modules .plan/plan-1134-before/node_modules
ln -s ../../node_modules .plan/plan-1134-after/node_modules
npm run deps:worktree
```

然后运行容器捕获入口：

```sh
npm run screenshots:container -- evidence/plan-1134/capture.mjs \
  --after-commit 977777c26c31bcb76b10c51e399ff5fab42a66f4
```

`--after-commit` 是必填参数，必须等于 `origin/main` 可达的 After 基线
`977777c2`（After 树必须先应用 `after-product.patch`），并与两棵树的
`.origin-commit` 一致；脚本还会校验 Before / After 产品树摘要与
`hub.ts` / `router.ts` / `app.css` 是否分别处于「没有入口」和「有入口」状态，
任一不符会在构建前退出。两份时钟分别来自 `capture.mjs` 的 `SCENES`；复采会覆盖
8 张 PNG 与 `capture-report.json`。
