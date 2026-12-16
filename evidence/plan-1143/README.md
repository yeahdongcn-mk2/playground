# #1143 work0-t1 新大厅与收口合并 Before / After 证据

本目录是 Issue #1143 收口单的 Before / After 视觉证据，覆盖两组使用同一场景的
对比：

- **A「本次大厅」改版**：Before 是改动前的 `origin/main` `59376313`（旧大厅），
  After 是 `#1140` / `#1141` / `#1142` / `#1134` 全部合入的 `14b7a094`
  （新大厅）。两棵产品树不同，画面有真实差异。
- **B「本次收口合并」**：Before 是 `14b7a094`，After 是接着合入 t1/t2 文档、
  两份文档守卫单测（`tests/unit/framework-lobby-docs.test.ts`、
  `tests/unit/readme-lobby-docs.test.ts`）与生成计数的 `bbcd28b5`。两者产品树
  逐文件相同（同一个 `computeProductTreeDigest` sha256 与 151 个文件），因此
  两张 PNG 预期逐字节一致；B 证明本次收口（文档、文档守卫测试与生成计数，
  均不属于产品树）没有改 UI。

3 张 PNG 全部来自固定 Playwright 容器内真实 Chromium headless 的应用捕获，
**不是 mockup**；没有裁切、拼接、复制或手绘。`14b7a094` 只真实捕获一次：
`at-docs-merge-1440x1000.png` 同时作为 A 的 After 与 B 的 Before；B 的 After
是 `bbcd28b5` 产品树的另一次真实捕获，并由脚本逐字节断言与前一张相同，而不是
把同一张图登记两次。

## 三条采集 lane 与两个固定产品树

| 采集 lane | 文件 | 产品提交 | 在对比中的角色 |
| --- | --- | --- | --- |
| `old-lobby` | `before-old-lobby-1440x1000.png` | `59376313063010e9e4821390f01bded171542ccb`（`59376313`） | A Before |
| `at-docs-merge` | `at-docs-merge-1440x1000.png` | `14b7a094b234a8dbe73a02384802642cd8ad92af`（`14b7a094`） | A After / B Before |
| `after-docs-merge` | `after-docs-merge-1440x1000.png` | `bbcd28b530122c02a23b81442f4a054bab55e487`（`bbcd28b5`） | B After |

| 对比 | Before | After | 预期 |
| --- | --- | --- | --- |
| A 本次大厅改版 | `59376313` | `14b7a094` | 产品树不同，画面不同 |
| B 本次收口合并 | `14b7a094` | `bbcd28b5` | 产品树相同，PNG 逐字节一致 |

产品树在 `vite build` 之前用 `scripts/lib/product-tree-provenance.mjs` 的
`computeProductTreeDigest` 校验（`src/`、`index.html`、`package.json`、
`package-lock.json`、`tsconfig.json`、`vite.config.ts`、根 `.env*`、
`public/` 与受控 `scripts/` 构建输入，测试文件除外）：

| 产品树 | 提交 | 文件数 | `computeProductTreeDigest` sha256 |
| --- | --- | --- | --- |
| 旧大厅 | `59376313` | 149 | `a97313287990a0b4a720367250cc871aaf0735f198910b620fb90bbf881b98ae` |
| 新大厅 / 收口合并 | `14b7a094` / `bbcd28b5` | 151 | `c1d6adbd2dfeb02445b3aa0d41150f70fedae92ab2e0a62f5b72717c369db29e` |

旧树由 `git archive 59376313` 展开，新树由 `git archive 14b7a094` 展开；B 的
After 树由 `git archive bbcd28b5` 独立展开并独立构建。采集脚本**不构建当前
checkout 充当 After**，也不把工作树 HEAD 当提交标签。脚本还会在构建前检查
产品源码标记：旧树必须仍有「一块画布，无限种玩法。」「看看框架能力」
「共享框架做了什么」「三步跑起来」和占位卡，新树必须已经换成「街机厅开场，
今天这一局。」「ARCADE OPEN」「hero-secondary-entries」「enter-about」
「enter-achievements」「hub-ghost」，并删掉旧尾段；树漂移、复用旧 `.plan`
树或用错提交都会在写出任何 PNG 之前失败。

## 场景与存储预置

场景是 `#/` 大厅首屏，`scrollY = 0`，不是整页长图。三条采集 lane 使用同一固定
时钟 `2026-12-12T12:00:00Z`、时区 UTC、深色主题、`reducedMotion: reduce`、
`locale: zh-CN`、DPR 1，并共用同一落定条件：
`networkidle → #hero-title 可见 → document.fonts.ready → 300ms settle`。

三张图共用同一份存储预置，让新大厅的所有结构一次出现在同一帧里：

- `playground:v1:daily.history`：`2026-12-12` 一条合法的「打砖块」打卡，
  因此今日进度是**已打**。
- `playground:v1:report.history`：3 条合法战绩卡，因此战绩册显示 **3 条**。
- `playground:v1:achievement.progress`：`snake` / `tetris` / `2048` 各 1 局，
  其余 0，`dailyDays: 1`，因此成就墙显示 **3/18**。
- `playground:v1:ghost.history`：一条合法的镇煞胜利记录，因此条件渲染的
  **本机幽灵** 区块出现；空账本时整块不渲染，见 `evidence/plan-1103`。

旧大厅不读取今日打卡，所以它的「今日一局」只显示游戏名；它同样读取战绩与
幽灵账本。完整预置 JSON 见 `capture-report.json` 的 `storagePreset`。

## A：旧大厅与新大厅的状态标记

Before（`59376313`，`before-old-lobby-1440x1000.png`）：

- 文档标题 `Playground Arcade · 共享游戏框架与六款游戏`。
- h1 为「一块画布，无限种玩法。」，眉题为
  `SHARED GAME SHELL · 六款可玩游戏已上线`。
- hero 有 4 个动作，含「看看框架能力」；`.hero-stats` 存在。
- 次入口只有「今日一局 打砖块」与「战绩册 →」两枚，没有
  `enter-achievements` / `enter-ghosts`，也没有 `#/about` 入口。
- `#features`「共享框架做了什么」、`#start`「三步跑起来」与
  `.game-card--placeholder` 占位卡仍在。
- 镇煞 featured 卡、六张网格卡与本机幽灵区块都在。

After（`14b7a094`，`at-docs-merge-1440x1000.png`）：

- 文档标题 `Playground Arcade · 六款游戏，打开就玩`，h1「街机厅开场，今天这一局。」，
  眉题 `ARCADE OPEN · 六款游戏 · 今天这一局`。
- hero 只有 3 个动作，唯一主 CTA 是 `enter-zhen-sha → #/games/zhen-sha`；
  `.hero-stats`、`#features`、`#start` 与占位卡都不再渲染。
- `.hero-secondary-entries` 恰好 4 枚，顺序与 href 为
  `enter-daily #/daily`、`enter-records #/records`、
  `enter-achievements #/achievements`、`enter-ghosts #/ghosts`；四枚都 ≥44px。
  本预置下文案分别是「今日一局 · 已打 打砖块」「战绩册 · 3 条」
  「成就墙 · 3/18」「幽灵墙 →」。
- `enter-about` 是 `<a href="#/about">`，文案「这个街机厅是怎么造的 →」，触控高度 ≥44px。
- 镇煞 featured 卡（`game-card-zhen-sha → #/games/zhen-sha`）、六张网格卡
  （snake / tetris / 2048 / breakout / minesweeper / blank）与本机幽灵区块都在。

两张 PNG 字节不同，`compare -metric AE` 复核的像素差为 748332，证明 A 是真实
视觉改版，不是同一张图改名。

## B：收口合并没有改 UI

`14b7a094` 与 `bbcd28b5` 的产品树摘要同为
`c1d6adbd2dfeb02445b3aa0d41150f70fedae92ab2e0a62f5b72717c369db29e`
（151 文件），所以 `at-docs-merge-1440x1000.png` 与
`after-docs-merge-1440x1000.png` 的 sha256 都是
`649c4ce845dfb0821c3f2a2adb3c19be22e62f61082b5f51a8a9737a8b5e4907`，像素差
为 `0`。这不是复制文件：脚本从两棵独立的 `git archive` 树分别构建、分别
启动预览、分别用真实 Chromium 截图，然后在发布前逐字节比较 buffer；不同就
失败，不会写出「看起来一致」的假证据。

因此 B 证明本次收口（t1/t2 文档、文档守卫测试与生成计数，均不属于产品树）
没有改 UI；新大厅的视觉变化由 A 承担。两组对比共用同一容器、路由、1440×1000
视口、DPR 1、主题、时钟与首屏滚动状态。

## 采集上下文

| 项目 | 值 |
| --- | --- |
| 引擎 | 固定 `mcr.microsoft.com/playwright:v1.64.1-noble` 容器内的 Chromium `156.0.8078.80` headless（`linux/amd64`，宿主 uid/gid） |
| 镜像摘要 | `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` |
| 主题 / 动效 | `colorScheme: 'dark'` / `reducedMotion: 'reduce'` |
| 语言 / 时区 | `locale: 'zh-CN'` / `timezoneId: 'UTC'` |
| 固定时钟 | `2026-12-12T12:00:00Z`（`page.clock.install` + `setFixedTime`） |
| 视口 / DPR | 1440×1000 / DPR 1（PNG 1440×1000） |
| 截图 | 视口捕获，`scrollY = 0`，未裁切、未拼接 |
| 落定条件 | `networkidle` → `#hero-title` 可见 → `document.fonts.ready` → 300ms |
| 预览端口 | 旧大厅 `4376` / 新大厅 `4377` / 收口合并 `4378` |

每张截图前都断言：无 console / page error、fetch / XHR / WebSocket 均为 0、无
横向滚动、`scrollY = 0`、恰好一个 h1、唯一主 CTA、featured 卡、六张网格卡、
本机幽灵区块、旧 / 新大厅状态标记，以及新大厅四枚次入口的 href / 文案 /
≥44px 触控高度 / 首屏矩形。截图后还会做一次探针正控制：主动发起 1 次 fetch、
1 次 XHR 和 1 次 WebSocket 构造，确认三个计数各 +1，避免「探针从未生效」被
误判成零。完整 DOM、矩形、断言与每张图的 sha256 见 `capture-report.json`。

## 文件与 sha256

| 文件 | 车道 | 提交 | 视口 / PNG 尺寸 | 文件大小 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-old-lobby-1440x1000.png` | A Before | `59376313` | 1440×1000 / 1440×1000 | 338257 B | `791d0f2ae1c227920459f4eff1fd37c421bb9fc29496c1e992f3012543d479d1` |
| `at-docs-merge-1440x1000.png` | A After / B Before | `14b7a094` | 1440×1000 / 1440×1000 | 362743 B | `649c4ce845dfb0821c3f2a2adb3c19be22e62f61082b5f51a8a9737a8b5e4907` |
| `after-docs-merge-1440x1000.png` | B After | `bbcd28b5` | 1440×1000 / 1440×1000 | 362743 B | `649c4ce845dfb0821c3f2a2adb3c19be22e62f61082b5f51a8a9737a8b5e4907` |

结构守卫是 `tests/unit/evidence-plan-1143.test.ts`：它只读已提交的字节与文本
（不启动浏览器、容器或网络），校验文件集合、PNG 尺寸与 sha256、三条 lane 的
提交与产品树摘要、A 两树不同 / B 两树相同且逐字节一致、`capture-report.json`
的断言项、README / 报告 / `docs/screenshots/README.md` 的来源段与复采命令；
任一漂移都会以具体文件名 / 字段失败。

## 截图

### A：本次大厅改版（`59376313` → `14b7a094`）

![Before：旧大厅「一块画布，无限种玩法。」，hero 有 4 个动作与框架尾段](before-old-lobby-1440x1000.png)

![After：新大厅「街机厅开场，今天这一局。」，四枚次入口与 #/about 入口](at-docs-merge-1440x1000.png)

### B：本次收口合并（`14b7a094` → `bbcd28b5`）

![Before：14b7a094 的新大厅](at-docs-merge-1440x1000.png)

![After：bbcd28b5 的新大厅，与 Before 逐字节一致](after-docs-merge-1440x1000.png)

## 复采命令

固定输入是三棵 `git archive` 树；宿主无法运行容器入口预检时，先手工展开并安装
共享依赖：

```sh
mkdir -p .plan/plan-1143-old-lobby .plan/plan-1143-at-docs-merge \
  .plan/plan-1143-after-docs-merge
git archive 59376313063010e9e4821390f01bded171542ccb | tar -x -C .plan/plan-1143-old-lobby
git archive 14b7a094b234a8dbe73a02384802642cd8ad92af | tar -x -C .plan/plan-1143-at-docs-merge
git archive bbcd28b530122c02a23b81442f4a054bab55e487 | tar -x -C .plan/plan-1143-after-docs-merge
npm run deps:worktree
```

然后运行捕获命令：

```sh
npm run screenshots:container -- evidence/plan-1143/capture.mjs --after-commit bbcd28b530122c02a23b81442f4a054bab55e487
```

容器内 `.git` 不在挂载范围内，但入口会在启动 Docker 前先在宿主运行一次带
passthrough 参数的 `--print-capture-targets` 声明预检；预检发现上述任一棵树缺
`package.json` 时，会用宿主侧 `git archive` 自动展开对应固定提交，然后照常
启动容器。因此预检可用时只需 `npm run deps:worktree` 加上面这条命令，就能从
干净工作树直接重采；纯 `--print-capture-targets` 声明查询不带
`--after-commit`，不会材料化这三棵树。若省略 `--after-commit`，脚本会回退到
已提交 `capture-report.json` 的 `afterCommit`（仍由 `assertPinnedAfterCommit`
钉在 `bbcd28b5`），但宿主预检不会展开缺失的固定树；因此从干净工作树重采时
仍应显式传入该参数。

重复运行会重写 `capture-report.json` 与 3 张 PNG；固定容器内的截图逐字节
可复现。若 `at-docs-merge` 与 `after-docs-merge` 不再逐字节一致，脚本会失败
并打印两个 sha256，要求排查构建 / 渲染不确定性，而不是改图或复制。

## 与组件证据的关系

本证据是 Issue #1143 的收口索引，组件细节仍由各自的证据承担：

- `evidence/plan-1140`：大厅首屏从框架说明改成街机厅开场，主 CTA 收成镇煞。
- `evidence/plan-1141-hub`：大厅尾段收成 `#/about` 入口；`evidence/plan-1141-about`
  覆盖 `#/about` 页的 Before/After。
- `evidence/plan-1142-hub-today`：次入口行的「今日一局 / 战绩 N 条 / 成就 X/18」
  两态与 320×640 窄屏。
- `evidence/plan-1134`：幽灵墙入口与本机幽灵区块在桌面 / 手机 / WebKit 的三端
  e2e 覆盖（截图证据见 `evidence/plan-1103`）。

`docs/screenshots/README.md` 的「新大厅与收口合并 Before/After 来源（Issue #1143）」
段是这条索引在截图文档里的入口，不改既有截图清单与既有 PNG。

## 验证边界

- 截图是视口捕获，不是整页长图：只证明 1440×1000 首屏；`#/about` 入口在
  网格下方，PNG 中不可见，其存在、href 与高度由真实 DOM 断言记录。
- 固定场景是「今日已打 / 3 条战绩 / 3/18 成就 / 非空幽灵账本」；今日未打、
  空幽灵账本与 320×640 窄屏由 `evidence/plan-1142-hub-today`、
  `evidence/plan-1103` 与 e2e 覆盖。
- 本目录只增加证据、文档与测试，不改 `src/` 或 `tests/e2e/`；不替代单测 / e2e，
  也不代替 `npm run ci:container -- --e2e` 的收口验证。
