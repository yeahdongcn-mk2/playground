# #1141 `#/about` Before / After 证据

本目录是 Issue #1141 子任务「`#/about` 页 Before/After 视觉证据与守卫测试」的
证据：Before 是 `#/about` 只有空 section 骨架的已合入 main，After 是内容任务
合入后、本任务基线所在的已合入 main——同一路由现在渲染「共享框架做了什么」
（6 张框架卡）、「三步跑起来」（3 个步骤 + 代码卡）与 `about-next-game`
占位卡，并以 `about-home` 返回链接收尾。

4 张 PNG 全部来自固定 Playwright 容器内真实 Chromium headless 的应用捕获，
**不是 mockup**；没有裁切、拼接或手绘。Before 与 After 使用同一路由、同一
滚动状态（页面顶部）、同一组上下文参数与同一固定时钟，并共用
`networkidle → section 挂载 → document.fonts.ready → 300ms` 的落定步骤；
Before 只等 section `attached`，After 额外等 `#about-title` 可见。唯一差别是
产品构建。

## 两个固定提交

| 车道 | 产品提交 | 说明 |
| --- | --- | --- |
| Before | `95110869ddb63266dfbc99bae658b16263716492`（`95110869`） | 内容任务 #1172 合入前的 `origin/main`：#/about 路由与懒加载已由 #1167 落地，但 `renderAboutPage()` 只返回一个空的 `data-testid="about-page"` section，没有 h1 标题、三块内容或本地样式表。 |
| After | `629239ab4062fc5520e90ea5c5190c605e0d5e9f`（`629239ab`） | 本任务基线所在的已合入 main：`#/about` 已包含三块内容、`about-next-game` 占位卡与 `about-home` 返回链接。证据目录在后续证据提交里加入，产品树摘要不变。 |

Before 树由 `git archive 95110869` 展开，After 树由 `git archive 629239ab`
展开后独立构建；采集脚本**不构建当前 checkout 作为 After**，也不把工作树
HEAD 当提交标签。两棵树在 `vite build` 前都会用 `computeProductTreeDigest`
校验 `src/`、`index.html`、`package.json`、`package-lock.json`、
`tsconfig.json`、`vite.config.ts`、根 `.env*`、`public/` 与受控 `scripts/` 构建输入
（`scripts/lib/pages-deploy.mjs`、`scripts/generate-pwa.mjs`、
`scripts/lib/pwa-build.mjs`、`scripts/pwa/`）的聚合摘要（按
`PRODUCT_TREE_ROOTS`，测试文件除外）：

| 车道 | 产品文件数 | 产品树摘要 |
| --- | --- | --- |
| Before | 150 | `0e2113b831438595c01a48aeda2dbdc41912f42195e6dfd514e3feeebc8da49f` |
| After | 151 | `5b906c23b272810f0cc64d552f2d58db22c2710c9a39335220110e7dc29e8ae3` |

树漂移、复用旧 `.plan` 树或用错提交都会在构建前失败，不会覆盖已提交证据。
After 的产品树摘要与 `evidence/plan-1141-hub` 的 After 相同：内容任务早已
合入，大厅任务只改了同一产品树里的 `hub.ts` 与 `about-page.ts` 注释，因此
两个证据共享同一 After 产品树。两棵树的 `scripts/` 由 `git archive` 的固定
提交一并展开；其中决定构建的受控脚本已纳入产品摘要，其它截图 / CI / 工具
脚本不纳入。

## 场景与断言

两个视口都在 `#/about` 的页面顶部捕获（`scrollY = 0`）。Before 没有任何
内容锚点，页面顶部是两版唯一共享的滚动状态，所以不把 After 滚到某个内容块
再比较；三块内容、返回链接与触控尺寸由真实 DOM 断言写入
`capture-report.json`，不靠截图裁切。固定时钟
`2026-12-12T12:00:00Z`，深色主题、`reducedMotion: reduce`、`zh-CN`、UTC。

Before（`95110869`）：

- 文档标题为「这个街机厅是怎么造的 · Playground Arcade」。
- `[data-testid="about-page"]` 存在，但 0 个子元素、0 个 `h1`。
- `about-features`、`about-quick-start`、`about-next` 三块都不存在。
- `about-home` 返回链接不存在。
- 1440×1000 与 320×640 都无横向滚动；无 console / page error；
  零 fetch / XHR / WebSocket。

After（`629239ab`）：

- 恰好一个 `h1`，文案「这个街机厅是怎么造的」。
- 「共享框架做了什么」：6 张 `.feature-card`，索引 01–06。
- 「三步跑起来」：3 个 `ol.steps > li`，代码卡存在。
- 「下一款 你的游戏」：`[data-testid="about-next-game"]` 占位卡存在，
  文案含「等待接入」。
- `[data-testid="about-home"]` 是 `<a href="#/">`，文案「返回大厅」，
  高度 `45.546875px ≥ 44px`；大厅入口
  `[data-testid="enter-about"]` 的 `href="#/about"`，高度同为
  `45.546875px ≥ 44px`。
- 1440×1000 与 320×640 都无横向滚动；无 console / page error；
  零 fetch / XHR / WebSocket。
- 两个视口都真实点击「大厅入口 → `#/about` → 返回大厅」并回到 `#/`，
  全程零 fetch / XHR / WebSocket、无 console / page error（见
  `capture-report.json` 的 `navigation`）。

采集器在截图后还会做一次探针正控制：主动发起 1 次 fetch、1 次 XHR 和
1 次 WebSocket 构造，确认三个计数各 +1，避免「探针从未生效」被误判成零。

| 视口 | Before | After | 横向滚动 |
| --- | --- | --- | --- |
| 1440×1000 | 标题 + 空 section 骨架 | 页首标题、导语与内容起点 | 两版都无 |
| 320×640 | 标题 + 空 section 骨架 | 页首标题、导语与内容起点 | 两版都无 |

## 采集上下文

| 项目 | Before | After |
| --- | --- | --- |
| 引擎 | Chromium `156.0.8078.80`（固定 Playwright 容器） | 同左 |
| 颜色主题 | `colorScheme: 'dark'` | 同左 |
| 动效 | `reducedMotion: 'reduce'` | 同左 |
| 语言 / 时区 | `locale: 'zh-CN'`、`timezoneId: 'UTC'` | 同左 |
| 时钟 | `clock.install({ time: 2026-12-12T12:00:00Z })` + `setFixedTime` | 同左 |
| 桌面视口 | 1440×1000，DPR 1（PNG 1440×1000） | 同左 |
| 手机视口 | 320×640，DPR 1（PNG 320×640） | 同左 |
| 路由 | `#/about`，页面顶部（`scrollY = 0`） | 同左 |
| 等待条件 | `networkidle` → `about-page` 挂载 → `document.fonts.ready` → 300ms 落定 | 同左（并等待 `#about-title` 可见） |
| 构建 | `vite build` + `generate-pwa.mjs`（生成 `sw.js`，避免 404 触发 console error） | 同左 |

固定容器镜像：
`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`。
采集端口：Before `4372`、After `4373`。

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | 页面状态 | sha256 |
| --- | --- | --- | --- | --- |
| `before-about-1440x1000.png` | Before | 1440×1000 / 1440×1000 | 顶部空骨架 | `e652f2a14f17f102b3ccb82dabf318749b901c71f1157b9c386563d20ceb9605` |
| `after-about-1440x1000.png` | After | 1440×1000 / 1440×1000 | 顶部内容 | `d18283b8e19cadd28b9b944746c625afa80feda669387fc590d98185aeb84851` |
| `before-about-320x640.png` | Before | 320×640 / 320×640 | 顶部空骨架 | `2dc923f9894a87af334b37259e0911fb1fdce2302ac4bf8548a2b211a5bd12ba` |
| `after-about-320x640.png` | After | 320×640 / 320×640 | 顶部内容 | `e97e88505ca5ea41fee2d4dd740d59571c89c048ed88975ab6cebc9a1b0a4b47` |

完整断言、页面状态、触控尺寸与 sha256 见 `capture-report.json`。

## 与大厅尾段证据的关系

Issue #1141 的 PR 描述需要同时给出两组 Before/After。两组都使用同一固定
容器、同一主题（dark）、同一对 1440×1000 / 320×640 视口与 DPR 1；场景不同：
大厅证据看 `#/` 尾段，本证据看 `#/about` 页面顶部。

| 证据 | Before | After | 场景 |
| --- | --- | --- | --- |
| `evidence/plan-1141-hub` | `7e3398631f3f5b58d0c909cd5cc618dd7f4d83bf` | `9a95ce701b4464e49541040f03e4738663ee1f5f`（同产品树合入 main 为 `e1a5e665`） | `#/` 尾段 |
| `evidence/plan-1141-about` | `95110869ddb63266dfbc99bae658b16263716492` | `629239ab4062fc5520e90ea5c5190c605e0d5e9f` | `#/about` 页首 |

本任务不修改 `evidence/plan-1141-hub/` 既有的 4 张 PNG。

## 复采命令

```sh
mkdir -p .plan/plan-1141-about-before .plan/plan-1141-about-after
git archive 95110869ddb63266dfbc99bae658b16263716492 | tar -x -C .plan/plan-1141-about-before
git archive 629239ab4062fc5520e90ea5c5190c605e0d5e9f | tar -x -C .plan/plan-1141-about-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1141-about/capture.mjs --after-commit 629239ab4062fc5520e90ea5c5190c605e0d5e9f
```

容器内 `.git` 不在挂载范围内，而容器入口会在启动 Docker 前先在宿主运行一次
`--print-capture-targets` 声明预检；脚本利用这一步把缺失的两棵产品树用
`git archive` 展开到 `.plan/`（137 MB 级 archive 写入临时 tar 再解包，不进
内存），且 Playwright 只在真正采集时才动态加载，所以只要宿主能访问本仓库并
允许容器安装依赖，上面这条容器命令可以直接从干净工作树运行。
显式 `git archive` 步骤保留，便于检查或复用已展开的树。容器内拿不到仓库时
会给出可读的缺失提示。`--after-commit` 必须等于固定值
`629239ab4062fc5520e90ea5c5190c605e0d5e9f`，否则在构建前失败。4 张 PNG 先写
`.tmp`，等所有视口与大厅往返断言都通过后才改名发布，报告最后写；断言失败不会
留下新旧混合的图与报告。重复运行会重写 `capture-report.json` 与 4 张 PNG，固定
容器内逐字节可复现（本目录已用重复采集验证 sha256 不变）。

## 验证边界

- 截图是视口捕获，不是整页长图：1440×1000 证明桌面页首，320×640 只证明该
  视口页首；三块内容与 44px 触控尺寸由 `capture-report.json` 的真实 DOM
  断言覆盖，而不是靠一张截图压缩展示整页。
- 两版都使用 DPR 1（PNG 与 CSS 视口同尺寸）；不覆盖 DPR 2 的手机像素密度。
- Before 的空白是产品真实状态，不是采集失败：`about-page` section 存在且
  0 子元素，文档标题已由路由设置。
- 本证据不替代单测 / e2e：`npm run ci:container -- --e2e` 覆盖
  `#/about` 三端闭环与大厅回归。
