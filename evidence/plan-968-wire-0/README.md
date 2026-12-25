# #968 t0 Before / After 证据：外壳懒加载成就墙

本目录保存 `#/achievements` 外壳接线的 Before / After 真机截图，供 PR 描述引用。

- **Before（Issue #968 口径的改动前基线）**：`e876509b`，即 #968 t1 路由契约与
  t2 页面模块合并前的 main。此时 `#/achievements` 没有对应 Route，走通用 unknown
  分支（`data-route="unknown"`），正文是 `路由 #achievements 不存在。`。
- **本任务直接改的上一提交**：`4e305db8`（当前 main；t1/t2 已合并，仍是 t1 的
  占位 404）。它把 `#/achievements` 渲染成 t1 的占位 404
  （`data-route="achievements"`），与本目录的 Before 页视觉相近但状态不同；Issue 的
  Before 验收口径是**整面成就墙落地前**的 `e876509b`，所以本目录按该口径采集，
  并在此明确区分两者。
- **After（`origin/main` 可达的产品提交）**：`3e744abce1ae6fc32ae646eec4501aa8454a74e1`
  （`main` 上 PR #1011 的 squash 合并提交）。外壳用与 `#/records` / `#/daily` 相同的
  懒加载分派挂载成就墙，空进度下摘要为 `已解锁 0 / 18`，18 枚徽章全部可见。After 的
  产品树与历史 PR 分支 `agent/plan-968-t0` 上的产品提交
  `5dc93b9b5fb152055ad382127be7b318c9da66e6` 逐字节一致（136 个产品文件，
  `scripts/lib/product-tree-provenance.mjs` 摘要
  `114562bb9531b4ac9fc7b993a08855edceb85de7f7b1aa208c6794b7dcfaaa20`）；历史提交只作
  provenance 说明，不再作为复采 pin。证据记录与产品源码分开提交，不修改产品源码。
- **场景**：`#/achievements`，空本地存储（After 是真实的首次打开状态，未注入进度）。
- **视口**：1440×1000 与 320×640，DPR 1、Chromium、dark、`reducedMotion: reduce`、
  `locale: zh-CN`、UTC、固定时钟 `2026-12-08T12:00:00Z`、`fullPage: false`。
- **等待条件**：两相位一致——`goto` 用 `networkidle`，等页面唯一的 `h1` 可见，
  `document.fonts.ready`，再等 300 ms 让绘制稳定。

| 状态 | 1440×1000 | 320×640 |
| --- | --- | --- |
| Before（`e876509b`） | `before-achievements-1440x1000.png` | `before-achievements-320x640.png` |
| After（`3e744abc`） | `after-achievements-1440x1000.png` | `after-achievements-320x640.png` |

## SHA-256

| 文件 | SHA-256 |
| --- | --- |
| `before-achievements-1440x1000.png` | `6c64478f5fea33b0f33c7110a1e3409cf95df26948a36437d0ebc176309b1778` |
| `before-achievements-320x640.png` | `6d9f826a6299f6cbd654c2c284924106954ec5bbad39d851dfda6166fa2238c1` |
| `after-achievements-1440x1000.png` | `b34e346b931829923f97ee34c914a839daad6f7bb8326cadc469763276ece8f8` |
| `after-achievements-320x640.png` | `504114644d65c7adacb611131e596fb87dc330917edfc4bda4ab10cb0979c784` |

`capture-report.json` 记录每次截图的基线 / 产品 commit、视口、主题、DPR、时钟、
容器镜像 digest、PNG 尺寸与 SHA-256、产品树 provenance、实测页面状态和逐项
断言结果。

## 产品树 provenance

After 树在构建前由 `scripts/lib/product-tree-provenance.mjs` 对决定构建产物的
产品输入（`index.html`、`package*.json`、`tsconfig.json`、`vite.config.ts`、
`public/`、`src/` 与受控 `scripts/` 构建输入）计算 sha256；逐文件清单保存在
[after-product-tree.json](after-product-tree.json)：

- `commit`: `3e744abce1ae6fc32ae646eec4501aa8454a74e1`
- `productTreeSha256`: `114562bb9531b4ac9fc7b993a08855edceb85de7f7b1aa208c6794b7dcfaaa20`
- `fileCount`: 136

After 的复采 pin 是 `origin/main` 可达的 squash 合并提交 `3e744abc`；它与历史 PR
分支提交 `5dc93b9b` 的产品树逐字节相同，后者只保留为 provenance 说明，不再出现在
复现命令中。仅含 `origin/main` 的克隆即可按下面的命令展开两棵固定树。

重新采集时脚本会先读这份清单并逐文件比对；树漂移会列出新增 / 删除 / 修改的
路径并失败，而不是把另一棵树标成 `3e744abc`。复核命令：

```bash
node scripts/lib/product-tree-provenance.mjs .plan/plan-968-wire-after \
  --commit 3e744abce1ae6fc32ae646eec4501aa8454a74e1 \
  --check evidence/plan-968-wire-0/after-product-tree.json
```

## 脚本断言（截图前执行，漂移即失败）

- 公共：无页面异常、`prefers-reduced-motion: reduce` 生效、无横向滚动
  （`scrollWidth === clientWidth`）、页面恰好一个 `h1`、PNG 尺寸等于视口、
  且 `Storage.prototype.setItem` / `removeItem` 探针记录到零个
  `playground:v1:` 写入。
- Before：`#app[data-route="unknown"]`、标题「没有找到这个页面」、
  `document.title` 为「没有找到这个页面 · Playground Arcade」、正文包含
  `路由 #achievements 不存在。`，且没有成就墙节点。
- After：`#app[data-route="achievements"]`、视图类 `view view--achievements`、
  `aria-busy` 已清除、无加载占位、标题「成就墙」、
  `document.title` 为「成就墙 · Playground Arcade」、1 个
  `[data-testid="achievements-page"]`、18 枚徽章、0 枚解锁、摘要
  `已解锁 0 / 18`、返回大厅链接为 `#/`。

已知边界：空或合法进度下页面不写存储；若本地
`playground:v1:achievement.progress` 载荷损坏，共享的
`readAchievementProgress` 会按既有契约删除那一个键自愈。这不是本任务新增的
写入，成就页本身从不写存储、也不预置进度。

## 复现

两个源码树只用于截图，工作树本身不改。固定捕获容器里没有可用的 gitdir，
所以归档步骤在宿主执行：

```bash
mkdir -p .plan/plan-968-wire-before .plan/plan-968-wire-after
git archive e876509bee11f32f018b1905e4f96d491442e4eb | tar -x -C .plan/plan-968-wire-before
git archive 3e744abce1ae6fc32ae646eec4501aa8454a74e1 | tar -x -C .plan/plan-968-wire-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-968-wire-0/capture.mjs \
  --after-commit 3e744abce1ae6fc32ae646eec4501aa8454a74e1
```

两条 `git archive` 与 `--after-commit` 都使用 `origin/main` 可达的提交，仅含
`origin/main` 的干净克隆也能展开两棵固定树并复核 provenance；历史 PR 分支提交
`5dc93b9b` 不在复现命令中。

脚本会先用源码标记核对两个树确实是 Before / After，再用两棵树的 Vite 生产构建
起 `vite preview`（Before 4340、After 4341）并逐一截图；任一断言失败会删除
`.tmp` 文件，不会覆盖已提交的 PNG 或报告。`--after-commit` 必须是 40 位 commit；
也可以把同样的值写进 `.plan/plan-968-wire-after-commit` 作为容器内的便捷入口。
