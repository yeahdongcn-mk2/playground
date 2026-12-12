# #1134 t1 大厅「幽灵墙」入口 Before / After 证据

本目录是 Issue #1134 第 0 条子任务（大厅首屏「幽灵墙」入口）的 Before / After
视觉证据。8 张 PNG 全部来自固定 Playwright 容器内真实 Chromium headless 的生产构建
捕获，**不是 mockup**，没有裁切、拼接或手绘；Before 与 After 使用同一组上下文参数
（深色、`reducedMotion: reduce`、`zh-CN`、UTC、固定时钟、空账本），唯一差别是产品
构建。

## 两个固定提交

| 车道 | 产品提交 | 说明 |
| --- | --- | --- |
| Before | `7446236a5f36c43a1325bb479bfcdbb9be9aa827`（`7446236a`） | 本子任务的基线 `origin/main`：大厅次入口行只有「今日一局」与「战绩册」两枚链接。 |
| After | `e939a3603bc11fd27965c6751ffffaa9a4f8b2e7`（`e939a360`） | 分支 `agent/plan-1134-t0` 的产品提交：同一行追加「幽灵墙 →」，指向 `#/ghosts`。 |

两棵树都由 `git archive` 展开成固定产品树后独立构建；After 的截图不构建当前
checkout 的未提交状态。证据文件本身在 After 产品提交之后的一个提交里加入，不参与
Vite 构建（`PRODUCT_TREE_ROOTS` 不含 `evidence/`），因此采集到的 After 构建只由
`e939a360` 的产品源码决定。脚本用两棵树的 `.origin-commit` 与 `hub.ts` / `router.ts`
/ `app.css` 的三处源码标记分别确认「没有入口」和「有入口」状态，标记不符会在构建前
退出。

## 场景与断言

主场景：空账本大厅 `#/`（fresh browser context，`localStorage` 没有
`playground:v1:ghost.history`），固定时钟 `2026-12-12T12:00:00Z` 让「今日一局」在
两个车道都轮换到打砖块，三种视口（1440×1000、320×640、390×844）各采一次快照。

最坏宽度场景：同一空账本大厅、320×640、固定时钟 `2026-12-10T12:00:00Z`，让「今日
一局」轮换到六款游戏里标题最长的俄罗斯方块（5 个字）。这一组专门证明三枚入口在
最宽日题下仍同排、不换行、不把行挤出 320×640 首屏。

- **Before**：`enter-ghosts` 数量为 0，正文不出现「幽灵墙」；次入口行只有
  `enter-daily`、`enter-records` 两枚链接；空账本因此不渲染「本机幽灵」区块。
- **After**：`enter-ghosts` 唯一，`href="#/ghosts"`，是原生 `<a>`（无
  `tabindex` / `aria-disabled`），与「今日一局」「战绩册」同处
  `.hero-visual` 内的 `.hero-secondary-entries` wrapper，顺序为
  daily → records → ghosts；空账本仍渲染该入口，「本机幽灵」区块依旧按账本条件
  渲染（本组是空账本，故不出现）。
- **320×640（两组日题）**：三枚入口同排，整行完整落在首屏内，每枚触控目标
  `45.55px ≥ 44px`，`scrollWidth == clientWidth`（无横向滚动）。After 实测：
  - 打砖块：行 box `x=28.31, y=592.05, width=263.38, bottom=637.59`；
  - 俄罗斯方块：行 box `x=16.06, y=592.05, width=287.88, right=303.94,
    bottom=637.59`，仍在 296px 的 hero 列（`x=12…308`）与 640px 首屏内。
- **390×844（381–420px 断点带）**：这一档属于实现里 `max-width: 420px` 紧凑规则的
  覆盖范围（计划写的是 ≤380px，见下文偏离说明）。After 三枚入口仍同排，每枚
  `45.55px ≥ 44px`，行 box `x=63.31, y=592.05, width=263.38, right=326.69,
  bottom=637.59`，`scrollWidth == clientWidth`（390），featured card 宽度
  `366px` 与 Before 一致；Before 同一场景只有两枚入口，行 box
  `x=69.34, width=251.30`（默认 18px padding）。
- **1440×1000**：次入口行不换行，featured card 宽度与 Before 完全一致
  （`520px`），第三枚入口没有挤压 featured card；After 行 box 为
  `x=958.06, y=653.05, width=360.97, height=45.55`。

实现上，≤420px 的紧凑规则把这一行变成 `flex-wrap: nowrap` 并收紧
`padding-inline` / `gap`。320px 需要 4px 的 inline padding，按最宽日题留出余量；
把断点覆盖到 420px 是为了让常见 390px 手机在最宽日题下也不会把第三枚入口折到第二
行（381–406px 否则会出现两行）。

这是对计划文字「只补 ≤380px 的紧凑横向间距」的一次偏离：实现取了 420px，因此
381–420px（390/414 宽手机）的「今日一局」「战绩册」「幽灵墙」也会从默认 18px
padding 收紧到 4px。上面的 390×844 对照就是这一档的 Before/After 证据：三枚入口
仍同排、单行 45.55px、无横向滚动，featured card 宽度不变。

这些断言由 `capture.mjs` 在两阶段各自的 PNG 发布前执行；任一不符会删除临时图并
非 0 退出，不会覆盖已提交证据。断言包括每枚入口的高度必须落在
`44px…48px` 的单行带内，因此「flex 收缩导致胶囊文字换行、行高变成 ~69px」这种
回归会直接失败，而不只是看顶部坐标。逐视口的完整状态（包括 box、href、行顺序、
滚动宽度）记录在 `capture-report.json`。

对已提交的 8 张 PNG 按场景做逐像素比较，非零差异像素的包围盒（CSS px）为：

- `breakout-1440x1000`：`x=958–1319, y=653–699`，与 After 次入口行 box 重合；
- `breakout-320x640`：`x=28–292, y=592–638`，同样与次入口行 box 重合；
- `breakout-390x844`：`x=63–327, y=592–638`，同样与次入口行 box 重合；
- `tetris-320x640`：`x=16–304, y=592–638`，同样与次入口行 box 重合。

四组其余像素完全一致：第三枚入口没有移动 featured card、hero 文案、游戏网格或其它
区块，视觉差异只落在这行次入口上。

## 采集上下文

| 项目 | Before | After |
| --- | --- | --- |
| 引擎 | Chromium `156.0.8078.80`（固定 Playwright 容器） | 同左 |
| 颜色主题 | `colorScheme: 'dark'` | 同左 |
| 动效 | `reducedMotion: 'reduce'` | 同左 |
| 语言 / 时区 | `locale: 'zh-CN'`、`timezoneId: 'UTC'` | 同左 |
| 时钟 | 主场景 `2026-12-12T12:00:00Z`（打砖块）；最坏宽度场景 `2026-12-10T12:00:00Z`（俄罗斯方块） | 同左 |
| 桌面视口 | 1440×1000，DPR 1（PNG 1440×1000） | 同左 |
| 手机视口 | 320×640，DPR 2（PNG 640×1280，触控 / mobile 上下文） | 同左 |
| 手机视口（420px 断点带） | 390×844，DPR 2（PNG 780×1688，触控 / mobile 上下文） | 同左 |
| 等待条件 | `networkidle` → `document.fonts.ready` → 首个 `h1` 可见 → 2 帧 + 300ms 落定 | 同左 |

固定容器镜像：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`。
采集端口：`4226`。

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | sha256 |
| --- | --- | --- | --- |
| `before-hub-ghosts-entry-breakout-1440x1000.png` | Before（`7446236a`） | 1440×1000 / 1440×1000 | `86deb801e6429670fdfa7866e93eb3787c334cc4e86fba8a648f7ac1a556155f` |
| `after-hub-ghosts-entry-breakout-1440x1000.png` | After（`e939a360`） | 1440×1000 / 1440×1000 | `a71c7d4829633181edb66e00d3a865de91fcc53e3e581f44f8ebcc3b6d6640dd` |
| `before-hub-ghosts-entry-breakout-320x640.png` | Before（`7446236a`） | 320×640 / 640×1280 | `33b2b98a8d242c08cef8405166e20abbc62b868cbf02db21b54df3960fd3f3d7` |
| `after-hub-ghosts-entry-breakout-320x640.png` | After（`e939a360`） | 320×640 / 640×1280 | `26074c73ee72625cd29e6ee7cef8acdacf94160d33d5e96da14790ee3b909eb9` |
| `before-hub-ghosts-entry-breakout-390x844.png` | Before（`7446236a`） | 390×844 / 780×1688 | `491f16f7b8209976a77e14dcf7f8bf8feae95acabf63d00a7a92f89fdd9bfcb4` |
| `after-hub-ghosts-entry-breakout-390x844.png` | After（`e939a360`） | 390×844 / 780×1688 | `cf0bff9c7ca4ba3ccbed28b0ab1db043768920b5e4dd9abd1cd903443afb1a21` |
| `before-hub-ghosts-entry-tetris-320x640.png` | Before（`7446236a`） | 320×640 / 640×1280 | `6f6ee25d31a38fbbf07c2c2d17637555f6c700b6327999a6389d81945bcd28aa` |
| `after-hub-ghosts-entry-tetris-320x640.png` | After（`e939a360`） | 320×640 / 640×1280 | `115b7619da2e9804f121ebb1361cdd9d5e3fcbf183d9b0fc6a9ce429821c3e3a` |

## 1440×1000 对照（打砖块）

Before：空账本大厅，次入口行只有「今日一局」「战绩册」。

![Before 1440x1000：大厅次入口行只有今日一局与战绩册](before-hub-ghosts-entry-breakout-1440x1000.png)

After：同一场景，次入口行追加第三枚「幽灵墙 →」（`#/ghosts`），featured card
宽度不变。

![After 1440x1000：大厅次入口行多了幽灵墙入口](after-hub-ghosts-entry-breakout-1440x1000.png)

## 320×640 对照（打砖块，主场景）

Before：320×640 首屏，两枚次入口链接。

![Before 320x640：大厅首屏只有今日一局与战绩册](before-hub-ghosts-entry-breakout-320x640.png)

After：同一首屏，三枚入口同排、完整可见，触控目标均 ≥44px，无横向滚动。

![After 320x640：三枚次入口同排且完整落在首屏](after-hub-ghosts-entry-breakout-320x640.png)

## 390×844 对照（打砖块，381–420px 断点带）

Before：390×844 空账本大厅，两枚次入口链接（默认 18px padding）。

![Before 390x844：大厅次入口行只有今日一局与战绩册](before-hub-ghosts-entry-breakout-390x844.png)

After：同一场景，三枚入口在 `max-width: 420px` 紧凑规则下仍同排、整行完整可见、
无横向滚动。

![After 390x844：三枚次入口在 420px 断点带内仍同排](after-hub-ghosts-entry-breakout-390x844.png)

## 320×640 对照（俄罗斯方块，最宽日题）

Before：标题为 5 个字的俄罗斯方块，两枚入口仍同排。

![Before 320x640：最宽日题下两枚入口同排](before-hub-ghosts-entry-tetris-320x640.png)

After：同一最宽日题，三枚入口仍同排、单行高度 45.55px，整行底部
`637.59 < 640`。

![After 320x640：最宽日题下三枚入口仍同排且完整落在首屏](after-hub-ghosts-entry-tetris-320x640.png)

## 复采

在仓库根目录准备两个固定产品树（`.plan/` 已被 gitignore，不提交）：

```sh
mkdir -p .plan/plan-1134-before .plan/plan-1134-after
git archive 7446236a | tar -x -C .plan/plan-1134-before
git archive e939a360 | tar -x -C .plan/plan-1134-after
printf '%s\n' 7446236a5f36c43a1325bb479bfcdbb9be9aa827 > .plan/plan-1134-before/.origin-commit
printf '%s\n' e939a3603bc11fd27965c6751ffffaa9a4f8b2e7 > .plan/plan-1134-after/.origin-commit
ln -s ../../node_modules .plan/plan-1134-before/node_modules
ln -s ../../node_modules .plan/plan-1134-after/node_modules
npm run deps:worktree
```

然后运行容器捕获入口：

```sh
npm run screenshots:container -- evidence/plan-1134/capture.mjs \
  --after-commit e939a3603bc11fd27965c6751ffffaa9a4f8b2e7
```

`--after-commit` 是必填参数，且必须与 `.plan/plan-1134-after/.origin-commit`
一致；脚本还会检查两棵树的 `hub.ts` / `router.ts` / `app.css` 是否分别处于
「没有入口」和「有入口」状态，任一不符会在构建前退出。两份时钟分别来自
`capture.mjs` 的 `SCENES`；复采会覆盖 8 张 PNG 与 `capture-report.json`。
