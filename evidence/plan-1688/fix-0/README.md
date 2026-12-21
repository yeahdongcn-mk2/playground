# 镇煞键盘提示与 CONTROLS 面板 Before / After 视觉证据（Issue #1688 / PR #1734）

本目录记录镇煞（zhen-sha）键盘提示卡片与 CONTROLS 面板的真实浏览器 Before / After
对比，对应 PR #1734 的评审修复：

- 移除共享 `src/styles/app.css` 的 `.control-list dd` 改动，把 `line-height` /
  `overflow-wrap` 收敛到 `src/games/zhen-sha/zhen-sha.css` 的
  `.zhen-sha-panel .control-list dd`。
- 修正键位标签与共享动作文案重复渲染出的「按下按下」「松开松开」。
- 其余评审意见（越界样式、缺失守卫单测、视觉证据）由本次提交一起处理。

## 修订

| 阶段 | 产品 commit | 说明 |
| --- | --- | --- |
| Before | `9bcfbf1916a28e2afd55639eaa17fafe4d4e2d25`（`9bcfbf19`，`main`） | 只有三种手势提示；无 Space / Enter 键盘提示与 CONTROLS 键盘行 |
| After | `9373d424a2c42945c8e856004e0d692142fb0445`（`9373d424`） | 复用共享键盘文案后的提示卡片与 5 行 CONTROLS，无重复前缀，样式作用域限定在镇煞面板 |

采集脚本在构建前按 SHA-256 锁定两棵树中的产品输入；共享 `src/styles/app.css`
与 `src/share/keyboard-controls.ts` 在 Before / After 哈希一致，证明没有改动共享
样式或共享契约：

| 路径 | Before sha256 | After sha256 |
| --- | --- | --- |
| `src/games/zhen-sha/zhen-sha-view.ts` | `d3a26a9ad344a465b03f53c13864abf5f81374f3a59b0318aeee760df9f2768e` | `5fdc34bc0d176ff057a8dc0f01ec919f2fa537ff00ea3a29ba622d49d653005d` |
| `src/games/zhen-sha/zhen-sha.css` | `b6bb0c2e38d01eaa742f7fc5177d4878e93aca8dadc0bb8cf38f4e14a24a3cc7` | `26c69028e6d5c2b2cecfe4879e6d5fde01c98052dd154f3d53e940c9fda75372` |
| `src/styles/app.css` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` |
| `src/share/keyboard-controls.ts` | `13241d6f5747df7f4b1aec86973f4fccf3507587ebd7e3757b7c5c2990ecdb98` | `13241d6f5747df7f4b1aec86973f4fccf3507587ebd7e3757b7c5c2990ecdb98` |

## 同一场景与环境

两阶段执行完全相同的固定容器、场景步骤、主题、语言与时区：

- **场景**：`#/games/zhen-sha?debug=1`，初始 `playing` 状态（状态「进行中」、得分 0）。
  两阶段都在加载前写入 `playground:v1:zhen-sha.tutorial = done`，避免首次教学提示
  与开场动画干扰；`debug=1` 冻结帧循环，页面保持同一稳定画面。
- **主题 / 动效 / 语言**：`colorScheme: 'dark'`、`reducedMotion: 'reduce'`、
  `locale: 'zh-CN'`、`timezoneId: 'UTC'`。
- **引擎**：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  内真实 Chromium headless `156.0.8078.80`；视口截图（`fullPage: true`）。
- **视口**：桌面 Chromium `1440×1000`（DPR 1）与 Pixel 7 触屏 `412×839`（DPR 2.625）。
- **断言**：两阶段都断言无 console / pageerror、无横向溢出、状态为「进行中」；
  Before 断言无键盘提示且 CONTROLS 只有三行手势；After 断言提示卡片与 CONTROLS
  含共享文案且不含「按下按下」「松开松开」，并断言 CONTROLS 说明文字的计算样式
  为 `overflow-wrap: anywhere`、非 `normal` 行高（Before 为 `normal`）。

## 结果

| 视口 | Before PNG | After PNG |
| --- | --- | --- |
| 桌面 1440×1000 | `before-zhen-sha-keyboard-help-desktop-1440x1000.png`（1440×1159） | `after-zhen-sha-keyboard-help-desktop-1440x1000.png`（1440×1175） |
| Pixel 7 412×839 | `before-zhen-sha-keyboard-help-mobile-pixel7.png`（1082×4715） | `after-zhen-sha-keyboard-help-mobile-pixel7.png`（1082×5051） |

Before 页面只显示「轻点 / 长按 / 松手」三种手势提示与「三种手势」CONTROLS 三行；
After 页面显示三张提示卡片（`轻点 / 长按 / 松手`、两次 `Space / Enter`）与 5 行
CONTROLS（最后两行为 `Space / Enter` 键帽加共享动作文案），实际渲染为
「Space / Enter按下：格挡并开始蓄势」「Space / Enter松开：蓄势后棍击，短按只格挡」，
不再出现重复的「按下 / 松开」前缀。两阶段均无横向溢出与页面错误。

完整逐项断言、DOM 文本、计算样式与 PNG 尺寸 / SHA-256 见
[`capture-report.json`](./capture-report.json)。

## 文件

- `README.md` — 本说明
- `before-zhen-sha-keyboard-help-desktop-1440x1000.png`
- `before-zhen-sha-keyboard-help-mobile-pixel7.png`
- `after-zhen-sha-keyboard-help-desktop-1440x1000.png`
- `after-zhen-sha-keyboard-help-mobile-pixel7.png`
- `capture-report.json` — 采集报告与逐项断言
- `capture.mjs` — 可复现采集脚本

## 复现

在宿主准备两棵固定归档树（容器看不到 `.git`；`.plan/` 已在 `.gitignore` 中）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1688-fix-0-before .plan/plan-1688-fix-0-after
git archive 9bcfbf1916a28e2afd55639eaa17fafe4d4e2d25 | tar -x -C .plan/plan-1688-fix-0-before
git archive 9373d424a2c42945c8e856004e0d692142fb0445 | tar -x -C .plan/plan-1688-fix-0-after
```

然后经仓库固定容器入口采集：

```bash
npm run screenshots:container -- evidence/plan-1688/fix-0/capture.mjs
```

脚本会先校验两棵树的上述 SHA-256，再分别构建、预览、拍摄；任一断言漂移都会在写出
PNG 前失败，不覆盖已发布证据。
