# 六款游戏结算成就反馈与成就墙「下一枚徽章」Before / After 证据（Issue #1415 / 子任务 t1）

本目录是 Issue #1415 子任务 t1 的收口 Before / After 视觉证据：贪食蛇、俄罗斯方块、
2048、打砖块、扫雷、镇煞六款游戏结算页的本局新解锁徽章与「下一枚」反馈，以及成就墙
（`#/achievements`）顶部 `data-testid="achievement-next"` 的「下一枚徽章」区块。
Before 为本程起点 main `9a4d61d5` 的真实构建（六款游戏结算都没有成就反馈块，成就墙
没有下一枚徽章区块）；After 为本收口最终 head `405b4cc6` 的真实构建（六款游戏都显示
本局新解锁与下一枚，成就墙在摘要与分组之间显示下一枚徽章）。每项都采桌面 1440×1000
与手机 320×640 两个视口，共 32 张真实 PNG，同一场景 / 主题 / 进度状态一一对应。

- 证据目录索引：[`docs/screenshots/README.md`](../../docs/screenshots/README.md)
- 只读结构守卫：`tests/unit/evidence-plan-1415.test.ts`
- 采集脚本：[`capture.mjs`](./capture.mjs)
- 采集报告（含 DOM 断言、几何、PNG 尺寸 / 字节 / sha256 与两棵产品树 provenance）：[`capture-report.json`](./capture-report.json)
- 产品树清单：[`before-product-tree.json`](./before-product-tree.json)、[`after-product-tree.json`](./after-product-tree.json)
- 只读 provenance 校验脚本：[`provenance.mjs`](./provenance.mjs)（类型声明：[`provenance.d.mts`](./provenance.d.mts)）

## 固定版本与产品树

| 阶段 | 产品提交 | 简短 | 产品树 digest | 文件数 |
| --- | --- | --- | --- | --- |
| Before | `9a4d61d5416d86e600fb17d0a9665491eb2cb27c` | `9a4d61d5` | `b4eb1bd707394196b94fffd3b84494ae6d62ec00b8faba8e6e7881aa28337e57` | 158 |
| After | `405b4cc647cc8df331622864ad167699a5181589` | `405b4cc6` | `1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480` | 161 |

- Before 是本程起点 main `9a4d61d5416d86e600fb17d0a9665491eb2cb27c`（`9a4d61d5`）：六款游戏结算遮罩只有既有的保存战报 / 发起挑战等动作，没有共享 `src/games/achievement-settlement.ts` 与 `src/share/achievement-feedback.ts`，也没有 `[data-testid="achievement-feedback"]`；成就墙已有摘要、六款游戏分组、全局分组与 18 枚徽章，但没有「下一枚徽章」区块。
- After 是 `405b4cc647cc8df331622864ad167699a5181589`（`405b4cc6`，本收口开始时的最终 head）：六款游戏结算视图都接入共享成就反馈，成就墙包含 `nextAchievement` 共享契约与「下一枚徽章」区块。本收口只改证据 / 文档 / 测试，不改产品源码，因此最终 head 的产品树与这里固定的 After 产品树一致。
- 共享产品树摘要覆盖 `index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`public/`、`src/` 与受控构建脚本（`scripts/lib/pages-deploy.mjs`、`scripts/generate-pwa.mjs`、`scripts/lib/pwa-build.mjs`、`scripts/pwa/`）；测试文件不参与构建，也不计入摘要。
- 两棵树都在 `vite build` 之前由 `capture.mjs` 校验固定 commit、共享产品树 sha256、文件数与 `provenance.mjs` 的固定 manifest，并检查阶段源码标记：Before 不存在 `src/games/achievement-settlement.ts` / `src/share/achievement-feedback.ts`，六款游戏视图都不含 `createAchievementSettlement` / `readAchievementProgressSnapshot` / `hasRecordedAchievementProgress` / `achievementSettlement`，成就墙不含 `achievement-next` / `nextAchievement` / `achievements-page__next` / `18 枚徽章已全部解锁` / `还差`；After 必须存在共享组件与 `nextAchievement` / `achievementUnit` 契约，六款游戏视图都接入成就反馈标记，成就墙包含 `data-testid="achievement-next"`、`data-state="in-progress"`、`data-state="complete"`、`achievements-page__next` 等标记。任一归档缺失、漂移或校验失败都会在构建前失败，不覆盖现有 PNG 与报告；该 lane 仍可从两棵固定归档重采，不是冻结。
- 复核一棵已展开的固定归档（只读，不启动浏览器）：

```sh
node evidence/plan-1415/provenance.mjs .plan/plan-1415-before --lane before --manifest
node evidence/plan-1415/provenance.mjs .plan/plan-1415-after --lane after --manifest
```

输出应分别等于本目录的 `before-product-tree.json` / `after-product-tree.json`；归档漂移时命令以非 0 退出并列出 added / removed / modified。

## 场景与捕获环境

- 采集环境：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`）内的真实 Chromium headless `156.0.8078.80`，`source=container`、`target=desktop`、`engine=chromium`、DPR 1、深色主题、`reducedMotion: reduce`、`zh-CN`、UTC。两阶段都由 `vite build` 真实构建并由 `vite preview` 提供，**不是 mockup**，没有裁切或拼接，也没有复用旧截图。
- 视口：1440×1000 与 320×640 各一张视口截图（`fullPage: false`）；两阶段等待条件一致，结算图在截图前等待真实结算遮罩、保存战报与发起挑战动作出现并等待落定帧，成就墙图等待 `networkidle`、成就墙挂载、18 枚徽章渲染与落定帧。
- 六款游戏结算场景：每张图只预置 `playground:v1:achievement.progress`：`version: 1`、`dailyDays: 2`，目标游戏 `plays[game] = 9`、其余五款为 `0`；各游戏用固定调试参数真实开局到结算，结算后目标游戏写为 `10`，解锁该游戏「十局」徽章与全局「十局成就」，并显示下一枚文案。完整调试 hash 与逐项断言见 [`capture-report.json`](./capture-report.json) 的 `scenario.settlement` 与 `rows`。

| 游戏 | 路由 / 调试 hash | 结算遮罩标题 | 本局新解锁（After） | 下一枚（After） |
| --- | --- | --- | --- | --- |
| 贪食蛇 | `#/games/snake?debug=1&food=0,0` | 撞上了 | 新解锁：贪食蛇·十局、新解锁：十局成就 | 下一枚：俄罗斯方块·首局，还差 1 局 |
| 俄罗斯方块 | `#/games/tetris?debug=1&seed=135&piece=O&board=..........%2F..........%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII` | 堆到顶了 | 新解锁：俄罗斯方块·十局、新解锁：十局成就 | 下一枚：贪食蛇·首局，还差 1 局 |
| 2048 | `#/games/2048?debug=1&seed=135&board=2%2C2%2C16%2C8%2F8%2C4%2C2%2C16%2F4%2C8%2C16%2C2%2F16%2C2%2C4%2C8` | 新纪录！ | 新解锁：2048·十局、新解锁：十局成就 | 下一枚：贪食蛇·首局，还差 1 局 |
| 打砖块 | `#/games/breakout?debug=1&seed=7&lives=1&ball=240%2C700%2C0%2C320` | 生命用完了 | 新解锁：打砖块·十局、新解锁：十局成就 | 下一枚：贪食蛇·首局，还差 1 局 |
| 扫雷 | `#/games/minesweeper?debug=1&mines=0%2C0%3B0%2C1%3B0%2C2%3B1%2C0%3B1%2C1%3B1%2C2%3B2%2C0%3B2%2C1%3B2%2C2%3B0%2C3` | 扫雷成功 | 新解锁：扫雷·十局、新解锁：十局成就 | 下一枚：贪食蛇·首局，还差 1 局 |
| 镇煞 | `#/games/zhen-sha?debug=1&seed=7&inputs=block%40180%2Cblock%40360%2Cblock%40540%2Ccharge%40541%2Cstrike%40542` | 一棍定魂 | 新解锁：镇煞·十局、新解锁：十局成就 | 下一枚：贪食蛇·首局，还差 1 局 |

- 成就墙两组进度状态（两阶段、两视口各一张）：
  - **部分进度**（`partial`）：`plays = { snake: 9, tetris: 1, 2048: 0, breakout: 0, minesweeper: 0, "zhen-sha": 0 }`、`dailyDays = 2`，摘要 `已解锁 3 / 18`（解锁 `snake.first`、`tetris.first`、`plays-10`）。After 的「下一枚徽章」为 `贪食蛇·十局`，条件 `在「贪食蛇」完成 10 局`，`还差 1 局`，`data-state="in-progress"`，可访问名称 `下一枚徽章：贪食蛇·十局，在「贪食蛇」完成 10 局，还差 1 局`。
  - **全解锁**（`complete`）：六款游戏各 `plays = 10`、`dailyDays = 30`，摘要 `已解锁 18 / 18`。After 的「下一枚徽章」区块显示 `下一枚徽章` 与 `18 枚徽章已全部解锁`，`data-state="complete"`，可访问名称 `18 枚徽章已全部解锁`，不显示「还差」。

## 画面差异与几何断言

- Before（`9a4d61d5`）：六款游戏结算在 1440×1000 与 320×640 都没有 `[data-testid="achievement-feedback"]`、没有新解锁徽章、也没有 `[data-testid="achievement-next"]`，结算动作区只有既有的结算动作按钮；成就墙两种进度、两个视口都没有 `[data-testid="achievement-next"]`、`.achievements-page__next` 或任何「下一枚徽章」区块文本。
- After（`405b4cc6`）：六款游戏结算都只有 1 个 `achievement-feedback`，位于各自结算动作组内（贪食蛇 / 俄罗斯方块 / 打砖块 / 扫雷 / 镇煞在既有动作之后追加，2048 在挑战动作之前追加），显示两条新解锁文案与下一枚文案；反馈块、下一枚行与全部结算动作按钮都完整位于截图视口内，反馈块不遮挡任何动作按钮，页面与结算遮罩都无横向滚动。成就墙的 `[data-testid="achievement-next"]` 位于摘要之后、`.achievements-page__groups` 之前，两种进度在两个视口都完整位于首屏画面内（`inFrame: true`）。
- After 六款游戏结算反馈几何（坐标为视口 CSS 像素 `x, y, width×height`）：

| 游戏 | 视口 | 反馈块盒模型 | 下一枚文案 | 下一枚入镜 | 位于动作组内 | 紧凑布局 |
| --- | --- | --- | --- | --- | --- | --- |
| 贪食蛇 | 1440x1000 | 565, 605.94, 310×55.16 | 下一枚：俄罗斯方块·首局，还差 1 局 | 是 | 是 | 否 |
| 贪食蛇 | 320x640 | 29, 419.2, 262×55.16 | 下一枚：俄罗斯方块·首局，还差 1 局 | 是 | 是 | 否 |
| 俄罗斯方块 | 1440x1000 | 583, 615.56, 274×88.63 | 下一枚：贪食蛇·首局，还差 1 局 | 是 | 是 | 否 |
| 俄罗斯方块 | 320x640 | 29, 445.8, 262×88.63 | 下一枚：贪食蛇·首局，还差 1 局 | 是 | 是 | 否 |
| 2048 | 1440x1000 | 424, 481.13, 274×55.16 | 下一枚：贪食蛇·首局，还差 1 局 | 是 | 是 | 否 |
| 2048 | 320x640 | 29, 366.42, 262×55.16 | 下一枚：贪食蛇·首局，还差 1 局 | 是 | 是 | 否 |
| 打砖块 | 1440x1000 | 583, 632.3, 274×55.16 | 下一枚：贪食蛇·首局，还差 1 局 | 是 | 是 | 否 |
| 打砖块 | 320x640 | 29, 449.73, 262×55.16 | 下一枚：贪食蛇·首局，还差 1 局 | 是 | 是 | 否 |
| 扫雷 | 1440x1000 | 583, 613.5, 274×55.16 | 下一枚：贪食蛇·首局，还差 1 局 | 是 | 是 | 否 |
| 扫雷 | 320x640 | 17, 410.33, 286×55.16 | 下一枚：贪食蛇·首局，还差 1 局 | 是 | 是 | 否 |
| 镇煞 | 1440x1000 | 404, 777.03, 314×40.55 | 下一枚：贪食蛇·首局，还差 1 局 | 是 | 是 | 是 |
| 镇煞 | 320x640 | 21, 565.34, 278×40.55 | 下一枚：贪食蛇·首局，还差 1 局 | 是 | 是 | 是 |

- 成就墙「下一枚徽章」几何：
  - 部分进度：桌面 1440×1000 中区块盒模型 `x=340, y=280.3, width=760, height=127.58`；手机 320×640 中 `x=12, y=229.47, width=296, height=111.42`。
  - 全解锁：桌面 1440×1000 中区块盒模型 `x=340, y=280.3, width=760, height=78.34`；手机 320×640 中 `x=12, y=229.47, width=296, height=62.19`。
- 每张结算图都断言无 console / page error、DOM 与调试状态均为结算终态、遮罩标题 / 文档标题 / 路由 hash 与场景一致、动作结构与按钮 ID 正确、页面与遮罩无横向溢出、结算后存储进度为 10（其余游戏保持 0）、PNG 尺寸等于视口尺寸；After 额外断言解锁集合、文案、几何、入镜与不遮挡。成就墙每张图都断言无 console / page error、路由 / 标题 / 摘要、18 枚徽章且 `data-progress <= data-target`、解锁集合与种子进度一致、`scrollWidth === clientWidth`、`scrollY = 0`、种子进度字节保持不变且渲染零写入、零 fetch / XHR / WebSocket、PNG 尺寸等于视口尺寸；After 额外断言下一枚区块存在、位置、入镜、状态、文案、可访问名称，全解锁时显示完成文案且不含「还差」。
- 32 张 PNG 的字节互不相同；同场景同视口的 Before / After 字节也不同。

## Before / After 截图

### 六款游戏结算反馈

| 游戏（结算遮罩） | 阶段 | 1440×1000 | 320×640 |
| --- | --- | --- | --- |
| 贪食蛇（撞上了） | Before | ![贪食蛇 Before 1440×1000](./before-snake-settlement-1440x1000.png) | ![贪食蛇 Before 320×640](./before-snake-settlement-320x640.png) |
| 贪食蛇（撞上了） | After | ![贪食蛇 After 1440×1000](./after-snake-settlement-1440x1000.png) | ![贪食蛇 After 320×640](./after-snake-settlement-320x640.png) |
| 俄罗斯方块（堆到顶了） | Before | ![俄罗斯方块 Before 1440×1000](./before-tetris-settlement-1440x1000.png) | ![俄罗斯方块 Before 320×640](./before-tetris-settlement-320x640.png) |
| 俄罗斯方块（堆到顶了） | After | ![俄罗斯方块 After 1440×1000](./after-tetris-settlement-1440x1000.png) | ![俄罗斯方块 After 320×640](./after-tetris-settlement-320x640.png) |
| 2048（新纪录！） | Before | ![2048 Before 1440×1000](./before-2048-settlement-1440x1000.png) | ![2048 Before 320×640](./before-2048-settlement-320x640.png) |
| 2048（新纪录！） | After | ![2048 After 1440×1000](./after-2048-settlement-1440x1000.png) | ![2048 After 320×640](./after-2048-settlement-320x640.png) |
| 打砖块（生命用完了） | Before | ![打砖块 Before 1440×1000](./before-breakout-settlement-1440x1000.png) | ![打砖块 Before 320×640](./before-breakout-settlement-320x640.png) |
| 打砖块（生命用完了） | After | ![打砖块 After 1440×1000](./after-breakout-settlement-1440x1000.png) | ![打砖块 After 320×640](./after-breakout-settlement-320x640.png) |
| 扫雷（扫雷成功） | Before | ![扫雷 Before 1440×1000](./before-minesweeper-settlement-1440x1000.png) | ![扫雷 Before 320×640](./before-minesweeper-settlement-320x640.png) |
| 扫雷（扫雷成功） | After | ![扫雷 After 1440×1000](./after-minesweeper-settlement-1440x1000.png) | ![扫雷 After 320×640](./after-minesweeper-settlement-320x640.png) |
| 镇煞（一棍定魂） | Before | ![镇煞 Before 1440×1000](./before-zhen-sha-settlement-1440x1000.png) | ![镇煞 Before 320×640](./before-zhen-sha-settlement-320x640.png) |
| 镇煞（一棍定魂） | After | ![镇煞 After 1440×1000](./after-zhen-sha-settlement-1440x1000.png) | ![镇煞 After 320×640](./after-zhen-sha-settlement-320x640.png) |

### 成就墙「下一枚徽章」

| 进度状态 | 阶段 | 1440×1000 | 320×640 |
| --- | --- | --- | --- |
| 部分进度 | Before | ![成就墙部分进度 Before 1440×1000](./before-achievements-partial-1440x1000.png) | ![成就墙部分进度 Before 320×640](./before-achievements-partial-320x640.png) |
| 部分进度 | After | ![成就墙部分进度 After 1440×1000](./after-achievements-partial-1440x1000.png) | ![成就墙部分进度 After 320×640](./after-achievements-partial-320x640.png) |
| 全解锁 | Before | ![成就墙全解锁 Before 1440×1000](./before-achievements-complete-1440x1000.png) | ![成就墙全解锁 Before 320×640](./before-achievements-complete-320x640.png) |
| 全解锁 | After | ![成就墙全解锁 After 1440×1000](./after-achievements-complete-1440x1000.png) | ![成就墙全解锁 After 320×640](./after-achievements-complete-320x640.png) |

## 文件与 sha256

文件均在 `evidence/plan-1415/`；PNG 尺寸为实际 IHDR 尺寸，sha256 为实际字节摘要，`capture-report.json` 的 `rows` 与下表逐项一致。

### 六款游戏结算反馈

| 文件 | 阶段 / 游戏 | 视口 / PNG 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- |
| [`before-snake-settlement-1440x1000.png`](./before-snake-settlement-1440x1000.png) | Before · 贪食蛇（撞上了） | 1440x1000 / 1440×1000 | 376619 | `24fb2593ef6110b3409ff12291ceb0a47d92c1fb9a9aae15b15c51cf276b00d9` |
| [`before-snake-settlement-320x640.png`](./before-snake-settlement-320x640.png) | Before · 贪食蛇（撞上了） | 320x640 / 320×640 | 113364 | `1ba7eef9268ed0d97bafb54c322e64a18b939b3b9b95bd615877d4c63ed16adb` |
| [`before-tetris-settlement-1440x1000.png`](./before-tetris-settlement-1440x1000.png) | Before · 俄罗斯方块（堆到顶了） | 1440x1000 / 1440×1000 | 357218 | `b4196d554bf75e7286b7ee7f4153ef286b221114994a56ef54b06c0d73a1d745` |
| [`before-tetris-settlement-320x640.png`](./before-tetris-settlement-320x640.png) | Before · 俄罗斯方块（堆到顶了） | 320x640 / 320×640 | 141184 | `5c5eea99da49c37617278aaacd069180c0ecf54ed75777399494abf319cd5911` |
| [`before-2048-settlement-1440x1000.png`](./before-2048-settlement-1440x1000.png) | Before · 2048（新纪录！） | 1440x1000 / 1440×1000 | 391507 | `17aeefb779146b6f908a8a1a7a22d096329ddabf65f4cfec68c868d15f09c3ba` |
| [`before-2048-settlement-320x640.png`](./before-2048-settlement-320x640.png) | Before · 2048（新纪录！） | 320x640 / 320×640 | 135714 | `7db9a383678b685e651cbd4e1c528b3c85092001c14273b72f10fea2349419d4` |
| [`before-breakout-settlement-1440x1000.png`](./before-breakout-settlement-1440x1000.png) | Before · 打砖块（生命用完了） | 1440x1000 / 1440×1000 | 359461 | `099bdf16da7e49d1c743adf27e25cd7475cbaacb5fa51fc9b361809a7918a363` |
| [`before-breakout-settlement-320x640.png`](./before-breakout-settlement-320x640.png) | Before · 打砖块（生命用完了） | 320x640 / 320×640 | 132701 | `56e94dfe47db01d8f849023e843ec1157121b0b5d68d4dea31db604b9481e8c3` |
| [`before-minesweeper-settlement-1440x1000.png`](./before-minesweeper-settlement-1440x1000.png) | Before · 扫雷（扫雷成功） | 1440x1000 / 1440×1000 | 442726 | `0bf7d757e173b47906e8cb6e1a3c776d5c93603bb48bd98d65d8e5c9c228995c` |
| [`before-minesweeper-settlement-320x640.png`](./before-minesweeper-settlement-320x640.png) | Before · 扫雷（扫雷成功） | 320x640 / 320×640 | 118021 | `3ac93040df1e52d850c93135d57c4e644188300f4f6f5ca5af122d15058414c5` |
| [`before-zhen-sha-settlement-1440x1000.png`](./before-zhen-sha-settlement-1440x1000.png) | Before · 镇煞（一棍定魂） | 1440x1000 / 1440×1000 | 318196 | `e1884764199ca60b50a4872fd3fca7f81d79401e823ef73f74deda3ad0920660` |
| [`before-zhen-sha-settlement-320x640.png`](./before-zhen-sha-settlement-320x640.png) | Before · 镇煞（一棍定魂） | 320x640 / 320×640 | 58882 | `d176782f5345b4b1e2cbcbcd2e87817b5fc4c15ac0f6b9d26e11c3c39cee79f1` |
| [`after-snake-settlement-1440x1000.png`](./after-snake-settlement-1440x1000.png) | After · 贪食蛇（撞上了） | 1440x1000 / 1440×1000 | 447998 | `63bbce9777f5324b5e75bceeba783e29f87cec40eb0b47325e3a88d88bbe9fd5` |
| [`after-snake-settlement-320x640.png`](./after-snake-settlement-320x640.png) | After · 贪食蛇（撞上了） | 320x640 / 320×640 | 116290 | `6bff936afdb6c4486896cbc703e5a113270a6ad1b602243fbe2d84a65488d881` |
| [`after-tetris-settlement-1440x1000.png`](./after-tetris-settlement-1440x1000.png) | After · 俄罗斯方块（堆到顶了） | 1440x1000 / 1440×1000 | 472615 | `1a4fd01fe9f56cabe35ccb62fabad066a5591b7d51f6c00b0ffab99fdd9dc7b7` |
| [`after-tetris-settlement-320x640.png`](./after-tetris-settlement-320x640.png) | After · 俄罗斯方块（堆到顶了） | 320x640 / 320×640 | 124122 | `f7ec5a1226679fe3f98bc212019c3f64d8900a9d48defe5f972e24362c0d7a70` |
| [`after-2048-settlement-1440x1000.png`](./after-2048-settlement-1440x1000.png) | After · 2048（新纪录！） | 1440x1000 / 1440×1000 | 393302 | `e344b131ce17b0b2d23d790d25662925b273ab0480ec81ba5d98b9ca0cf72480` |
| [`after-2048-settlement-320x640.png`](./after-2048-settlement-320x640.png) | After · 2048（新纪录！） | 320x640 / 320×640 | 133242 | `e2a1ea5cb09566606aad8b5307d48b8f92196cd78bb8cee11253435c4a19ca43` |
| [`after-breakout-settlement-1440x1000.png`](./after-breakout-settlement-1440x1000.png) | After · 打砖块（生命用完了） | 1440x1000 / 1440×1000 | 442462 | `e6eebff97f7c95e79d268a9b1188350d0d122ab4b8dc7d16694d97311b693e66` |
| [`after-breakout-settlement-320x640.png`](./after-breakout-settlement-320x640.png) | After · 打砖块（生命用完了） | 320x640 / 320×640 | 115483 | `6bf7cd41f834a301c9c3bda8d785248b963c97bf6467dd20aa5292ac6019696a` |
| [`after-minesweeper-settlement-1440x1000.png`](./after-minesweeper-settlement-1440x1000.png) | After · 扫雷（扫雷成功） | 1440x1000 / 1440×1000 | 454101 | `4a66e2fb3c36eac203a1c5c2fb271132455cc85e0f4ee24cd3c07c407e7fa518` |
| [`after-minesweeper-settlement-320x640.png`](./after-minesweeper-settlement-320x640.png) | After · 扫雷（扫雷成功） | 320x640 / 320×640 | 123715 | `c3a4d38b2d9c80f5cfbece8ab8d3d4df057a1ca4bc0f9df78d19d54644d3a7e4` |
| [`after-zhen-sha-settlement-1440x1000.png`](./after-zhen-sha-settlement-1440x1000.png) | After · 镇煞（一棍定魂） | 1440x1000 / 1440×1000 | 324089 | `b694701d79e54e1d2088753704b83121a0c25058f865be7749f72e26c8660d09` |
| [`after-zhen-sha-settlement-320x640.png`](./after-zhen-sha-settlement-320x640.png) | After · 镇煞（一棍定魂） | 320x640 / 320×640 | 63927 | `549346de2634ddaf0b2db8c2eefa7a4f3db8bc43cb89c46de2db1c02f82b9b16` |

### 成就墙「下一枚徽章」

| 文件 | 阶段 / 进度 | 视口 / PNG 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- |
| [`before-achievements-partial-1440x1000.png`](./before-achievements-partial-1440x1000.png) | Before · 部分进度 | 1440x1000 / 1440×1000 | 258433 | `12925f5d4bbb4762243f3407787d225b9efd410e14834330df1b44e9ed3b740f` |
| [`before-achievements-partial-320x640.png`](./before-achievements-partial-320x640.png) | Before · 部分进度 | 320x640 / 320×640 | 129082 | `9a6f3d2417437309178a92193730f31066e1603e33bb4d7d98dd6c48e1f1c9da` |
| [`before-achievements-complete-1440x1000.png`](./before-achievements-complete-1440x1000.png) | Before · 全解锁 | 1440x1000 / 1440×1000 | 250792 | `5832f77838f605271e394d8179ccb54171a8e36ddeec686a4eaba3a3f0870540` |
| [`before-achievements-complete-320x640.png`](./before-achievements-complete-320x640.png) | Before · 全解锁 | 320x640 / 320×640 | 133125 | `608472ed92e7b28485758c81df107f1c7782ca65176f037998bd0d45e051dc83` |
| [`after-achievements-partial-1440x1000.png`](./after-achievements-partial-1440x1000.png) | After · 部分进度 | 1440x1000 / 1440×1000 | 239789 | `0fcefd03f37a57e80a0033f185c855d27e3a3d08362512356b2bbbdb1ddc79e2` |
| [`after-achievements-partial-320x640.png`](./after-achievements-partial-320x640.png) | After · 部分进度 | 320x640 / 320×640 | 113972 | `c44d38d40d3e85326c1470deabee70b66394ebaf53becbaade5fa719837dd3a8` |
| [`after-achievements-complete-1440x1000.png`](./after-achievements-complete-1440x1000.png) | After · 全解锁 | 1440x1000 / 1440×1000 | 234776 | `e12821efc3857a29d19fc35b4cc38d65ecc9fe47272713917b0c9aac7dd47164` |
| [`after-achievements-complete-320x640.png`](./after-achievements-complete-320x640.png) | After · 全解锁 | 320x640 / 320×640 | 130490 | `3b4cade2157a4ca5fe7d1152c800f5987f6777e7651361be3b6e539f376197dd` |

## 复现命令

采集容器内的脚本不会读取 git；先在宿主把两个固定提交归档展开到被忽略的 `.plan/` 目录，再通过仓库截图入口运行：

```sh
mkdir -p .plan/plan-1415-before .plan/plan-1415-after
git archive 9a4d61d5416d86e600fb17d0a9665491eb2cb27c | tar -x -C .plan/plan-1415-before
git archive 405b4cc647cc8df331622864ad167699a5181589 | tar -x -C .plan/plan-1415-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1415/capture.mjs
```

- 脚本默认使用 `127.0.0.1:4615`（Before）与 `4616`（After）预览端口，可用 `PREVIEW_PORT` 覆盖（After 使用 +1）；端口被占用时会在启动预览服务前报错，而不是连到别的服务。
- 脚本只为 `.plan/plan-1415-before` / `.plan/plan-1415-after` 建立指向本工作树 `node_modules` 的共享符号链接，不复制依赖；`.plan/` 被 `.gitignore` 忽略，任何临时文件都不提交。
- 所有 32 张图先写入 `.plan/plan-1415-captures/` 做 DOM 断言、尺寸与 sha256 校验；只有全部阶段、游戏、状态、视口与断言通过后，才把 32 张 PNG 与 `capture-report.json` 逐个“先写 `.tmp` 再原子重命名”到本目录（逐文件原子，不是整组事务；任一采集 / 断言失败时不会发布任何文件）。
- 采集报告记录了固定 provenance、After 构建树、六款游戏场景、两份产品树与两组成就墙进度状态、每行断言、DOM 状态与几何探针、PNG 尺寸、字节数与 sha256；不包含任何私密内容，只使用固定调试参数与本机测试进度。

## 守卫与边界

- `tests/unit/evidence-plan-1415.test.ts` 只读校验：目录文件清单（32 张 PNG + README + capture 脚本 + report + provenance 模块与类型声明 + 两份产品树清单）、PNG 签名 / IHDR 尺寸 / 实际 sha256 与报告和 README 一致（缺失 / 截断 / 篡改 / 退化都会失败）、README 嵌入 32 张对比图且全部相对链接可解析、provenance 常量与 manifest 自洽、报告中的阶段 / 游戏 / 进度状态 / 视口 / 场景值 / 断言齐全、六款游戏 Before 无反馈块 / After 有新解锁与下一枚文案且几何完整入镜、成就墙 Before 无下一枚区块 / After 区块在摘要与分组之间且完整入镜并显示正确文案 / 状态 / 可访问名称、18 枚徽章状态与种子进度通过共享 `evaluateAchievements` 计算一致、零存储写入与零网络调用、README 的「不是 mockup」声明，以及 [`docs/screenshots/README.md`](../../docs/screenshots/README.md) 的本节索引与复采命令（并确认未复制新 PNG、未在 `capture-sha256-manifest*.json` 登记本 lane、未新增本目录截图表格行）。它还调用真实的 `assertPhaseMarkers` / `assertProductTrees`，用系统临时目录里的 fixture 验证错误阶段 / 缺文件 / 漂移会被拒绝、两棵树同时漂移会同时报告；并运行 provenance CLI 对漂移树与缺失树验证非 0 退出和恢复提示。它不启动浏览器、不运行容器、不构建，也不写仓库文件（临时 fixture 在系统临时目录创建并清理）。
- 本子任务的视觉证据只补充真实构建的 Before/After 对照，不修改产品源码、共享反馈契约、规则、存储键、e2e、预算 / 计数文档或冻结的历史截图证据；`docs/screenshots/` 只增加本证据目录的来源索引，不复制 PNG，不改 `capture-sha256-manifest*.json` 与历史 PNG。
