# #1141 work0-t3 大厅尾段 Before / After 证据

本目录是 Issue #1141 子任务 t3「大厅收掉框架说明、三步跑起来与占位卡，只留
`#/about` 入口与流水线署名」的 Before / After 视觉证据：大厅 `#/` 的尾段从
「共享框架做了什么」「三步跑起来」和「下一款 你的游戏」占位卡，收成一行
「这个街机厅是怎么造的」入口；hero 里的「这是流水线做的 · GitHub 源码」署名
保留。

4 张 PNG 全部来自固定 Playwright 容器内真实 Chromium headless 的应用捕获，
**不是 mockup**；没有裁切、拼接或手绘。Before 与 After 使用同一组上下文参数、
同一固定时钟和相同等待条件，唯一差别是产品构建与尾段锚点（Before 滚到
`#features-title`，After 滚到新的 `#/about` 入口）。

## 两个固定提交

| 车道 | 产品提交 | 说明 |
| --- | --- | --- |
| Before | `7e3398631f3f5b58d0c909cd5cc618dd7f4d83bf`（`7e339863`） | 改动前的 `origin/main`：t1（#1167）的 `#/about` 路由与 t2（#1172）的页面内容都已合入，大厅尾段仍是 `#features` 六张框架卡、`#start` 三步跑起来与 `.game-card--placeholder` 占位卡。 |
| After | `e1a5e66550eaa049c1a5c70a12b214010601aca1`（`e1a5e665`，`origin/main` 上合入本任务改动的 squash 合并提交） | 大厅删除三块旧内容，`#games` 末尾只新增一行 `aboutHref()` 生成的「这个街机厅是怎么造的」入口；hero 署名保留。 |

历史 PR 分支提交 `9a95ce701b4464e49541040f03e4738663ee1f5f`（`9a95ce70`）与
`origin/main` 的 squash 合并提交 `e1a5e665` 产品树逐字节相同，`9a95ce70` 只保留为历史
产品提交说明，不再作为可复采 pin。

Before 树由 `7e339863` 展开，After 树由 `e1a5e665`
展开后独立构建；采集脚本**不构建当前 checkout 作为 After**。两棵树在构建前
都会用 `computeProductTreeDigest` 校验 `src/`、`index.html`、`package*.json`、
`vite.config.ts`、`public/` 与受控 `scripts/` 构建输入的聚合摘要（Before
`35ea26a3…`、After `5b906c23…`，各 151 个产品文件），并检查产品标记：树漂移、
复用旧 `.plan` 树或用错提交都会在构建前失败，不会覆盖已提交证据。

## 场景与断言

两个视口都在 `#/` 的尾段截取，固定时钟
`2026-12-12T12:00:00Z`，深色主题、`reducedMotion: reduce`、`zh-CN`、UTC。
`capture-report.json` 逐条记录下列断言。

Before（`7e339863`）：

- 尾段仍渲染 `#features-title`「共享框架做了什么」与 `#start-title`「三步跑起来」。
- `#features`、`#start` 与 `.game-card--placeholder` 三个旧节点都在 DOM 中。
- `[data-testid="enter-about"]` 不存在。
- 1440×1000 与 320×640 都无横向滚动；`scrollY` 分别为 1759 / 4582。

After（`e1a5e665`）：

- `#features`、`#start`、`.game-card--placeholder` 均不在 DOM 中，
  「共享框架做了什么」「三步跑起来」标题也不渲染。
- 唯一入口 `[data-testid="enter-about"]` 是 `<a href="#/about">`，文案
  「这个街机厅是怎么造的 →」。
- 1440×1000：入口 `(24, 716.92)`，`207.91 × 45.55` CSS px。
- 320×640：入口 `(12, 359.27)`，`207.91 × 45.55` CSS px；两个视口都
  `scrollWidth === clientWidth`，无横向滚动。
- 两个视口都在真实浏览器里点击入口 → `#/about` 渲染
  `[data-testid="about-page"]` 与「这个街机厅是怎么造的」标题 → 点「返回大厅」
  回到 `#/`，全程无 page error（见 `capture-report.json` 的 `aboutNavigation`）。
- 两个视口都仍保留「这是流水线做的 · GitHub 源码」署名。

| 视口 | Before 尾段 | After 尾段 | 横向滚动 |
| --- | --- | --- | --- |
| 1440×1000 | 框架区 + 三步跑起来仍在 | 一行 `#/about` 入口 `(24, 716.92)` 207.91×45.55 | 两版都无 |
| 320×640 | 框架区 + 三步跑起来仍在 | 一行 `#/about` 入口 `(12, 359.27)` 207.91×45.55 | 两版都无 |

## 采集上下文

| 项目 | Before | After |
| --- | --- | --- |
| 引擎 | Chromium `156.0.8078.80`（固定 Playwright 容器） | 同左 |
| 颜色主题 | `colorScheme: 'dark'` | 同左 |
| 动效 | `reducedMotion: 'reduce'` | 同左 |
| 语言 / 时区 | `locale: 'zh-CN'`、`timezoneId: 'UTC'` | 同左 |
| 时钟 | `clock.install({ time: 2026-12-12T12:00:00Z })` | 同左 |
| 桌面视口 | 1440×1000，DPR 1（PNG 1440×1000） | 同左 |
| 手机视口 | 320×640，DPR 1（PNG 320×640） | 同左 |
| 尾段锚点 | `#features-title` 居中 | `[data-testid="enter-about"]` 居中 |
| 等待条件 | `networkidle` → `#hero-title` 可见 → `document.fonts.ready` → 300ms 落定 | 同左 |

固定容器镜像：
`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`。
采集端口：Before `4370`、After `4371`。

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | 尾段 | sha256 |
| --- | --- | --- | --- | --- |
| `before-tail-1440x1000.png` | Before | 1440×1000 / 1440×1000 | 框架区与三步跑起来仍在 | `7849697a9d2b89b2215083ac042d4af04139847b6704c577261fb2f3af63984f` |
| `after-tail-1440x1000.png` | After | 1440×1000 / 1440×1000 | 仅一行 `#/about` 入口 | `c26944bbc0e8dd1fc242a62da12c897ca867f4f31b46362ee41fa793eabd9570` |
| `before-tail-320x640.png` | Before | 320×640 / 320×640 | 框架区与三步跑起来仍在 | `14bac755fbccc3bfc5bfb8aa0acc56db611d8d5901d689548abb03732bb12b24` |
| `after-tail-320x640.png` | After | 320×640 / 320×640 | 仅一行 `#/about` 入口 | `c30138d4ef2895e6ace0105d2c73a9cb7bfc0604ece6d12a258b2dffa92ccf59` |

完整断言、页面状态、DOM 尺寸与 sha256 见 `capture-report.json`。

## 复采命令

```sh
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1141-hub/capture.mjs \
  --after-commit e1a5e66550eaa049c1a5c70a12b214010601aca1
```

容器内 `.git` 不在挂载范围内，但容器入口会在启动 Docker 前先在宿主运行一次
带 passthrough 参数的 `--print-capture-targets` 声明预检。预检发现
`.plan/plan-1141-hub-before` 或 `.plan/plan-1141-hub-after` 缺 `package.json`
时，会用宿主侧 `git archive --format=tar --output=<临时 tar> <commit>` 再
`tar -xf` 自动展开对应固定提交（137 MB 级 archive 写临时文件，不进内存，
临时文件用完即删），因此上面这条命令可以直接从干净工作树运行，不再要求先
手工 `mkdir` / `git archive`。纯 `--print-capture-targets` 声明查询不带
`--after-commit`，不会材料化这两棵产品树。

宿主无法运行预检时，可退回离线 fallback 手工展开：

```sh
mkdir -p .plan/plan-1141-hub-before .plan/plan-1141-hub-after
git archive 7e3398631f3f5b58d0c909cd5cc618dd7f4d83bf | tar -x -C .plan/plan-1141-hub-before
git archive e1a5e66550eaa049c1a5c70a12b214010601aca1 | tar -x -C .plan/plan-1141-hub-after
npm run screenshots:container -- evidence/plan-1141-hub/capture.mjs \
  --after-commit e1a5e66550eaa049c1a5c70a12b214010601aca1
```

重复运行会重写 `capture-report.json` 的截图与断言，4 张 PNG 在固定容器内
逐字节可复现。

## 验证边界

- 截图是视口捕获，不是整页长图：1440×1000 证明该宽度下尾段的框架区 /
  新入口，320×640 只证明该视口；不覆盖 DPR 2 的手机像素密度差异。
- 两版都使用 DPR 1（PNG 与 CSS 视口同尺寸）。
- 本证据不替代单测 / e2e：`npm run ci:container -- --e2e` 的 370 个用例覆盖
  大厅落地页、`#/about` 往返与各游戏回归。
