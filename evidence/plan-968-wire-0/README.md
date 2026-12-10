# #968 t0 Before / After 证据：外壳懒加载成就墙

本目录保存 `#/achievements` 外壳接线的 Before / After 真机截图，供 PR 描述引用。

- **Before（改动前基线）**：`e876509b`（#968 t1 路由契约与 t2 页面模块合并前的 main）。
  `#/achievements` 没有对应 Route，走通用 unknown 分支，正文是
  `路由 #achievements 不存在。`。
- **After（本任务产品 head）**：`11647b1512c903a6d85091aabc0b2a78a0a013ce`
  （分支 `agent/plan-968-t0` 的实现提交）。外壳用与 `#/records` / `#/daily`
  相同的懒加载分派挂载成就墙，空进度下摘要为 `已解锁 0 / 18`，18 枚徽章全部
  可见。证据目录本身的提交只新增 `evidence/plan-968-wire-0/`，不再改产品源码。
- **场景**：`#/achievements`，空本地存储（After 是真实的首次打开状态，未注入进度）。
- **视口**：1440×1000 与 320×640，DPR 1、Chromium、dark、`reducedMotion: reduce`、
  `locale: zh-CN`、UTC、固定时钟 `2026-12-08T12:00:00Z`、`fullPage: false`。
- **等待条件**：两相位一致——`goto` 用 `networkidle`，等页面唯一的 `h1` 可见，
  `document.fonts.ready`，再等 300 ms 让绘制稳定。

| 状态 | 1440×1000 | 320×640 |
| --- | --- | --- |
| Before（`e876509b`） | `before-achievements-1440x1000.png` | `before-achievements-320x640.png` |
| After（`11647b15`） | `after-achievements-1440x1000.png` | `after-achievements-320x640.png` |

## SHA-256

| 文件 | SHA-256 |
| --- | --- |
| `before-achievements-1440x1000.png` | `6c64478f5fea33b0f33c7110a1e3409cf95df26948a36437d0ebc176309b1778` |
| `before-achievements-320x640.png` | `6d9f826a6299f6cbd654c2c284924106954ec5bbad39d851dfda6166fa2238c1` |
| `after-achievements-1440x1000.png` | `b34e346b931829923f97ee34c914a839daad6f7bb8326cadc469763276ece8f8` |
| `after-achievements-320x640.png` | `504114644d65c7adacb611131e596fb87dc330917edfc4bda4ab10cb0979c784` |

`capture-report.json` 记录每次截图的基线 / 产品 commit、视口、主题、DPR、时钟、
容器镜像 digest、PNG 尺寸与 SHA-256、实测页面状态和逐项断言结果。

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

## 复现

两个源码树只用于截图，工作树本身不改。固定捕获容器里没有可用的 gitdir，
所以归档步骤在宿主执行：

```bash
mkdir -p .plan/plan-968-wire-before .plan/plan-968-wire-after
git archive e876509bee11f32f018b1905e4f96d491442e4eb | tar -x -C .plan/plan-968-wire-before
git archive 11647b1512c903a6d85091aabc0b2a78a0a013ce | tar -x -C .plan/plan-968-wire-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-968-wire-0/capture.mjs \
  --after-commit 11647b1512c903a6d85091aabc0b2a78a0a013ce
```

脚本会先用源码标记核对两个树确实是 Before / After，再用两棵树的 Vite 生产构建
起 `vite preview`（Before 4340、After 4341）并逐一截图；任一断言失败会删除
`.tmp` 文件，不会覆盖已提交的 PNG 或报告。`--after-commit` 必须是 40 位 commit；
也可以把同样的值写进 `.plan/plan-968-wire-after-commit` 作为容器内的便捷入口。
