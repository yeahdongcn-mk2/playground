# 扫雷与镇煞结算成就反馈 Before / After 证据（Issue #1413 / 子任务 t2）

本目录是 Issue #1413 子任务 t2 的 Before / After 视觉证据：扫雷与镇煞两款游戏的结算遮罩各采集 1440×1000 桌面与 320×640 手机两个视口，共 8 张真实构建截图。Before 基线的扫雷与镇煞结算动作区只有既有动作，没有成就反馈块；After 在结算时显示本局新解锁的徽章与「下一枚还差多少」。

- 证据目录索引：[`docs/screenshots/README.md`](../../docs/screenshots/README.md)
- 只读结构守卫：[`tests/unit/evidence-plan-1413.test.ts`](../../tests/unit/evidence-plan-1413.test.ts)
- 采集脚本：[`capture.mjs`](./capture.mjs)
- 采集报告（含场景断言、几何、PNG 尺寸/字节/sha256 与两棵产品树 provenance）：[`capture-report.json`](./capture-report.json)
- 产品树清单：[`before-product-tree.json`](./before-product-tree.json)、[`after-product-tree.json`](./after-product-tree.json)
- 只读 provenance 校验脚本：[`provenance.mjs`](./provenance.mjs)（类型声明：[`provenance.d.mts`](./provenance.d.mts)）

## 固定版本与产品树

| 阶段 | 产品提交 | 简短 | 产品树 digest | 文件数 |
| --- | --- | --- | --- | --- |
| Before | `9a4d61d5416d86e600fb17d0a9665491eb2cb27c` | `9a4d61d5` | `b4eb1bd707394196b94fffd3b84494ae6d62ec00b8faba8e6e7881aa28337e57` | 158 |
| After | `1c837f49b62012c56ff1ab2b60bd44a00593ebff` | `1c837f49` | `1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480` | 161 |

- Before 是指定起点 main `9a4d61d5416d86e600fb17d0a9665491eb2cb27c`（`9a4d61d5`）：此时共享 `src/games/achievement-settlement.ts` 与 `src/share/achievement-feedback.ts` 尚不存在，扫雷与镇煞的结算遮罩只有既有结算动作，没有成就反馈块。
- After 是 PR #1543 产品提交 `1c837f49b62012c56ff1ab2b60bd44a00593ebff`（`1c837f49`），其历史同时包含 #1493 扫雷接入（`ea4c326c`）与 #1543 镇煞接入（`1c837f49`）：两款游戏结算都在既有写入前后读取成就进度，并追加共享成就反馈块。
- 本次证据 / 文档 / 测试提交不改产品源码；证据来自两棵固定归档树（Before `9a4d61d5`、After `1c837f49`），不是当前工作树：当前 `main` 可能已有后续产品改动，复采与 provenance 校验一律以按固定 commit 展开的归档树为准，不构建当前 checkout。PR 基线（main）`0530369b` 与原始证据提交 `4df213ed` 之间没有受控产品树文件改动，两者产品树摘要均为 `1d4e8659…`。
- 共享产品树摘要覆盖 `index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`public/`、`src/` 与受控构建脚本；测试文件不参与构建也不计入摘要。
- 两棵树都在 `vite build` 之前由 `capture.mjs` 调用 `provenance.mjs` 校验固定 manifest、聚合 digest 与阶段源码标记：Before 不存在共享组件与契约，扫雷 / 镇煞视图不含 `createAchievementSettlement` / `readAchievementProgressSnapshot` / `hasRecordedAchievementProgress` / `achievementSettlement`；After 必须存在共享组件与契约，两款游戏视图都接入这四个标记。任一漂移都会在构建前失败，不覆盖现有 PNG 与报告。

复核一棵已展开的固定归档（只读，不启动浏览器）：

```sh
node evidence/plan-1413/provenance.mjs .plan/plan-1413-before --lane before --manifest
node evidence/plan-1413/provenance.mjs .plan/plan-1413-after --lane after --manifest
```

输出应分别等于本目录的 `before-product-tree.json` / `after-product-tree.json`；归档漂移时命令以非 0 退出并列出 added / removed / modified。

## 场景与捕获环境

- 两阶段使用同一场景与同一份预置进度形状：只预置本机存储键 `playground:v1:achievement.progress`，`version: 1`、`dailyDays: 2`，目标游戏 `plays[game] = 9`，其余五款游戏为 `0`。每局真实结算后目标游戏写为 `10`，解锁该游戏的「十局」徽章与全局「十局成就」，After 还显示 `下一枚：贪食蛇·首局，还差 1 局`。
- 采集环境：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`）内的真实 Chromium headless `156.0.8078.80`，`source=container`、`target=desktop`、DPR 1、深色主题、`reducedMotion: reduce`、`zh-CN`、UTC。Before / After 都由 `vite build` 真实构建并用 `vite preview` 提供，**不是 mockup**，没有裁切或拼接，也没有复用旧截图。
- 视口：1440×1000 与 320×640 各一张视口截图（`fullPage: false`）；两阶段的等待条件一致，截图前都等待真实结算遮罩、结算动作出现并等待落定帧。镇煞 1440×1000 的遮罩是舞台内可滚动容器，两阶段都会先把遮罩滚到底部再截图，使结算卡底部（After 的成就反馈块）真实落在可视裁切区内，而不是被容器裁掉；320×640 与扫雷遮罩滚动到底部是无操作。

两款游戏的确定性真实开局与结算场景：

| 游戏 | 路由 / 调试场景 | 结算遮罩标题 | 本局新解锁（After） | 下一枚（After） |
| --- | --- | --- | --- | --- |
| 扫雷 | `#/games/minesweeper?debug=1&mines=0,0;0,1;0,2;1,0;1,1;1,2;2,0;2,1;2,2;0,3`；点击 `cell-8-8` 一次翻开全部安全格获胜 | 扫雷成功 | 新解锁：扫雷·十局、新解锁：十局成就 | 下一枚：贪食蛇·首局，还差 1 局 |
| 镇煞 | `#/games/zhen-sha?debug=1&seed=7&inputs=block@180,block@360,block@540,charge@541,strike@542`；真实调试 API 推进到第 543 tick 获胜 | 一棍定魂 | 新解锁：镇煞·十局、新解锁：十局成就 | 下一枚：贪食蛇·首局，还差 1 局 |

镇煞的固定调试场景额外断言 `perfects=3`、`score=1900`、`step=543`（`hits=0`）。完整调试 hash、预置进度与逐项断言见 [`capture-report.json`](./capture-report.json) 的 `scenario` 与 `rows`。

## Before / After 对比

### 扫雷

| 视口 | Before（`9a4d61d5`） | After（`1c837f49`） |
| --- | --- | --- |
| 桌面 1440×1000 | ![Before 扫雷 1440×1000](./before-minesweeper-settlement-1440x1000.png) | ![After 扫雷 1440×1000](./after-minesweeper-settlement-1440x1000.png) |
| 手机 320×640 | ![Before 扫雷 320×640](./before-minesweeper-settlement-320x640.png) | ![After 扫雷 320×640](./after-minesweeper-settlement-320x640.png) |

### 镇煞

| 视口 | Before（`9a4d61d5`） | After（`1c837f49`） |
| --- | --- | --- |
| 桌面 1440×1000 | ![Before 镇煞 1440×1000](./before-zhen-sha-settlement-1440x1000.png) | ![After 镇煞 1440×1000](./after-zhen-sha-settlement-1440x1000.png) |
| 手机 320×640 | ![Before 镇煞 320×640](./before-zhen-sha-settlement-320x640.png) | ![After 镇煞 320×640](./after-zhen-sha-settlement-320x640.png) |

## 画面差异与断言

- Before（`9a4d61d5`）：两款游戏结算都没有 `[data-testid="achievement-feedback"]`、没有新解锁徽章、也没有 `[data-testid="achievement-next"]`。扫雷的结算动作区只有 `overlay-primary / report-save-action / challenge-action` 三个子节点；镇煞只有 `overlay-restart / overlay-save-seal / overlay-lobby / challenge-action / ghost-action` 五个子节点。
- After（`1c837f49`）：两款游戏都只有 1 个 `data-testid="achievement-feedback"`，作为最后一个子节点挂在各自结算动作区内（扫雷 `[data-testid="overlay-actions"]`，镇煞 `.zhen-sha-overlay-actions`）。扫雷 / 镇煞分别显示 `新解锁：扫雷·十局` / `新解锁：镇煞·十局` 与 `新解锁：十局成就`，下一枚文案均为 `下一枚：贪食蛇·首局，还差 1 局`（`data-state` 为空，不是全部解锁态）。
- 镇煞 After 的反馈块使用共享组件的 compact 变体（`data-compact="true"`），扫雷使用默认变体（无 compact 标记）；两款游戏都保留原有结算按钮与顺序。
- 几何断言：After 的反馈块、两枚解锁徽章、下一枚行与所有结算按钮都完整落在视口与遮罩可视裁切区内；反馈块不与任何结算按钮重叠（矩形交集为 0）；文档与遮罩均无横向溢出（`overflowX <= 1`）。320×640 下两款游戏所有动作按钮都保持 ≥44px 高且完整可见。1440×1000 下镇煞两阶段都把内部遮罩滚到底（Before `scrollTop=87`、After `scrollTop=135`），After 反馈块落在遮罩可视区内（`777.03–817.58`），不是被裁掉后仍误判为可见。
- 进度断言：结算后存储中的目标游戏 `plays` 为 `10`，其余五款为 `0`，`dailyDays` 保持 `2`。

## 复采命令

```sh
npm run deps:worktree
mkdir -p .plan/plan-1413-before .plan/plan-1413-after
git archive 9a4d61d5 | tar -x -C .plan/plan-1413-before
git archive 1c837f49 | tar -x -C .plan/plan-1413-after
npm run screenshots:container -- evidence/plan-1413/capture.mjs
```

脚本先校验两棵固定归档的 provenance 与阶段标记，再各自构建并用 `vite preview` 提供，逐个游戏、视口真实开局到结算后原子写入 8 张 PNG 与 `capture-report.json`；任何断言失败都不会覆盖现有证据。只校验不重采时，运行上面的两条 `node evidence/plan-1413/provenance.mjs ... --manifest` 命令即可。

## PNG 尺寸、字节与 sha256

| 文件 | 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- |
| `before-minesweeper-settlement-1440x1000.png` | 1440×1000 | 442726 | `0bf7d757e173b47906e8cb6e1a3c776d5c93603bb48bd98d65d8e5c9c228995c` |
| `before-minesweeper-settlement-320x640.png` | 320×640 | 118021 | `3ac93040df1e52d850c93135d57c4e644188300f4f6f5ca5af122d15058414c5` |
| `before-zhen-sha-settlement-1440x1000.png` | 1440×1000 | 318196 | `e1884764199ca60b50a4872fd3fca7f81d79401e823ef73f74deda3ad0920660` |
| `before-zhen-sha-settlement-320x640.png` | 320×640 | 58882 | `d176782f5345b4b1e2cbcbcd2e87817b5fc4c15ac0f6b9d26e11c3c39cee79f1` |
| `after-minesweeper-settlement-1440x1000.png` | 1440×1000 | 454101 | `4a66e2fb3c36eac203a1c5c2fb271132455cc85e0f4ee24cd3c07c407e7fa518` |
| `after-minesweeper-settlement-320x640.png` | 320×640 | 123715 | `c3a4d38b2d9c80f5cfbece8ab8d3d4df057a1ca4bc0f9df78d19d54644d3a7e4` |
| `after-zhen-sha-settlement-1440x1000.png` | 1440×1000 | 324089 | `b694701d79e54e1d2088753704b83121a0c25058f865be7749f72e26c8660d09` |
| `after-zhen-sha-settlement-320x640.png` | 320×640 | 63927 | `549346de2634ddaf0b2db8c2eefa7a4f3db8bc43cb89c46de2db1c02f82b9b16` |

## 守卫与边界

- `tests/unit/evidence-plan-1413.test.ts` 只读校验：本目录恰好包含 8 张 PNG、README、采集脚本、报告、两份产品树清单、provenance 模块与类型声明；逐张校验 PNG 签名 / IHDR 尺寸 / 字节数 / sha256 与报告、README 一致；校验两款游戏 × 两阶段 × 两视口的报告字段、断言全部通过、Before 无反馈块、After 的反馈块内容与几何；校验两棵产品树的固定提交、digest、清单与报告一致；校验 README 相对链接、`docs/screenshots/README.md` 的目录索引与复采命令；校验 provenance 阶段标记与只读 CLI 在漂移 / 缺失树上的失败行为。
- 守卫不启动浏览器或容器、不构建、不写仓库文件（临时 fixture 在系统临时目录创建并清理）。
- 本子任务只扩展 `evidence/plan-1413`、增加目录索引与结构守卫测试，不修改产品源码、游戏规则、成就契约、e2e、预算 / 计数文档或冻结的历史截图证据；`docs/screenshots/` 只增加本证据目录的来源索引，不复制 PNG，不改 `capture-sha256-manifest*.json`。
- 证据范围只覆盖扫雷与镇煞；另外四款经典游戏的成就反馈 Before / After 见 `evidence/plan-1412`。两棵固定归档仍可重采，本证据不是冻结快照。
