# #1053 t4 幽灵同场视图证据

- **Before**：`a8986d5e655649961e290e0fbe4beae8a82d4cf7`（t4 改动前的 `origin/main`）
- **After**：`32608333`（本分支的 t4 评审修复提交；重采时的工作树即该产品提交）
- 两棵树的 `src/` 直接由上述 commit 构建，同一份 harness、同一条幽灵战绩、同样的
  固定 tick 输入；差异只来自产品代码。本目录的 8 张 PNG 已用最终 After 提交重跑
  `capture-ghost.mjs` 覆盖，断言（After 幽灵 HUD / 结算对比 / replay 无复制动作，
  Before 无幽灵 UI）在覆盖前全部通过。

## 场景

| 场景 | Before（改动前） | After（改动后） |
| --- | --- | --- |
| `race` | 幽灵被忽略，只有本地玩家与一个金棍 | 本地停在第 181 tick，幽灵领先 300 点：画布出现半透明第二金棍，HUD 显示「幽灵领先，你在追」 |
| `settlement` | 普通结算，无幽灵对比 | 本地 543 tick 先胜、幽灵 601 tick 后胜，结算显示「你比他快 0.5 秒」 |

`race` 的幽灵战绩在 601 tick 获胜；结算场景在同一页面 `restart()` 后按固定 tick
重打一局，因此两边的本地输入与幽灵输入完全一致。

## 视口 / 主题

- 1440×1000 与 390×844 两种 CSS 视口，DPR 1，`color-scheme: dark`，中文 locale。
- 同一场景使用同一视口、同一主题；每个 PNG 都是页面（含真实 App 外壳）的
  `fullPage: false` 截图。

## 为什么用 harness

`?ghost=` 的路由接线属于 t5，本分支不包含；因此 `harness.html` 只替代“路由把
GhostRun 交给游戏”这一步：它构造真实 `App` 外壳（不启动路由），再用真实的
`mountZhenSha` 与真实的 `GhostRun` 挂载游戏。Before 树上的 `mountZhenSha` 会忽略
`start.ghost`，所以 Before 截图是改动前的真实行为，不是手绘 mockup。

截图里的游戏是生产构建（`vite build`）产物；`?debug=1` 只用来按固定 tick 驱动，
不改变结算、录制或绘制路径。

## 复现

```bash
mkdir -p .plan/plan-1053-t4-before
git archive a8986d5e | tar -x -C .plan/plan-1053-t4-before
npm run screenshots:container -- evidence/plan-1053-t4/capture-ghost.mjs
```

脚本会断言 After 的幽灵 HUD、结算文案和 replay 模式不出现复制动作，Before
没有幽灵 UI；断言通过后才把 PNG 覆盖到本目录，失败不会替换已提交的截图。

## 文件

- `harness.html` / `vite.evidence.config.mjs`：两棵树共用的证据入口
- `capture-ghost.mjs`：容器截图脚本
- `plan-1053-t4-{before,after}-{race,settlement}-{1440x1000,390x844}.png`：8 张截图
