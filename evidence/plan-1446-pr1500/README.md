# 贪食蛇终局结算遮罩 Before / After 证据（Issue #1446 / PR #1500）

本目录是 Issue #1446 / PR #1500（贪食蛇终局结算遮罩在任意视口完整可达）的
Before / After 真实应用视觉证据。所有截图都由固定 Playwright 容器内的真实
Chromium headless 对两棵固定产品树构建后的页面拍摄，不是 mockup，没有裁切或拼接。

- **Before 基线**：`ba82b0f4802a8f6ea3b0140f5741535a76c015d7`（`ba82b0f4`，改动前 main head）。
  终局遮罩只在宽 ≤860px 或高 ≤720px 时脱离方形且 `overflow: hidden` 的舞台；
  `1024×768`、`861×800` 与 `1440×1000` 下遮罩仍为舞台内 `position: absolute`（`z-index: 3`）。
- **After 改动 revision**：`ede3a0751cd93ac181a4c8013958afc3a0b69a9b`（`ede3a075`，PR #1500 head 产品提交）。
  `gameover` / `won` 遮罩无条件为铺满视口的 `position: fixed; z-index: 40; overflow-y: auto` 层
  （`z-index: 40` 高于粘性站点头部 `z-index: 20`），卡片 `margin-block: auto`，短视口可纵向滚动；
  `ready` / `playing` / `paused` 仍为舞台内遮罩。
- **证据存放边界**：这些文件不提交到 PR #1500 的分支（本子任务声明 scope 仅
  `src/games/snake/snake.css` 与 `src/games/snake/snake-view.test.ts`），而是存放在独立证据分支
  `agent/plan-1446-fix-0-74267abe09cd` 的 `evidence/plan-1446-pr1500/`；PR #1500 描述里的图片链接
  固定到该证据提交，PR #1500 的 diff 仍只有上述两个文件。
- **Before 产品树**：`git archive ba82b0f4`，摘要
  `d3924349a826a86fc1f2a7641e5cb4846c03eb46040e8a0d5945d9867ce6c6cf`（161 文件）。
- **After 产品树**：`git archive ede3a075`，摘要
  `f33937644607967df502568cc11a57e0cbbfe0a1210e4c9f2df0018d0d9b296b`（161 文件）。
- **采集环境**：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内真实 Chromium `156.0.8078.80`；深色主题、`reducedMotion: reduce`、
  `zh-CN`、UTC、DPR 1；视口截图（`fullPage: false`）。
- **场景**：两阶段都在 `#/games/snake?debug=1&food=11,10` 进入同一终局状态：吃掉正前方唯一果实
  得分 10 后向上撞墙触发 `gameover`；预置同一成就进度 `playground:v1:achievement.progress`
  （`snake` 9 局、每日 2 天），并以普通档最高分 100 预置 localStorage 避免「新纪录」标题分支。
  终局结算卡渲染「再来一局」「保存战报」「发起挑战」全部动作，以及
  「新解锁：贪食蛇·十局」「新解锁：十局成就」「下一枚：俄罗斯方块·首局，还差 1 局」反馈行。
- **视口**：`320×640`、`768×640`、`667×375`、`844×390`、`1280×720`、`1024×768`、`861×800`、`1440×1000`。
- **复采命令**（在宿主展开固定归档后，经固定容器执行）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1446-pr1500-before .plan/plan-1446-pr1500-after
git archive ba82b0f4 | tar -x -C .plan/plan-1446-pr1500-before
git archive ede3a075 | tar -x -C .plan/plan-1446-pr1500-after
npm run screenshots:container -- evidence/plan-1446-pr1500/capture.mjs
```

复核两棵固定产品树（只读，不启动浏览器或容器）：

```bash
node evidence/plan-1446-pr1500/provenance.mjs .plan/plan-1446-pr1500-before --lane before --manifest
node evidence/plan-1446-pr1500/provenance.mjs .plan/plan-1446-pr1500-after --lane after --manifest
```

输出应分别等于本目录的 `before-product-tree.json` 与 `after-product-tree.json`。

采集脚本在写入任何 PNG / 报告前校验两棵产品树的摘要与阶段源码标记；After 分支逐视口断言
遮罩为 `position: fixed` 且覆盖整个视口、`z-index: 40` 高于粘性站点头部（`z-index: 20`）、
`overflow-y: auto`、结算卡不被舞台裁切、无横向滚动，并把每个动作按钮与每条成就反馈行滚入视口后
断言完整可见且中心点不被其他元素遮挡、按钮可见高度 ≥44px。有纵向滚动的 After 视口额外拍摄
滚动到底的 `*-scrolled.png`。完整逐项断言与几何数据见 [`capture-report.json`](./capture-report.json)。

## 关键实测差异

| 视口（深色 / gameover） | Before 遮罩 | After 遮罩 | After 滚动 | After 按钮最小可见高度 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `320×640` | `fixed` z=40 | `fixed` z=40 | 0 | 44.02px | 旧断点已提升为固定层；动作与反馈行可达 |
| `768×640` | `fixed` z=40 | `fixed` z=40 | 0 | 45.55px | 旧断点已提升为固定层；动作与反馈行可达 |
| `667×375` | `fixed` z=40 | `fixed` z=40 | 29px | 45.55px | 附 `after-gameover-667x375-scrolled.png` |
| `844×390` | `fixed` z=40 | `fixed` z=40 | 14px | 45.55px | 附 `after-gameover-844x390-scrolled.png` |
| `1280×720` | `fixed` z=40 | `fixed` z=40 | 0 | 45.55px | 高 ≤720 命中旧断点；前后字节相同 |
| `1024×768` | `absolute` z=3（舞台内） | `fixed` z=40（全视口） | 0 | 45.55px | 本次改动覆盖的边缘视口 |
| `861×800` | `absolute` z=3（舞台内） | `fixed` z=40（全视口） | 0 | 45.55px | 本次改动覆盖的边缘视口 |
| `1440×1000` | `absolute` z=3（舞台内） | `fixed` z=40（全视口） | 0 | 45.55px | 宽屏从舞台内遮罩变为全视口模态层 |

全部 After 视口：遮罩铺满视口、`stageClippedCard=false`、页面无横向滚动；三个动作按钮与四条
反馈目标（反馈容器、两条新解锁行、下一枚行）滚动后完整可见且不被遮挡。

Before 在 `320×640`、`768×640`、`667×375`、`844×390`、`1280×720` 已被旧
`(max-width: 860px), (max-height: 720px)` 组合断点提升为固定层；在 `1024×768`、`861×800` 与
`1440×1000`（宽 >860 且高 >720）遮罩仍停留在舞台内（`position: absolute`）。
