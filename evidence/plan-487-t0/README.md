# #487 t1 联机入口 Before / After 证据

PR #533 的用户可见改动有两处：大厅新增「联机扫雷」入口，`#/online/minesweeper`
从占位页变为真实联机房间。本目录保存同一场景、同一视口下的 Before 与 After
截图，供 PR 描述直接引用。

- **Before（baseline）**：`origin/main` @ `76f6f5e`（main 的占位页 / 大厅无入口）
- **After（changed revision）**：`agent/plan-487-t0` @ `71df2a2`（UI 与构建产物对应的提交；
  之后 #533 的修复提交只改单测与证据文件，`src/` 与构建产物不变）
- **场景**：`#/` 大厅首屏 与 `#/online/minesweeper` 联机路由
- **视口**：1280×900、DPR 1、Chromium、`fullPage` 截图（与评审核对时一致）
- **文件**：`{before,after}-{hub,online}.png`

| 状态 | 大厅 | 联机路由 |
| --- | --- | --- |
| Before（main 76f6f5e） | `before-hub.png` | `before-online.png` |
| After（71df2a2） | `after-hub.png` | `after-online.png` |

## 复现方式

两个脚本都只从已声明的 `@playwright/test` 导入 Chromium，并分别对生产构建
（`npm run build` + `npm run preview`）运行：

```bash
# main 76f6f5e 的构建，默认 http://127.0.0.1:4398
node evidence/plan-487-t0/capture-before.mjs <before-base-url> [out-dir]

# PR head 71df2a2 的构建，默认 http://127.0.0.1:4399
node evidence/plan-487-t0/capture-after.mjs <after-base-url> [out-dir]
```

`out-dir` 默认是本目录。脚本不只截图，还断言截图对应的行为：

- `capture-before.mjs`：大厅 `enter-online-minesweeper` 数量为 0；联机页标题仍是
  「联机房间入口尚未接入」；`[data-testid="online-room"]` 数量为 0。
- `capture-after.mjs`：大厅入口存在且 `href="#/online/minesweeper"`；真实
  `[data-testid="online-room"]` / `create-form` 挂载；`?room=room_487_demo` 透传到
  `join-room-id`；离开路由后房间 DOM 消失；阻断 `online-room-*.js` 时出现可重试错误页，
  放行后重试成功。

两张 Before 图与两张 After 图由同一浏览器、同一视口和 `fullPage` 参数生成，因此大厅
高度（1280×3779）与联机页高度（1280×900 / 1280×906）可直接对照。

## scope 收口（#535）

本目录（`evidence/plan-487-t0/`）与三份计数文档 [`README.md`](../../README.md)、
[`docs/framework.md`](../../docs/framework.md)、[`docs/snake-design.md`](../../docs/snake-design.md)
是 PR #533 在 #487 t1 声明 scope 之外的交付物，由 #535 接手并纳入 scope 记录；
入口代码本身仍属于 PR #533，本任务不重新实现或合并它。

- 三份计数文档自 #426 起由 `npm run docs:counts:write` 与 `doc-counts-sync` 生成，
  禁止手改数字；本任务只通过该生成流程同步计数。PR #531 的同类三个计数文档同理
  由 #426 生成流程处理，不重复实现其代码。[`docs/score-baseline.json`](../../docs/score-baseline.json)
  由同一流程只更新 `unitTests`，`entryGzipBytes` / `totalJsGzipBytes` 保持不变。
- PR #533 的原始 raw 证据链接（commit `08e9f9e`）仍指向原始证据，main 上保留逐字节
  镜像；四张 PNG 与两个捕获脚本的 sha256 由
  [`tests/unit/evidence-plan-487-t0.test.ts`](../../tests/unit/evidence-plan-487-t0.test.ts)
  钉在 #533 head 的写死值上：
  [`before-hub.png`](https://raw.githubusercontent.com/yeahdongcn-mk2/playground/08e9f9ea50e845ba5bc5e1ae96cb5103113a5cd9/evidence/plan-487-t0/before-hub.png)、
  [`after-hub.png`](https://raw.githubusercontent.com/yeahdongcn-mk2/playground/08e9f9ea50e845ba5bc5e1ae96cb5103113a5cd9/evidence/plan-487-t0/after-hub.png)、
  [`before-online.png`](https://raw.githubusercontent.com/yeahdongcn-mk2/playground/08e9f9ea50e845ba5bc5e1ae96cb5103113a5cd9/evidence/plan-487-t0/before-online.png)、
  [`after-online.png`](https://raw.githubusercontent.com/yeahdongcn-mk2/playground/08e9f9ea50e845ba5bc5e1ae96cb5103113a5cd9/evidence/plan-487-t0/after-online.png)。
  测试同时逐字节核对 main 镜像与这些原始链接对应的 #533 head 产物一致。
- 入口代码的后续落地见 #537 / #579 及其 PR；本目录只是 #533 的历史证据，
  不声称 main 当前已提供该入口。
- 复现命令与视口参数见上文，捕获脚本保存在
  [`capture-before.mjs`](./capture-before.mjs) 与
  [`capture-after.mjs`](./capture-after.mjs)。
