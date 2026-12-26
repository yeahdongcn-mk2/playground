# 设置页与顶栏设置入口 Before / After 证据（Issue #2030 / 子任务 t0）

本目录是 Issue #2030（`yeahdongcn-mk2/playground#2030`）子任务 t0 的真实、可复核 Before / After 证据：新增
`#/settings` 设置页、顶栏「设置」入口，以及音量、动画、音效三个偏好的即时
生效与顶栏 `sound-toggle` 双向同步。本次交付在
`agent/plan-2030-t0` 分支完成并推送，并已创建 PR #2066 提交评审。

- **Before 基线**：`108eebe897b36d823e141a878645865db4e58a70`（`108eebe8`）。
  此时 `.site-nav` 没有设置入口，`#/settings` 落入通用未找到页面，设置页
  组件与样式均不存在。
- **After 产品提交**：`3c5357916560433cdbe6e0fcf35879c2272c9fa4`（`3c535791`，
  PR #2066 的 squash 合并提交，`origin/main` 可达；产品树与历史 PR 分支 head
  `adae1fca8f3c6e9ec927def99d2e17873900ea56` 逐字节一致，历史 head 仅作 provenance
  说明，不再作为复采 pin）。
  此时 `.site-nav` 增加 `data-testid="enter-settings"` 的「设置」链接，
  `#/settings` 懒加载设置页；页面提供音量、动画、音效控件，默认值来自共享
  契约，顶栏 `sound-toggle` 与页面 `settings-sound` 双向同步。
- **采集脚本**：[`capture.mjs`](./capture.mjs)
- **采集报告**：[`capture-report.json`](./capture-report.json)（逐项断言、
  实测 DOM、截图字节与 sha256）
- **只读结构守卫**：[`tests/unit/evidence-plan-2030.test.ts`](../../tests/unit/evidence-plan-2030.test.ts)

## 固定产品树与来源锁定

两棵产品树都从固定 commit 的 `git archive` 展开；`capture.mjs` 在构建前用
`scripts/lib/product-tree-provenance.mjs` 的 `computeProductTreeDigest` 校验
整棵产品树的 digest 与文件数，任一漂移都会在 `vite build` 前失败。证据来自
这两棵固定树在固定 Playwright 容器内的真实构建与真实 Chromium 截图，不是
当前工作树的近似值，也不是 mockup。

| 阶段 | 提交 | 产品树 digest | 文件数 |
| --- | --- | --- | --- |
| Before | `108eebe897b36d823e141a878645865db4e58a70` | `2b0555bfd018c2bf220456e52bd27fee091c6e1b91a8d4dc2e8228061443fa02` | 178 |
| After | `3c5357916560433cdbe6e0fcf35879c2272c9fa4` | `874e9005d776c1adff7f0ef9606da05a08f233283558f142da5aa17eb0dfc3e1` | 182 |

After 产品提交包含本次设置页的产品实现（`src/app/settings-page.ts`、
`src/app/settings-page.css`、路由与外壳接线、`src/styles/app.css` 顶栏样式），
不包含后续 `evidence/plan-2030/` 证据与 `tests/unit/evidence-plan-2030.test.ts` 守卫提交。
After 复现 pin 使用 PR #2066 并入 `main` 的 squash 提交 `3c535791`；它与历史
PR 分支 head `adae1fca` 的产品树逐字节一致，历史 head 仅保留作 provenance，不再
出现在 `git archive` 复现命令中。Before 基线与 After 合并提交都在 `origin/main`
历史内，守卫同时校验两个复现 pin 均可从 `origin/main` 到达。

## 采集环境与场景

- **固定容器**：
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）；`source=container`、`target=desktop`、`engine=chromium`、
  Playwright `1.64.1`、Chromium headless `156.0.8078.80`、Node `v26.13.0`、
  `dpr=1`、`colorScheme=dark`、`reducedMotion=reduce`、`locale=zh-CN`、
  `timezone=UTC`。
- **场景**：每个阶段在同一上下文参数下打开两个真实应用路由——
  `#/`（大厅，验证顶栏设置入口）与 `#/settings`（Before 为「没有找到这个
  页面」的未找到页；After 为设置页）。After 的 `#/settings` 等待
  `[data-testid="settings-page"]`，Before 等待 `#view .route-error`；大厅等待
  `[data-testid="game-card-zhen-sha"]`。截图前统一调用
  `settleCapturePaint` 与 `captureStableBytes({ animations: 'disabled' })`。
- **视口**：桌面 `1440×1000` 与窄屏 `320×640`，均为视口截图
  （`fullPage: false`），PNG 尺寸与视口逐项断言相等。

## 实测截图与 sha256

| 文件 | 阶段 | 场景 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-hub-1440x1000.png` | Before | 大厅 | 1440×1000 | 387580 | `1e713b616442e949a1ecbc760b29b1ec371781ce1600ffc3f4abff1e3b462175` |
| `before-settings-1440x1000.png` | Before | 设置路由 | 1440×1000 | 286355 | `a242683bbb6bd3870659239cbaa922da326af48e890b7325e404a5de40e38e75` |
| `before-hub-320x640.png` | Before | 大厅 | 320×640 | 134818 | `4449c4ca32b25f2d764f3a667d4f4e0bc72f3746053833933df46cd230bb8265` |
| `before-settings-320x640.png` | Before | 设置路由 | 320×640 | 136379 | `c7359138b7639698d76f50473c35e1381da4af5769a8c7d25b9ff2415756ceec` |
| `after-hub-1440x1000.png` | After | 大厅 | 1440×1000 | 381100 | `ef9e7d73659976972a4b3cff877026fc0f31781f650f3e2d341ab68f9ec0d5b9` |
| `after-settings-1440x1000.png` | After | 设置页 | 1440×1000 | 216593 | `dd0d6ac098fec3e593d01e3bea8d8e00392f7aeb943cb8a9f64ad49719426044` |
| `after-hub-320x640.png` | After | 大厅 | 320×640 | 135874 | `db7d899cc0a4b7e9f50745c5e01b257d8eec43e278be8b3e91c6e132f3728934` |
| `after-settings-320x640.png` | After | 设置页 | 320×640 | 94964 | `abc5faf3db0ece2c3d330fcf984d1bcc7d4f27adb7bb6da3f2d8cf722c01df84` |

四组同场景 Before / After 对照（大厅与设置路由 × 两个视口）都可见差异：
大厅顶栏新增「设置」入口，设置路由从通用未找到页变成完整设置页。所有
8 张截图都通过了逐张 DOM、布局与触控目标断言，全部断言汇总在
`capture-report.json` 的 `screenshots[].assertions` 与顶层 `assertions`。

## Before / After 断言范围

- **顶栏入口**：Before 的 `.site-nav` 不含 `[data-testid="enter-settings"]`；
  After 的入口是链接（`href="#/settings"`）、位于 `.site-nav` 内、可访问名为
  「设置」、在两个视口都可见且不超出视口，触控目标 ≥44×44 CSS px。
- **设置路由**：Before 的 `#/settings` 显示通用未找到页标题「没有找到这个
  页面」，不存在设置页；After 的 `#/settings` 渲染
  `[data-testid="settings-page"]`（`SECTION`）、唯一 `<h1>` 文本「设置」、
  返回大厅链接 `href="#/"`、文本「返回大厅」，且触控目标 ≥44px。
- **共享契约默认值与可见标签**：After 初始控件显示音效开启
  （`checked` / `aria-checked="true"`，标签「音效」）、音量 `range`
  （`min="0"`、`max="100"`、`step="1"`、当前值 `100`，标签「音量」）、动画
  系统的「跟随系统」（选中）与「始终减弱」（未选中），标签均来自真实
  `<label>` / `<legend>` 文本；`html[data-motion]` 为 `reduce`，反映系统
  减少动态效果偏好。
- **布局**：8 张截图的 `document.documentElement.scrollWidth <= clientWidth + 1`，
  320×640 无横向滚动；页面无 `pageerror`、无 `console.error`。
- **交互而非截图状态**：截图记录的是默认设置状态。音量写入 `settings.volume`
  并即时更新当前值与 `AudioService.setVolume`、动画写入 `settings.motion`
  并即时更新 `<html data-motion>`、音效写入 `settings.sound` 并与顶栏
  `sound-toggle` 双向同步、非法存储值显示默认值且不写回、全程零网络请求，
  由 `src/app/app.test.ts` 与 `tests/unit/settings-page.test.ts` 覆盖。

## 复现

在宿主展开两棵固定产品树并复用共享依赖，然后在固定容器内构建并截图：

```bash
mkdir -p .plan/plan-2030-before .plan/plan-2030-after
git archive 108eebe897b36d823e141a878645865db4e58a70 | tar -x -C .plan/plan-2030-before
git archive 3c5357916560433cdbe6e0fcf35879c2272c9fa4 | tar -x -C .plan/plan-2030-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2030/capture.mjs
```

采集脚本默认使用 `4794` 预览端口（Before）与 `4795`（After）；可用
`PREVIEW_PORT` 覆盖起始端口。脚本声明唯一固定采集目标 `desktop`，支持
`--print-capture-targets` 输出声明；全部采集与断言在写入前完成，每张 PNG 与
`capture-report.json` 分别用同目录临时文件 + rename 原子替换，断言失败时不会
写入任何证据；写入阶段若文件系统出错，仍可能留下部分文件。

## 已知边界

- Before 没有设置页，`#/settings` 只能呈现当时的真实未找到页面，因此 Before /
  After 的页面内容不同，不能当作同一设置页布局的逐像素回归基线；大厅场景
  仍可用于比较顶栏入口的新增。
- 这两张窄屏截图是固定视口下的真实 Chromium 渲染，不是实际移动设备截图。
- 证据只覆盖桌面 Chromium 固定容器环境与 `reducedMotion=reduce`、暗色主题、
  默认控件状态；不声称覆盖亮色主题、系统 `no-preference` 或非默认偏好组合的
  像素级外观。
