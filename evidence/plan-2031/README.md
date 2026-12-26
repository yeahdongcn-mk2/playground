# 设置页默认态与调整后状态 Before / After 证据（Issue #2031 / 子任务 t2）

本目录是 Issue #2031（`yeahdongcn-mk2/playground#2031`）子任务 t2 的真实、可复核
Before / After 证据：大厅顶栏设置入口（有 / 无），以及 `#/settings` 设置页的默认态
（音效开启、音量 100、动画跟随系统）与调整后状态（音量 50、动画「始终减弱」、音效关闭）。
本证据在 `agent/plan-2031-t1` 分支交付，只新增证据、只读守卫与截图文档索引，**不改
产品树**；因此该分支最终 head 的产品树与 After 产品提交
`934bba3eb099e3ee61fd2b2b64793fb302490696`（`934bba3e`）逐字节一致。

- **Before 基线**：`108eebe897b36d823e141a878645865db4e58a70`（`108eebe8`）。
  此时 `.site-nav` 没有设置入口，`#/settings` 落入通用未找到页面，设置页组件与样式
  均不存在，也没有 `settings.volume` / `settings.motion` / `settings.sound` 的页面控件。
- **After 产品提交**：`934bba3eb099e3ee61fd2b2b64793fb302490696`（`934bba3e`，
  `origin/main` 可达）。此时 `.site-nav` 增加 `data-testid="enter-settings"` 的「设置」
  链接，`#/settings` 懒加载设置页；页面提供音效、音量与动画控件，默认值来自共享契约，
  顶栏 `sound-toggle` 与页面 `settings-sound` 双向同步，设置写入
  `playground:v1:settings.volume` / `settings.motion` / `settings.sound`。
- **采集脚本**：[`capture.mjs`](./capture.mjs)
- **采集报告**：[`capture-report.json`](./capture-report.json)（逐项断言、实测 DOM、
  存储值、交互过程、截图字节与 sha256）
- **只读结构守卫**：[`tests/unit/evidence-plan-2031.test.ts`](../../tests/unit/evidence-plan-2031.test.ts)

## 固定产品树与来源锁定

两棵产品树都从固定 commit 的 `git archive` 展开；`capture.mjs` 在构建前用
`scripts/lib/product-tree-provenance.mjs` 的 `computeProductTreeDigest` 校验整棵产品树
的 digest 与文件数，任一漂移都会在 `vite build` 前失败。证据来自这两棵固定树在固定
Playwright 容器内的真实构建与真实 Chromium 截图，不是当前工作树的近似值，也不是 mockup。

| 阶段 | 提交 | 产品树 digest | 文件数 |
| --- | --- | --- | --- |
| Before | `108eebe897b36d823e141a878645865db4e58a70` | `2b0555bfd018c2bf220456e52bd27fee091c6e1b91a8d4dc2e8228061443fa02` | 178 |
| After | `934bba3eb099e3ee61fd2b2b64793fb302490696` | `874e9005d776c1adff7f0ef9606da05a08f233283558f142da5aa17eb0dfc3e1` | 182 |

After 复现 pin 使用 `origin/main` 上的产品提交 `934bba3e`；本子任务只改证据 / 文档 /
守卫测试，不改产品树，所以证据分支最终 head 的产品树与该提交逐字节一致。Before 基线
与 After 产品提交都在 `origin/main` 历史内，两个复现 pin 均可从 `origin/main` 到达。

## 采集环境与场景

- **固定容器**：
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）；`source=container`、`target=desktop`、`engine=chromium`、
  Playwright `1.64.1`、Chromium headless `156.0.8078.80`、Node `v26.13.0`、
  `dpr=1`、`colorScheme=dark`、`reducedMotion=no-preference`、`locale=zh-CN`、
  `timezone=UTC`。与 plan-2030 证据相比，这里使用 `no-preference` 系统媒体偏好，
  好让调整动画偏好时根元素 `html[data-motion]` 从 `system` 真实变为 `reduce`。
- **场景与状态**：每个阶段使用同一组上下文参数与视口，覆盖
  - `hub`：`#/` 大厅，验证顶栏设置入口（Before 无 / After 有）。
  - `settings` 默认态：`#/settings`。Before 记录真实未找到页（「没有找到这个页面」）；
    After 记录设置页默认控件：音效开启、音量 100、动画「跟随系统」。
  - `settings` 调整后状态：仅 After。通过真实交互把音量调到 50（聚焦滑杆后
    `Home` + 50 次 `ArrowRight`）、点击「始终减弱」、点击音效开关标签关闭音效；
    最终控件显示音量 50、动画「始终减弱」、音效关闭，顶栏 `sound-toggle`
    `aria-pressed="false"`。Before 没有设置页与控件，所以不存在 Before 侧的调整后状态；
    Before 的 `#/settings` 只呈现当时的真实未找到页。
- **滚动与视口**：截图一律是视口截图（`fullPage: false`），PNG 尺寸与视口逐项断言相等。
  `settings` 两个状态在截图前统一滚动到「音效、音量、动画三个控件同时在视口内」的位置：
  1440×1000 不需要滚动（`scrollY=0`），320×640 滚动到 `scrollY=317`；默认态与调整后
  状态使用同一滚动规则，窄屏截图不会漏掉动画或音量的调整结果。截图前统一调用
  `settleCapturePaint` 与 `captureStableBytes({ animations: 'disabled' })`。

## 实测截图与 sha256

| 文件 | 阶段 | 场景 / 状态 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-hub-1440x1000.png` | Before | 大厅 | 1440×1000 | 387580 | `1e713b616442e949a1ecbc760b29b1ec371781ce1600ffc3f4abff1e3b462175` |
| `before-settings-1440x1000.png` | Before | 设置路由（未找到页） | 1440×1000 | 286355 | `a242683bbb6bd3870659239cbaa922da326af48e890b7325e404a5de40e38e75` |
| `before-hub-320x640.png` | Before | 大厅 | 320×640 | 134818 | `4449c4ca32b25f2d764f3a667d4f4e0bc72f3746053833933df46cd230bb8265` |
| `before-settings-320x640.png` | Before | 设置路由（未找到页） | 320×640 | 136379 | `c7359138b7639698d76f50473c35e1381da4af5769a8c7d25b9ff2415756ceec` |
| `after-hub-1440x1000.png` | After | 大厅 | 1440×1000 | 381100 | `ef9e7d73659976972a4b3cff877026fc0f31781f650f3e2d341ab68f9ec0d5b9` |
| `after-settings-default-1440x1000.png` | After | 设置页默认态 | 1440×1000 | 216593 | `dd0d6ac098fec3e593d01e3bea8d8e00392f7aeb943cb8a9f64ad49719426044` |
| `after-settings-adjusted-1440x1000.png` | After | 设置页调整后状态 | 1440×1000 | 216595 | `9b8ef827ba8f8bea5b1ce8ca31d2eeff08c045787b0fdd3817a487b6086a7401` |
| `after-hub-320x640.png` | After | 大厅 | 320×640 | 135874 | `db7d899cc0a4b7e9f50745c5e01b257d8eec43e278be8b3e91c6e132f3728934` |
| `after-settings-default-320x640.png` | After | 设置页默认态 | 320×640 | 47942 | `f859f18c6bb1d0fe41f8ea5d6fb86b0e08f7292e578933d87123ef4ffc55eeba` |
| `after-settings-adjusted-320x640.png` | After | 设置页调整后状态 | 320×640 | 47451 | `f27f52dfd02dbee4d3d756ae925dbcff49b42cb76383b567927c4dd67467837f` |

两组 Before / After 同场景对照（大厅、`#/settings` 默认路由）与两组 After 默认态 →
调整后状态对照（音量 / 动画 / 音效）在两个视口的截图字节均不同（sha256 不同，报告
`comparisons[].bytesDiffer` 仅断言字节差异；用户可见状态变化由逐张截图及 DOM / 状态
断言验证）。所有 10 张截图都通过了各自的逐张 DOM、布局、存储与零网络断言；
After 的设置入口与设置页控件另通过 44px 触控目标断言，调整后状态另逐项断言交互后的
存储与 DOM 变化。全部断言汇总在
`capture-report.json` 的 `screenshots[].assertions`、`screenshots[].transitions` 与顶层
`assertions`。

## Before / After 断言范围

- **顶栏入口**：Before 的 `.site-nav` 不含 `[data-testid="enter-settings"]`；After 的
  入口是链接（`href="#/settings"`）、位于 `.site-nav` 内、可访问名为「设置」、在两个
  视口都可见且不超出视口，触控目标 ≥44×44 CSS px；顶栏 `sound-toggle` 默认
  `aria-pressed="true"`、可访问名「关闭音效」，调整音效后同步为 `aria-pressed="false"`、
  可访问名「开启音效」。
- **设置路由**：Before 的 `#/settings` 显示通用未找到页标题「没有找到这个页面」，
  不存在设置页；After 的 `#/settings` 渲染 `[data-testid="settings-page"]`（`SECTION`）、
  唯一 `<h1>` 文本「设置」、返回大厅链接 `href="#/"`、文本「返回大厅」，且触控目标
  ≥44px。
- **共享契约默认值与可见标签**：After 默认态显示音效开启（`checked` /
  `aria-checked="true"`，标签「音效」）、音量 `range`（`min="0"`、`max="100"`、`step="1"`、
  当前值 `100` 与显示值 `100`，标签「音量」）、动画「跟随系统」（选中）与「始终减弱」
  （未选中），标签均来自真实 `<label>` / `<legend>` 文本；根元素 `html[data-motion]`
  为 `system`，三个默认存储键保持未写入。
- **调整后状态与持久化**：After 调整后状态显示音效关闭（`checked=false`、
  `aria-checked="false"`）、音量 50（控件值与显示值均为 `50`）、动画「始终减弱」
  （选中）且「跟随系统」未选中；`localStorage` 的 `playground:v1:settings.volume` /
  `settings.motion` / `settings.sound` 分别为 `50` / `reduce` / `off`；
  `html[data-motion]` 变为 `reduce`。`capture-report.json` 的 `transitions` 逐步记录
  默认 → 音量 50 → 动画减弱 → 音效关闭四步的存储与 DOM 状态。
- **布局与请求**：10 张截图的 `document.documentElement.scrollWidth <= clientWidth + 1`，
  320×640 无横向滚动；页面无 `pageerror`、无 `console.error`、全程零 `fetch` / `XMLHttpRequest` /
  `WebSocket` 请求。
- **交互而非截图状态**：刷新手感、音效实际增益、存档导出导入往返与顶栏同步的单测 /
  e2e 由 `src/app/app.test.ts` 与 `src/core/settings.test.ts` 及本 Issue 的 e2e 子任务覆盖。

## 复现

在宿主展开两棵固定产品树并复用共享依赖，然后在固定容器内构建并截图：

```bash
mkdir -p .plan/plan-2031-before .plan/plan-2031-after
git archive 108eebe897b36d823e141a878645865db4e58a70 | tar -x -C .plan/plan-2031-before
git archive 934bba3eb099e3ee61fd2b2b64793fb302490696 | tar -x -C .plan/plan-2031-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2031/capture.mjs
```

采集脚本默认使用 `4796` 预览端口（Before）与 `4797`（After）；可用
`PREVIEW_PORT` 覆盖起始端口。脚本声明唯一固定采集目标 `desktop`，支持
`--print-capture-targets` 输出声明；全部采集、交互与断言在写入前完成，每张 PNG 与
`capture-report.json` 分别用同目录临时文件 + rename 原子替换，断言失败时不会写入任何
证据；写入阶段若文件系统出错，仍可能留下部分文件。

## 已知边界

- Before 没有设置页，`#/settings` 只能呈现当时的真实未找到页面，因此 Before / After
  的页面内容不同，不能当作同一设置页布局的逐像素回归基线；大厅场景仍可用于比较顶栏
  入口的新增。
- Before 没有可交互的设置控件，所以「调整后状态」只存在于 After 侧；Before 侧只记录
  真实未找到页，不伪造调整结果。
- 窄屏 320×640 的设置截图是固定视口下的真实 Chromium 渲染，并按上文规则滚动到三个
  控件同时可见的位置，因此不包含页面顶部标题；它们不是实际移动设备截图。
- 证据只覆盖桌面 Chromium 固定容器环境与暗色主题、`no-preference` 系统动态偏好、
  默认 / 指定调整后控件状态的像素级外观；不声称覆盖亮色主题、系统 `reduce` 媒体偏好、
  滚动条差异或其它偏好组合的像素级外观。
