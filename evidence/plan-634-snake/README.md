# #632 重落 #634 贪食蛇「保存战报」Before / After 证据

PR 用户可见的改动只有一处：贪食蛇终局遮罩（`status` 为 `gameover` / `won`）在
「再来一局」旁新增共享「保存战报」按钮。本目录保存同一场景、同一视口下的
Before / After 截图，供 PR 描述直接引用。

- **Before（baseline）**：`main` @ `b4d55eb96cf15a944fa85616067ed738c7eaffba`（独立 worktree 的 production build，
  不含本分支改动；此时仓库已合入共享保存动作与摘要，但贪食蛇尚未接线）
- **After（changed revision）**：`agent/plan-632-run2-t0` 的产品提交 `12cd5cdd`
  （重落 PR #659 的贪食蛇接线；`src/games/snake/snake-view.ts` 与 `snake.css`
  和 `agent/plan-634-t0` @ `d69ea00287eec04a5563483e36531b0addb7f38e` 逐字节相同，
  测试在同目录的 `snake-view.test.ts` 上加强；之后若再提交，只改文档、本
  `evidence/` 目录与流程产物，不改 UI 代码）
- **场景**：`#/games/snake?debug=1&food=0,0` → 点「开始游戏」→ 按 `↑` 撞上顶墙
  → 终局遮罩「撞上了」，得分 0。Before 与 After 用同一操作序列。
- **视口与主题**：1440×1000 与 320×640，DPR 1，Chromium，深色主题，
  `reducedMotion=reduce`；截图为视口截图（非 fullPage），所以 PNG 尺寸就是视口尺寸。

| 状态 | 1440×1000 | 320×640 |
| --- | --- | --- |
| Before（`b4d55eb96cf15a944fa85616067ed738c7eaffba`） | [`before-desktop.png`](./before-desktop.png) | [`before-mobile.png`](./before-mobile.png) |
| After（`12cd5cdd`） | [`after-desktop.png`](./after-desktop.png) | [`after-mobile.png`](./after-mobile.png) |

After 的两张图里「保存战报」完整可见，与「再来一局」并排；Before 中没有该按钮。

桌面 1440×1000：

![Before 1440x1000](./before-desktop.png)

![After 1440x1000](./after-desktop.png)

窄屏 320×640：

![Before 320x640](./before-mobile.png)

![After 320x640](./after-mobile.png)

## 文件尺寸与 sha256

| 文件 | 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- |
| `before-desktop.png` | 1440×1000 | 391842 | `dc10c472d67f6806cafba8f181e7e63344d1175d18e96bd15f0bd73689042a57` |
| `before-mobile.png` | 320×640 | 118920 | `7b50f9c4effddc1ee83a181d4b915b4a89e9758a0feb1be9a83829628a4dfd2c` |
| `after-desktop.png` | 1440×1000 | 393552 | `3d37f557be7997df95a4494d7a04d76ccfc2c14e633ec5462e10afdd76107571` |
| `after-mobile.png` | 320×640 | 120661 | `9db4d11170ec129b3d1124056fd1a3551ced7b3bb2baf4728a9848bc2c0c99c7` |

## 脚本核对的按钮与布局

[`capture.mjs`](./capture.mjs) 不只截图，还断言截图对应的状态：

- Before：`[data-testid="report-save-button"]` 数量为 0。
- After：恰好 1 个保存按钮；`aria-label` 含 `1080×1440`；按钮与「再来一局」
  都没有文字裁切（`scrollWidth/scrollHeight` 不超过 `clientWidth/clientHeight`）。
- 触控目标 ≥44px：

  | 视口 | 保存战报盒 | 再来一局盒 |
  | --- | --- | --- |
  | 1440×1000 | x=566, y=587.33, 150×45.55 | x=406, y=587.33, 150×45.55 |
  | 320×640 | x=164, y=436.16, 106×44.02 | x=50, y=436.16, 106×44.02 |

- 两个按钮都完整落在对应视口首屏内（`x/y + 宽高` 不超过视口）。
- 320×640 下 `document.documentElement.scrollWidth - clientWidth === 0`，
  页面不横向滚动。
- 两张 After 截图都在点击保存之前采集，与 Before 的「刚进入终局遮罩」状态一致；
  下载核对在截图之后单独点击触发，不会改变截图里的焦点、按钮或播报状态。
- After 点击保存按钮会真的产生下载：文件名含 `snake`，PNG 头尺寸为 1080×1440
  且非空（下载文件是临时产物，不提交）。

## 重落核对（2026-12-04）

本目录随 PR #659 的贪食蛇接线重落到当前 main（`9db41b39`）。Before 基线保持
`b4d55eb9`；After 产品提交为 `12cd5cdd`，其中 `snake-view.ts` 与 `snake.css` 和
PR #659 的 `d69ea002` 逐字节相同（测试文件在本分支加强）。对这一版 production build
重跑 `--mode after` 采集到临时目录（不覆盖仓库 PNG），两张 After 图的 sha256 与上表逐字节一致：

- `after-desktop.png`：`3d37f557be7997df95a4494d7a04d76ccfc2c14e633ec5462e10afdd76107571`
- `after-mobile.png`：`9db4d11170ec129b3d1124056fd1a3551ced7b3bb2baf4728a9848bc2c0c99c7`
- 下载核对：`report-card-snake-<timestamp>.png`，PNG 头 `1080×1440`，118,618 字节。
- 按钮盒、44px 触控、320×640 首屏与零横向滚动断言均与上表一致（`RESULT: PASS`）。

## 复现方式

先准备两份 production build（都不要在 main 工作树上直接改代码）：

```bash
# Before：main 基线（b4d55eb96cf15a944fa85616067ed738c7eaffba）
git worktree add --detach "$HOME/dsh-3090/work/plan-634-baseline-0-000000000000" b4d55eb96cf15a944fa85616067ed738c7eaffba
cd "$HOME/dsh-3090/work/plan-634-baseline-0-000000000000"
npm run deps:worktree
npm run ci:container -- --steps build
npm run preview -- --host 127.0.0.1 --port 4398 --strictPort

# After：本分支产品提交 `12cd5cdd`（其后只改文档/证据的提交不影响 UI）
cd "$HOME/dsh-3090/work/plan-632-implement-0-affd0eea9772"
npm run ci:container -- --steps build
npm run preview -- --host 127.0.0.1 --port 4399 --strictPort
```

然后在仓库根目录分别采集（`out-dir` 默认就是本目录）：

```bash
node evidence/plan-634-snake/capture.mjs --mode before --base-url http://127.0.0.1:4398
node evidence/plan-634-snake/capture.mjs --mode after  --base-url http://127.0.0.1:4399
```

脚本以 `RESULT: PASS` 和退出码 0 结束；任一断言失败会打印 `FAIL:` 并返回非零。
两次采集使用同一个脚本、同一浏览器参数与同一操作序列，因此四张 PNG 可以直接对照。

## 范围说明

- 只接线贪食蛇自己的终局遮罩；没有改 `src/games/report-save-action.*`、
  引擎、最高分存储、`docs/screenshots/` 历史截图或其他游戏。
- 证据只覆盖 Chromium 的桌面与 320×640 视口，本目录不声称覆盖 WebKit 或真机截图。
  仓库既有的 `tests/e2e/snake.mobile.webkit.spec.ts` 覆盖贪食蛇手机端操作与终局重开，
  但尚未对「保存战报」按钮做 WebKit 断言；该矩阵由 #632 的三项目 e2e 子任务补齐。
