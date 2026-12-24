# 贪食蛇双人同屏真实 Before / After 证据（Issue #1694 / 子任务 t2）

本目录是 Issue #1694 子任务 t2「双人同屏真实 Before/After 截图证据、来源索引与守卫单测」的真实视觉证据：桌面 1440×1000 的开始层 Before / After 对照（Before 无双人入口、After 有「双人对战」入口）、双人对局进行中（两条蛇与两侧分数）、双人结算层（玩家 1 胜），以及 320×640 窄视口的开始层对照。全部 **6 张 PNG** 都由固定 Playwright 容器内的真实 Chromium headless 对两棵固定产品树构建后的页面拍摄，**不是 mockup**；没有裁切、拼接、复制或手绘。

- **Before 基线（本程起点 `main`）**：`572d08f6c5c9194e4a825217bebf8131b41338a3`（`572d08f6`）。贪食蛇 ready 层的 `snake-duel-start` 入口不存在（Before 的桌面与窄屏截图中都没有该节点）；双人规则、场景与契约模块已经存在，但 DOM 视图还没有接到 ready 层。
- **After 产品树（当前 `main` / #1801 合入后的产品代码）**：`250fd86ff6528297258b9a21bd181ce0c10431c1`（`250fd86f`）。ready 层在桌面渲染可见的「双人对战」入口（高 ≥44px、在视口内），320×640 下节点存在但被样式隐藏；点击入口进入双人局后 HUD 同时显示「玩家 1」「玩家 2」与两侧分数；结算层标题为「玩家 1 胜」并提供「再来一局」「返回大厅」。本证据目录的提交只新增证据与文档，不改变产品树摘要。
- **证据提交 revision**：本目录随本任务分支提交；来源索引中的证据链接固定到 `main`，源码链接固定到上述两个完整 commit SHA，不使用会随 ticket 分支清理而 404 的分支链接。

## 固定产品树与 provenance

采集脚本在 `vite build` 之前用 `scripts/lib/product-tree-provenance.mjs` 校验两棵固定归档树（`src/`、`index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、根 `.env*`、`public/` 与受控 `scripts/` 构建输入）的聚合 sha256 与文件数，任何树漂移（错误提交、未重抽的旧 `.plan` 树、改动产品输入）都会在写出 PNG 之前失败。完整逐文件清单在 [`before-product-tree.json`](./before-product-tree.json) 与 [`after-product-tree.json`](./after-product-tree.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 | 归档根目录 |
| --- | --- | --- | --- | --- |
| Before | `572d08f6c5c9194e4a825217bebf8131b41338a3` | `57e0967b3ee1b261ff9db725d6a8e385ba51b6171aed346a8f62d1f641e354b2` | 171 | `.plan/plan-1694-before` |
| After | `250fd86ff6528297258b9a21bd181ce0c10431c1` | `958d06a4532e70162d8d5dbddd1eb31a31c808fbe1f265b76ba701aa3c9905cd` | 171 | `.plan/plan-1694-after` |

两棵树都由宿主上的固定 `git archive` 展开，容器内只做真实 `vite build` + `scripts/generate-pwa.mjs`，再用 `vite preview` 提供生产构建页面。关键源码在各阶段的 sha256（与 `capture-report.json` 的 `provenance.*.sources` 一致）：

| 源码 | Before sha256 | After sha256 |
| --- | --- | --- |
| `src/games/snake/snake-view.ts` | `05badd9794ffda644d0317a40b4a14da1b4a814853c37be9cddccfe61c2a5f0f` | `fcad483d28a3b394ac920651cc4a38085752d201a60663fe64bbc40059be9b8e` |
| `src/games/snake/snake.css` | `5c2deb2a6464af0e4028544f9eb87f4ae3a193d8e0e5180c157169b3a169a08b` | `1cc791957cf8ef68905c86637485728153b4d69f664d65cdebfce26b5c7d941c` |
| `src/games/snake/duel.ts` | `c8482182dd213b13f8a21d1e45a605b501ba07d067912518838fc58e3d2f1bb7` | 同左 |
| `src/games/snake/duel-scene.ts` | `9a49946edfabe9508533ccf8ed9742824f63d6c34a6ef2a8fe50f46d2ca5093b` | 同左 |
| `src/games/snake/duel-view-contract.ts` | `2c8afc4cd578df1bbcd9532a003720f067375c751d7a6c01180fe56a280e3899` | 同左 |
| `src/games/snake/duel-view-copy.ts` | `553e6422a33c06de96b19f95361ff532fbbbf63e4eac6f3377eaa8ebd9089e3b` | 同左 |
| `src/games/snake/debug.ts` | `cc1113cf7f05c0fa2a5eb7776dd67646421536e6306d83f121e127e7cd13ac85` | 同左 |

Before 与 After 的产品树差异只在 `src/games/snake/snake-view.ts` 与 `src/games/snake/snake.css`（以及未进构建的测试文件）：前者把 `snake-duel-start`、双人 HUD 与结算层接入 ready 层，后者只为 `.snake-duel-hud` 补了 `margin-bottom: 10px;`；窄屏隐藏 `snake-duel-start` 的 `max-width: 560px` 规则在基线 `572d08f6` 中已经存在。

## 同一采集场景与固定口径

- 页面：`#/games/snake?debug=1&seed=37`（同一固定种子；种子 37 把开局果实放在玩家 1 的路径上）。
- 视口：桌面 `1440×1000`（视口截图，PNG `1440×1000`）与窄屏 `320×640`（视口截图，PNG `320×640`）。两档都走固定容器的 `desktop` 目标（DPR 1），与既有证据的 320×640 窄屏对照口径一致。
- 主题 / 动效 / 语言 / 时区：`colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN`、`timezoneId: UTC`；页面读回 `prefers-color-scheme: dark`、`prefers-reduced-motion: reduce`、`navigator.language === 'zh-CN'` 与 `Intl` 时区 `UTC`。
- 固定时钟：ready 页用 `page.clock.setFixedTime(2026-12-22T12:00:00Z)`；对局进行中与结算页用 Playwright fake clock，在页面加载完成后暂停，再确定性推进：暂停目标是 `FIXED_CLOCK` + 10 分钟（`2026-12-22T12:10:00Z`，由共享 `pauseCaptureClock` 计算），不读取页面内随真实时间前进的 `Date.now()`，避免 `pauseAt` 与伪时钟前进竞态（`Cannot fast-forward to the past`）。该偏移远大于有限的 goto / selector 等待；helper 要求传入的 `fixedClock` 与 `page.clock.install` 的安装时间一致，且页面加载耗时不超过偏移。开始层点击入口后 `runFor(480)` 推进到玩家 1 吃到开局果实后的运行态（两条蛇存活、分数 `10 / 0`）；结算层点击入口后立刻向玩家 2 发送 `W` 再 `runFor(2000)` 推进到「玩家 1 胜」。两页在截图时都停在确定性时钟，不依赖真实帧时序。
- 光栅重采样：对局进行中与结算层的两张桌面 PNG 目标 sha256 分别固定为
  `5f1215ab00b75f3dfad21cec238beb656173e902278568a288ff4e909031a78b` 与
  `c1d979652dfb968f435c229ab073a3d31326cdcbcb61e2b15a4de7e659d2e4db`
  （与已提交证据一致）。已观察到 Chromium 会把 HUD / 按钮边框以相差 1-LSB 的
  稳定栅格变体绘制出来，同一页面连续截图无法消除；因此每个样本都新开独立
  context / page 重放同一固定场景（固定 debug URL、seed、固定时钟与 480ms /
  2000ms 推进），用共享 `captureManifestedScreenshot` 比对截图 sha256；只有
  命中的样本才写入 `.plan/plan-1694-captures` 临时目录，最多
  `MANIFEST_CAPTURE_ATTEMPTS`（20）个 fresh page，仍未命中则失败退出，且
  不改动 `evidence/plan-1694/` 下已提交的 PNG、`capture-report.json` 或两份
  product-tree manifest（Issue #1849）。未命中错误会给出本目录专用的下一步
  提示（Issue #1860）：先按「复采步骤」重跑一次，确认不是宿主负载导致的
  瞬时变体；若页面确实有意变化，则按以下步骤更新证据：
  1. 用「复采步骤」的完整采集命令重跑。未命中时脚本只把样本写入
     `.plan/plan-1694-captures` 暂存目录、随后在 `finally` 中删除该目录，并在
     报错中列出 `observed:` sha256，已提交的 `evidence/plan-1694/` 保持不变；
     因此暂存目录不能作为手工复制的来源。把报错中观测到的 sha256 写入
     `evidence/plan-1694/capture.mjs` 的
     `DUEL_PROGRESS_SHA256` / `DUEL_RESULT_SHA256` 常量（两张图都变化时先改
     第一张并重跑，读取第二张的 `observed:` 后再改第二个常量）；
  2. 再次运行完整采集命令
     `npm run screenshots:container -- evidence/plan-1694/capture.mjs`。两个
     常量都命中后，脚本会自动把新 PNG 从暂存目录 `renameSync` 进
     `evidence/plan-1694/`，重写 `evidence/plan-1694/capture-report.json` 与两份
     product-tree manifest，然后删除暂存目录；
  3. 用 `sha256sum` / `stat` 读取已写入 PNG 的字节数与 sha256，更新本 README
     的「字节与 sha256」表和 `tests/unit/evidence-plan-1694.test.ts` 中
     `SHOTS` 记录的字节 / sha256；
  4. 最后再运行一次完整采集命令，确认新常量命中且 6 张 PNG、报告与两份产品树
     清单全部写出、没有未命中错误；再运行相关单测确认守卫通过，并提交两张新
     PNG、报告与上述文本更新。
- 固定环境：固定 Playwright 镜像 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`）内的真实 Chromium `156.0.8078.80`；采集入口 `npm run screenshots:container -- evidence/plan-1694/capture.mjs`。
- 断言（写入 `capture-report.json` 的 `captures[].assertions`）：无 console error / pageerror；无横向滚动（`scrollWidth <= clientWidth`）；未写入 `playground:v1:snake.run`；Before 桌面与窄屏均无 `snake-duel-start`；After 桌面入口可见、文案「双人对战」、高 ≥44px、在视口内，窄屏入口 `display: none` 且不可见；双人进行中 `getDuelState()` 为 `running`、两条蛇存活且玩家 1 吃到果实后头部分别在 `(8,10)` / `(11,10)`、分数 `10 / 0`、HUD 可见且暂停按钮文案为「暂停」；结算态 `status: over`、`winner: player1`、玩家 2 已死亡、标题「玩家 1 胜」、两个按钮可见且高 ≥44px 并在视口内。

## 逐图标注

每张图的视口、主题 / 动效 / 语言 / 时区、状态、基线 commit 与最终 commit 如下：

| 文件 | 阶段（构建树） | 视口 | 主题 / 动效 / 语言 / 时区 | 状态 | 基线 commit | 最终 commit |
| --- | --- | --- | --- | --- | --- | --- |
| [`before-ready-1440x1000.png`](./before-ready-1440x1000.png) | Before | `1440×1000` | dark / reduce / zh-CN / UTC | ready 层，无双人入口 | `572d08f6c5c9194e4a825217bebf8131b41338a3` | `250fd86ff6528297258b9a21bd181ce0c10431c1` |
| [`after-ready-1440x1000.png`](./after-ready-1440x1000.png) | After | `1440×1000` | dark / reduce / zh-CN / UTC | ready 层，有可见的「双人对战」入口 | `572d08f6c5c9194e4a825217bebf8131b41338a3` | `250fd86ff6528297258b9a21bd181ce0c10431c1` |
| [`before-ready-320x640.png`](./before-ready-320x640.png) | Before | `320×640` | dark / reduce / zh-CN / UTC | ready 层窄屏，无双人入口（不变对照） | `572d08f6c5c9194e4a825217bebf8131b41338a3` | `250fd86ff6528297258b9a21bd181ce0c10431c1` |
| [`after-ready-320x640.png`](./after-ready-320x640.png) | After | `320×640` | dark / reduce / zh-CN / UTC | ready 层窄屏，入口节点被样式隐藏（与 Before 字节一致） | `572d08f6c5c9194e4a825217bebf8131b41338a3` | `250fd86ff6528297258b9a21bd181ce0c10431c1` |
| [`after-duel-progress-1440x1000.png`](./after-duel-progress-1440x1000.png) | After | `1440×1000` | dark / reduce / zh-CN / UTC | 双人对局进行中：两条蛇、两侧分数 `10 / 0`、暂停按钮「暂停」 | `572d08f6c5c9194e4a825217bebf8131b41338a3` | `250fd86ff6528297258b9a21bd181ce0c10431c1` |
| [`after-duel-result-1440x1000.png`](./after-duel-result-1440x1000.png) | After | `1440×1000` | dark / reduce / zh-CN / UTC | 双人结算层：玩家 1 胜，HUD `10 / 0` | `572d08f6c5c9194e4a825217bebf8131b41338a3` | `250fd86ff6528297258b9a21bd181ce0c10431c1` |

### 字节与 sha256

| 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- |
| `before-ready-1440x1000.png` | 1440×1000 | 374344 | `cc50ff9d8bb3bfe4fb2d2aa96e52f508fe2b07e36fd69c9aeab32aa29ce9bedd` |
| `after-ready-1440x1000.png` | 1440×1000 | 378216 | `41517e4b745a95db2c2c4cfe0cf8ae1bc9ec24779fe8b7b7228401ac5e934111` |
| `before-ready-320x640.png` | 320×640 | 125817 | `239cf0a45f3a5610d23419f751f19cf00a2542d43cd8900e16bcbbf6b03199fa` |
| `after-ready-320x640.png` | 320×640 | 125817 | `239cf0a45f3a5610d23419f751f19cf00a2542d43cd8900e16bcbbf6b03199fa` |
| `after-duel-progress-1440x1000.png` | 1440×1000 | 223893 | `5f1215ab00b75f3dfad21cec238beb656173e902278568a288ff4e909031a78b` |
| `after-duel-result-1440x1000.png` | 1440×1000 | 417982 | `c1d979652dfb968f435c229ab073a3d31326cdcbcb61e2b15a4de7e659d2e4db` |

320×640 的 Before / After 字节完全相同（都是 `239cf0a4…`），这是预期的「不变对照」：Before 没有入口节点，After 的入口节点被 `max-width: 560px` 规则隐藏；桌面 1440×1000 则从「无入口」变为「可见入口」。完整 DOM / debug 快照与逐项断言见 [`capture-report.json`](./capture-report.json)。

## 复采步骤

`.plan/` 是流程产物（已在 `.gitignore` 中），不入库；容器看不到 git 元数据，所以先在宿主展开两棵固定树：

```bash
mkdir -p .plan/plan-1694-before .plan/plan-1694-after
git archive 572d08f6c5c9194e4a825217bebf8131b41338a3 | tar -x -C .plan/plan-1694-before
git archive 250fd86ff6528297258b9a21bd181ce0c10431c1 | tar -x -C .plan/plan-1694-after
npm install --no-audit --no-fund   # 生成工作树里改用 npm run deps:worktree
npm run screenshots:container -- evidence/plan-1694/capture.mjs
```

采集脚本会在构建前校验两棵树的产品树摘要与源文件哈希，漂移即拒绝采集；对局进行中与结算两张桌面 PNG 在写入前用 fresh-page 重采样比对已提交 sha256，达到尝试上限仍未命中会在发布前失败且不改动 `evidence/plan-1694/` 下任何已提交文件。全部命中后原子写出 6 张 PNG、`capture-report.json` 与两份产品树清单。固定容器入口与固定依赖（生成工作树里通过 `npm run deps:worktree` 复用共享缓存）。

## 来源索引与守卫

本目录只登记来源索引，不复制 PNG 进 `docs/screenshots/`，不新增 `docs/screenshots/README.md` 的截图表格行，不改 `capture-sha256-manifest*.json`、既有 PNG 或产品源码 `src/`。来源索引位于 [`docs/screenshots/README.md`](../../docs/screenshots/README.md) 的「贪食蛇双人同屏 Before/After 来源（Issue #1694 / 子任务 t2）」一节；守卫单测 [`tests/unit/evidence-plan-1694.test.ts`](../../tests/unit/evidence-plan-1694.test.ts) 只读校验文件清单、6 张 PNG 的签名 / 尺寸 / 字节 / sha256、报告契约、Before / After commit 与产品树 provenance、README 复采命令与两个 commit、`docs/screenshots/README.md` 来源索引及不可变 GitHub 链接，不启动浏览器或容器。

## 截图

### 开始层（1440×1000）

Before（无「双人对战」入口）：

![Before ready 1440x1000](before-ready-1440x1000.png)

After（有「双人对战」入口）：

![After ready 1440x1000](after-ready-1440x1000.png)

### 双人对局进行中（1440×1000，After）

两条蛇、两侧分数 `10 / 0`，暂停按钮仍为「暂停」：

![After duel progress 1440x1000](after-duel-progress-1440x1000.png)

### 双人结算层（1440×1000，After）

玩家 1 胜，提供「再来一局」「返回大厅」：

![After duel result 1440x1000](after-duel-result-1440x1000.png)

### 开始层窄屏对照（320×640）

Before 与 After 字节一致（Before 无入口节点，After 入口被样式隐藏）：

![Before ready 320x640](before-ready-320x640.png)

![After ready 320x640](after-ready-320x640.png)
