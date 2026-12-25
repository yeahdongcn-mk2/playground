# #1876 t2 俄罗斯方块手柄 Before / After 证据

本目录记录 `src/games/tetris/` 接入手柄输入与连接提示前后的真实浏览器对比。
两棵产品树都由宿主 `git archive` 从 `origin/main` 可达提交固定取出，在固定
Playwright 容器内由 Chromium 采集；截图是真实页面，不是 mockup。

- **Before**：`main` 固定提交 `3d82e8f6f0cf3b87a7cc9902443e321a53b9b503`（`3d82e8f6`；`tetris-view.ts` 尚未消费 `GameServices.gamepad`，无 `gamepad-hint`）。
- **After**：`main` 固定提交 `789053b3e11ef51fe2b3719616ce6b2990d1c08a`（`789053b3`；PR #1899 的 squash 合并提交；注入同一个已连接标准手柄后显示唯一连接提示）。After 的产品树与历史 PR 分支提交 `470107ccd585d3e61f4fc782d64a68e8b9786d9a`（`470107cc`）逐字节一致——两者仅 `src/games/tetris/tetris-view.test.ts` 测试源不同，测试源不计入产品树；历史提交只作 provenance 说明，不再作为复现 pin。
- **场景**：`#/games/tetris?debug=1&piece=T&seed=2` 的 READY 页面；`seed=2` 固定 debug 7-bag，使「下一块」预览保持为 `I`，四张截图逐字节可复现。操作面板 / 状态区不变。
- **注入**：页面脚本执行前用 `navigator.getGamepads` 提供 `index: 0`、`connected: true`、`mapping: 'standard'`、未按任何键的标准手柄。Before 与 After 采用完全相同的注入方式。
- **环境**：固定截图容器 `playground-capture:v1.64.1-noble`（Chromium，镜像摘要 `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`），DPR 1，暗色主题，`prefers-reduced-motion: reduce`，`zh-CN`，`UTC`。
- **视口**：`1440x1000` 与 `320x640`，成对捕获同一场景。

## 固定产品树与 provenance

两棵归档树都由 `origin/main` 可达提交展开；`capture.mjs` 在启动任何服务器前
用 `scripts/lib/product-tree-provenance.mjs` 校验完整产品树 digest，并钉住
`tetris-view.ts` 与共享手柄文件的 sha256，漂移即拒绝采集：

| 阶段 | 产品 commit | 产品树 sha256（178 文件） | `src/games/tetris/tetris-view.ts` sha256 | 归档根目录 |
| --- | --- | --- | --- | --- |
| Before | `3d82e8f6f0cf3b87a7cc9902443e321a53b9b503` | `098cd677f0d3fefa4d5470671bfe3ab6200842c44e60d287455490244492f063` | `1635a85ed64bb0e5acc94674a2ef1724e5c6c66fdbee140fb7d2a9134a9e502d` | `.plan/plan-1876-tetris-before` |
| After | `789053b3e11ef51fe2b3719616ce6b2990d1c08a` | `d10da78e1cf2e442bdf9b80c84ef79e0f0acb1875cacf874f38678d4600cdef2` | `2968a0ce5429d9a1f1dd1e3b79d16927caec5b734c86b8c88d675e9ea25f6772` | `.plan/plan-1876-tetris-after` |

共享文件在两棵树上保持一致：

- `src/share/gamepad-controls.ts`：`feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119`
- `src/core/gamepad.ts`：`30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c`

`capture.mjs` 支持可选的 `--after-commit <sha>`（或 `--after-commit=<sha>`）：
缺省使用固定的 After 提交 `789053b3`；显式传入时必须等于 `789053b3`，否则在
任何构建 / 采集开始前直接失败，拒绝把另一棵树的产物记到固定 After 上。After
不再构建当前工作树。

## 对比结果

| 视口 | Before（main `3d82e8f6`） | After（main `789053b3`） |
| --- | --- | --- |
| `1440x1000` | ![Before 1440x1000](before-ready-1440x1000.png) | ![After 1440x1000](after-ready-1440x1000.png) |
| `320x640` | ![Before 320x640](before-ready-320x640.png) | ![After 320x640](after-ready-320x640.png) |

两阶段均断言：

- 注入的手柄对页面可见（`navigator.getGamepads()[0].connected === true`）；
- 页面处于 READY（`data-status="ready"`，状态文案 `待开始`），原有 `.tetris-hint` 文案完全不变；
- 无横向溢出（`scrollWidth <= clientWidth`）；
- Before：`[data-testid="gamepad-hint"]` 数量为 `0`；
- After：`[data-testid="gamepad-hint"]` 数量为 `1`，文案等于 `gamepadHintFor('tetris')`：`方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始`，位于 `.tetris-panel` 内并紧随原有 `.tetris-hint`，文案完整落在视口宽度内。

完整 DOM 观察值、PNG 尺寸、字节数与 sha256 见 [`capture-report.json`](capture-report.json)。四张截图：

| 文件 | 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- |
| `before-ready-1440x1000.png` | `1440x1000` | 326578 | `f3f9a9671c93979cde027dd55d437c8f5c38783e63898d7cd0d5cc03d167a35a` |
| `after-ready-1440x1000.png` | `1440x1000` | 326329 | `d4c91cca89af610ae897e5d1c8e041f61778877b9b56ed44ac1edc98ea0b5708` |
| `before-ready-320x640.png` | `320x640` | 133455 | `fdd4197079390b59d8211c6dbf22d3ba9191903aa5af1c8f01010bdfe12f5684` |
| `after-ready-320x640.png` | `320x640` | 133144 | `4a6625ee487778391f5e6e8e1f4f04156eb53259d518083f5361aec15bf3f2e3` |

已用固定容器对上述两棵归档树重新采集（固定 `seed=2`）：Before 1440、两张
320x640 的字节与既有提交一致；`after-ready-1440x1000.png` 的「下一块」预览由
未固定 seed 的随机值改为固定的 `I`，尺寸不变，字节与 sha256 已如实更新。报告
provenance 同步记录固定 After `789053b3`。截图只包含本地街机厅与俄罗斯方块页面，
不含飞书内容或任何凭据。

## 复采命令

两棵固定树都需要先在宿主展开（容器内的 linked worktree `.git` 指针不指向可用
对象库），只含 `origin/main` 的干净克隆即可复现：

```bash
rm -rf .plan/plan-1876-tetris-before .plan/plan-1876-tetris-after
mkdir -p .plan/plan-1876-tetris-before .plan/plan-1876-tetris-after
git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1876-tetris-before
git archive 789053b3e11ef51fe2b3719616ce6b2990d1c08a | tar -x -C .plan/plan-1876-tetris-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1876/tetris/capture.mjs --after-commit 789053b3e11ef51fe2b3719616ce6b2990d1c08a
```

脚本会先校验两棵归档树的产品树 digest，再依次启动 Before（默认端口 `4862`）与
After（默认端口 `4863`）的 Vite 开发服务器，用固定容器中的 Chromium 重新执行
全部断言并覆盖本目录的四张 PNG 与 `capture-report.json`。支持用
`PREVIEW_PORT=<端口>` 指定起始端口；显式传入的 `--after-commit` 必须等于固定的
`789053b3e11ef51fe2b3719616ce6b2990d1c08a`。历史提交 `470107cc` 不出现在
复现命令中。

## 不可变源码与截图链接

以下源码与未改字节的截图固定到 `origin/main` 可达的 commit SHA；`after-ready-1440x1000.png` 因本次修订按固定 `seed=2` 重新采集，链接指向 `main`（合并后即新字节，`789053b3` 中仍是未固定 seed 时的旧「下一块」字节）。分支清理后这些链接仍有效：

- Before 源码 [`src/games/tetris/tetris-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/3d82e8f6f0cf3b87a7cc9902443e321a53b9b503/src/games/tetris/tetris-view.ts)
- After 源码 [`src/games/tetris/tetris-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/789053b3e11ef51fe2b3719616ce6b2990d1c08a/src/games/tetris/tetris-view.ts)、共享契约 [`src/share/gamepad-controls.ts`](https://github.com/yeahdongcn-mk2/playground/blob/789053b3e11ef51fe2b3719616ce6b2990d1c08a/src/share/gamepad-controls.ts)、运行时 [`src/core/gamepad.ts`](https://github.com/yeahdongcn-mk2/playground/blob/789053b3e11ef51fe2b3719616ce6b2990d1c08a/src/core/gamepad.ts)
- Before 截图 [`1440x1000`](https://github.com/yeahdongcn-mk2/playground/blob/789053b3e11ef51fe2b3719616ce6b2990d1c08a/evidence/plan-1876/tetris/before-ready-1440x1000.png) / [`320x640`](https://github.com/yeahdongcn-mk2/playground/blob/789053b3e11ef51fe2b3719616ce6b2990d1c08a/evidence/plan-1876/tetris/before-ready-320x640.png)
- After 截图 [`1440x1000`](https://github.com/yeahdongcn-mk2/playground/blob/main/evidence/plan-1876/tetris/after-ready-1440x1000.png) / [`320x640`](https://github.com/yeahdongcn-mk2/playground/blob/789053b3e11ef51fe2b3719616ce6b2990d1c08a/evidence/plan-1876/tetris/after-ready-320x640.png)
- 复采脚本与报告见 [`capture.mjs`](capture.mjs)、[`capture-report.json`](capture-report.json)，守卫单测见 [`tests/unit/evidence-plan-1876-tetris.test.ts`](../../../tests/unit/evidence-plan-1876-tetris.test.ts)。
