# 俄罗斯方块续玩入口 Before / After 真实视觉证据（Issue #1568 t2）

本目录是 Issue #1568 t2「俄罗斯方块视图接入续玩存档、开始前续玩/重开入口」的
真实浏览器 Before / After 证据。所有 PNG 都由固定 Playwright 容器中的真实
Chromium headless 对两棵固定产品树构建后的页面拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71`（`2cbf6dae`，任务
  指定的 main 基线）。该提交尚未接入共享续玩存档：同一普通局走几步后刷新，页面
  回到只有「开始游戏」的准备界面，`localStorage` 中不存在
  `playground:v1:tetris.run`。
- **After 改动 commit（产品提交）**：`80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687`
  （`80b9fd3a`，本任务最终产品提交；包含接入 #1568/t0 `run-state.ts` 契约的俄罗斯方块续玩改动、可续玩 ready 输入回归修复与最终预算基线）。普通局开始后立即写入
  `playground:v1:tetris.run`，走几步再刷新，开始前遮罩保留
  `[data-testid="overlay-actions"]` 与唯一的 `[data-action="primary"]`，主按钮
  显示「继续上一局」并带 `data-testid="run-resume"`，旁边出现可点的
  `data-testid="run-discard"`「重新开始」。
- **证据提交 revision**：`339b38735840113b4fa73afa4a179919014ae34b`（本目录提交的固定 revision，下面是该 revision 的固定链接）。

## 固定 revision 证据链接

- [Before 桌面 1440×1000](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/t2-tetris/before-tetris-resume-1440x1000.png)
- [Before 手机 320×640](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/t2-tetris/before-tetris-resume-320x640.png)
- [After 桌面 1440×1000](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/t2-tetris/after-tetris-resume-1440x1000.png)
- [After 手机 320×640](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/t2-tetris/after-tetris-resume-320x640.png)
- [采集报告 capture-report.json](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/t2-tetris/capture-report.json)
- [采集脚本 capture.mjs](https://github.com/yeahdongcn-mk2/playground/blob/339b38735840113b4fa73afa4a179919014ae34b/evidence/plan-1568/t2-tetris/capture.mjs)
- 源码固定 revision：[Before `tetris-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71/src/games/tetris/tetris-view.ts) · [After `tetris-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687/src/games/tetris/tetris-view.ts)

## 同一场景与采集环境

两阶段使用同一固定容器镜像、同一真实 Chromium `156.0.8078.80`、同一场景、主题、
语言与时区：

- 视口：桌面 `1440×1000`、手机 `320×640`，`deviceScaleFactor: 1`，桌面上下文。
- 主题与环境：`colorScheme: dark`（深色）、`reducedMotion: reduce`、`locale: zh-CN`、
  `timezone: UTC`；截图为视口截图（`fullPage: false`）。
- 场景：打开 `#/games/tetris?debug=1&seed=424242&piece=T`，等待真实 `ready`；点击
  主按钮开局进入 `running`；依次按 `ArrowLeft`、`ArrowRight`、`ArrowDown`、`Space`
  （硬降锁块）走几步；随后 `page.reload()` 重载，等待真实 `ready` 态稳定后截图，
  **不点击**「继续上一局」。
- 存档状态：Before 无 `tetris.run`；After 重载后
  `playground:v1:tetris.run` 仍保留普通模式（`mode: "normal"`）的未完成局，
  包含 `engine.status: "running"`、`boardLocked: 4`、`difficulty: "normal"`、
  `roundSeed: 424242` 与场景时序快照。截图前不会触发续玩，因此画面是开始前入口本身。
- 两棵树分别由固定归档展开后 `vite build` + PWA 生成，再由 `vite preview` 提供；
  不使用 mock 页面或静态 HTML。固定归档树与产品树 digest 记录在
  [`capture-report.json`](./capture-report.json)：

| 阶段 | 产品 commit | 产品树 sha256 | 文件数 |
| --- | --- | --- | --- |
| Before | `2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71` | `1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480` | 161 |
| After | `80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687` | `96e05722a6bd42afc6d4e06a9ef1785226c6a0acd82568ead18b143069688674` | 165 |

## 结果与断言

`capture-report.json` 中每次截图均已断言通过（无 `console.error` / `pageerror`）：

- Before 桌面与手机：就绪遮罩只有「开始游戏」，`data-testid="run-resume"` 与
  `data-testid="run-discard"` 均不存在，`playground:v1:tetris.run` 不存在；无横向滚动。
- After 桌面与手机：主按钮文案「继续上一局」且带 `data-testid="run-resume"` 与
  `data-action="primary"`，仍只有一个主按钮；旁边存在「重新开始」
  `data-testid="run-discard"`（`data-action="discard"`）；`overlay-actions` 结构保留。
- 布局几何：桌面两按钮 270×45.55px，手机 320×640 下两按钮 149.59×45.55px，均在
  `x=85.2..234.8` 内（无横向滚动），纵向分别位于 `y=497.23..542.78` 与
  `y=552.78..598.33`，相互重叠面积为 `0`，触控高度 ≥44px（45.55px）。
- 存档：After 重载后 `tetris.run` 存在且为普通模式未完成局（见上）；Before 基线
  尚无续玩存档实现，因此没有 `tetris.run` —— 这正是两组截图要展示的产品差异。

## 复采命令

先在宿主展开两棵固定归档树，再经固定容器入口采集（脚本只校验固定归档树，不读取
当前工作树产品源码）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1568-t2-before .plan/plan-1568-t2-after
git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1568-t2-before
git archive 80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687 | tar -x -C .plan/plan-1568-t2-after
npm run screenshots:container -- evidence/plan-1568/t2-tetris/capture.mjs
```

本目录随任务一起提交；不改产品源码、e2e 或生成计数。
