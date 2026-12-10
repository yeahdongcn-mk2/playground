# #968 t1 评审修复 Before / After 证据

PR #981（`#968` t1）合并后，评审发现 `#/achievements` 占位页把错误文案硬编码为
`路由 #/achievements 不存在。`；这个 hash 在改动前走 unknown 分支，正文实际是
`路由 #achievements 不存在。`。本修复把占位页正文恢复为改动前的输出，并让单测与
unknown 页逐字比对。

本目录保存同一场景、同一视口下的 Before / After 截图，供 PR 描述引用。

- **Before（修复前）**：`8a692167`（#981 合并后的 main），占位页正文
  `路由 #/achievements 不存在。`
- **Pre-contract baseline（改动前基线）**：`e876509b`（#981 之前的 main），
  `#/achievements` 走 unknown 分支，正文 `路由 #achievements 不存在。`
- **After（修复后）**：本 PR head（`agent/plan-968-fix-0-16fa5137792c`）的工作树；
  脚本在截图前断言页面正文，输出恢复为 `路由 #achievements 不存在。`，与
  pre-contract 基线正文一致。
- **场景**：`#/achievements` 路由错误页
- **视口**：1280×800、DPR 1、Chromium、dark、`reducedMotion: reduce`、UTC、
  固定时钟 `2026-12-08T12:00:00Z`、`fullPage: false`
- **文件**：

| 状态 | 文件 |
| --- | --- |
| Before（8a692167） | `before-achievements-1280x800.png` |
| Pre-contract（e876509b） | `pre-contract-achievements-1280x800.png` |
| After（本 PR head） | `after-achievements-1280x800.png` |

同一场景下 `pre-contract-achievements-1280x800.png` 与
`after-achievements-1280x800.png` 的 SHA-256 相同
（`2d82e63e65d6cd5722b6c9bbfa4ef6b2173edcba92f467e3d527273cc0530baa`），
即修复后的占位页正文与改动前 unknown-route 页正文逐字节一致（`data-route`
仍按新契约保持 `achievements`）；Before 的 SHA-256 为
`89a3e05fe2edcdc7c4a83b0199910aa80a76802c2e75183c4cb3ab81dccbab4b`。

## 复现方式

两个基线树只用于截图，工作树本身不改：

```bash
npm run deps:worktree
mkdir -p .plan/plan-968-fix-before .plan/plan-968-fix-pre-contract
git archive 8a692167 | tar -x -C .plan/plan-968-fix-before
git archive e876509b | tar -x -C .plan/plan-968-fix-pre-contract
npm run screenshots:container -- evidence/plan-968-fix-0/capture-route-error.mjs --phase before
npm run screenshots:container -- evidence/plan-968-fix-0/capture-route-error.mjs --phase pre-contract
npm run screenshots:container -- evidence/plan-968-fix-0/capture-route-error.mjs --phase after
```

每个 phase 都由固定截图容器内的 Vite dev server 提供对应源码树；脚本在截图前
断言页面契约，源码漂移时失败而不是写出误导性 PNG：

- `before`：`#app[data-route="achievements"]`，标题「没有找到这个页面」，
  正文 `路由 #/achievements 不存在。`
- `pre-contract`：`#app[data-route="unknown"]`，标题「没有找到这个页面」，
  正文 `路由 #achievements 不存在。`
- `after`：`#app[data-route="achievements"]`，标题「没有找到这个页面」，
  正文 `路由 #achievements 不存在。`

`capture-report.json` 记录每次截图的 SHA-256、视口、浏览器版本、容器镜像 digest
与实测页面状态。
