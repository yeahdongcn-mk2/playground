# #1140 大厅首屏「街机厅开场」Before / After 证据

本目录是 Issue #1140 首屏改版的 Before / After 视觉证据：大厅 `#/` 的
`.hero` 从「共享游戏框架」介绍改成街机厅开场，只讲六款游戏和今天这一局，
保留《镇煞》作为唯一主 CTA，并把「这是流水线做的」收成一行链接。

4 张 PNG 全部来自固定 Playwright 容器内真实 Chromium headless 的应用捕获，
**不是 mockup**；没有裁切、拼接或手绘。Before 与 After 使用同一组上下文参数、
同一固定时钟和相同等待条件，唯一差别是产品构建。

## 两个固定提交

| 车道 | 产品提交 | 说明 |
| --- | --- | --- |
| Before | `e22d5879fe730a645f54751f886fe5ebd8a0e9d2`（`e22d5879`） | 改版前的 main：hero 是「一块画布，无限种玩法。」，带 `Vite 8 + TypeScript 7 + Phaser 4` 底座说明、`hero-stats` 术语栏和「看看框架能力」按钮。 |
| After | `977777c26c31bcb76b10c51e399ff5fab42a66f4`（`977777c2`） | #1151 合入 `main` 后的产品提交：hero 改写为「街机厅开场，今天这一局。」，保留六款游戏、今日一局和唯一主 CTA；标题与生成产物同步。产品树摘要为 `bfa3db50…`，与合并前分支提交 `729331be` 相同，所以 2 张 After PNG 无需重采，4 张已提交 PNG 字节不变。 |

Before 树由 `git archive e22d5879` 展开，After 树由 `git archive 977777c2`
展开后独立构建；采集脚本**不构建当前 checkout 作为 After**，也不读取
`git rev-parse HEAD` 冒充 After 标签。After 固定为 `#1151` 合入后的
`origin/main` 提交，默认 clone 只拿 `main` 历史也能复采；合并前的分支提交
`729331be` 不是 `origin/main` 祖先，只作为历史说明保留，不再是可复采 pin。
`--after-commit` 必填且必须等于固定的
After 提交；两棵树在构建前都会用 `computeProductTreeDigest` 校验 `src/`、
`index.html`、`package*.json`、`vite.config.ts`、`public/` 与受控 `scripts/`
构建输入的聚合摘要（Before `acbc4576…`、After `bfa3db50…`，各 149 个产品文件），并检查产品标记，树漂移
或复用旧 `.plan` 树即在构建前失败，不会覆盖已提交证据。

## 场景与断言

两个视口都在 `#/`、`scrollY = 0` 时截取，固定时钟
`2026-12-12T12:00:00Z`，深色主题、`reducedMotion: reduce`、`zh-CN`、UTC。

After 的断言（`capture-report.json` 逐条记录）：

- 页面 `document.title` 为 `Playground Arcade · 六款游戏，打开就玩`，不含「框架」。
- hero 只有 1 个 `.button--primary`，`data-testid=enter-zhen-sha`，`href=#/games/zhen-sha`。
- 今日入口（`enter-daily`）、联机扫雷入口、空白画布入口都仍在 hero 内。
- hero 文本不含 `Vite` / `TypeScript` / `Phaser` / `Three.js` / `共享游戏底座` /
  `框架能力` / `框架`；「这是流水线做的 · GitHub 源码」是一行链接。
- 1440×1000：主 CTA 完整在第一屏，高 45.55 CSS px。
- 320×640：主 CTA 完整在第一屏（`x=12, y=338.39, w=296, h=45.55`），
  hero 内 5 个 `.button` 高度全部 ≥44px；`scrollWidth === clientWidth`，无横向滚动。
- 两种视口都只有一个 `h1`，无页面异常。

Before 的同一组检查记录了旧状态：`h1` 为「一块画布，无限种玩法。」，hero 仍含
旧底座术语与「看看框架能力」，320×640 的主 CTA 在 `y=988.59`（首屏之外），
且因旧三按钮布局被挤成 92.64px 高。这是本次要修复的基线。

| 视口 | Before 主 CTA | After 主 CTA | 横向滚动 |
| --- | --- | --- | --- |
| 1440×1000 | `(24, 567.66)` 149.03×45.55 | `(24, 549.16)` 149.03×45.55 | 两版都无 |
| 320×640 | `(12, 988.59)` 90.66×92.64（首屏之外） | `(12, 338.39)` 296×45.55（首屏内） | 两版都无 |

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
| 等待条件 | `networkidle` → `#hero-title` 可见 → `document.fonts.ready` → 300ms 落定 | 同左 |

固定容器镜像：
`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`。
采集端口：Before `4352`、After `4353`。

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | 主 CTA | sha256 |
| --- | --- | --- | --- | --- |
| `before-hero-1440x1000.png` | Before | 1440×1000 / 1440×1000 | 旧文案，首屏内 | `86deb801e6429670fdfa7866e93eb3787c334cc4e86fba8a648f7ac1a556155f` |
| `after-hero-1440x1000.png` | After | 1440×1000 / 1440×1000 | 街机厅开场，首屏内 | `d81651689820aed801484991da3bbdcdb79d42a09ff803ba9fc01839a6ed458c` |
| `before-hero-320x640.png` | Before | 320×640 / 320×640 | 旧文案，首屏外 `y=988.59` | `67c3350999cde6509204e906e5121dcb4b9512dc10108f9b2135d650e624c866` |
| `after-hero-320x640.png` | After | 320×640 / 320×640 | 街机厅开场，首屏内 `y=338.39` | `59174a4306aaf27198d4b504d316b3161b44160b6757ca5a5ee9df543c1de5b2` |

完整断言、页面状态、DOM 尺寸和 sha256 见 `capture-report.json`。

## 复采命令

```sh
mkdir -p .plan/plan-1140-before .plan/plan-1140-after
git archive e22d5879fe730a645f54751f886fe5ebd8a0e9d2 | tar -x -C .plan/plan-1140-before
git archive 977777c26c31bcb76b10c51e399ff5fab42a66f4 | tar -x -C .plan/plan-1140-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1140/capture.mjs \
  --after-commit 977777c26c31bcb76b10c51e399ff5fab42a66f4
```

容器内 `.git` 不在挂载范围内，所以两棵产品树必须在宿主先展开；脚本对缺失的
树会尝试 `git archive`，但容器内通常拿不到仓库。重复运行会重写
`capture-report.json` 的截图与断言，4 张 PNG 在固定容器内逐字节可复现。

## 验证边界

- 截图是视口捕获，不是整页长图；320×640 只证明该首屏，不证明向下滚动后的
  特色卡、今日入口和记录入口布局。
- 两版都使用 DPR 1（PNG 与 CSS 视口同尺寸），因此不覆盖 DPR 2 的手机像素
  密度差异；首屏是否可见由 CSS 视口与 DOM 尺寸断言决定。
- 本证据不替代单测 / e2e：`npm run ci:container -- --e2e` 的 370 个用例覆盖
  落地页、移动端、PWA 与各游戏回归。

## 整单验收（2026-12-13，main `977777c2`）

- 验收日期：2026-12-13（Asia/Shanghai，对应 UTC 2026-12-12）
- 被测提交：`977777c26c31bcb76b10c51e399ff5fab42a66f4`（`977777c2`，PR #1151
  合入后的 `origin/main`）
- 范围：只按 Issue #1140「验收标准（机器可验）」复跑五项检查，不重写首屏、
  不重拍截图、不改产品代码；本单没有新的 UI 变更，因此不新增 Before / After。
- 环境：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`，以宿主 uid/gid 运行），入口为 `npm run ci:container`。

### 实际跑过的命令与结果

| 命令 | 运行位置 | 结果 |
| --- | --- | --- |
| `npx vitest run src/app/app.test.ts` | 宿主 | 退出 0：`98 passed` |
| `npm run ci:container -- --e2e` | 容器 | 退出 0：typecheck、lint、test:unit、build、check:pages-build、check:pwa、check:budget、check:budget-docs、check:score-baseline 全部通过；Playwright 三个 project 共 `370 passed`，没有 failed / skipped（见下表） |
| `npm run verify:doc-counts` | 宿主 | 通过：`README.md` / `docs/framework.md` / `docs/snake-design.md` 的单测计数均为 `numTotalTests=5677`，与 Vitest 一致 |
| `npm run check:budget` | 宿主 | 通过：全部 JS chunk `442.15 KB gzip`（2D 预算 480 KB），《镇煞》视图 `13.77 KB gzip`（预算 35 KB） |
| `node scripts/check-screenshot-doc-dims.mjs` | 宿主 | 通过：检查了 31 个文件 / 31 行 README（整页 16 行 / 视口 15 行，sha256 17 个文件），尺寸与 sha256 全部一致 |
| `node scripts/verify-screenshot-sha256.mjs` | 宿主 | 通过：16 条 sha256 条目、3 个清单全部一致 |

`npm run ci:container -- --e2e` 的 `test:unit` 实测为：282 个测试文件、5675
passed、2 skipped，`numTotalTests=5677`。本单新增
`tests/unit/evidence-plan-1140.test.ts` 的 6 个守卫用例；该分支上
`numTotalTests` 为 5683（验收当时的快照），单测计数文件由 CI 生成，PR 不
提交计数碎片。之后改钉 After 时又在同一文件补 1 个 `origin/main` 可达性 /
`git archive` 产品树一致性守卫：完整 git 历史下断言两个固定提交都是
`origin/main` 祖先并重算产品树摘要，提交对象或 `origin/main` 不可用时跳过，
不联网、不 fetch。

### e2e 三个 project 的实测计数

| Project | 设备 | 实测 | 结果 |
| --- | --- | --- | --- |
| `chromium` | 桌面 Chromium | 190 passed | 通过 |
| `mobile` | Pixel 7 | 94 passed | 通过 |
| `mobile-webkit` | WebKit | 86 passed | 通过 |

三个 project 合计 `370 passed`，`0 failed`、`0 skipped`。

### 五项验收结论

1. `app.test.ts` 与 hub 级断言通过：`npx vitest run src/app/app.test.ts` 退出 0
   （98 passed），`data-testid="enter-zhen-sha"` 仍是唯一 `.button--primary`
   且 href 为 `#/games/zhen-sha`，`enter-daily` 存在；hero 文本不含 Vite /
   TypeScript / Phaser / Three.js / 共享游戏底座 / 框架能力。
2. e2e 通过：`npm run ci:container -- --e2e` 退出 0，桌面 Chromium、Pixel 7、
   mobile-webkit 三个 project 全绿；1440×1000 与 320×640 首屏主 CTA 可见，
   320×640 无横向滚动，CTA 触控高度 ≥44px。
3. `document.title` 为 `Playground Arcade · 六款游戏，打开就玩`，不含「框架」，
   `page.toHaveTitle(/Playground Arcade/)` 仍通过；After 捕获同样记录了该标题。
4. `npm run typecheck`、`npm run lint`、`npm run verify:doc-counts`、
   `npm run check:budget` 全部通过，客户端 JS 仍在 2D 下载预算内（见上）。
5. Before / After 证据齐备且与 main 一致：4 张 PNG 的尺寸、sha256 与本 README、
   `capture-report.json` 一致；Before `e22d5879` / After `977777c2`（pin 已从
   合并前分支提交 `729331be` 改钉到 `origin/main` 上的提交，两者产品树摘要相同，
   PNG 字节未变）同场景、同视口、同主题，本单未改 UI，不需要新的对比图。
