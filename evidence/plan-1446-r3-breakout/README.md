# 打砖块终局结算遮罩 Before / After 证据（Issue #1446/t1，第 3 轮）

本目录是 #1446/t1 第 3 轮验收要求的真实浏览器 Before / After 视觉证据：
`levelclear` / `gameover` 终局结算卡、成就反馈行（`gameover`）、保存战报、
发起挑战与主操作按钮在所有验收视口下完整可达，不被 `overflow: hidden` 的
2:3 舞台裁切。

- **Before 基线 commit**：`1334c4a7194b2a8303f677c6bc7dcf46f00a389d`（`1334c4a7`，main 在本轮
  修复之前：`levelclear` / `gameover` 遮罩只在 `@media (max-width: 560px)` 内提升为
  视口级固定可滚动层，560px 以上仍是舞台内 `position: absolute; z-index: 3` 的网格层）。
- **After 改动 revision（产品提交）**：`17141b545a6b32ba7a8ba3f2c190cb6459ef352b`（`17141b54`，
  `src/games/breakout/breakout.css` 中 `levelclear` / `gameover` 遮罩改为无条件
  `position: fixed; inset: 0; z-index: 40` 的纵向 flex 可滚动视口层，结算卡
  `margin-block: auto`，舞台 `z-index: 30` 高于粘性头部 `.site-header` 的
  `z-index: 20`；`ready` / `running` 的舞台内遮罩与 560px 窄屏规则保持不变）。
- **采集环境**：固定 Playwright 容器
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）内真实 Chromium `156.0.8078.80`，`source=container`、`target=desktop`、
  DPR 1、深色主题、`reducedMotion: reduce`、`zh-CN`、UTC；视口截图（`fullPage: false`）。
- **同一场景**：两阶段都用 `#/games/breakout?debug=1&...` 进入确定性 `levelclear`
  （单砖块、球贴砖底，标题「第 1 关清空」）与 `gameover`（1 条命、球落出底线，标题
  「生命用完了」）结算；`localStorage` 预置同一成就进度（breakout 9 局、其余 0 局、
  每日 2 天）。`gameover` 结算包含「新解锁：打砖块·十局」「新解锁：十局成就」
  「下一枚：…」及「再来一局 / 保存战报 / 发起挑战」；`levelclear` 按现有产品逻辑
  不写成就进度、不显示成就反馈，包含「进入第 2 关 / 保存战报 / 发起挑战」。
- **视口**：320×640、667×375、768×640、844×390、861×800、1024×768、1280×720、
  1440×1000，共 8 个；After 另附 667×375 `gameover` 滚到底截图。
- **锁定源码**：Before `src/games/breakout/breakout.css` sha256
  `2f2317d50e080ed7c4b321d433a870f7fb9e98af810cadbbd092a1ab3f860322`；After 同文件 sha256
  `22f52295c764b71ea0e8a8c34b60683da100171e72cef5d9afa985d2d9bc424a`
  （由 `provenance.mjs` 校验两棵归档的产品树摘要分别为 `8c6b6219…` / `b789625d…`，
  采集脚本在构建前强制断言）。

## 复采命令

```bash
npm run deps:worktree
mkdir -p .plan/plan-1446-r3-breakout-before .plan/plan-1446-r3-breakout-after
git archive 1334c4a7 | tar -x -C .plan/plan-1446-r3-breakout-before
git archive 17141b54 | tar -x -C .plan/plan-1446-r3-breakout-after
npm run screenshots:container -- evidence/plan-1446-r3-breakout/capture.mjs
```

完整逐项断言、几何、滚动与可达性数据见
[`capture-report.json`](./capture-report.json)（33 张 PNG，全部断言通过）；
`before-product-tree.json` / `after-product-tree.json` 固定两棵产品树逐文件摘要。

## 关键实测差异

- **After 所有 8 视口**：`levelclear` 与 `gameover` 遮罩均为覆盖整个视口的固定滚动层
  （`position: fixed`、`z-index: 40`、`overflow-y: auto`），舞台 `z-index: 30`
  高于粘性头部 `z-index: 20`；结算卡不被舞台裁切，无横向溢出；所有动作按钮可见高度
  `45.55px`（≥44px），`gameover` 的 3 条反馈行（两个解锁 + 下一枚）滚动后均可达且可命中。
  可滚动视口的实测 `maxScroll`：`gameover` 667×375 为 78px、844×390 为 63px；
  `levelclear` 667×375 为 35px、844×390 为 20px。
- **Before 560px 以上视口**：遮罩仍是舞台内绝对定位层（`z-index: 3`），被 2:3 裁剪舞台
  限制；667×375 与 844×390 的动作按钮可见高度为 `0px`，768×640 `levelclear` 的按钮可见高度
  仅 `42.94px`，1280×720 / 1024×768 / 861×800 / 1440×1000 的结算卡被舞台裁切或无法完整滚动。
- **Before 320×640**：基线已命中 `max-width: 560px` 固定层，After 保持该行为，无回退。

## 8 视口 Before / After 对照

### levelclear（过关结算）

| 视口 / 主题 | Before（`1334c4a7`） | After（`17141b54`） |
| --- | --- | --- |
| 320×640 / 深色 | ![Before levelclear 320x640](./before-levelclear-320x640.png) | ![After levelclear 320x640](./after-levelclear-320x640.png) |
| 667×375 / 深色 | ![Before levelclear 667x375](./before-levelclear-667x375.png) | ![After levelclear 667x375](./after-levelclear-667x375.png) |
| 768×640 / 深色 | ![Before levelclear 768x640](./before-levelclear-768x640.png) | ![After levelclear 768x640](./after-levelclear-768x640.png) |
| 844×390 / 深色 | ![Before levelclear 844x390](./before-levelclear-844x390.png) | ![After levelclear 844x390](./after-levelclear-844x390.png) |
| 861×800 / 深色 | ![Before levelclear 861x800](./before-levelclear-861x800.png) | ![After levelclear 861x800](./after-levelclear-861x800.png) |
| 1024×768 / 深色 | ![Before levelclear 1024x768](./before-levelclear-1024x768.png) | ![After levelclear 1024x768](./after-levelclear-1024x768.png) |
| 1280×720 / 深色 | ![Before levelclear 1280x720](./before-levelclear-1280x720.png) | ![After levelclear 1280x720](./after-levelclear-1280x720.png) |
| 1440×1000 / 深色 | ![Before levelclear 1440x1000](./before-levelclear-1440x1000.png) | ![After levelclear 1440x1000](./after-levelclear-1440x1000.png) |

### gameover（终局结算）

| 视口 / 主题 | Before（`1334c4a7`） | After（`17141b54`） |
| --- | --- | --- |
| 320×640 / 深色 | ![Before gameover 320x640](./before-gameover-320x640.png) | ![After gameover 320x640](./after-gameover-320x640.png) |
| 667×375 / 深色 | ![Before gameover 667x375](./before-gameover-667x375.png) | ![After gameover 667x375](./after-gameover-667x375.png) |
| 768×640 / 深色 | ![Before gameover 768x640](./before-gameover-768x640.png) | ![After gameover 768x640](./after-gameover-768x640.png) |
| 844×390 / 深色 | ![Before gameover 844x390](./before-gameover-844x390.png) | ![After gameover 844x390](./after-gameover-844x390.png) |
| 861×800 / 深色 | ![Before gameover 861x800](./before-gameover-861x800.png) | ![After gameover 861x800](./after-gameover-861x800.png) |
| 1024×768 / 深色 | ![Before gameover 1024x768](./before-gameover-1024x768.png) | ![After gameover 1024x768](./after-gameover-1024x768.png) |
| 1280×720 / 深色 | ![Before gameover 1280x720](./before-gameover-1280x720.png) | ![After gameover 1280x720](./after-gameover-1280x720.png) |
| 1440×1000 / 深色 | ![Before gameover 1440x1000](./before-gameover-1440x1000.png) | ![After gameover 1440x1000](./after-gameover-1440x1000.png) |

After 667×375 `gameover` 滚动到底：

![After gameover 667x375 scrolled](./after-gameover-667x375-scrolled.png)
