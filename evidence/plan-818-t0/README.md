# 扫雷终局层窄屏修复 Before / After（Issue #818 / 子任务 0）

本目录保存 #818 第 0 条子任务的证据：默认 9 × 9 扫雷从结算点「发起挑战」，在全新页面重放同一局后，带 `challenge-compare-view` 的终局结算卡在 Before（修复前）与 After（修复后）的同一场景、同一视口下的真实截图。

## 对照口径

- 游戏与局面：扫雷默认 9 × 9 / 10 雷 / `firstClickSafe`，seed `1`，首击 `(8, 8)`。debug 固定雷区让挑战者这一局立即胜利；挑战链接记录 `{ difficulty: "easy" }` 与 seed `1`，重放页按同一 seed 和首击重新布雷，再翻开全部安全格获胜。
- Before：基线 `a3817a69`（本修复前的提交）构建的 `.plan/plan-818-t0-before`。结算 overlay 仍是舞台内 `position: absolute`。
- After：本分支提交 `22570e3b` 的当前树（评审修复提交；终局渲染与 `cf7c221b` 相同，评审修复只给选择器加终局限定与 `:not([hidden])`，之后提交删除本目录）。终局 overlay 为 `position: fixed`、覆盖视口、可纵向滚动，窄屏下压缩卡片内边距和动作间距。
- 两版流程完全相同：打开 debug 局面 → 胜利 → 点「发起挑战」→ 从只读链接字段读出真实挑战链接 → 在新 page/context 打开 → 重放获胜 → 截图。区别只有被测试的 CSS。
- 截图条件：容器内真实 Chromium headless；`1440×1000` 与 `320×640` 两个视口，均 DPR 1、深色主题、`reducedMotion: reduce`、`zh-CN`；`goto` 等 `networkidle`，等 `document.fonts.ready`，结算可见后再等 300 ms；四张图都不滚动页面（`scrollY = 0`）。

## 文件与 sha256

| 文件 | 版本 | 场景 | CSS 视口 / PNG 尺寸 | DPR | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-1440x1000.png` | Before | 9×9 挑战结算 + 比较块 | 1440×1000 / 1440×1000 | 1 | `b0b904368f15c39582ae5cb885ecefaa32b76f1ad8a3e84ce385ba3bf66755cc` |
| `after-1440x1000.png` | After | 9×9 挑战结算 + 比较块 | 1440×1000 / 1440×1000 | 1 | `86dcc42b375336414da2f37b6de171f455373e338dea45be8210f0a848073545` |
| `before-320x640.png` | Before | 9×9 挑战结算 + 比较块 | 320×640 / 320×640 | 1 | `50704f868edeab6f5c13ae85867e6b3a169083a12fc0334a0313f0c32a486747` |
| `after-320x640.png` | After | 9×9 挑战结算 + 比较块 | 320×640 / 320×640 | 1 | `bbb0ddf73987d38dfcc29f8b4a96fd7ac857bb16db27a2375e85f507ed369bcc` |

![Before 320×640：结算卡越出舞台，比较块落在首屏之外](before-320x640.png)

![After 320×640：结算卡与比较块完整落在首屏内](after-320x640.png)

![Before 1440×1000：结算卡越出舞台并压住下方面板](before-1440x1000.png)

![After 1440×1000：结算卡在视口层内居中](after-1440x1000.png)

## 实测几何（来自 `capture-report.json`）

| 视口 | Before | After |
| --- | --- | --- |
| 320×640 | overlay `absolute` / z-index 3；舞台 `y=201..521`；卡片 `y=218..849`（bottom > 640）；比较块 `y=518..828`（bottom > 640）；overlay `scrollHeight 647 > clientHeight 318`，需滚动 | overlay `fixed` / z-index 40；舞台 z-index 30；卡片 `y=31..609`；比较块 `y=286..596`；overlay `scrollHeight 640 = clientHeight 640`，无需滚动；`scrollY=0`，`scrollWidth=320` |
| 1440×1000 | overlay `absolute` / z-index 3；舞台 `y=192..692`；卡片 `y=209..782`，向下越出舞台 90px 并压住面板；比较块 `y=520..755` | overlay `fixed` / z-index 40；卡片 `y=214..786`，比较块 `y=525..759`，完整落在 1000px 视口内 |

两版都没有横向滚动（`scrollWidth = clientWidth`）。After 的 320×640 卡片底边 `609 ≤ 640`、比较块底边 `596 ≤ 640`，且 `document.elementFromPoint` 在卡片内命中的是 overlay 内的元素（`H2`），sticky 页眉没有盖住结算层。

## 复现

```sh
mkdir -p .plan/plan-818-t0-before
git archive a3817a69 | tar -x -C .plan/plan-818-t0-before
npm run deps:worktree
npm run screenshots:container -- evidence/plan-818-t0/capture.mjs \
  --after-commit 22570e3bbe8cd70f3b1423fe566b9e40526b4448
```

脚本在容器内用 Vite 分别构建 `.plan/plan-818-t0-before` 与当前树，在 4210 / 4211 端口 preview；只有四张图与全部断言都通过后，才会把 `.tmp` 文件重命名为正式 PNG，因此失败运行不会覆盖已提交证据。容器没有 git 时 `--after-commit` 必需；不在容器里运行时 `CAPTURE_IMAGE_DIGEST` 会记为 `host`，哈希不同。

相关校验：

```sh
npx vitest run src/games/minesweeper/view.test.ts
npm run ci:container -- --steps typecheck,lint,test:unit,build
```

## 断言与已知限制

- `capture-report.json` 每行记录：无 pageerror、`prefersReducedMotion=true`、无横向溢出、`scrollY=0`、PNG 尺寸等于视口、恰好一个比较块与一个挑战入口、`role="status"`。
- Before 断言：overlay 为 `absolute`；320×640 下卡片 bottom 和比较块 bottom 都超过 640，或卡片越出舞台。
- After 断言：overlay 为 `fixed`、z-index 40、`overflow-y: auto`，舞台 z-index 30；卡片与比较块完整落在视口内；overlay 无需内滚动；`elementFromPoint` 证明页眉没有盖住卡片。
- 挑战链接由真实「发起挑战」按钮生成，重放页不暴露 `window.__playground`；重放布雷用脚本内复刻的引擎 seed 算法，只用于选择安全格，不参与产品渲染。
- 截图记录的是本次运行的结算时间标签与用时，PNG 的 sha256 随本次运行固定；重跑时时间标签变化会导致哈希变化。
