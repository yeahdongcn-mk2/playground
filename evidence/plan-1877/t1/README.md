# 扫雷手柄连接提示 Before / After 视觉证据（Issue #1877 / t1）

本目录记录扫雷（minesweeper）连接标准手柄时新增的 `gamepad-hint` 连接提示的真实浏览器
Before / After 对比，服务 Issue #1877 第 0 条子任务（t1）的视觉证据门禁。完整的手柄三端
e2e 与六款游戏 Before / After 证据由 #1878 承接；本目录只覆盖本任务的扫雷连接提示。

## 修订

| 阶段 | 产品 commit | 说明 |
| --- | --- | --- |
| Before | `be7968ed38d26f5715206852d44a01e0a231d50a`（`be7968ed`，本任务变基所基于的最新 `main` 基线） | 扫雷尚未订阅共享手柄服务；即使连接标准手柄，也只显示原有的指针与键盘操作说明，没有 `gamepad-hint` |
| After | `4de690f6cd49b7cbaa542968aefea1399dab3417`（`4de690f6`，`origin/main` 上重新落地扫雷手柄改动的 squash 合并提交） | 连接手柄时在 `.minesweeper-panel` 的第一张操作卡片追加唯一的 `data-testid="gamepad-hint"`，文案取 `gamepadHintFor('minesweeper')` |

After 是 `origin/main` 上重新落地扫雷手柄改动的 squash 合并提交 `4de690f6`：它把旧
PR #1891 的扫雷手柄实现（`src/games/minesweeper/view.ts`，含挂载中止时释放订阅的修复）
与 `src/games/minesweeper/view.test.ts` 的 fake 手柄测试重放到 `main`，产品树与历史
PR 分支提交 `77ca00c19eac4729aa2582b15c8d72ec42c360c9`（`77ca00c1`）逐字节相同。
`77ca00c1` 不是 `origin/main` 祖先，只保留为历史产品提交说明，不再作为可复采 pin。
两侧的扫雷产品源码与样式逐字节不同处只在 `view.ts`，采集前由脚本按 SHA-256 锁定。

采集脚本在构建前按 SHA-256 锁定两棵树中的产品输入：

| 路径 | Before sha256 | After sha256 |
| --- | --- | --- |
| `src/games/minesweeper/view.ts` | `998e2f7bc41f7eed290ef2bc8f6f6864eba74a97d82447696f6931ce07780add` | `e5df9d867ee55495a55bb7bef3969e0d59519d3142c24add63381eb86699fb0f` |
| `src/games/minesweeper/minesweeper.css` | `f7c800b343d0b51ad10920308d88a969f0d679dccd9da71bb7e56b3b4a0ef756` | `f7c800b343d0b51ad10920308d88a969f0d679dccd9da71bb7e56b3b4a0ef756` |
| `src/styles/app.css` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` |
| `src/share/keyboard-controls.ts` | `b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a` | `b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a` |
| `src/share/gamepad-controls.ts` | `feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119` | `feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119` |
| `src/core/gamepad.ts` | `30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c` | `30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c` |

## 同一场景与环境

两阶段执行完全相同的固定容器、场景步骤、主题、语言与时区：

- **场景**：`#/games/minesweeper?debug=1`，默认 9×9 READY 状态（状态「待开始」、81 个未翻开的格子）。
  两阶段都在页面加载前通过 `page.addInitScript` 注入同一个假标准手柄（`index: 0`、
  `connected: true`、`mapping: 'standard'`、17 个未按下的按钮、4 个零轴），覆盖
  `navigator.getGamepads` 返回 `[pad, null, null, null]`；不写入任何 `playground:*`
  存档，因此不会出现「继续上一局？」提示。
- **主题 / 动效 / 语言**：`colorScheme: 'dark'`、`reducedMotion: 'reduce'`、
  `locale: 'zh-CN'`、`timezoneId: 'UTC'`。
- **引擎**：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  内真实 Chromium headless `156.0.8078.80`；视口截图（`fullPage: true`）。
- **视口**：桌面 Chromium `1440×1000`（DPR 1）；触屏手机上下文
  `320×640`（DPR 2.625）。
- **断言**：两阶段都断言无 console / pageerror、无横向溢出、状态为「待开始」、
  棋盘可见且为 81 格、第一张操作卡片标题为「操作」且保留 4 行指针操作说明、既有键盘帮助
  可见（含「棋盘焦点上移」「翻开当前格」「切换插旗」）。Before 断言 `gamepad-hint`
  数量为 0；After 断言 `data-testid="gamepad-hint"` 恰好 1 个、位于操作卡片内，
  文案为 `方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始`。

## 结果

| 视口 | Before PNG | After PNG |
| --- | --- | --- |
| 桌面 1440×1000 | `before-minesweeper-gamepad-hint-desktop-1440x1000.png`（1440×2104） | `after-minesweeper-gamepad-hint-desktop-1440x1000.png`（1440×2157） |
| 手机 320×640 | `before-minesweeper-gamepad-hint-mobile-320x640.png`（840×6736） | `after-minesweeper-gamepad-hint-mobile-320x640.png`（840×6878） |

Before 页面在连接手柄时仍只有原有的指针与键盘操作说明；
After 页面在既有第一张操作卡片末尾显示唯一的连接提示
「方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始」。
两套视口两阶段均无横向溢出与页面错误。

完整逐项断言、DOM 文本与 PNG 尺寸 / SHA-256 见
[`capture-report.json`](./capture-report.json)。

## 文件

- `README.md` — 本说明
- `before-minesweeper-gamepad-hint-desktop-1440x1000.png`
- `before-minesweeper-gamepad-hint-mobile-320x640.png`
- `after-minesweeper-gamepad-hint-desktop-1440x1000.png`
- `after-minesweeper-gamepad-hint-mobile-320x640.png`
- `capture-report.json` — 采集报告与逐项断言
- `capture.mjs` — 可复现采集脚本

## 复现

在宿主准备两棵固定归档树（容器看不到 `.git`；`.plan/` 已在 `.gitignore` 中）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1877-t1-before .plan/plan-1877-t1-after
git archive be7968ed38d26f5715206852d44a01e0a231d50a | tar -x -C .plan/plan-1877-t1-before
git archive 4de690f6cd49b7cbaa542968aefea1399dab3417 | tar -x -C .plan/plan-1877-t1-after
```

然后经仓库固定容器入口采集：

```bash
npm run screenshots:container -- evidence/plan-1877/t1/capture.mjs
```

两棵归档树都固定到 `origin/main` 可达提交（Before `be7968ed`、After `4de690f6`），
仅含 `origin/main` 的干净克隆即可展开；历史 PR 分支提交 `77ca00c1` 只作说明保留，
不再出现在复现命令中。`4de690f6` 与 `77ca00c1` 的产品树和上面锁定的源码 SHA-256
逐字节一致，已提交 PNG 字节与 SHA-256 未变。

脚本会先校验两棵树的上述 SHA-256，再分别构建、预览、拍摄；任一断言漂移都会在写出
PNG 前失败，不覆盖已发布证据。
