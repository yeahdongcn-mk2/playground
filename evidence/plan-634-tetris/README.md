# #634 t1：俄罗斯方块终局遮罩接入共享「保存战报」Before / After

本目录是“俄罗斯方块结算遮罩接入共享保存战报动作”这一子任务的视觉证据。
Before 是任务基线 `origin/main`，After 是本分支的产品提交；两版使用同一个
游戏终局场景、同一组 Playwright 上下文、同一视口与主题。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `b4d55eb96cf15a944fa85616067ed738c7eaffba`（任务开始时 `origin/main`） | `8e654921b8a435e1298187ab5a0cae350f34f438`（本分支产品提交） |
| 场景 | `#/games/tetris?debug=1&board=…`：20×10 棋盘全部填满，首块生成即碰撞，进入 `gameover` 终局遮罩 | 同左 |
| 终局遮罩 | `GAME OVER` / 「堆到顶了」/ 本局分数 / 「再来一局」 | 同左，并在「再来一局」下方追加「保存战报」 |
| 视口 | 1440×1000、320×640（DPR 1） | 同左 |
| 主题 | 深色（`colorScheme: dark`），`reducedMotion: reduce`，`locale: zh-CN` | 同左 |
| 渲染 | 各自 `dist/` 静态预览 + Chromium headless，视口截图（非整页） | 同左 |
| 保存战报按钮 | 不存在（`data-testid="report-save-button"` 计数 0） | 恰好 1 个，完整位于终局遮罩与首屏内 |

Before / After 的差异只来自 `src/games/tetris/` 的产品代码与 CSS；场景 URL、
等待条件（`overlay-title` 为「堆到顶了」、`document.fonts.ready`、settle 400ms）、
视口、主题与截图参数完全相同。

## 截图

| 文件 | 版本 | CSS 视口 / PNG 尺寸 | DPR | sha256 |
| --- | --- | --- | --- | --- |
| `before-tetris-gameover-1440x1000.png` | Before | 1440×1000 / 1440×1000 | 1 | `a9ce00699af00a72e249321c92c313fe5e5aa42a4ce0cf7f8d1ede6ef96fed33` |
| `after-tetris-gameover-1440x1000.png` | After | 1440×1000 / 1440×1000 | 1 | `3720685645368f99c306d08576644ddc1058b9613b6158739f289eed13d98fed` |
| `before-tetris-gameover-320x640.png` | Before | 320×640 / 320×640 | 1 | `7f27fc37e8cfef33b0f9c6defc153ee643a23c2c3fa8ba1fbe69da9cb1ddbaaa` |
| `after-tetris-gameover-320x640.png` | After | 320×640 / 320×640 | 1 | `55d43e1c91e09e8ed0a4a7d244307b2d2819956fd6e9423f95c78eb29246a06b` |

桌面 1440×1000：

![Before 1440x1000](before-tetris-gameover-1440x1000.png)

![After 1440x1000](after-tetris-gameover-1440x1000.png)

窄屏 320×640：

![Before 320x640](before-tetris-gameover-320x640.png)

![After 320x640](after-tetris-gameover-320x640.png)

## 几何断言

采集脚本对每张图先读取终局遮罩内按钮的 `getBoundingClientRect()`，把 PNG 写到
`<最终名>.tmp`，只有以下条件全部满足后才把临时文件 rename 为最终名；断言失败时
不会覆盖仓库里已有的证据：

- Before 的保存按钮计数必须为 0；After 必须恰好为 1。
- After 的「再来一局」与「保存战报」都必须完整位于 320×640 / 1440×1000 首屏
  （`top >= 0` 且 `bottom <= innerHeight`），且未被 stage 的 `overflow: hidden`
  裁切。
- 按钮高度必须 ≥ 44px（触控目标），`min-height` 计算值为 `44px`。
- 320 宽下 `documentElement.scrollWidth == clientWidth`，页面不横向滚动。
- PNG 尺寸必须等于视口尺寸。

| 视口 | 按钮 | 盒子（宽×高） | 首屏内 | sha 对应版本 |
| --- | --- | --- | --- | --- |
| 1440×1000 | 再来一局（Before） | 270×45.55 | 是 | `a9ce0069…` |
| 1440×1000 | 再来一局（After） | 270×45.55 | 是 | `37206856…` |
| 1440×1000 | 保存战报（After） | 270×45.55 | 是 | `37206856…` |
| 320×640 | 再来一局（Before） | 149.59×45.55 | 是 | `7f27fc37…` |
| 320×640 | 再来一局（After） | 149.59×45.55 | 是 | `55d43e1c…` |
| 320×640 | 保存战报（After） | 149.59×45.55 | 是 | `55d43e1c…` |

320×640 实测：`scrollWidth = clientWidth = 320`；After「保存战报」盒子
`top = 556.14`、`bottom = 601.69`，完整在 640 高的首屏内。
1440×1000 实测：`scrollWidth = clientWidth = 1440`。

## 复现

两棵树各自构建并由静态服务器提供 `dist/`（hash 路由，无需 SPA 回退）：

```sh
# Before：任务基线 worktree
git worktree add /path/to/baseline b4d55eb96cf15a944fa85616067ed738c7eaffba
cd /path/to/baseline && npx vite build
python3 -m http.server 4191 -d dist

# After：本分支
npx vite build
python3 -m http.server 4190 -d dist

# 采集（在本分支仓库根目录执行）
node evidence/plan-634-tetris/capture-tetris.mjs \
  --before http://127.0.0.1:4191 \
  --after http://127.0.0.1:4190 \
  --out evidence/plan-634-tetris
```

脚本把尺寸、sha256、按钮盒子与 scroll 宽度以 JSON 打印到 stdout；脚本自身断言
Before 无保存按钮、After 有明显的保存按钮与上述几何条件，全部通过后才发布 PNG。

## 局限

- 本目录证据由宿主 Chromium headless 采集（与既有 `evidence/plan-*` 目录一致），
  不是 `docs/screenshots/` 的固定容器清单，因此只用于这一子任务的人工对比。
- PNG 的 sha256 是本次提交字节的记录；脚本保证场景/状态/几何一致，不承诺跨次
  逐字节相同（Phaser 画布与 `backdrop-filter` 合成存在宿主负载相关的细微差异）。
- 未更新 `docs/screenshots/` 历史截图；按任务要求证据只放在本目录。
