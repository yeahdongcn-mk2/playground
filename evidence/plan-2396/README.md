# settings.textScale 正文大小档位 Before / After 证据（Issue #2396 / PR #2404）

本目录是 PR #2404（Issue #2396 第 0 条子任务 t1）的真实 Before / After 证据：
该 PR 把 `settings.textScale`（`normal` / `large` / `xlarge`）的生效档位镜像到
`html[data-text-scale]`，并在 `src/styles/app.css` 中把三档分别映射为
16 / 20 / 24 px 根字号。设置页当前尚未提供正文大小控件，因此证据在页面脚本
运行前写入 `localStorage['playground:v1:settings.textScale'] = 'large'`，用真实
应用启动流程对比两个固定 revision 的渲染结果。

为保持 PR #2404 的 diff 只包含 t1 声明范围内的 16 个文件，本证据文件单独提交在
分支 `agent/plan-2396-evidence`，PR 描述以固定 commit SHA 的 blob 链接引用。

## 固定 revision

| 阶段 | 提交 | 说明 |
| --- | --- | --- |
| Before | `e19ec7b47f88469db7aab93b812c864f5dc37e85` | 基线 `main`：应用不识别 `settings.textScale`，也不写 `html[data-text-scale]`，根字号保持 16px |
| After | `525bf224e9fd32c3114a3c3f83a4cfb94effe3c3` | PR #2404 产品提交（产品树与 PR 当前 head 逐字节一致）：`data-text-scale="large"`，根字号 20px |

## 采集环境与场景

- 通过仓库固定容器入口
  `npm run screenshots:container -- evidence/plan-2396/capture.mjs` 在
  `playground-capture:v1.64.1-noble`
  （`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，
  `linux/amd64`）内的真实 Chromium 中采集，两棵产品树由 `git archive` 展开并在
  容器内各自执行 `vite build`。
- 两份截图的场景、视口、主题与状态完全一致：Chromium 桌面 1440×1000、DPR 1、
  dark 主题、zh-CN、UTC、reduced motion，启动前
  `localStorage['playground:v1:settings.textScale'] = 'large'`。
- 路由：`#/`（大厅）与 `#/settings`（设置页）。

## 截图与实测状态

| 场景 | 路由 | Before 截图（根字号 16px、无 `data-text-scale`） | After 截图（根字号 20px、`data-text-scale="large"`） |
| --- | --- | --- | --- |
| 大厅 | `#/` | `before-hub-1440x1000-large.png` | `after-hub-1440x1000-large.png` |
| 设置页 | `#/settings` | `before-settings-1440x1000-large.png` | `after-settings-1440x1000-large.png` |

- Before 两张截图：`document.documentElement.dataset.textScale === undefined`，
  `getComputedStyle(document.documentElement).fontSize === "16px"`，且应用忽略
  预置的 `large` 档位（与默认状态一致）。
- After 两张截图：`dataset.textScale === "large"`，
  `getComputedStyle(document.documentElement).fontSize === "20px"`，rem 基准的
  界面字号随根字号放大；两档均无横向滚动（`scrollWidth === clientWidth === 1440`）。
- `capture-report.json` 记录每张截图的字节数、sha256、实测状态与全部断言
  （`problems: []`）；`capture.mjs` 是可复现的采集脚本。
