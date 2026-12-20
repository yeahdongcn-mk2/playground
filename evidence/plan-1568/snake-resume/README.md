# 贪食蛇续玩存档 Before / After 视觉证据（Issue #1568 / t1）

本目录是 Issue #1568 任务 t1 的真实浏览器 Before / After 视觉证据：贪食蛇普通局走几步后刷新页面时，开始前 READY 遮罩从旧版只有「开始游戏」变为可续玩的「继续上一局」与「重新开始」双入口，同时 `snake.run` 中保存的上一局保持原样，点击「继续上一局」后才恢复同一局。所有截图均由固定 Playwright 容器内的真实 Chromium headless 对两棵固定产品树构建后的页面拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71`（`2cbf6dae`，main 基线）— 旧 [`snake-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/snake/snake-view.ts) / [`snake.css`](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/snake/snake.css)。该基线没有共享续玩存档 `src/share/run-save.ts`，也没有贪食蛇引擎的 `snapshot/fromSnapshot` 与场景时序快照；刷新后只显示旧的「开始游戏」入口，HUD 为 0 分、长度 3，且不会写入 `snake.run`。
- **After 产品提交**：`80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687`（`80b9fd3a`，本任务最终产品提交，包含贪食蛇续玩接入与评审修复，以及俄罗斯方块续玩接入和最终预算基线）— 新 [`snake-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687/src/games/snake/snake-view.ts)、[`snake.css`](https://github.com/yeahdongcn-mk2/playground/blob/80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687/src/games/snake/snake.css)、[`run-state.ts`](https://github.com/yeahdongcn-mk2/playground/blob/80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687/src/games/snake/run-state.ts) 与 [`snake-view.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687/src/games/snake/snake-view.test.ts)。续玩读写接入共享 `run-save` 与贪食蛇 `run-state` 契约，校验入口为 `parseSnakeRunState`。刷新后开始前界面仍是 `ready` 状态和 0/3 的新局 HUD，保存的 `snake.run` 不被覆盖；READY 遮罩保留 `[data-testid="overlay-actions"]` 与单个 `[data-action="primary"]`，主按钮改为带 `data-testid="run-resume"` 的「继续上一局」，旁边是 `data-testid="run-discard"` 的「重新开始」。点击继续后恢复引擎状态、分数、难度档、暂停 / 运行状态与场景计时；点击重新开始会清除旧存档并立刻开始新一局（新局运行时再写入新的 `snake.run`，测试断言旧进度被替换）。
- 采集脚本：[`capture.mjs`](./capture.mjs)
- 采集报告（逐项断言、几何、存档摘要、PNG 尺寸 / 字节 / sha256）：[`capture-report.json`](./capture-report.json)

## 固定产品树与源码锁定

两棵产品树都在构建前由 `capture.mjs` 校验关键源码 sha256 与特性标记：Before 必须缺少共享存档与快照 API，After 必须包含共享存档、`run-state.ts` / `parseSnakeRunState`、`fromSnapshot` 与续玩/重开入口。任一漂移或缺失都会在构建前失败，不会覆盖现有 PNG 与报告。

| 阶段 | 产品提交 | 简短 | `snake-view.ts` sha256 | `snake.css` sha256 | `engine.ts` sha256 | 共享 `run-save.ts` |
| --- | --- | --- | --- | --- | --- | --- |
| Before | `2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71` | `2cbf6dae` | `45863f2004b5c22fbf4d3fa71b53e6237fb9761c97e593207d743fb33fb2b554` | `631123bc19648f2d747bfa412d5b8d728c1758132989f7909e0313717cd0b4da` | `2039cd1296b07f94467fd2ab9e0fc2ebeb621073787ab8a198ae89febe40e6a4` | 不存在 |
| After | `80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687` | `80b9fd3a` | `fb53a263b7cd31744537a3c2026242199708b97856b9b982f8846ea208004b01` | `f7fe2bd0383b0b8ed043351993e658b84457f0c599f3c623ba35c7c24a9a67d4` | `ebcf2e8f4b8554b2a0ab87c21eb239cbbb29e92db3f0573689a248b8877f774d` | 存在 |

After 截图由 `80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687` 的完整产品树构建；本目录后续提交只更新证据说明，不改变截图。该产品提交包含评审修复：续玩时在 `snake-view.ts` 内用 scene 公开构造器重建场景并挂到同一 Canvas 运行时（不改 `scene.ts`），以及续玩提示下方向输入守卫与调试固定 tick 接线测试；Before / After 已从最终产品提交重新采集，READY 首屏、按钮几何、`snake.run` 等待行为与对照断言全部通过。

## 固定证据提交链接

证据文件提交 revision：`339b38735840113b4fa73afa4a179919014ae34b`（`339b3873`，本目录 PNG / 报告 / 脚本的固定 revision；之后仅可能更新本 README 的链接说明，不改变构建产物与截图）。

- [Before 桌面 1440×1000](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/snake-resume/before-snake-resume-1440x1000.png)
- [Before 手机 320×640](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/snake-resume/before-snake-resume-320x640.png)
- [After 桌面 1440×1000](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/snake-resume/after-snake-resume-1440x1000.png)
- [After 手机 320×640](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/snake-resume/after-snake-resume-320x640.png)
- [采集报告 capture-report.json](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/snake-resume/capture-report.json)
- [采集脚本 capture.mjs](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/snake-resume/capture.mjs)

## 采集环境与同一场景

- **采集环境**：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`）内真实 Chromium headless `156.0.8078.80`；`source=container`、`target=desktop`、`engine=chromium`、DPR 1、`theme=dark`、`reducedMotion: reduce`、`zh-CN`、UTC；视口截图（`fullPage: false`）。
- **同一场景**：两阶段都在相同视口（1440×1000 与 320×640）、相同主题与 locale 下打开 `#/games/snake?debug=1&food=11,10&seed=7&ticks=3`，按空格开始普通局，固定推进 3 tick（得分 10、长度 4、normal 最高分 10 已落盘），然后 `reload()` 回到开始前 READY 遮罩再截图；两棵树除各自产品代码外使用同一采集脚本与参数。
- **存档状态**：Before 基线不写 `snake.run`（报告中断言 `before-no-run-save`）；After 在刷新前写入完整的 `snake.run` envelope（version 1、mode normal、引擎状态 running、score 10、长度 4），刷新后等待玩家选择期间不写入或覆盖 `snake.run`：报告断言其摘要字段仍为运行态、score 10、长度 4 等，`snake-view.test.ts` 另有断言确认等待期间该存储值逐字节不变。

## 断言与结果摘要

- Before 桌面 / 手机：READY 遮罩只有「开始游戏」主按钮，无 `run-resume` / `run-discard`，无 `snake-overlay-actions--resume`，HUD 0 分 / 长度 3 / 最高分 10，无横向滚动；320×640 主按钮高度 45.55px。
- After 桌面 / 手机：READY 遮罩主按钮文案为「继续上一局」（`data-testid="run-resume"`，仍是唯一 `[data-action="primary"]`），旁边新增「重新开始」（`data-testid="run-discard"`）；`overlay-actions` 保留原 testid 并附加 `snake-overlay-actions--resume`；HUD 保持新局 0 分 / 长度 3 / 最高分 10，调试接缝状态仍为 `ready`；`snake.run` 摘要字段保持原样（逐字节不变由单元测试断言）。
- 320×640 下两按钮同一行并排、互不遮挡、不超出卡片与视口：续玩按钮 106×44.02px，重新开始按钮 106×44.02px，均 ≥44px；页面无横向滚动。桌面两按钮各 150×45.55px。这些真实几何来自本采集报告；CI 单测静态断言 CSS 的网格与 44px 规则，刷新后的续玩入口与 320×640 布局另由共享 `tests/e2e/snake-resume-cases.ts` 在桌面 Chromium、Pixel 7 与 mobile-webkit 三套项目运行 e2e 断言（在 320×640 断言无横向滚动、两按钮完整位于视口内且互不重叠、触控高度 ≥44px）。

| 文件 | 阶段 | 视口 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| [`before-snake-resume-1440x1000.png`](./before-snake-resume-1440x1000.png) | before | 1440×1000 | 1440×1000 | 373260 | `af2ce9fe4b1b6877c0bf0ab55d7594096bf594371f404751b6244cf890abfc80` |
| [`before-snake-resume-320x640.png`](./before-snake-resume-320x640.png) | before | 320×640 | 320×640 | 124559 | `61826628880617c7cd364c21a9cd70c9ffa30e79e93c503b881fa3fe80a9dfb7` |
| [`after-snake-resume-1440x1000.png`](./after-snake-resume-1440x1000.png) | after | 1440×1000 | 1440×1000 | 373189 | `49d305cef28eaf96a04fbdb03928e918fba91864c9701b0319f8090985c6dac7` |
| [`after-snake-resume-320x640.png`](./after-snake-resume-320x640.png) | after | 320×640 | 320×640 | 125045 | `e6c3326d109daef6a7c04dfe97b5380692d7dba30c603f6abdebe3e10efe93a0` |

## 复采命令

先在宿主展开两棵固定归档树，再经固定容器入口采集（脚本只校验固定归档树，不读取当前工作树产品源码）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1568-snake-resume-before .plan/plan-1568-snake-resume-after
git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1568-snake-resume-before
git archive 80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687 | tar -x -C .plan/plan-1568-snake-resume-after
npm run screenshots:container -- evidence/plan-1568/snake-resume/capture.mjs
```

`.plan/` 已在 `.gitignore` 中，两棵展开的归档树与临时产物都不入库。本目录只保存 Before / After PNG、`capture.mjs`、`capture-report.json` 与 README。
