# 外壳「新版本已就绪」提示 Before / After 证据（Issue #2111 / 子任务 t1）

本目录是 Issue #2111（`yeahdongcn-mk2/playground#2111`）子任务 t1 的真实、
可复核 Before / After 证据：在 `src/app/pwa-update-prompt.ts` 新增外壳全局
更新提示，把控制器可观察状态订阅、`src/app/app.ts`、`src/app/pwa.ts` 与
`src/main.ts` 接线起来，并在 `src/styles/app.css` 提供流程内布局样式。提示
只在生产安全上下文且控制器 `updateReady` 时出现，文案含「新版本已就绪」，
两个按钮是 `data-testid="pwa-update-apply"`「刷新升级」与
`data-testid="pwa-update-dismiss"`「稍后」。

- **Before 基线**：`3fd5bd2ae4c49bba22986995584710bb5ebd1d7d`（`3fd5bd2a`，
  `main` 基线）。此时已有 #2115 的更新控制器与 #2109 的 Service Worker，
  但没有弹窗组件、样式与外壳接线，因此同一等待更新场景下页面没有任何
  更新提示。
- **After 产品提交**：`de6a05c7f0b8bfffacd372fd17dc4a64ba3a894b`（`de6a05c7`，
  本任务产品提交，包含实现、单测、预算文档与精确基线字节；不包含本目录
  证据与守卫单测）。此时等待更新就会在顶栏与路由视图之间显示提示。
- **采集脚本**：[`capture.mjs`](./capture.mjs)
- **采集报告**：[`capture-report.json`](./capture-report.json)（逐项断言、
  实测 DOM、截图字节与 sha256、交互验证）
- **只读结构守卫**：[`tests/unit/evidence-plan-2111.test.ts`](../../tests/unit/evidence-plan-2111.test.ts)

## 固定产品树与来源锁定

两棵产品树都从固定 commit 的 `git archive` 展开；`capture.mjs` 在构建前用
`scripts/lib/product-tree-provenance.mjs` 的 `computeProductTreeDigest`
校验整棵产品树的 digest 与文件数，任一漂移都会在 `vite build` 前失败。
证据来自这两棵固定树在固定 Playwright 容器内的真实构建与真实 Chromium
截图，不是当前工作树的近似值，也不是 mockup。

| 阶段 | 提交 | 产品树 digest | 文件数 |
| --- | --- | --- | --- |
| Before | `3fd5bd2ae4c49bba22986995584710bb5ebd1d7d` | `1d5e70c32548cb19972c09e0f3133a393d287217fb3a4d72a29c3f7063bc0e54` | 183 |
| After | `de6a05c7f0b8bfffacd372fd17dc4a64ba3a894b` | `379218de5a754a0d763e61f195cc20e8731ccdc58389da8514c5d53b9bed040a` | 184 |

After 产品提交包含本次提示的产品实现（`src/app/pwa-update-prompt.ts`、
`src/app/pwa-update.ts` 订阅接口、`src/app/app.ts`、`src/app/pwa.ts`、
`src/main.ts`、`src/styles/app.css`）与对应单测、预算文档数字，不包含后续
`evidence/plan-2111/` 证据与 `tests/unit/evidence-plan-2111.test.ts` 守卫提交。

## 采集环境与场景

- **固定容器**：
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）；`source=container`、`target=desktop`、`engine=chromium`、
  Playwright `1.64.1`、Chromium headless `156.0.8078.80`、Node `v26.13.0`、
  `dpr=1`、`colorScheme=dark`、`reducedMotion=reduce`、`locale=zh-CN`、
  `timezone=UTC`。
- **同一等待更新场景**：两阶段都在应用脚本执行前用 `addInitScript` 替换
  `navigator.serviceWorker`：`register('./sw.js')` 解析为一个带真实
  `installed` 等待 worker（`state: 'installed'`、`postMessage`）的注册对象，
  `controller` 非空，`postMessage` 与生命周期事件被记录。生产构建自身的
  `registerPwa()`、更新控制器、`main.ts` 接线、提示组件与外壳渲染都原样
  运行，没有替换任何页面 DOM 或 CSS；这里只是用确定性的浏览器 Service
  Worker 入口在静态预览中构造「等待中的新版本」状态，避免依赖第二份真实
  Service Worker 版本的发布顺序。
- **场景**：每个阶段在相同上下文参数下打开两个真实路由——`#/`（大厅，
  验证提示不与顶栏「设置」入口及可见交互卡片/链接重叠）与
  `#/games/minesweeper`（扫雷，验证提示不与 announcer 与游戏主要操作控件
  重叠）。After 等待 `[data-testid="pwa-update"]:not([hidden])`；两阶段都
  等待对应路由首屏与 `.site-nav [data-testid="enter-settings"]`。截图前统一
  调用 `settleCapturePaint` 与 `captureStableBytes({ animations: 'disabled' })`。
- **视口**：桌面 `1440×1000` 与窄屏 `320×640`，均为视口截图
  （`fullPage: false`），PNG 尺寸与视口逐项断言相等。

## 实测截图与 sha256

| 文件 | 阶段 | 场景 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-hub-1440x1000.png` | Before | 大厅 | 1440×1000 | 378968 | `eb3ff08bb2aed4865be5aa1cdd69fffed64b5d551305743304e8d8523ccfd4b9` |
| `before-game-1440x1000.png` | Before | 扫雷 | 1440×1000 | 261388 | `5f3ba00270270b4c59dfcfba5cf75aae5e01d8ef63fd62072ff2c6d3a48752e6` |
| `before-hub-320x640.png` | Before | 大厅 | 320×640 | 136075 | `f277d9e65e9b17f7198f2b315ad9fc32421ae03a27ddb16718b49c0cb6a5aee0` |
| `before-game-320x640.png` | Before | 扫雷 | 320×640 | 96688 | `6b29c5bba60123af48a2ccc9bbc786ebc800be794ed9e19fd7f0828bdf372fd1` |
| `after-hub-1440x1000.png` | After | 大厅 | 1440×1000 | 391759 | `2d7416e947829cc7be65cf231c5912427df98882b893f453615121717e8e34ad` |
| `after-game-1440x1000.png` | After | 扫雷 | 1440×1000 | 293011 | `deaddd591e9f54fb8e9f9616a9e2e18fd02f8c76fede87713d1a0d3689f7358d` |
| `after-hub-320x640.png` | After | 大厅 | 320×640 | 143636 | `e6d29171ae472f1e218d15580d534ce9ee0800614bd7fdc7ce6dceb29552d828` |
| `after-game-320x640.png` | After | 扫雷 | 320×640 | 112470 | `f8f16a94b6f2200236aa9f44c5dcd947cab2fb7174cbd3d72dcf28a88e92c4d0` |

四组同场景 Before / After 对照（大厅与扫雷 × 两个视口）都可见差异：Before
没有提示，After 在顶栏下方、路由视图上方出现含「新版本已就绪」、两个按钮的
提示条。所有 8 张截图都通过了逐张 DOM、布局、可访问性、触控目标与重叠断言，
全部断言汇总在 `capture-report.json` 的 `screenshots[].assertions` 与顶层
`assertions`。

## Before / After 断言范围

- **Before**：不存在 `[data-testid="pwa-update"]`，页面正文不含「新版本已就绪」，
  普通外壳与顶栏「设置」入口可见，扫雷路由的 announcer 存在；无横向滚动、
  无 pageerror / console.error、页面自身零 fetch/XHR/WebSocket。
- **After**：`[data-testid="pwa-update"]` 存在、可见且未 hidden，正文与
  `data-testid="pwa-update-message"` 含「新版本已就绪」；容器是带 `aria-label`
  的 `region`（不是 `dialog`、无 `aria-modal`），位于 `.site-header` 与 `#view`
  之间；消息节点 `role="status"` 且 `aria-live="polite"`；两个按钮是原生
  `<button type="button">`、初始可用、可 Tab 聚焦、无 `autofocus`，文本分别为
  「刷新升级」与「稍后」；出现后焦点不在提示内。
- **布局**：8 张截图的 `document.documentElement.scrollWidth <= clientWidth + 1`，
  320×640 无横向滚动；提示矩形不与顶栏「设置」入口、扫雷 announcer 以及
  `#view` / `.site-header` 内全部可见交互控件矩形重叠；两个按钮命中区域都
  ≥44×44 CSS px。
- **交互（After，每个场景 × 视口各跑一次）**：点「稍后」只隐藏提示，不向
  waiting worker 发消息、不改 URL；刷新页面后若等待更新仍在，提示再次出现；
  点「刷新升级」按钮立即禁用并向 waiting worker 只发一条
  `{ type: 'PWA_SKIP_WAITING' }`；全程零页面 fetch/XHR/WebSocket、无
  pageerror / console.error。只刷新一次由控制器单测
  `tests/unit/pwa-update.test.ts` 与 `tests/unit/pwa-update-prompt.test.ts`
  覆盖（`controllerchange` 后恰好一次 reload）。

## 复现

在宿主展开两棵固定产品树并复用共享依赖，然后在固定容器内构建并截图：

```bash
mkdir -p .plan/plan-2111-before .plan/plan-2111-after
git archive 3fd5bd2ae4c49bba22986995584710bb5ebd1d7d | tar -x -C .plan/plan-2111-before
git archive de6a05c7f0b8bfffacd372fd17dc4a64ba3a894b | tar -x -C .plan/plan-2111-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2111/capture.mjs
```

采集脚本默认使用 `4796` 预览端口（Before）与 `4797`（After）；可用
`PREVIEW_PORT` 覆盖起始端口。脚本声明唯一固定采集目标 `desktop`，支持
`--print-capture-targets` 输出声明；全部采集与断言在写入前完成，每张 PNG 与
`capture-report.json` 分别用同目录临时文件 + rename 原子替换，断言失败时不会
写入任何证据；写入阶段若文件系统出错，仍可能留下部分文件。

## 已知边界

- 证据通过页面脚本前的确定性 `navigator.serviceWorker` 入口构造「等待中的
  新版本」，覆盖生产构建真实的提示渲染与外壳接线；真实 Service Worker 的
  三端更新流程由后续子任务 t2 的 e2e 覆盖。
- 这两张窄屏截图是固定视口下的真实 Chromium 渲染，不是实际移动设备截图。
- 证据只覆盖桌面 Chromium 固定容器环境与 `reducedMotion=reduce`、暗色主题、
  默认提示状态；不声称覆盖亮色主题、系统 `no-preference` 或非默认偏好组合的
  像素级外观。
