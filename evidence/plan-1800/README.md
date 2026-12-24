# #1800/t1 Before / After 证据：贪食蛇双人同屏 DOM 视图

本目录是 Issue #1800 第 0 条子任务（`project-5ca14ca2` / t1）的真实视觉证据：
在 `src/games/snake/snake-view.ts` 的 ready 层接入 `snake-duel-start`，并显示
双人 HUD（「玩家 1」「玩家 2」与各自分数）和结算层（「玩家 1 胜」、
「再来一局」「返回大厅」）。

Before 是 `572d08f6c5c9194e4a825217bebf8131b41338a3`（本子任务开始时的
`main`，ready 层还没有双人入口）；After 是 `origin/main` 上的 squash 合并提交
`c104da91a1fb663375e13304f5114549232b5882`（PR #1801，本证据目录在其后的提交里
加入，不再改产品源码）。After 的产品树与历史 PR 分支提交
`f3ac3d9953c91eb46acb782cd41c0506d520c656` 逐字节一致（171 个产品文件，
`scripts/lib/product-tree-provenance.mjs` 摘要
`958d06a4532e70162d8d5dbddd1eb31a31c808fbe1f265b76ba701aa3c9905cd`）；历史分支
提交只作 provenance 说明，不再作为复现 pin。所有 PNG 都来自固定 Playwright 容器内
真实 Chromium headless 对两棵产品构建树的生产 `dist` 预览截图，不是 mockup，也不是
手工拼接或替换过的替代图。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `572d08f6c5c9194e4a825217bebf8131b41338a3` | `c104da91a1fb663375e13304f5114549232b5882` |
| 产品树 sha256（171 文件） | `57e0967b3ee1b261ff9db725d6a8e385ba51b6171aed346a8f62d1f641e354b2` | `958d06a4532e70162d8d5dbddd1eb31a31c808fbe1f265b76ba701aa3c9905cd` |
| `src/games/snake/snake-view.ts` sha256 | `05badd9794ffda644d0317a40b4a14da1b4a814853c37be9cddccfe61c2a5f0f` | `fcad483d28a3b394ac920651cc4a38085752d201a60663fe64bbc40059be9b8e` |
| `src/games/snake/snake.css` sha256 | `5c2deb2a6464af0e4028544f9eb87f4ae3a193d8e0e5180c157169b3a169a08b` | `1cc791957cf8ef68905c86637485728153b4d69f664d65cdebfce26b5c7d941c` |
| 场景 URL | `#/games/snake?debug=1&seed=37` | 同左 |
| 视口 | 1440×1000 桌面、320×640 手机（DPR 1） | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN` | 同左 |
| 时区 / 时钟 | `timezoneId: UTC`、固定时钟 | 同左 |
| 浏览器 / 镜像 | 固定 Playwright 容器内 headless Chromium `156.0.8078.80`，镜像 digest `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-1800/capture.mjs` | 同左 |

Before 树与 After 树都由 `git archive <commit>` 在宿主准备到
`.plan/plan-1800-before` 与 `.plan/plan-1800-after`，采集脚本在构建前核对上表
两个源文件的 sha256，并在 `capture-report.json` 记录实测值。

## 场景清单

| 场景 | Before | After | 断言 |
| --- | --- | --- | --- |
| ready 层（1440×1000） | `before-ready-1440x1000.png` | `after-ready-1440x1000.png` | Before 无 `snake-duel-start`；After 入口可见、高 ≥44px、在视口内、文案为「双人对战」；HUD 与结算层保持隐藏；无横向滚动、无 console error |
| ready 层窄屏（320×640，粗指针） | `before-ready-320x640.png` | `after-ready-320x640.png` | Before 不渲染入口；After 入口节点存在但 `display: none` 且不可见；两相位均无横向滚动、无 console error |
| 双人 HUD（1440×1000） | — | `after-duel-hud-1440x1000.png` | 点击入口后同步按 `P` 暂停在确定性的开局快照；「玩家 1」「玩家 2」与两侧分数 `0 / 0` 可见，暂停按钮文案为「继续」，`getDuelState().status === 'running'`，无横向滚动、无 console error |
| 双人结算层（1440×1000） | — | `after-duel-result-1440x1000.png` | 玩家 2 向上撞墙后标题为「玩家 1 胜」；「再来一局」「返回大厅」均可见、高 ≥44px、在视口内；HUD 分数为 `10 / 0`，无横向滚动、无 console error |

320×640 下 After 的双人入口节点来自同一份 ready 层 DOM，但样式合同
（`src/games/snake/snake.css` 的 `max-width: 560px` 与粗指针规则）将其隐藏，
因此 Before / After 两张窄屏截图字节与 sha256 完全一致，这是预期的「不变对照」。

## 截图清单

| 文件 | 阶段 | 场景 | PNG 尺寸 | sha256 |
| --- | --- | --- | --- | --- |
| `before-ready-1440x1000.png` | Before | ready 层 | 1440×1000 | `cc50ff9d8bb3bfe4fb2d2aa96e52f508fe2b07e36fd69c9aeab32aa29ce9bedd` |
| `after-ready-1440x1000.png` | After | ready 层 | 1440×1000 | `af3d5448871bc9dacbb8e99bc21c3e8afdaa0da00c99c81c727eb52941189ea6` |
| `before-ready-320x640.png` | Before | ready 层窄屏 | 320×640 | `239cf0a45f3a5610d23419f751f19cf00a2542d43cd8900e16bcbbf6b03199fa` |
| `after-ready-320x640.png` | After | ready 层窄屏 | 320×640 | `239cf0a45f3a5610d23419f751f19cf00a2542d43cd8900e16bcbbf6b03199fa` |
| `after-duel-hud-1440x1000.png` | After | 双人 HUD（暂停在开局） | 1440×1000 | `b6998fd5f816a8a97b33aebec2930cc4e254c8028dec4befc0228a95742617a9` |
| `after-duel-result-1440x1000.png` | After | 双人结算（玩家 1 胜） | 1440×1000 | `c1d979652dfb968f435c229ab073a3d31326cdcbcb61e2b15a4de7e659d2e4db` |

`capture-report.json` 记录每张图的阶段、场景、视口、DPR、PNG 尺寸、sha256、
源文件 provenance、实测 DOM / debug 快照状态与逐项断言结果。

## 复采步骤

```bash
mkdir -p .plan/plan-1800-before .plan/plan-1800-after
git archive 572d08f6c5c9194e4a825217bebf8131b41338a3 | tar -x -C .plan/plan-1800-before
git archive c104da91a1fb663375e13304f5114549232b5882 | tar -x -C .plan/plan-1800-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1800/capture.mjs
```

`.plan/` 是流程产物，不入库；本目录只提交 PNG、`capture.mjs`、
`capture-report.json` 与这份 README。

## 截图

### ready 层（1440×1000）

Before：

![Before ready 1440x1000](before-ready-1440x1000.png)

After：

![After ready 1440x1000](after-ready-1440x1000.png)

### 双人 HUD（1440×1000，暂停在开局）

![After duel HUD 1440x1000](after-duel-hud-1440x1000.png)

### 双人结算层（1440×1000，玩家 1 胜）

![After duel result 1440x1000](after-duel-result-1440x1000.png)

### 窄屏 ready 层（320×640）

Before：

![Before ready 320x640](before-ready-320x640.png)

After：

![After ready 320x640](after-ready-320x640.png)
