# 镇煞键盘提示与 CONTROLS 面板 Before / After 视觉证据（Issue #1688 / PR #1734）

本目录记录镇煞（zhen-sha）键盘提示卡片与 CONTROLS 面板的真实浏览器 Before / After
对比，对应 PR #1734 的评审修复：

- 移除本 PR 越界包含的 t2 e2e 与计数守卫文件，只保留 t1 scope 内的改动。
- 键帽从共享 `src/share/keyboard-controls.ts` 的 `keyboardKeycapsFor` /
  `keycapLabelForCode` 读取（`Space` 显示为 `空格`），动作文案仍来自共享契约。
- `onPageHide` 清理按住 / 蓄势状态，避免 bfcache 恢复后粘键。
- 移除共享 `src/styles/app.css` 的 `.control-list dd` 改动，把 `line-height` /
  `overflow-wrap` 收敛到 `src/games/zhen-sha/zhen-sha.css` 的
  `.zhen-sha-panel .control-list dd`。
- 新增 `tests/unit/evidence-plan-1688.test.ts` 只读守卫，锁定本目录文件清单、
  PNG 尺寸 / SHA-256、commit 标识、provenance 与可复采命令。

## 修订

| 阶段 | 产品 commit | 说明 |
| --- | --- | --- |
| Before | `9cd2abae4877eaff0b2b40a1585fc665993e63fc`（`9cd2abae`，本任务起程提交） | 只有三种手势提示；无 `空格 / Enter` 键盘提示与 CONTROLS 键盘行 |
| After | main 基线 `3a3f4e7176f06a837404ced44a5667964bab6ec3`（`3a3f4e71`）+ [`after-product.patch`](./after-product.patch)（sha256 `9d3384ef76306f909a566771cceddecaa5d8d68e5cf777ac2a87ed0187e9934d`） | 补丁重建历史实现提交 `bb1839f2c457525c5f77b7fad7aae7620ec35d11`（`bb1839f2`）的同一产品树：共享键帽 `空格 / Enter` 与共享动作文案后的提示卡片和 5 行 CONTROLS，无重复前缀，样式作用域限定在镇煞面板 |

After 产品树由 main 基线 `3a3f4e71` 加仓库内补丁重建，与历史实现提交 `bb1839f2`
逐字节一致；`bb1839f2` 仅作 provenance 说明，不出现在复现命令中。

采集脚本在构建前按 SHA-256 锁定两棵树中的产品输入；共享 `src/styles/app.css`
在两棵树中哈希一致，证明没有改动共享样式；`src/share/keyboard-controls.ts` 在
Before 起点 `9cd2abae` 尚不存在，After 侧锁定其共享契约哈希：

| 路径 | Before sha256 | After sha256 |
| --- | --- | --- |
| `src/games/zhen-sha/zhen-sha-view.ts` | `d3a26a9ad344a465b03f53c13864abf5f81374f3a59b0318aeee760df9f2768e` | `2f398a3719873bd734aecf3c821e9a2d947db24feaf87df544eadfaa64e3918e` |
| `src/games/zhen-sha/zhen-sha.css` | `b6bb0c2e38d01eaa742f7fc5177d4878e93aca8dadc0bb8cf38f4e14a24a3cc7` | `26c69028e6d5c2b2cecfe4879e6d5fde01c98052dd154f3d53e940c9fda75372` |
| `src/styles/app.css` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` |
| `src/share/keyboard-controls.ts` | —（`9cd2abae` 尚无该模块） | `b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a` |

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
- **视口**：桌面 Chromium `1440×1000`（DPR 1）；触屏手机上下文（Pixel 7 设备描述，
  显式覆盖视口与屏幕）`375×667` 与 `320×640`（DPR 2.625）。
- **断言**：两阶段都断言无 console / pageerror、无横向溢出、状态为「进行中」；
  Before 断言无键盘提示、无键帽且 CONTROLS 只有三行手势；After 断言提示卡片与
  CONTROLS 使用共享键帽 `空格 / Enter` 与共享动作文案、不含「按下按下」「松开松开」
  且不出现未共享的裸 `Space` 文案；After 断言 CONTROLS 说明文字的计算样式为
  `overflow-wrap: anywhere` 且行高非 `normal`（实测 `18.24px`），Before 断言
  `overflow-wrap` 不是 `anywhere`（实测 `normal`，行高为继承的 `19.456px`）。

## 结果

| 视口 | Before PNG | After PNG |
| --- | --- | --- |
| 桌面 1440×1000 | `before-zhen-sha-keyboard-help-desktop-1440x1000.png`（1440×1159） | `after-zhen-sha-keyboard-help-desktop-1440x1000.png`（1440×1175） |
| 手机 375×667 | `before-zhen-sha-keyboard-help-mobile-375x667.png`（984×4562） | `after-zhen-sha-keyboard-help-mobile-375x667.png`（984×4935） |
| 手机 320×640 | `before-zhen-sha-keyboard-help-mobile-320x640.png`（840×4421） | `after-zhen-sha-keyboard-help-mobile-320x640.png`（840×4841） |

Before 页面只显示「轻点 / 长按 / 松手」三种手势提示与「三种手势」CONTROLS 三行；
After 页面显示三张提示卡片（`轻点 / 长按 / 松手`、两次 `空格 / Enter`）与 5 行
CONTROLS（最后两行为 `<kbd>空格</kbd> / <kbd>Enter</kbd>` 键帽加共享动作文案），
实际渲染为「空格 / Enter按下：格挡并开始蓄势」「空格 / Enter松开：蓄势后棍击，短按只格挡」，
不再出现重复的「按下 / 松开」前缀。三套视口两阶段均无横向溢出与页面错误。

完整逐项断言、DOM 文本、计算样式与 PNG 尺寸 / SHA-256 见
[`capture-report.json`](./capture-report.json)。

## 文件

- `README.md` — 本说明
- `before-zhen-sha-keyboard-help-desktop-1440x1000.png`
- `before-zhen-sha-keyboard-help-mobile-375x667.png`
- `before-zhen-sha-keyboard-help-mobile-320x640.png`
- `after-zhen-sha-keyboard-help-desktop-1440x1000.png`
- `after-zhen-sha-keyboard-help-mobile-375x667.png`
- `after-zhen-sha-keyboard-help-mobile-320x640.png`
- `capture-report.json` — 采集报告与逐项断言
- `capture.mjs` — 可复现采集脚本
- `after-product.patch` — 从 main 基线 `3a3f4e71` 重建 After 产品树的零上下文补丁

### 源码钉住范围

本目录的 After 哈希只作为历史 provenance 保留在 README 的 sha256 表、
`capture-report.json` 的 `provenance` 与 `capture.mjs` 的 `BEFORE_HASHES` /
`AFTER_HASHES` 中：Before 归档固定到 `9cd2abae`，After 由 main 基线 `3a3f4e71`
叠加 `after-product.patch` 重建历史 `bb1839f2` 产品树，采集脚本在构建前仍按这两组
哈希拒绝漂移的归档树，PNG 尺寸与 sha256 校验也保持不变。

当前产品源码不再钉在历史 After 哈希上：`src/games/zhen-sha/zhen-sha-view.ts`、
`src/games/zhen-sha/zhen-sha.css`、`src/styles/app.css` 与
`src/share/keyboard-controls.ts` 会继续随功能演进，例如本次接入手柄输入与
`gamepad-hint`。继续要求当前源码与 `bb1839f2` 逐字节相同会让任何触及这四个文件的改动都红测；
按 #1892 的建议，参考 #1889 与 #1890 对 `src/app/app.ts` 的同类处理，本守卫只保留历史归档证据校验，
当前键盘与手柄行为由 `src/games/zhen-sha/zhen-sha-view.test.ts` 覆盖，Before / After 证据由
新增的证据守卫覆盖。

## 复现

在宿主准备两棵固定归档树（容器看不到 `.git`；`.plan/` 已在 `.gitignore` 中）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1688-fix-0-before .plan/plan-1688-fix-0-after
git archive 9cd2abae4877eaff0b2b40a1585fc665993e63fc | tar -x -C .plan/plan-1688-fix-0-before
git archive 3a3f4e7176f06a837404ced44a5667964bab6ec3 | tar -x -C .plan/plan-1688-fix-0-after
git apply --unidiff-zero --directory=.plan/plan-1688-fix-0-after evidence/plan-1688/fix-0/after-product.patch
```

然后经仓库固定容器入口采集：

```bash
npm run screenshots:container -- evidence/plan-1688/fix-0/capture.mjs
```

脚本会先校验两棵树的上述 SHA-256，再分别构建、预览、拍摄；任一断言漂移都会在写出
PNG 前失败，不覆盖已发布证据。
