# #1142 work0-t1 大厅「今天」进度 Before / After 证据

本目录是 Issue #1142 子任务 t1「大厅一眼看见今天的进度：今日一局已打 / 战绩 N 条 /
成就 X/18」的 Before / After 视觉证据。8 张 PNG 全部来自固定 Playwright 容器内
真实 Chromium headless 的应用捕获，**不是 mockup**；没有裁切、拼接或手绘。
Before 与 After 使用同一路由 `#/`、同一固定时钟、同一存储预置、同一组上下文参数
与同一落定条件，覆盖 1440×1000 与 320×640 的「今日未打」「今日已打」两态。

## 两个固定提交

| 车道 | 产品提交 | 说明 |
| --- | --- | --- |
| Before | `81b6b8de0ff30fb805a50f885780825585093b62`（`81b6b8de`） | t1 合入前的已合入 main：位于 #1141 的 e2e 之后、#1182 / #1183 之前。大厅「今日一局」只显示游戏名，「战绩册」只有文字，没有成就墙入口。 |
| After | `99705e5d572d5a84dc06e49f9b91478043a805b0`（`99705e5d`） | t1 合入后的已合入 main：含 #1182（今日状态、战绩计数与成就墙入口）与 #1183（基础次入口样式断言修复）。 |

两棵树都从固定提交独立展开、独立构建，**不是**拿当前 checkout 充当 After：

| 产品树 | 提交 | 文件数 | `computeProductTreeDigest` sha256 |
| --- | --- | --- | --- |
| Before | `81b6b8de0ff30fb805a50f885780825585093b62` | 151 | `5b906c23b272810f0cc64d552f2d58db22c2710c9a39335220110e7dc29e8ae3` |
| After | `99705e5d572d5a84dc06e49f9b91478043a805b0` | 151 | `085b7c0630cd1af64776b81a6d82894c1b9536ec9eafaa0ec684f77ee90f5c51` |

脚本在 `vite build` 之前用 `scripts/lib/product-tree-provenance.mjs` 的
`computeProductTreeDigest` 校验产品树摘要（`PRODUCT_TREE_ROOTS`，含受控 `scripts/` 构建输入），并按阶段检查 `src/app/hub.ts` /
`src/app/app.ts` 的源码标记。旧树、错提交或产品树漂移都会在构建前失败，不会写出
新截图覆盖已提交的证据。

## 场景与两态

同一场景是 `#/` 大厅 hero 里的次入口行 `.hero-secondary-entries`（特色卡下方），
不是页面深处的小节。共同上下文：

- 固定时钟 `2026-12-12T12:00:00Z`，时区 UTC；当天 `share/daily` 轮换到
  「打砖块」，因此两版都显示 `打砖块`。
- 深色主题、`reducedMotion: reduce`、`locale: zh-CN`、DPR 1。
- 1440×1000 下该行已完整落在首屏，截图不滚动（`scrollY = 0`）；320×640 下
  hero 文案与主 CTA 占满首屏，脚本先把该行完整滚入视口再截图（`scrollY` 为
  692 / 717），两态、两版使用同一锚点与同一落定条件。
- 落定条件：`goto` 等 `networkidle` → `#hero-title` 可见 →
  `document.fonts.ready` → `.hero-secondary-entries` 完整入视口 → 300ms settle。

| 车道 | 状态 | 次入口行实测 |
| --- | --- | --- |
| Before | 今日未打 | `今日一局 打砖块`、`战绩册 →`、`幽灵墙 →`；没有成就墙入口 |
| Before | 今日已打 | 与「今日未打」相同；旧实现不读今日打卡 |
| After | 今日未打 | `今日一局 · 未打 打砖块`、`战绩册 · 3 条`、`成就墙 · 3/18`、`幽灵墙 →` |
| After | 今日已打 | `今日一局 · 已打 打砖块`、`战绩册 · 3 条`、`成就墙 · 3/18`、`幽灵墙 →` |

**Before 两态说明**：Before 的旧实现不读今日打卡，所以「今日未打」与「今日已打」
在旧实现上文案相同、布局相同，实际得到相同像素与 sha256（1440×1000 都是
`e6c6768985299b2f62113a4a46e56bbe0689752064e3b95825448fd30b4ffa70`，320×640
都是 `f7a7040297491dd32afe280fae73e1746ffa0987d9cd352d8514ddbf27b17924`）。
这两张 PNG 是两次独立捕获，不是重复造假，也不是复制；保留两态正是为了证明旧实现
不区分未打与已打。After 两态才出现「未打 / 已打」差异。

## 存储预置

按本子任务要求，已打状态由固定的 `localStorage` 预置写入，而不是走真实结算流程。
两版、两态共用同一命名空间 `playground:v1`，只有今日打卡键随状态不同：

| 键 | Before 未打 / After 未打 | 已打（两版） |
| --- | --- | --- |
| `playground:v1:report.history` | 3 条战绩（版本 1） | 同左 |
| `playground:v1:achievement.progress` | `snake` / `tetris` / `2048` 各 1 局，其余 0，`dailyDays: 1`，即 `成就墙 · 3/18` | 同左 |
| `playground:v1:daily.history` | 不写入 | 1 条：`date: "2026-12-12"`，`game: "breakout"`，合法 report card |

两条状态之间的存储差异只有 `daily.history`：战绩条数与成就进度逐字节相同，因此
After 的两张同视口 PNG 只差今日状态文案。`capture-report.json` 的
`storagePreset` 记录了三个键的完整 JSON 字面量。

## 采集上下文

| 项目 | 值 |
| --- | --- |
| 引擎 | 固定 `mcr.microsoft.com/playwright:v1.64.1-noble` 容器内的 Chromium `156.0.8078.80` headless（`linux/amd64`） |
| 镜像摘要 | `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` |
| 主题 / 动效 | `colorScheme: 'dark'` / `reducedMotion: 'reduce'` |
| 语言 / 时区 | `locale: 'zh-CN'` / `timezoneId: 'UTC'` |
| 固定时钟 | `2026-12-12T12:00:00Z`（`page.clock.install` + `setFixedTime`） |
| 视口 / DPR | 1440×1000 与 320×640，DPR 1（PNG 与 CSS 视口同尺寸） |
| 截图 | 整视口捕获（不是整页长图），未裁切、未拼接 |
| 预览端口 | Before `4374` / After `4375` |

每张截图前都断言：无 console / page error、fetch / XHR / WebSocket 均为 0（并做
正探针自检）、无横向滚动、恰好一个 h1、次入口分别为 3 / 4 个、每个存在的入口都是
普通 `<a>` 且 href 为 `#/daily` / `#/records` / `#/achievements` / `#/ghosts`、触控
高度均 ≥ 44px、每个存在的锚点完整落在视口内、PNG 尺寸等于视口。完整 DOM 快照、
矩形、断言
与每张图的 sha256 见 `capture-report.json`。

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | 状态 | sha256 |
| --- | --- | --- | --- | --- |
| `before-unplayed-1440x1000.png` | Before | 1440×1000 / 1440×1000 | 今日未打 | `e6c6768985299b2f62113a4a46e56bbe0689752064e3b95825448fd30b4ffa70` |
| `before-played-1440x1000.png` | Before | 1440×1000 / 1440×1000 | 今日已打 | `e6c6768985299b2f62113a4a46e56bbe0689752064e3b95825448fd30b4ffa70` |
| `after-unplayed-1440x1000.png` | After | 1440×1000 / 1440×1000 | 今日未打 | `e35924514bf92b5961b540d4177c5674b3aa79943f306a28aea572b1f51b7e0f` |
| `after-played-1440x1000.png` | After | 1440×1000 / 1440×1000 | 今日已打 | `728e161cfdb750e85fd435c7eb63cac67b1a1834a8b03fed45ba42e3230b16ff` |
| `before-unplayed-320x640.png` | Before | 320×640 / 320×640 | 今日未打 | `f7a7040297491dd32afe280fae73e1746ffa0987d9cd352d8514ddbf27b17924` |
| `before-played-320x640.png` | Before | 320×640 / 320×640 | 今日已打 | `f7a7040297491dd32afe280fae73e1746ffa0987d9cd352d8514ddbf27b17924` |
| `after-unplayed-320x640.png` | After | 320×640 / 320×640 | 今日未打 | `9ca2eba51d967c466a0fec03e85bd1794e0258252f06eb7d5113d56c08894c48` |
| `after-played-320x640.png` | After | 320×640 / 320×640 | 今日已打 | `b286d7a8db9af36fbaf6cf25134523789ca0ffa89a6153c5eec83a10d60506f4` |

结构守卫是 `tests/unit/evidence-plan-1142-hub-today.test.ts`：它按上面的记录值
校验文件集合、PNG 尺寸与 sha256、两个固定提交与产品树摘要、视图 / 上下文 /
存储预置与逐图断言；任何漂移都会失败。它只重读提交的字节，不启动浏览器、容器
或预览。

## 截图

### 1440×1000

![Before 1440×1000 今日未打：今日一局只显示游戏名，战绩册只有文字，没有成就墙入口](before-unplayed-1440x1000.png)

![Before 1440×1000 今日已打：旧实现不读打卡，画面与未打相同](before-played-1440x1000.png)

![After 1440×1000 今日未打：今日一局 · 未打、战绩册 · 3 条、成就墙 · 3/18](after-unplayed-1440x1000.png)

![After 1440×1000 今日已打：今日一局 · 已打、战绩册 · 3 条、成就墙 · 3/18](after-played-1440x1000.png)

### 320×640

![Before 320×640 今日未打：三个次入口换行，不横向滚动](before-unplayed-320x640.png)

![Before 320×640 今日已打：旧实现不读打卡，画面与未打相同](before-played-320x640.png)

![After 320×640 今日未打：四个次入口换行，行高仍 ≥ 44px](after-unplayed-320x640.png)

![After 320×640 今日已打：今日一局 · 已打、战绩册 · 3 条、成就墙 · 3/18](after-played-320x640.png)

## 复采命令

```sh
# 容器内看不到 linked worktree 的 .git，两棵固定产品树必须先在宿主展开
mkdir -p .plan/plan-1142-hub-today-before .plan/plan-1142-hub-today-after
git archive 81b6b8de0ff30fb805a50f885780825585093b62 | tar -x -C .plan/plan-1142-hub-today-before
git archive 99705e5d572d5a84dc06e49f9b91478043a805b0 | tar -x -C .plan/plan-1142-hub-today-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1142-hub-today/capture.mjs --after-commit 99705e5d572d5a84dc06e49f9b91478043a805b0
```

脚本也能在宿主声明预检阶段按固定提交尝试 `git archive`，但容器内通常拿不到仓库；
显式展开两棵树是最可靠的复采方式。重复运行会重写 `capture-report.json` 与 8 张
PNG；固定容器内的截图逐字节可复现。Before 两态相同来自旧实现不读打卡，不是把
同一张图登记两次。

## 验证边界

- 截图是视口捕获，不是整页长图：1440×1000 证明该宽度下首屏的「今天」行，
  320×640 只证明该视口；不覆盖 DPR 2 的手机像素密度差异。
- 本目录只增加证据、文档与测试，不改 `src/`；不替代单测 / e2e。#1142 的 e2e 会用
  三种存储预置断言未打 / 已打与数字，并在桌面 Chromium、Pixel 7、mobile-webkit
  上共用同一份用例。
- 证据里的「已打」来自固定存储预置；真实结算写入 `daily.history` 的链路由
  `#/daily` 的 e2e 与本单的单测覆盖。
