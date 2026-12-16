# #969 Before / After 证据：战绩册「成就墙」入口与大厅「成就 n/2」

本目录是 Issue #969 收尾证据子任务的视觉证据，覆盖两个已合并的 UI 子任务：

- #1029：`#/records` 操作区新增「成就墙」入口（`data-testid="enter-achievements"`）。
- #1030：大厅游戏卡新增「成就 n/2」进度行（`data-testid="game-card-achievements-<id>"`）。

Before 是 `636f1ae6`（两个 PR 合并前的 `main`），After 是采集时的 `main` head
`80ca7668`（两个 UI 子任务都已进入产品树）。8 张 PNG 都是固定 Playwright 容器内
真实 Chromium headless 的截图，不是 mockup，也不是手工拼接或替换过的替代图。
两版使用同一组 Playwright 上下文、同一视口、主题、预置数据、固定时钟与等待条件，
只是产品构建不同。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `636f1ae63869f66f332ce85c6efbb5583236be89`（#1029 与 #1030 都未进入） | `80ca76680878ba87845fa90f1429de97984e220a`（采集时的 `main` head；#1029 与 #1030 都已合并） |
| 场景 1 | `#/records`（全新 profile / 空战绩） | 同左 |
| 场景 2 | `#/` 大厅（预置成就进度） | 同左 |
| 预置数据 | `localStorage` 键 `playground:v1:achievement.progress` 为 `{version:1, plays:{snake:1, tetris:10, 2048:0, breakout:0, minesweeper:0, "zhen-sha":0}, dailyDays:0}` | 同左 |
| 视口 | 1440×1000、320×640（DPR 1） | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN` | 同左 |
| 时区 / 时钟 | `timezoneId: UTC`、固定时钟 `2026-12-09T12:00:00Z` | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览；镜像 digest `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-969-entry/capture.mjs`（After commit 由已提交报告给出；也可显式加 `--after-commit <sha>`） | 同左 |
| 取景方式 | `#/records`：滚动到操作区后按视口截图（PNG 尺寸 = 视口）；大厅：按 snake + tetris 两张卡的位置 clip 出页带（宽 = 视口宽，高覆盖两张卡） | 同左 |

公共等待条件对 8 张图完全一致：`page.goto(..., { waitUntil: 'networkidle' })`；
再等 `#/records` 的 `[data-testid="records-page"]` 或大厅的
`[data-testid="game-card-snake"]` 可见、`document.fonts.ready` 完成，并等 300 ms
让绘制稳定；`#/records` 之后再等操作区可见并滚动到操作区。截图后、发布前的断言
再校验页面恰好一个 `h1`，等待阶段不单独等 `h1` 可见。

Before 也写入同一份 `achievement.progress`，所以大厅 Before / After 的差异只来自
构建；`#/records` 两相位都用全新 profile，差异也只来自构建。

## 截图清单

| 文件 | 场景 | 版本 | 视口 | PNG 尺寸 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-records-1440x1000.png` | `#/records` | Before | 1440×1000 | 1440×1000 | `2d9b911d7814d7d1328c517f4756b7cb702b13fefbe808aba0f9dfcc07d1d799` |
| `after-records-1440x1000.png` | `#/records` | After | 1440×1000 | 1440×1000 | `2a82d2efec160e0ad970a9198ca9e992c48e00a1152859e47a2492458e65085f` |
| `before-records-320x640.png` | `#/records` | Before | 320×640 | 320×640 | `bceb0a0ffefd8e9e2c27ff6db00eb9d487dfeb2983beeeb1b3c13d1fd86c1fb9` |
| `after-records-320x640.png` | `#/records` | After | 320×640 | 320×640 | `9bd931d77e203bb0f4b4c2a129eefbf2adf29c5d410dc8d44e4dfd7e45d4c85a` |
| `before-lobby-1440x1000.png` | 大厅 | Before | 1440×1000 | 1440×534 | `876c058e504895e0af48098d7b228c649e49395e0e0467e23c674c2cbca4fd64` |
| `after-lobby-1440x1000.png` | 大厅 | After | 1440×1000 | 1440×562 | `76424b0e0b7658f0ef2dfc903877be60240f877a7b76eb3a2e467e059dafd5bf` |
| `before-lobby-320x640.png` | 大厅 | Before | 320×640 | 320×982 | `6fc11522cde3cc33d95896dbcd21bc4009a065bcee879e6956abad9f1ada4e44` |
| `after-lobby-320x640.png` | 大厅 | After | 320×640 | 320×1038 | `f725b12abb33cd8da2d34699d6a2abfb2d2a1a86eb174d24e122f9f2337e5883` |

大厅两张卡 Before / After 的高度差来自新增的「成就 n/2」行：桌面同一行两张卡各
高 28px，窄屏两张卡上下排列、共高 56px，因此 clip 高度从 534 / 982 变为
562 / 1038。

`capture-report.json` 记录每次截图的 commit、视口、主题、DPR、时钟、容器镜像
digest、PNG 尺寸与 SHA-256、clip 矩形、产品树 provenance、实测页面状态与逐项
断言结果。

## 截图

### `#/records` 操作区：Before 没有「成就墙」，After 有

Before 的操作区只有「导出存档」「导入存档」「返回大厅」；After 在导入与返回大厅
之间多出「成就墙」链接，指向 `#/achievements`。两张 PNG 尺寸都等于视口。

桌面 1440×1000：

![Before 记录页操作区 1440x1000](before-records-1440x1000.png)

![After 记录页操作区 1440x1000](after-records-1440x1000.png)

窄屏 320×640：

![Before 记录页操作区 320x640](before-records-320x640.png)

![After 记录页操作区 320x640](after-records-320x640.png)

### 大厅两张游戏卡：Before 没有成就行，After 有「成就 n/2」

预置进度让贪食蛇显示「成就 1/2」、俄罗斯方块显示「成就 2/2」；其余四张受管卡
显示「成就 0/2」，空白画布占位卡没有成就行。Before 的卡片正文完全没有这一行
（每张卡因此矮 28px；窄屏两张上下排列共矮 56px）。

桌面 1440×1000（snake + tetris 所在页带）：

![Before 大厅两张卡 1440x1000](before-lobby-1440x1000.png)

![After 大厅两张卡 1440x1000](after-lobby-1440x1000.png)

窄屏 320×640（snake 与 tetris 上下排列的页带）：

![Before 大厅两张卡 320x640](before-lobby-320x640.png)

![After 大厅两张卡 320x640](after-lobby-320x640.png)

## 脚本断言（截图后、发布前执行，失败即不发图）

- 公共：无页面异常、`prefers-reduced-motion: reduce` 生效、无横向滚动
  （`scrollWidth === clientWidth`）、页面恰好一个 `h1`、PNG 宽度等于视口宽度；
  `#/records` 的 PNG 尺寸等于视口，大厅 PNG 高度等于记录在报告里的 clip 高度。
- `#/records` Before：`data-route="records"`、标题「战绩册」、空战绩状态，操作区
  完整落在视口内，且不存在 `data-testid="enter-achievements"`。
- `#/records` After：同样落在空战绩状态，操作区完整可见，恰好一个「成就墙」链接，
  文本为「成就墙」、`href="#/achievements"`，且链接盒完整落在视口内。
- 大厅 Before：首页路由、标题「一块画布，无限种玩法。」、
  `game-card-achievements-*` 行数为 0，snake / tetris / blank 卡都在。
- 大厅 After：6 条成就行（五张受管网格卡 + 镇煞 feature 卡），snake
  「成就 1/2」、tetris「成就 2/2」、blank 卡没有成就行；预置的
  `achievement.progress` 原样保留，渲染期间没有写入该键。
- 两相位 `#/records` 都没有写 `playground:v1:` 存储；大厅也只读进度。

## 产品树 provenance

两个相位在构建前都由 `scripts/lib/product-tree-provenance.mjs` 对决定构建产物的
产品输入（`index.html`、`package*.json`、`tsconfig.json`、`vite.config.ts`、
`public/`、`src/` 与受控 `scripts/` 构建输入）计算 sha256；逐文件清单分别保存在
[before-product-tree.json](before-product-tree.json) 和
[after-product-tree.json](after-product-tree.json)。

| 相位 | commit | productTreeSha256 | fileCount |
| --- | --- | --- | --- |
| Before | `636f1ae63869f66f332ce85c6efbb5583236be89` | `114562bb9531b4ac9fc7b993a08855edceb85de7f7b1aa208c6794b7dcfaaa20` | 136 |
| After | `80ca76680878ba87845fa90f1429de97984e220a` | `469ba145d4f39ecdbae7085a142879519c6b0884f1043c8fa17fa042d3914800` | 136 |

重新采集时脚本会先读这两份清单并逐文件比对；树漂移会列出新增 / 删除 / 修改的
路径并失败，而不是把另一棵树标成记录的 commit。显式 `--after-commit` 换成新
head 时，After 清单改按新 head 重算并随证据一起发布，Before 清单仍逐文件比对。
复核命令：

```bash
node scripts/lib/product-tree-provenance.mjs .plan/plan-969-entry-before \
  --commit 636f1ae63869f66f332ce85c6efbb5583236be89 \
  --check evidence/plan-969-entry/before-product-tree.json
node scripts/lib/product-tree-provenance.mjs .plan/plan-969-entry-after \
  --commit 80ca76680878ba87845fa90f1429de97984e220a \
  --check evidence/plan-969-entry/after-product-tree.json
```

## 复现

两个源码树只用于截图，工作树本身不改。固定捕获容器里没有可用的 gitdir，所以
归档步骤在宿主执行：

```bash
mkdir -p .plan/plan-969-entry-before .plan/plan-969-entry-after
git archive 636f1ae63869f66f332ce85c6efbb5583236be89 | tar -x -C .plan/plan-969-entry-before
git archive 80ca76680878ba87845fa90f1429de97984e220a | tar -x -C .plan/plan-969-entry-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-969-entry/capture.mjs \
  --after-commit 80ca76680878ba87845fa90f1429de97984e220a
```

脚本会先用源码标记核对两棵树确实是 Before / After，未换 head 时再核对产品树清单，
然后分别构建并起 `vite preview`（Before 4352、After 4353）逐一截图；任一断言失败只删除
`.tmp` 文件，不会覆盖已提交的 PNG 或报告。`--after-commit` 必须是 40 位 commit，
空格与等号两种写法都走 #997 的共享 `parseCommitFlagValue`。不给参数时脚本依次回退
到 `.plan/plan-969-entry-after-commit` 标记与已提交的 `capture-report.json` 的
`afterCommit`，因此上面的裸命令在干净 checkout 里也能复采；要换 head 时显式传
`--after-commit <sha>`，报告与清单会随证据一起重写：After 清单按新 head 重算，
不再用新 commit 去校验旧清单。换 head 前必须先在宿主用新 commit 重新展开
`.plan/plan-969-entry-after`（容器内看不到该 worktree 的 gitdir，未挂载 git common
dir）；脚本只能核对源码标记，无法从无 git 元数据的树证明 commit，未重新展开就会把
旧树按新 head 标进清单。
`PREVIEW_PORT` 可覆盖 Before 端口（After 自动用 +1）。

在固定镜像、字体、固定时钟与 `animations: 'disabled'` 下，本目录的 8 张 PNG 是
可稳定复采的：连续两次完整采集得到逐字节相同的 PNG（SHA-256 不变）。

## 已知边界

- `#/records` 证据取的是空战绩操作区；非空战绩操作区同样有「成就墙」入口，由
  `tests/unit/records-page.test.ts` 固定，不在本目录重复截图。
- 大厅只预置 `achievement.progress`，不预置战绩历史，所以两张卡的「最近游玩」
  仍是「还没玩过」；这不是本次改动的比较点。
- 大厅 PNG 是按两张卡位置裁出的页带（宽 = 视口宽），所以 1440×1000 / 320×640
  标注的是采集视口，PNG 高度是该页带的高度，并非 1000 / 640；`#/records` 的
  PNG 尺寸则严格等于视口。
- 逐字节复采依赖固定镜像、字体与时钟；升级 Playwright 镜像或系统字体后像素可能
  变化，需要整组更新 PNG、报告与 SHA-256。
