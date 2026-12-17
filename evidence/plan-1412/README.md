# 贪食蛇结算页成就反馈 Before / After 证据（Issue #1412 t1 / PR #1432）

本目录是 PR #1432（贪食蛇结算页接入共享成就反馈）的 Before / After 视觉证据线，覆盖桌面 1440×1000 与手机 320×640 两个视口。

- **Before 基线**：`9a4d61d5416d86e600fb17d0a9665491eb2cb27c`（`9a4d61d5`，本程起点 `main`）。贪食蛇结算只有保存战报与发起挑战动作，没有成就反馈块。
- **After 产品提交**：`d1bc6e0dac49cecee686e13722e74e0412dfa262`（`d1bc6e0d`，PR 产品改动提交，含新增测试）。贪食蛇结算在既有写入前后读取成就进度，并追加共享成就反馈块。后续证据提交只新增本目录，构建用的产品树与 `d1bc6e0d` 一致（`capture-report.json` 记录两份产品树 sha256：Before 固定为 `b4eb1bd7…`，After 与工作树同为 `1ed1a8de…`）。
- **场景**：`#/games/snake?debug=1&food=0,0`，预置成就进度 `snake` 9 局、每日打卡 2 天，真实开局并撞上顶墙死亡后停在结算遮罩。同一局结算后 Before / After 均写入 `snake` 10 局进度。
- **After 可见结果**：结算动作区新增反馈块，显示本局新解锁的「贪食蛇·十局」「十局成就」，以及「下一枚：俄罗斯方块·首局，还差 1 局」。
- **采集环境**：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`），真实 Chromium headless，深色主题、`reducedMotion: reduce`、`zh-CN`、UTC、DPR 1；两版产品树均由 `vite build` 真实构建并用 `vite preview` 提供，不是 mockup。
- **复采命令**：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1412-before .plan/plan-1412-after
git archive 9a4d61d5 | tar -x -C .plan/plan-1412-before
git archive d1bc6e0d | tar -x -C .plan/plan-1412-after
npm run screenshots:container -- evidence/plan-1412/capture.mjs \
  --after-commit d1bc6e0dac49cecee686e13722e74e0412dfa262
```

脚本在写入任何 PNG / 报告前断言：Before 产品树 sha256 固定为 `b4eb1bd7…` 且没有任何 `data-testid="achievement-feedback"`、动作区子项为 `BUTTON / report-save-action / challenge-action`；After 动作区顺序为上述三项后追加 `achievement-feedback`，反馈块挂载在 `overlay-actions` 内、计算样式可见且宽高非零、在截图视口内、与动作按钮不重叠，并显示两条新解锁及其文案、下一枚文案、`snake` 进度写到 10、两档视口均无横向滚动。逐项断言与几何数据见 [`capture-report.json`](./capture-report.json)。

## 桌面 1440×1000

| Before（`9a4d61d5`） | After（`d1bc6e0d`） |
| --- | --- |
| ![Before 桌面](./before-snake-settlement-1440x1000.png) | ![After 桌面](./after-snake-settlement-1440x1000.png) |

## 手机 320×640

| Before（`9a4d61d5`） | After（`d1bc6e0d`） |
| --- | --- |
| ![Before 手机](./before-snake-settlement-320x640.png) | ![After 手机](./after-snake-settlement-320x640.png) |

PNG 尺寸与 sha256：

| 文件 | 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- |
| `before-snake-settlement-1440x1000.png` | 1440×1000 | 376619 | `24fb2593ef6110b3409ff12291ceb0a47d92c1fb9a9aae15b15c51cf276b00d9` |
| `after-snake-settlement-1440x1000.png` | 1440×1000 | 385580 | `7b5083e258a5e48c2ec36fd9e26c9a999de9fdde5e2d564842c0559c4bd03620` |
| `before-snake-settlement-320x640.png` | 320×640 | 113364 | `1ba7eef9268ed0d97bafb54c322e64a18b939b3b9b95bd615877d4c63ed16adb` |
| `after-snake-settlement-320x640.png` | 320×640 | 116290 | `6bff936afdb6c4486896cbc703e5a113270a6ad1b602243fbe2d84a65488d881` |
