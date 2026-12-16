# #970 Before / After 证据：成就墙、战绩册入口与大厅成就进度行

本目录是 Issue #970 收尾证据子任务的视觉证据，覆盖三个已合并的成就墙 UI 子任务：

- 成就墙 `#/achievements`：外壳懒加载挂载成就墙（#1011，页面本体来自 #968 系列），
  展示 `已解锁 X / 18`、18 枚徽章与返回大厅入口。
- #1029：`#/records` 操作区新增「成就墙」入口（`data-testid="enter-achievements"`）。
- #1030：大厅游戏卡新增「成就 n/2」进度行
  （`data-testid="game-card-achievements-<id>"`）。

Before 是 `e876509b`（三个改动都还没进入产品树），After 是采集时的产品提交
`e6c8fc86`（三个改动都已合并）。12 张 PNG 都是固定 Playwright 容器内真实
Chromium headless 的截图，不是 mockup，也不是手工拼接或替换过的替代图。两版使用
同一组 Playwright 上下文、同一视口、主题、预置数据、固定时钟与等待条件，只是产品
构建不同。

采集时间：`2026-12-11T02:58:07.373Z`（UTC）。

证据提交本身只增加 `evidence/plan-achievements/` 与
`tests/unit/evidence-plan-achievements.test.ts`，两者都不是 Vite 构建输入，所以
分支上的证据提交不会改变下面记录的 After 产品树 digest。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `e876509bee11f32f018b1905e4f96d491442e4eb`（`e876509b`；没有成就墙路由、记录页入口与卡片进度行） | `e6c8fc860b02c0062d5bfbc304af29969c82f649`（`e6c8fc86`；采集时的 `main`，三个改动都已合并） |
| 场景 1 | `#/achievements`（预置进度） | 同左 |
| 场景 2 | `#/records` 操作区（全新 profile / 空战绩） | 同左 |
| 场景 3 | `#/` 大厅 snake + tetris 卡片页带（预置进度） | 同左 |
| 预置数据 | `playground:v1:achievement.progress` = `{"version":1,"plays":{"2048":0,"snake":9,"tetris":1,"breakout":0,"minesweeper":0,"zhen-sha":0},"dailyDays":2}` | 同左 |
| 视口 | 1440×1000、320×640（DPR 1） | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN` | 同左 |
| 时区 / 时钟 | `timezoneId: UTC`、固定时钟 `2026-12-11T12:00:00Z` | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览；镜像 digest `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-achievements/capture.mjs --after-commit e6c8fc860b02c0062d5bfbc304af29969c82f649` | 同左 |
| 取景方式 | `#/achievements`：整页截图，宽 = 视口宽；`#/records`：滚动到操作区后按视口截图（PNG 尺寸 = 视口）；大厅：按 snake + tetris 两张卡的位置 clip 出页带（宽 = 视口宽，高覆盖两张卡） | 同左 |

预置进度解锁的恰好是 `snake.first`、`tetris.first` 与 `plays-10` 三枚徽章（六款游戏
合计 10 局），因此 After 摘要为 `已解锁 3 / 18`；snake 与 tetris 各解锁首局徽章、
未到十局，所以两张卡都显示 `成就 1/2`，其余受管卡为 `成就 0/2`。

公共等待条件对 12 张图完全一致：`page.goto(..., { waitUntil: 'networkidle' })`；
再等场景就绪标记可见（`#/achievements` Before 为 `#view .route-error`、After 为
`[data-testid="achievements-page"]`；`#/records` 为 `[data-testid="records-page"]`；
大厅为 `[data-testid="game-card-snake"]`）、`document.fonts.ready` 完成，并等
300 ms 让绘制稳定；`#/records` 之后再等操作区可见并滚动到操作区。截图后、发布前的
断言再校验页面恰好一个 `h1`，等待阶段不单独等 `h1` 可见。

## 截图清单

| 文件 | 场景 | 版本 | 视口 | PNG 尺寸 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-achievements-1440x1000.png` | `#/achievements` | Before | 1440×1000 | 1440×1000 | `6c64478f5fea33b0f33c7110a1e3409cf95df26948a36437d0ebc176309b1778` |
| `after-achievements-1440x1000.png` | `#/achievements` | After | 1440×1000 | 1440×1577 | `75b282980d5e6b7da3182af2731aeea87ec0a731dbc9ee4d4fdd61ea7d3526fc` |
| `before-achievements-320x640.png` | `#/achievements` | Before | 320×640 | 320×640 | `6d9f826a6299f6cbd654c2c284924106954ec5bbad39d851dfda6166fa2238c1` |
| `after-achievements-320x640.png` | `#/achievements` | After | 320×640 | 320×2458 | `77b4c048f934f8e213598839b21df7d95161052221cc0f8c7dac6dfc7b4b0c24` |
| `before-records-1440x1000.png` | `#/records` 操作区 | Before | 1440×1000 | 1440×1000 | `2d9b911d7814d7d1328c517f4756b7cb702b13fefbe808aba0f9dfcc07d1d799` |
| `after-records-1440x1000.png` | `#/records` 操作区 | After | 1440×1000 | 1440×1000 | `2a82d2efec160e0ad970a9198ca9e992c48e00a1152859e47a2492458e65085f` |
| `before-records-320x640.png` | `#/records` 操作区 | Before | 320×640 | 320×640 | `bceb0a0ffefd8e9e2c27ff6db00eb9d487dfeb2983beeeb1b3c13d1fd86c1fb9` |
| `after-records-320x640.png` | `#/records` 操作区 | After | 320×640 | 320×640 | `9bd931d77e203bb0f4b4c2a129eefbf2adf29c5d410dc8d44e4dfd7e45d4c85a` |
| `before-lobby-1440x1000.png` | 大厅 snake/tetris 页带 | Before | 1440×1000 | 1440×534 | `876c058e504895e0af48098d7b228c649e49395e0e0467e23c674c2cbca4fd64` |
| `after-lobby-1440x1000.png` | 大厅 snake/tetris 页带 | After | 1440×1000 | 1440×562 | `887e78b589e794e588cc9e6369051c267b2060c4ea82c4c3ec24a63140172fb8` |
| `before-lobby-320x640.png` | 大厅 snake/tetris 页带 | Before | 320×640 | 320×982 | `6fc11522cde3cc33d95896dbcd21bc4009a065bcee879e6956abad9f1ada4e44` |
| `after-lobby-320x640.png` | 大厅 snake/tetris 页带 | After | 320×640 | 320×1038 | `27002308f483f459faa6ab34d48a48a80d16bbac0835d0b9590f48e6e4ee8499` |

大厅两张卡 Before / After 的高度差来自新增的「成就 n/2」行：桌面两张卡同一行各增高
28px，窄屏两张卡上下排列、共增高 56px，因此页带高度从 534 / 982 变为 562 / 1038。
`#/achievements` 的 Before 页面不高于视口（documentHeight 恰好等于视口高度），整页截图就是 1440×1000 / 320×640；After
整页高度 1577 / 2458，保证 18 枚徽章在窄屏也全部落在证据图里。

`capture-report.json` 记录每次截图的 commit、视口、主题、DPR、时钟、容器镜像
digest、PNG 尺寸与 SHA-256、clip 矩形、产品树 provenance、实测页面状态（路由、
标题、徽章 / 摘要 / 入口 / 进度行、网络探针、存储写入）与逐项断言结果。

## 截图

### ① `#/achievements`：Before 是未知路由，After 是 18 枚徽章的成就墙

Before 走通用 unknown 分支：`data-route="unknown"`、标题「没有找到这个页面」、正文
「路由 #achievements 不存在。」。After 挂载成就墙：标题「成就墙」、摘要
「已解锁 3 / 18」、18 枚徽章、返回大厅入口 `#/`。

桌面 1440×1000：

![Before 成就墙 1440x1000](before-achievements-1440x1000.png)

![After 成就墙 1440x1000](after-achievements-1440x1000.png)

窄屏 320×640：

![Before 成就墙 320x640](before-achievements-320x640.png)

![After 成就墙 320x640](after-achievements-320x640.png)

### ② `#/records` 操作区：Before 没有「成就墙」，After 有

Before 的操作区只有「导出存档」「导入存档」「返回大厅」；After 在导入与返回大厅
之间多出「成就墙」链接，指向 `#/achievements`。两张 PNG 尺寸都等于视口。

桌面 1440×1000：

![Before 记录页操作区 1440x1000](before-records-1440x1000.png)

![After 记录页操作区 1440x1000](after-records-1440x1000.png)

窄屏 320×640：

![Before 记录页操作区 320x640](before-records-320x640.png)

![After 记录页操作区 320x640](after-records-320x640.png)

### ③ 大厅两张游戏卡：Before 没有成就行，After 有「成就 1/2」

预置进度让贪食蛇与俄罗斯方块都显示「成就 1/2」；其余四张受管卡显示「成就 0/2」，
空白画布占位卡没有成就行。Before 的卡片正文完全没有这一行（每张卡因此矮 28px；窄屏
两张上下排列共矮 56px）。

桌面 1440×1000（snake + tetris 所在页带）：

![Before 大厅两张卡 1440x1000](before-lobby-1440x1000.png)

![After 大厅两张卡 1440x1000](after-lobby-1440x1000.png)

窄屏 320×640（snake 与 tetris 上下排列的页带）：

![Before 大厅两张卡 320x640](before-lobby-320x640.png)

![After 大厅两张卡 320x640](after-lobby-320x640.png)

## 脚本断言（截图后、发布前执行，失败即不发图）

- 公共：无页面异常、无页面级网络请求（`fetch` / `XMLHttpRequest` / `WebSocket`
  计数器均为 0，且没有跨 preview origin 的请求）、`prefers-reduced-motion: reduce`
  生效、无横向滚动（`scrollWidth === clientWidth`）、页面恰好一个 `h1`、PNG 宽度
  等于视口宽度；`#/records` 的 PNG 尺寸等于视口，大厅 PNG 高度等于记录在报告里的
  clip 高度，`#/achievements` 的整页 PNG 高度等于页面高度。
- 公共存储：两相位都预置同一份 `achievement.progress`；渲染期间没有任何
  `playground:v1:` 写入，预置值按字节保留（页面只读进度）。
- `#/achievements` Before：`data-route="unknown"`、标题「没有找到这个页面」、
  `document.title` 为「没有找到这个页面 · Playground Arcade」、正文包含
  `路由 #achievements 不存在。`，且没有成就墙节点。
- `#/achievements` After：`data-route="achievements"`、视图类
  `view view--achievements`、`aria-busy` 已清除、无加载占位、标题「成就墙」、
  `document.title` 为「成就墙 · Playground Arcade」、1 个
  `[data-testid="achievements-page"]`、7 个徽章分组、18 枚徽章、3 枚解锁、摘要
  `已解锁 3 / 18`；`snake.first` / `tetris.first` / `plays-10` 为 unlocked，
  `snake.ten` / `daily-3` 为 locked；返回大厅链接为 `#/`。
- `#/records` Before：`data-route="records"`、标题「战绩册」、空战绩状态，操作区
  完整落在视口内，且不存在 `data-testid="enter-achievements"`。
- `#/records` After：同样落在空战绩状态，操作区完整可见，恰好一个「成就墙」链接，
  文本为「成就墙」、`href="#/achievements"`，且链接盒完整落在视口内。
- 大厅 Before：首页路由、标题「一块画布，无限种玩法。」、
  `game-card-achievements-*` 行数为 0，snake / tetris / blank 卡都在。
- 大厅 After：6 条成就行（五张受管网格卡 + 镇煞 feature 卡），snake 与 tetris
  都为「成就 1/2」，blank 卡没有成就行；两张卡与它们的成就行都在截取的页带内。

## 产品树 provenance

两个相位在构建前都由 `scripts/lib/product-tree-provenance.mjs` 对决定构建产物的
产品输入（`index.html`、`package*.json`、`tsconfig.json`、`vite.config.ts`、
`public/`、`src/` 与受控 `scripts/` 构建输入）计算 sha256；逐文件清单分别保存在
[before-product-tree.json](before-product-tree.json) 和
[after-product-tree.json](after-product-tree.json)。

| 相位 | commit | productTreeSha256 | fileCount |
| --- | --- | --- | --- |
| Before | `e876509bee11f32f018b1905e4f96d491442e4eb` | `b28cb4e59a23ee4409148d0202986ed433c2320a77c34796c32b3baef901bb36` | 134 |
| After | `e6c8fc860b02c0062d5bfbc304af29969c82f649` | `469ba145d4f39ecdbae7085a142879519c6b0884f1043c8fa17fa042d3914800` | 136 |

Before 的清单没有 `src/app/achievements-page.ts` / `.css`，After 的清单包含它们，
所以 Before / After 的差异不是只靠目录名标注。重新采集时脚本会先读这两份清单并逐
文件比对；树漂移会列出新增 / 删除 / 修改的路径并失败，而不是把另一棵树标成记录的
commit。显式 `--after-commit` 换成新 head 时，After 清单改按新 head 重算并随证据
一起发布，Before 清单仍逐文件比对。复核命令：

```bash
node scripts/lib/product-tree-provenance.mjs .plan/plan-achievements-before \
  --commit e876509bee11f32f018b1905e4f96d491442e4eb \
  --check evidence/plan-achievements/before-product-tree.json
node scripts/lib/product-tree-provenance.mjs .plan/plan-achievements-after \
  --commit e6c8fc860b02c0062d5bfbc304af29969c82f649 \
  --check evidence/plan-achievements/after-product-tree.json
```

## 复现

两个源码树只用于截图，工作树本身不改。固定捕获容器里没有可用的 gitdir，所以
归档步骤在宿主执行：

```bash
mkdir -p .plan/plan-achievements-before .plan/plan-achievements-after
git archive e876509bee11f32f018b1905e4f96d491442e4eb | tar -x -C .plan/plan-achievements-before
git archive e6c8fc860b02c0062d5bfbc304af29969c82f649 | tar -x -C .plan/plan-achievements-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-achievements/capture.mjs \
  --after-commit e6c8fc860b02c0062d5bfbc304af29969c82f649
```

脚本会先用源码标记核对两棵树确实是 Before / After，未换 head 时再核对产品树清单，
然后分别构建并起 `vite preview`（Before 4354、After 4355）逐一截图；任一断言失败只
删除 `.tmp` 文件，不会覆盖已提交的 PNG 或报告。`--after-commit` 必须是 40 位
commit，空格与等号两种写法都走 #997 的共享 `parseCommitFlagValue`。不给参数时脚本
依次回退到 `.plan/plan-achievements-after-commit` 标记与已提交的
`capture-report.json` 的 `afterCommit`，因此上面的裸命令在干净 checkout 里也能
复采；要换 head 时显式传 `--after-commit <sha>`：After 清单按新 head 重算，
不再用新 commit 去校验旧清单。换 head 前必须先在宿主用新 commit 重新展开
`.plan/plan-achievements-after`（容器内看不到该 worktree 的 gitdir，未挂载 git
common dir）；脚本只能核对源码标记，无法从无 git 元数据的树证明 commit，未重新展开
就会把旧树按新 head 标进清单。`PREVIEW_PORT` 可覆盖 Before 端口（After 自动用 +1）。

在固定镜像、字体、固定时钟与 `animations: 'disabled'` 下，本目录的 12 张 PNG 是
可稳定复采的：连续两次完整采集应得到逐字节相同的 PNG（SHA-256 不变）。交叉验证：
6 张 Before 图与 `evidence/plan-968-wire-0` / `evidence/plan-969-entry` 对应场景的
Before 图逐字节一致（sha256 相同），说明同一页面在固定环境下可以稳定复采。如果升级
Playwright 镜像或系统字体，像素可能变化，需要整组更新 PNG、报告与 SHA-256。

## 冒烟结果（2026-12-11，固定捕获容器）

- `npm run ci:container -- --steps typecheck,lint,test:unit,build`：通过。
- `npm run ci:container -- --e2e`：通过（本次 345 passed、0 skipped）；Playwright 报告中
  Chromium、Pixel 7（`mobile`）与 WebKit（`mobile-webkit`）三个项目的 achievements
  入口都已执行。
- `npm run score`：通过，基线没有回归。
- `npm run check:budget`：通过，构建体积没有超预算。
- `npm run docs:counts:write` 后 `npm run verify:doc-counts`：通过（单测计数片段
  由 CI 生成，PR 不提交这些计数改动）。

WebKit 是 Linux 上模拟的 WebKit（Playwright `mobile-webkit` 项目），不是真实
iOS Safari；因此真实 iPhone Safari 仍需按 #970 / #968 的 Issue 口径人工验收，模拟
WebKit 全绿不能替代真机验收。

## PR 描述引用

本条子任务由计划流水线统一开 PR（#1054），已合并为 `4e3e5dba`；合并与关单都不由
本子任务执行。按计划指派，提交与 PR 描述都不使用 `Closes #970`：本 PR 只是 #970 的
一条子任务，关单由计划收口节点在整体验收通过后负责。PR #1054 的描述已嵌入下表
（图片用固定 head 的绝对地址），标明 baseline `e876509b` 与产品 head `e6c8fc86`，
截图均为真实应用捕获：

| 视口 | Before（`e876509b`） | After（`e6c8fc86`） |
| --- | --- | --- |
| 1440×1000 `#/achievements` | ![Before 成就墙 1440x1000](before-achievements-1440x1000.png) | ![After 成就墙 1440x1000](after-achievements-1440x1000.png) |
| 320×640 `#/achievements` | ![Before 成就墙 320x640](before-achievements-320x640.png) | ![After 成就墙 320x640](after-achievements-320x640.png) |
| 1440×1000 `#/records` | ![Before 记录页 1440x1000](before-records-1440x1000.png) | ![After 记录页 1440x1000](after-records-1440x1000.png) |
| 320×640 `#/records` | ![Before 记录页 320x640](before-records-320x640.png) | ![After 记录页 320x640](after-records-320x640.png) |
| 1440×1000 大厅页带 | ![Before 大厅 1440x1000](before-lobby-1440x1000.png) | ![After 大厅 1440x1000](after-lobby-1440x1000.png) |
| 320×640 大厅页带 | ![Before 大厅 320x640](before-lobby-320x640.png) | ![After 大厅 320x640](after-lobby-320x640.png) |

After（`e6c8fc86`）的成就墙摘要为 `已解锁 3 / 18`（预置 snake 9 局、tetris 1 局、
daily 2 天，解锁 `snake.first` / `tetris.first` / `plays-10`）；记录页操作区多出
「成就墙」入口；大厅 snake 与 tetris 卡都显示「成就 1/2」。

## 已知边界

- `#/achievements` 证据用整页截图（1440×1577、320×2458），所以 PNG 高度大于标注的
  采集视口；宽度仍严格等于视口，18 枚徽章在两张 After 图里都完整可见。
- `#/records` 证据取的是空战绩操作区；非空战绩操作区同样有「成就墙」入口，由
  `tests/e2e/achievements-cases.ts` 固定，不在本目录重复截图。
- 大厅只预置 `achievement.progress`，不预置战绩历史，所以两张卡的「最近游玩」
  仍是「还没玩过」；这不是本次改动的比较点。
- 大厅 PNG 是按两张卡位置裁出的页带（宽 = 视口宽），所以 1440×1000 / 320×640
  标注的是采集视口，PNG 高度是该页带的高度，并非 1000 / 640。
- Before 页面不高于视口时，Playwright 的整页截图就是视口尺寸；因此
  `#/achievements` Before 的两张 PNG 尺寸等于视口。
- 逐字节复采依赖固定镜像、字体与时钟；升级 Playwright 镜像或系统字体后需要整组
  更新 PNG、报告与 SHA-256。
