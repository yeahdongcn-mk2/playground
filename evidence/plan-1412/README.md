# 四款游戏结算成就反馈 Before / After 证据（Issue #1412 / 子任务 t2）

本目录是 Issue #1412 子任务 t2 的 Before / After 视觉证据：贪食蛇、俄罗斯方块、
2048、打砖块四款游戏的结算遮罩各采集 1440×1000 桌面与 320×640 手机两个视口，
共 16 张真实构建截图。Before 基线只有结算动作（保存战报、发起挑战等），没有成就反馈块；
After 在结算时显示本局新解锁的徽章与「下一枚还差多少」。

- 证据目录索引：[`docs/screenshots/README.md`](../../docs/screenshots/README.md)
- 只读结构守卫：`tests/unit/evidence-plan-1412.test.ts`
- 采集脚本：[`capture.mjs`](./capture.mjs)
- 采集报告（含场景断言、几何、PNG 尺寸/字节/sha256 与两棵产品树 provenance）：[`capture-report.json`](./capture-report.json)
- 产品树清单：[`before-product-tree.json`](./before-product-tree.json)、[`after-product-tree.json`](./after-product-tree.json)
- 只读 provenance 校验脚本：[`provenance.mjs`](./provenance.mjs)（类型声明：[`provenance.d.mts`](./provenance.d.mts)）

## 固定版本与产品树

| 阶段 | 产品提交 | 简短 | 产品树 digest | 文件数 |
| --- | --- | --- | --- | --- |
| Before | `9a4d61d5416d86e600fb17d0a9665491eb2cb27c` | `9a4d61d5` | `b4eb1bd707394196b94fffd3b84494ae6d62ec00b8faba8e6e7881aa28337e57` | 158 |
| After | `d5503a2695762dac2131460d3d063ceae70516cf` | `d5503a26` | `0c065ab6bf85f8d237524a73fb2a8561043b0e0c07809260faa06bb551b1995f` | 161 |

- Before 是指定起点 main `9a4d61d5416d86e600fb17d0a9665491eb2cb27c`（`9a4d61d5`）：四款游戏的结算遮罩已有保存战报与发起挑战动作，但都还没有成就反馈块，也没有共享 `src/games/achievement-settlement.ts` 组件与 `src/share/achievement-feedback.ts` 契约。
- After 是含四款游戏全部成就反馈接入的固定产品提交 `d5503a2695762dac2131460d3d063ceae70516cf`（`d5503a26`，包含之后合入的 2048 / 俄罗斯方块终局遮罩宽高组合断点修复）：四款游戏结算都在既有写入前后读取成就进度，并追加共享成就反馈块。本次证据 / 文档 / 测试提交不改产品源码；脚本只校验两棵固定归档树（Before `9a4d61d5`、After `d5503a26`），不计算也不比较当前工作树，因此可在产品树不同于 `d5503a26` 的任意当前 main 工作树上复采。
- 证据来自两棵固定归档树（Before `9a4d61d5`、After `d5503a26`），不是当前工作树：当前 `main` 可能已有后续产品改动，复采与 provenance 校验一律以按固定 commit 展开的归档树为准。
- 共享产品树摘要覆盖 `index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`public/`、`src/` 与受控构建脚本；测试文件不参与构建也不计入摘要。
- 两棵树都在 `vite build` 之前由 `capture.mjs` 的 `prepareRoot` 分别对 Before / After 固定归档校验固定 commit、共享产品树 sha256、文件数与 `provenance.mjs` 的固定 manifest 断言，并校验阶段源码标记：Before 不存在 `src/games/achievement-settlement.ts` / `src/share/achievement-feedback.ts`，四款游戏视图也不含 `createAchievementSettlement` / `readAchievementProgress`；After 必须存在共享组件、契约，四款游戏视图都接入 `createAchievementSettlement` 与 `readAchievementProgress`。任一归档缺失、漂移或校验失败都会在构建前失败，不覆盖现有 PNG 与报告。

复核一棵已展开的固定归档（只读，不启动浏览器）：

```sh
node evidence/plan-1412/provenance.mjs .plan/plan-1412-before --lane before --manifest
node evidence/plan-1412/provenance.mjs .plan/plan-1412-after --lane after --manifest
```

输出应分别等于本目录的 `before-product-tree.json` / `after-product-tree.json`；归档漂移时命令以非 0 退出并列出 added / removed / modified。

## 场景与捕获环境

- 两阶段使用同一场景与同一份预置进度形状：只预置本机存储键 `playground:v1:achievement.progress`，`version: 1`、`dailyDays: 2`，目标游戏 `plays[game] = 9`，其余五款游戏为 `0`。每局真实结算后目标游戏写为 `10`，解锁该游戏的「十局」徽章与全局「十局成就」。
- 采集环境：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`）内的真实 Chromium headless `156.0.8078.80`，`source=container`、`target=desktop`、DPR 1、深色主题、`reducedMotion: reduce`、`zh-CN`、UTC。Before / After 都由 `vite build` 真实构建并用 `vite preview` 提供，**不是 mockup**，没有裁切或拼接，也没有复用旧截图。
- 视口：1440×1000 与 320×640 各一张视口截图（`fullPage: false`）；两阶段的等待条件一致，截图前都等待真实结算遮罩、保存战报与发起挑战动作出现，并等待落定帧。

四款游戏的确定性真实开局与结算场景：

| 游戏 | 路由 / 调试场景 | 结算遮罩标题 | 本局新解锁（After） | 下一枚（After） |
| --- | --- | --- | --- | --- |
| 贪食蛇 | `#/games/snake?debug=1&food=0,0`；开局后上撞顶墙 | 撞上了 | 新解锁：贪食蛇·十局、新解锁：十局成就 | 下一枚：俄罗斯方块·首局，还差 1 局 |
| 俄罗斯方块 | `#/games/tetris?debug=1&seed=135&piece=O&board=...`；堆叠顶到顶后方块锁死 | 堆到顶了 | 新解锁：俄罗斯方块·十局、新解锁：十局成就 | 下一枚：贪食蛇·首局，还差 1 局 |
| 2048 | `#/games/2048?debug=1&seed=135&board=...`；最后一步合并后无可移动方块 | 新纪录！ | 新解锁：2048·十局、新解锁：十局成就 | 下一枚：贪食蛇·首局，还差 1 局 |
| 打砖块 | `#/games/breakout?debug=1&seed=7&lives=1&ball=...`；唯一一条命漏球 | 生命用完了 | 新解锁：打砖块·十局、新解锁：十局成就 | 下一枚：贪食蛇·首局，还差 1 局 |

完整调试 hash、预置进度与逐项断言见 [`capture-report.json`](./capture-report.json) 的 `scenario` 与 `rows`。

## 画面差异与断言

- Before（`9a4d61d5`）：四款游戏结算都没有 `[data-testid="achievement-feedback"]`、没有新解锁徽章、也没有 `[data-testid="achievement-next"]`；结算动作区只有 `BUTTON / report-save-action / challenge-action`。
- After（`d5503a26`）：四款游戏都只有 1 个 `data-testid="achievement-feedback"`，挂在 `data-testid="overlay-actions"` 内：贪食蛇 / 俄罗斯方块 / 打砖块按 `BUTTON / report-save-action / challenge-action / achievement-feedback` 排列，2048 按 `BUTTON / report-save-action / achievement-feedback / challenge-action` 排列；反馈块显示本局两条新解锁文案与下一枚文案。
- 每张 After 截图的几何断言都要求：反馈块、下一枚行与全部结算动作按钮完整落在截图视口内，反馈块不与任何动作按钮重叠，页面与结算遮罩都没有横向滚动（`overflowX <= 1`）。
- 每张截图都要求：页面无 console / page error；结算遮罩状态为 `gameover`（DOM `data-status` 与调试 API 状态一致）；遮罩标题与阶段预期一致；路由 hash 与场景一致；保存战报 / 发起挑战按钮存在；结算后存储中目标游戏进度为 10；PNG 尺寸等于视口尺寸。

## Before / After 对比

### 贪食蛇

| 视口 | Before（`9a4d61d5`） | After（`d5503a26`） |
| --- | --- | --- |
| 桌面 1440×1000 | ![Before 贪食蛇 1440×1000](./before-snake-settlement-1440x1000.png) | ![After 贪食蛇 1440×1000](./after-snake-settlement-1440x1000.png) |
| 手机 320×640 | ![Before 贪食蛇 320×640](./before-snake-settlement-320x640.png) | ![After 贪食蛇 320×640](./after-snake-settlement-320x640.png) |

### 俄罗斯方块

| 视口 | Before（`9a4d61d5`） | After（`d5503a26`） |
| --- | --- | --- |
| 桌面 1440×1000 | ![Before 俄罗斯方块 1440×1000](./before-tetris-settlement-1440x1000.png) | ![After 俄罗斯方块 1440×1000](./after-tetris-settlement-1440x1000.png) |
| 手机 320×640 | ![Before 俄罗斯方块 320×640](./before-tetris-settlement-320x640.png) | ![After 俄罗斯方块 320×640](./after-tetris-settlement-320x640.png) |

### 2048

| 视口 | Before（`9a4d61d5`） | After（`d5503a26`） |
| --- | --- | --- |
| 桌面 1440×1000 | ![Before 2048 1440×1000](./before-2048-settlement-1440x1000.png) | ![After 2048 1440×1000](./after-2048-settlement-1440x1000.png) |
| 手机 320×640 | ![Before 2048 320×640](./before-2048-settlement-320x640.png) | ![After 2048 320×640](./after-2048-settlement-320x640.png) |

### 打砖块

| 视口 | Before（`9a4d61d5`） | After（`d5503a26`） |
| --- | --- | --- |
| 桌面 1440×1000 | ![Before 打砖块 1440×1000](./before-breakout-settlement-1440x1000.png) | ![After 打砖块 1440×1000](./after-breakout-settlement-1440x1000.png) |
| 手机 320×640 | ![Before 打砖块 320×640](./before-breakout-settlement-320x640.png) | ![After 打砖块 320×640](./after-breakout-settlement-320x640.png) |

## 复采命令

```sh
npm run deps:worktree
mkdir -p .plan/plan-1412-before .plan/plan-1412-after
git archive 9a4d61d5 | tar -x -C .plan/plan-1412-before
git archive d5503a26 | tar -x -C .plan/plan-1412-after
npm run screenshots:container -- evidence/plan-1412/capture.mjs
```

脚本只校验两棵固定归档的固定 commit、产品树 sha256、文件数、manifest 与阶段标记，不计算也不比较当前工作树，再各自构建并用 `vite preview` 提供，逐个游戏、视口真实开局到结算后原子写入 16 张 PNG 与 `capture-report.json`；任何断言失败都不会覆盖现有证据。

## PNG 尺寸、字节与 sha256

| 文件 | 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- |
| `before-snake-settlement-1440x1000.png` | 1440×1000 | 376619 | `24fb2593ef6110b3409ff12291ceb0a47d92c1fb9a9aae15b15c51cf276b00d9` |
| `before-snake-settlement-320x640.png` | 320×640 | 113364 | `1ba7eef9268ed0d97bafb54c322e64a18b939b3b9b95bd615877d4c63ed16adb` |
| `before-tetris-settlement-1440x1000.png` | 1440×1000 | 357218 | `b4196d554bf75e7286b7ee7f4153ef286b221114994a56ef54b06c0d73a1d745` |
| `before-tetris-settlement-320x640.png` | 320×640 | 141184 | `5c5eea99da49c37617278aaacd069180c0ecf54ed75777399494abf319cd5911` |
| `before-2048-settlement-1440x1000.png` | 1440×1000 | 391507 | `17aeefb779146b6f908a8a1a7a22d096329ddabf65f4cfec68c868d15f09c3ba` |
| `before-2048-settlement-320x640.png` | 320×640 | 135714 | `7db9a383678b685e651cbd4e1c528b3c85092001c14273b72f10fea2349419d4` |
| `before-breakout-settlement-1440x1000.png` | 1440×1000 | 359461 | `099bdf16da7e49d1c743adf27e25cd7475cbaacb5fa51fc9b361809a7918a363` |
| `before-breakout-settlement-320x640.png` | 320×640 | 132701 | `56e94dfe47db01d8f849023e843ec1157121b0b5d68d4dea31db604b9481e8c3` |
| `after-snake-settlement-1440x1000.png` | 1440×1000 | 385580 | `7b5083e258a5e48c2ec36fd9e26c9a999de9fdde5e2d564842c0559c4bd03620` |
| `after-snake-settlement-320x640.png` | 320×640 | 116290 | `6bff936afdb6c4486896cbc703e5a113270a6ad1b602243fbe2d84a65488d881` |
| `after-tetris-settlement-1440x1000.png` | 1440×1000 | 359338 | `1d57dcb7f15fcdcd93be5e39db89863fd021a2e98d3d6b670f7d9ac042620e9b` |
| `after-tetris-settlement-320x640.png` | 320×640 | 124122 | `f7ec5a1226679fe3f98bc212019c3f64d8900a9d48defe5f972e24362c0d7a70` |
| `after-2048-settlement-1440x1000.png` | 1440×1000 | 393302 | `e344b131ce17b0b2d23d790d25662925b273ab0480ec81ba5d98b9ca0cf72480` |
| `after-2048-settlement-320x640.png` | 320×640 | 133242 | `e2a1ea5cb09566606aad8b5307d48b8f92196cd78bb8cee11253435c4a19ca43` |
| `after-breakout-settlement-1440x1000.png` | 1440×1000 | 366928 | `1bb2440b1a66e995e3d7a69d09729a7c6b82424435c3ea5eaf9f34d9b5cececf` |
| `after-breakout-settlement-320x640.png` | 320×640 | 115483 | `6bf7cd41f834a301c9c3bda8d785248b963c97bf6467dd20aa5292ac6019696a` |

## 守卫与边界

- `tests/unit/evidence-plan-1412.test.ts` 只读校验：本目录恰好包含 16 张 PNG、README、采集脚本、报告、两份产品树清单、provenance 模块与类型声明；逐张校验 PNG 签名 / IHDR 尺寸 / 字节数 / sha256 与报告、README 一致；校验四款游戏 × 两阶段 × 两视口的报告字段、断言全部通过、Before 无反馈块、After 的反馈块内容与几何；校验两棵产品树的固定提交、digest、清单与报告一致；校验 README 相对链接、`docs/screenshots/README.md` 的目录索引与复采命令；校验 provenance 阶段标记与只读 CLI 在漂移 / 缺失树上的失败行为。
- 守卫不启动浏览器或容器、不构建、不写仓库文件（临时 fixture 在系统临时目录创建并清理）。
- 本子任务只扩展 `evidence/plan-1412`、增加目录索引与结构守卫测试，不修改产品源码、游戏规则、成就契约、e2e、预算 / 计数文档或冻结的历史截图证据；`docs/screenshots/` 只增加本证据目录的来源索引，不复制 PNG，不改 `capture-sha256-manifest*.json`。
