# PR #531 联机入口 Before / After 证据

PR #531（#486 t1）的用户可见改动有两处：大厅新增「联机扫雷」入口，
`#/online/minesweeper` 从「联机房间入口尚未接入」占位页变为真实联机房间。
本目录保存同一场景、同一视口下的 Before 与 After 截图，供 PR 描述直接引用。

- **Before（baseline）**：`origin/main` @ `c16c5c39`（大厅无入口、联机路由仍为占位页）
- **After（changed revision）**：`agent/plan-486-t0` @ `03b7e4c6`（截图对应的 UI 代码，也是最后一次 `src/` 改动；
  其后的提交只做测试、文档与生成数字更新，用户可见行为不变）
- **场景**：`#/` 大厅首屏与 `#/online/minesweeper` 联机路由
- **视口**：1280×900、DPR 1、Chromium、`fullPage` 截图
- **文件**：`{before,after}-{hub,online}.png`

| 状态 | 大厅 | 联机路由 |
| --- | --- | --- |
| Before（main c16c5c39） | `before-hub.png` | `before-online.png` |
| After（03b7e4c6） | `after-hub.png` | `after-online.png` |

## 复现

两个脚本都只从已声明的 `@playwright/test` 导入 Chromium，并分别对生产构建
（`npm run build` + `npm run preview`）运行：

```bash
# main c16c5c39 的构建，默认 http://127.0.0.1:4398
npm run build
npm run preview -- --port 4398 --strictPort
node evidence/plan-531/capture-before.mjs http://127.0.0.1:4398

# PR head 的构建，默认 http://127.0.0.1:4399
npm run build
npm run preview -- --port 4399 --strictPort
node evidence/plan-531/capture-after.mjs http://127.0.0.1:4399
```

截图在固定 Playwright 镜像（`linux/amd64`、Chromium）内以调用者 uid/gid 生成；
两个脚本在截图之外还断言对应行为：

- `capture-before.mjs`：大厅 `enter-online-minesweeper` 数量为 0；联机页标题仍是
  「联机房间入口尚未接入」；`[data-testid="online-room"]` 数量为 0。
- `capture-after.mjs`：大厅入口存在且 `href="#/online/minesweeper"`；真实
  `[data-testid="online-room"]` / `create-form` 挂载；`?room=room_487_demo` 透传到
  `join-room-id`；离开路由后房间 DOM 消失；阻断 `online-room-*.js` 时出现可重试错误页，
  放行后重试成功。

两张 Before 图与两张 After 图由同一浏览器、同一视口和 `fullPage` 参数生成，因此大厅
高度（1280×3779）与联机页高度（1280×900 / 1280×906）可直接对照。
