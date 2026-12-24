# #1876 t2 俄罗斯方块手柄 Before / After 证据

本目录记录 `src/games/tetris/` 接入手柄输入与连接提示前后的真实浏览器对比。

- **Before**：`main` 固定提交 `3d82e8f6f0cf3b87a7cc9902443e321a53b9b503`（`tetris-view.ts` 尚未消费 `GameServices.gamepad`，无 `gamepad-hint`）。
- **After**：本任务分支 `agent/plan-1876-implement-0-3a7c40d7a073` 的实现变更（注入同一个已连接标准手柄后显示唯一连接提示）。
- **场景**：`#/games/tetris?debug=1&piece=T` 的 READY 页面，操作面板 / 状态区不变。
- **注入**：页面脚本执行前用 `navigator.getGamepads` 提供 `index: 0`、`connected: true`、`mapping: 'standard'`、未按任何键的标准手柄。Before 与 After 采用完全相同的注入方式。
- **环境**：固定截图容器 `playground-capture:v1.64.1-noble`（Chromium，镜像摘要 `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`），DPR 1，暗色主题，`prefers-reduced-motion: reduce`，`zh-CN`，`UTC`。
- **视口**：`1440x1000` 与 `320x640`，成对捕获同一场景。

## 对比结果

| 视口 | Before（main `3d82e8f6`） | After（本分支） |
| --- | --- | --- |
| `1440x1000` | ![Before 1440x1000](before-ready-1440x1000.png) | ![After 1440x1000](after-ready-1440x1000.png) |
| `320x640` | ![Before 320x640](before-ready-320x640.png) | ![After 320x640](after-ready-320x640.png) |

两阶段均断言：

- 注入的手柄对页面可见（`navigator.getGamepads()[0].connected === true`）；
- 页面处于 READY（`data-status="ready"`，状态文案 `待开始`），原有 `.tetris-hint` 文案完全不变；
- 无横向溢出（`scrollWidth <= clientWidth`）；
- Before：`[data-testid="gamepad-hint"]` 数量为 `0`；
- After：`[data-testid="gamepad-hint"]` 数量为 `1`，文案等于 `gamepadHintFor('tetris')`：`方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始`，位于 `.tetris-panel` 内并紧随原有 `.tetris-hint`，文案完整落在视口宽度内。

完整 DOM 观察值、PNG 尺寸、字节数与 sha256 见 [`capture-report.json`](capture-report.json)。四张截图 sha256：

| 文件 | 尺寸 | sha256 |
| --- | --- | --- |
| `before-ready-1440x1000.png` | `1440x1000` | `f3f9a9671c93979cde027dd55d437c8f5c38783e63898d7cd0d5cc03d167a35a` |
| `after-ready-1440x1000.png` | `1440x1000` | `18e32a1fb74b8eca9206ecdc92c81a2d4b0bd1c48bff841b70f11368d6c93833` |
| `before-ready-320x640.png` | `320x640` | `fdd4197079390b59d8211c6dbf22d3ba9191903aa5af1c8f01010bdfe12f5684` |
| `after-ready-320x640.png` | `320x640` | `4a6625ee487778391f5e6e8e1f4f04156eb53259d518083f5361aec15bf3f2e3` |

截图只包含本地街机厅与俄罗斯方块页面，不含飞书内容或任何凭据。

## 复采命令

Before 基线树需要先在宿主展开（容器内的 linked worktree `.git` 指针不指向可用对象库）：

```bash
mkdir -p .plan/plan-1876-tetris-before
git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1876-tetris-before
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1876/tetris/capture.mjs
```

脚本会依次启动 Before（默认端口 `4862`）与 After（默认端口 `4863`）的 Vite 开发服务器，用固定容器中的 Chromium 重新执行全部断言并覆盖本目录的四张 PNG 与 `capture-report.json`。支持用 `PREVIEW_PORT=<端口>` 指定起始端口。

## PR 描述可用的固定链接

实现提交（含本目录证据）为 `470107ccd585d3e61f4fc782d64a68e8b9786d9a`，该提交不可变，以下链接在分支清理后仍有效：

- Before [`1440x1000`](https://github.com/yeahdongcn-mk2/playground/blob/470107ccd585d3e61f4fc782d64a68e8b9786d9a/evidence/plan-1876/tetris/before-ready-1440x1000.png) / [`320x640`](https://github.com/yeahdongcn-mk2/playground/blob/470107ccd585d3e61f4fc782d64a68e8b9786d9a/evidence/plan-1876/tetris/before-ready-320x640.png)
- After [`1440x1000`](https://github.com/yeahdongcn-mk2/playground/blob/470107ccd585d3e61f4fc782d64a68e8b9786d9a/evidence/plan-1876/tetris/after-ready-1440x1000.png) / [`320x640`](https://github.com/yeahdongcn-mk2/playground/blob/470107ccd585d3e61f4fc782d64a68e8b9786d9a/evidence/plan-1876/tetris/after-ready-320x640.png)
- 基线树为 `main` 的 `3d82e8f6f0cf3b87a7cc9902443e321a53b9b503`；复采脚本与报告见 [`capture.mjs`](capture.mjs)、[`capture-report.json`](capture-report.json)。
