# 应用外壳动画生效值 Before / After 证据（Issue #2051 / PR #2050）

本目录是 Issue #2051 第 0 条子任务（t1）为 PR #2050 补齐的真实、可复核
Before / After 证据。PR #2050 的产品改动在 `src/app/app.ts`：把
`settings.motion` 与 `matchMedia('(prefers-reduced-motion: reduce)')` 计算出的
生效动画值写到 `<html data-motion>`（减弱为 `reduce`、非减弱为 `system`），
并在每次进入游戏挂载时重新计算 `GameServices.reduceMotion`。本子任务不改
`src/`、不改门禁策略（UI 分类问题由后续单 #2052 跟踪）、不删测试、不改功能，
只新增 `evidence/plan-2051/` 与只读守卫
`tests/unit/evidence-plan-2051.test.ts`，并更新 PR #2050 正文的 Before / After
证据链接。

- **Before 基线**：PR #2050 base commit
  `0e006f4002e3e7e6ec5835c93c51b0a6a646a45f`（`0e006f40`）。此时
  `document.documentElement` 没有 `data-motion` 属性；`GameServices.reduceMotion`
  只取 App 构造时的 `matchMedia` 结果，忽略 `settings.motion`。
- **After 产品提交**：PR #2050 并入 `main` 的可达 squash 提交
  `aee4b9e655d8bb531f1052573a5d05ef568d98dc`（`aee4b9e6`），其产品树与历史 PR
  分支头 `f346b3dfaa48941e2d448fc3ee8616fa365a2dfe`（`f346b3df`，仅作 provenance
  说明，不再用于复现命令）逐字节一致。此时
  `document.documentElement.dataset.motion` 为 `system` 或 `reduce`；
  `GameServices.reduceMotion` 按
  `resolveReduceMotion({ motion: settings.motion, systemPrefersReducedMotion: matchMedia(...).matches })`
  在每次挂载时计算。
- **采集脚本**：[`capture.mjs`](./capture.mjs)
- **采集报告**：[`capture-report.json`](./capture-report.json)（逐项断言、实测值、截图字节与 sha256）
- **只读结构守卫**：[`tests/unit/evidence-plan-2051.test.ts`](../../tests/unit/evidence-plan-2051.test.ts)

## 固定产品树与源码锁定

两棵产品树都在构建前由 `capture.mjs` 调用
`scripts/lib/product-tree-provenance.mjs` 的 `computeProductTreeDigest` 校验整体
产品树 digest 与文件数，并额外锁定 `src/app/app.ts` 的 sha256；`zhen-sha-view.ts`
在两棵树中逐字节一致，作为挂载时 `GameServices.reduceMotion` 的可观测镜像来源。
任一漂移都会在构建前失败。

| 阶段 | 提交 | 简短 | 产品树 digest | 文件数 | `src/app/app.ts` sha256 | `src/games/zhen-sha/zhen-sha-view.ts` sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| Before | `0e006f4002e3e7e6ec5835c93c51b0a6a646a45f` | `0e006f40` | `c2c0b93dd6a17b3533fe95856b95cbf54b8e29d645917ec2cbe3be957a3908a2` | 180 | `ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de` | `48d1a4b2d9531d5fa5ac235d3f3401b3e52bbaa9ac84fce9cf2f9c98353273ed` |
| After | `aee4b9e655d8bb531f1052573a5d05ef568d98dc` | `aee4b9e6` | `9dc19d442a80f618f61ce5ffedde89566ae9d46c62592254e325fc31e0d992f1` | 180 | `64e9a571af108e2a98ddb81d4a0e8415d33d81bedf740b51fe6e33b6e1306bf2` | `48d1a4b2d9531d5fa5ac235d3f3401b3e52bbaa9ac84fce9cf2f9c98353273ed` |

证据来自按上述固定 commit 展开并在固定 Playwright 容器内真实构建的产品树，
不是当前工作树的近似值。After commit 是 PR #2050 并入 `main` 的 squash 提交，
其产品树与历史 PR 分支头 `f346b3df` 逐字节一致；历史分支头只作 provenance
说明，不再作为复现 pin。Before 基线与 After 合并提交都在 `origin/main` 历史内，
守卫同时校验两个复现 pin 均可从 `origin/main` 到达。

## 采集环境与实测矩阵

- **采集环境**：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内真实 Chromium headless `156.0.8078.80`；`source=container`、
  `target=desktop`、`engine=chromium`、DPR 1、`theme=dark`、`zh-CN`、UTC、
  视口 1440×1000（`fullPage: false`）。
- **矩阵驱动**：每个组合创建全新浏览器上下文，在页面脚本运行前把
  `localStorage['playground:v1:settings.motion']` 设为 `system` 或 `reduce`，
  并用 Playwright 的 `reducedMotion` 把系统 `matchMedia` 设为
  `no-preference`（false）或 `reduce`（true）；随后打开真实应用路由
  `#/games/zhen-sha?debug=1`，等待游戏与调试 seam 挂载完成，读取
  `document.documentElement.dataset.motion` 与挂载时的
  `GameServices.reduceMotion`。
- **挂载时 `GameServices.reduceMotion` 的观测方式**：`zhen-sha-view.ts` 在挂载时把
  `services.reduceMotion` 直接镜像到 `[data-testid="tutorial-hint"]` 的
  `data-motion` 属性：`static` 表示 `services.reduceMotion === true`，`animated`
  表示 `false`。这是真实应用自身的 DOM 输出，不是 mock、路由拦截或
  `setContent` 伪造；两棵固定树中的 `zhen-sha-view.ts` sha256 相同。

实测值（`document.documentElement.dataset.motion` 的「无（缺失）」表示属性不存在；
`mount reduceMotion` 为挂载时 `GameServices.reduceMotion` 的实际生效值）：

| `settings.motion` | `matchMedia` reduces | Before root `data-motion` | Before mount `reduceMotion` | After root `data-motion` | After mount `reduceMotion` |
| --- | --- | --- | --- | --- | --- |
| `system` | `false` | 无（缺失） | `false` | `system` | `false` |
| `system` | `true` | 无（缺失） | `true` | `reduce` | `true` |
| `reduce` | `false` | 无（缺失） | `false` | `reduce` | `true` |
| `reduce` | `true` | 无（缺失） | `true` | `reduce` | `true` |

`capture-report.json` 记录了 8 行矩阵（2 个阶段 × 4 个组合）的实测值、期望值、
`settings.motion` 存储值、`matchMedia` 实际命中值与逐项断言；全部断言通过。
Before 阶段 `reduce` 设置不生效（挂载值只跟系统 `matchMedia` 走），After 阶段
`settings.motion=reduce` 会立即生效，`data-motion` 与挂载值使用同一口径。

## Before / After 实际应用截图与「无可见视觉差异」说明

两份同场景截图均在相同视口 1440×1000、深色主题、`zh-CN`、UTC、同一存储种子与
同一系统动画状态下从真实应用拍摄（`settings.motion=system` 且系统
`prefers-reduced-motion: reduce`，此时两阶段生效值均为减弱）：

| 场景 | 路由 | Before | After | 字节数 / sha256 |
| --- | --- | --- | --- | --- |
| 大厅 | `#/` | [`before-hub-1440x1000.png`](./before-hub-1440x1000.png) | [`after-hub-1440x1000.png`](./after-hub-1440x1000.png) | 387580 字节 / `1e713b616442e949a1ecbc760b29b1ec371781ce1600ffc3f4abff1e3b462175`（两阶段逐字节一致） |
| 镇煞 | `#/games/zhen-sha?debug=1` | [`before-game-1440x1000.png`](./before-game-1440x1000.png) | [`after-game-1440x1000.png`](./after-game-1440x1000.png) | 548522 字节 / `ada74dcb2e0b82bf0c3dd2652eac2dbcd1ae41990736a38f8b5c7649d7d3ac47`（两阶段逐字节一致） |

**本次改动没有可见的视觉差异。** 写入 `<html data-motion>` 是非视觉属性，仓库
CSS 中没有针对 `document.documentElement` 的 `data-motion` 样式规则；两对同场景
Before / After 实际应用截图的 PNG 字节与 sha256 完全相同（逐字节一致），报告
`comparison.bytesIdentical === true`、`comparison.visibleVisualDifference === false`，
脚本把这两项作为报告断言校验。变化只体现在 DOM 根属性与游戏挂载时
`GameServices.reduceMotion` 的生效值（以及 `settings.motion=reduce` 时的动画
行为），不是视觉设计改动。本目录未使用 mockup，也没有伪造差异或改动既有截图。

## 复采命令

在仓库根目录（生成工作树先复用共享依赖缓存，不重复 `npm ci`）：

```sh
npm run deps:worktree
mkdir -p .plan/plan-2051-before .plan/plan-2051-after
git archive 0e006f4002e3e7e6ec5835c93c51b0a6a646a45f | tar -x -C .plan/plan-2051-before
git archive aee4b9e655d8bb531f1052573a5d05ef568d98dc | tar -x -C .plan/plan-2051-after
npm run screenshots:container -- evidence/plan-2051/capture.mjs
```

`.plan/` 是流程产物目录，已在 `.gitignore` 中，不提交。`capture.mjs` 只从这两个
固定归档树真实构建（`vite build` + `generate-pwa.mjs`）并用 `vite preview` 服务，
然后写出本目录的 4 张 PNG 与 `capture-report.json`。脚本先校验产品树 digest 与
源码哈希再构建；重复采集要求 Before / After 矩阵断言与同场景截图字节一致断言
全部通过。

## 守卫与边界

- `tests/unit/evidence-plan-2051.test.ts` 只读校验：本目录恰好包含 README、
  `capture.mjs`、`capture-report.json` 与 4 张 PNG；逐张校验 PNG 签名 / IHDR
  尺寸 / 字节数 / sha256 与报告、README 一致；校验报告的固定 commit、产品树
  provenance、采集环境、2×2 矩阵实测值、Before/After 断言与截图逐字节一致断言；
  校验 README 的相对链接、固定 commit 来源、矩阵与「无可见视觉差异」说明、
  复采命令与 `capture.mjs --print-capture-targets` 声明；校验 README 的全部
  `git archive` 复现 pin（Before 与 After）均可从 `origin/main` 到达，且 After
  固定到 PR #2050 并入 `main` 的 squash 提交 `aee4b9e6`，历史 PR 分支头
  `f346b3df` 只作 provenance 说明且不出现在 `git archive` 命令中。
- 守卫不启动浏览器或容器、不构建、不写仓库文件；只在不改变仓库的前提下按需展开
  临时归档以核对固定 commit 的产品树。
- 本子任务不改 `src/`、不改 `README.md` / `docs/` / `docs/score-baseline.json`
  的单测计数（计数由 CI 生成，不提交），不关闭源 Issue，不合并 PR。
