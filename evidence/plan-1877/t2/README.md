# 镇煞手柄连接提示 Before / After 视觉证据（Issue #1877 / t2 / PR #1893）

本目录记录镇煞（zhen-sha）连接标准手柄时新增的 `gamepad-hint` 连接提示的真实浏览器
Before / After 对比，服务于 PR #1893 的视觉证据门禁。完整的手柄三端 e2e 与六款游戏
Before / After 证据由 #1878 承接；本目录只覆盖本 PR 的镇煞连接提示。

## 修订

| 阶段 | 产品 commit | 说明 |
| --- | --- | --- |
| Before | `3d82e8f6f0cf3b87a7cc9902443e321a53b9b503`（`3d82e8f6`，本任务起点 `main`） | 镇煞尚未订阅共享手柄服务；即使连接标准手柄，也只有原有三张键盘提示卡片，没有 `gamepad-hint` |
| After | `3d82e8f6f0cf3b87a7cc9902443e321a53b9b503`（`3d82e8f6`，main 可达基线）+ 仓库内补丁 [`after-product.patch`](./after-product.patch) | 连接手柄时在 `gesture-hints` 末尾追加唯一的 `data-testid="gamepad-hint"`，文案取 `gamepadHintFor('zhen-sha')`；补丁把产品树重建为历史 PR 分支提交 `6bd508a4`（产品实现提交 `a4a8f037`）的同一棵树 |

历史 After 分支提交 `6bd508a4de75949fc09079f75a15d047dfd16879`（`6bd508a4`）与产品实现
提交 `a4a8f0375cb132a3bb274bce6be428c124049faa`（`a4a8f037`）在 `src/` 下逐字节相同；
`6bd508a4` 只额外同步预算文档、score 基线与旧证据守卫，不改变镇煞产品代码或视觉。
`origin/main` 上没有与它们产品树完全相同的 squash 合并提交：PR #1893 的 squash 合并
提交 `d6a18ce0` 还包含评审修复「从 `connectedIndices()` 同步预连接手柄提示」与期间
其他游戏的手柄改动，`zhen-sha-view.ts` 比 `6bd508a4` 多 10 行，因此不能作为逐字节等价
的复现 pin。按 #1908 约定，After 改为 main 可达基线 `3d82e8f6` 加仓库内可复现补丁
`after-product.patch`（`sha256 feb361fa976aba1caf593444241e27769f6d07bf704bbd1a3c44a439c39d7173`）
重建同一产品树；`6bd508a4` / `a4a8f037` 只保留为历史产品提交说明，不再作为复现 pin。
补丁只改 `src/games/zhen-sha/zhen-sha-view.ts`、`zhen-sha.css` 与 `zhen-sha-view.test.ts`，
为零上下文 unified diff，应用时带 `--unidiff-zero`（README 与采集脚本已固定该参数）；
应用后产品树摘要为 `95af6fe5…`，与历史 `6bd508a4`/`a4a8f037` 逐字节一致；已提交 PNG
字节与 SHA-256 未变。

采集脚本在构建前按 SHA-256 锁定两棵树中的产品输入：

| 路径 | Before sha256 | After sha256 |
| --- | --- | --- |
| `src/games/zhen-sha/zhen-sha-view.ts` | `2f398a3719873bd734aecf3c821e9a2d947db24feaf87df544eadfaa64e3918e` | `933b256ac5a930e493df683ddf9c4d59ca937fae2b806aecd617e7f03cc44515` |
| `src/games/zhen-sha/zhen-sha.css` | `26c69028e6d5c2b2cecfe4879e6d5fde01c98052dd154f3d53e940c9fda75372` | `b4fae518274a2c939c75bbacc6dcaab3bcbf04e9931183e0d10cd3b0596dd158` |
| `src/styles/app.css` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` |
| `src/share/keyboard-controls.ts` | `b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a` | `b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a` |
| `src/share/gamepad-controls.ts` | `feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119` | `feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119` |
| `src/core/gamepad.ts` | `30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c` | `30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c` |

## 同一场景与环境

两阶段执行完全相同的固定容器、场景步骤、主题、语言与时区：

- **场景**：`#/games/zhen-sha?debug=1`，初始 `playing` 状态（状态「进行中」）。
  两阶段都在页面加载前写入 `playground:v1:zhen-sha.tutorial = done`，并通过
  `page.addInitScript` 注入同一个假标准手柄（`index: 0`、`connected: true`、
  `mapping: 'standard'`、17 个未按下的按钮、4 个零轴），覆盖
  `navigator.getGamepads` 返回 `[pad, null, null, null]`。
- **主题 / 动效 / 语言**：`colorScheme: 'dark'`、`reducedMotion: 'reduce'`、
  `locale: 'zh-CN'`、`timezoneId: 'UTC'`。
- **引擎**：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  内真实 Chromium headless `156.0.8078.80`；视口截图（`fullPage: true`）。
- **视口**：桌面 Chromium `1440×1000`（DPR 1）；触屏手机上下文
  `320×640`（DPR 2.625）。
- **断言**：两阶段都先探测 `navigator.getGamepads()`，要求 API 可用、恰好 1 个已连接
  标准手柄且 mapping 为 `standard`，证明 Before 的「无提示」不是假手柄注入静默失效；
  同时断言无 console / pageerror、无横向溢出、状态为「进行中」、CONTROLS 仍有 5 行
  且含共享键帽 `空格 / Enter`。Before 断言只有 3 张提示卡片且 `gamepad-hint` 数量为 0；
  After 断言提示卡片为 4 张，`data-testid="gamepad-hint"` 恰好 1 个、文案为
  `A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始`，且该元素自身
  `getBoundingClientRect()` 宽高均大于 0（不只是父级 `gesture-hints` 可见）。

## 结果

| 视口 | Before PNG | After PNG |
| --- | --- | --- |
| 桌面 1440×1000 | `before-zhen-sha-gamepad-hint-desktop-1440x1000.png`（1440×1175） | `after-zhen-sha-gamepad-hint-desktop-1440x1000.png`（1440×1225） |
| 手机 320×640 | `before-zhen-sha-gamepad-hint-mobile-320x640.png`（840×4841） | `after-zhen-sha-gamepad-hint-mobile-320x640.png`（840×4953） |

Before 页面在连接手柄时仍显示原来的三张提示卡片；
After 页面在四张提示卡片的最后一张显示唯一的连接提示「A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始」。
两套视口两阶段均无横向溢出与页面错误。

完整逐项断言、DOM 文本、计算样式与 PNG 尺寸 / SHA-256 见
[`capture-report.json`](./capture-report.json)。

## 文件

- `README.md` — 本说明
- `before-zhen-sha-gamepad-hint-desktop-1440x1000.png`
- `before-zhen-sha-gamepad-hint-mobile-320x640.png`
- `after-zhen-sha-gamepad-hint-desktop-1440x1000.png`
- `after-zhen-sha-gamepad-hint-mobile-320x640.png`
- `capture-report.json` — 采集报告与逐项断言
- `capture.mjs` — 可复现采集脚本
- `after-product.patch` — 从 main 可达基线 `3d82e8f6` 重建历史 After 产品树的可复现补丁

## 复现

在宿主准备两棵固定归档树（容器看不到 `.git`；`.plan/` 已在 `.gitignore` 中）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1877-t2-before .plan/plan-1877-t2-after
git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1877-t2-before
git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1877-t2-after
git apply --unidiff-zero --directory=.plan/plan-1877-t2-after evidence/plan-1877/t2/after-product.patch
```

两棵归档树都由 `origin/main` 可达的 `3d82e8f6` 展开，仅含 `origin/main` 的干净克隆即可
复现；After 再应用仓库内补丁 `after-product.patch` 重建历史分支提交 `6bd508a4`
（`a4a8f037`）的同一产品树。历史分支提交只保留为说明，不出现在复现命令中。

然后经仓库固定容器入口采集：

```bash
npm run screenshots:container -- evidence/plan-1877/t2/capture.mjs
```

脚本会先校验两棵树的上述 SHA-256，再分别构建、预览、拍摄；任一断言漂移都会在发布
证据前失败（临时 PNG 不会移入本目录），不覆盖已发布证据。
