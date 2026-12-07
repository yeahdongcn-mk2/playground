# 贪食蛇窄屏结算层 Before / After 证据（Issue #814 / 子任务 0）

本目录是 [#814](https://github.com/yeahdongcn-mk2/playground/issues/814) 的 Before / After 证据：
同一 320×640 视口下，贪食蛇结束一局后的普通结算与挑战重开结算。Before 是被正方形舞台
`overflow: hidden` 裁切的缺陷版本，After 是本分支把终局覆盖层移出舞台、改为固定可纵向滚动的
版本。四张 PNG 都是固定 Playwright 容器内真实 Chromium headless 的视口截图，不是 mockup，
没有裁切或拼接。

## 对照口径

- Before：`6b4bbe3e91d3a8bf935922653b0a5ff729a7126c`（任务起点 main，缺陷版本，短号 `6b4bbe3e`）。
- After：`ca38c3aae61dce26af5f6e23c83798723f81e3d9`（本分支产品代码，短号 `ca38c3aa`）。
- 游戏与预置：贪食蛇，seed `6`。种子 6 的首个果实就在开局蛇头正前方，所以「点开始游戏后不转向」
  会先吃到该果实（10 分）再撞右墙进入 `gameover`；两版使用完全相同的开始与撞墙序列。
- 普通结算：两版都打开 `#/games/snake?debug=1&seed=6`，点「开始游戏」并等待撞墙。
- 挑战重开结算：两版都打开同一条预先构造的 `#/games/snake?challenge=<code>` 链接。`code` 由产品自己的
  `src/share/challenge-link` 的 `encodeChallengeLink` 生成（不是手写或 mockup），朋友卡与
  `tests/e2e/challenge.spec.ts` 的 FIXTURE 一致：`lost`、0 分、`2026-12-06 12:00`。挑战页不会暴露
  `window.__playground` 调试接缝；重放同样先吃果实再撞墙，比较结果为「你 10 / 朋友 0 / 胜」。
- 视口与捕获环境：320×640、DPR 1、深色主题、`reducedMotion: reduce`、`zh-CN`；固定 Playwright
  容器内 Chromium headless，`networkidle` + `document.fonts.ready` + 300ms 稳定等待后截图。
- 对照的判定点：Before 的终局覆盖层仍是舞台内的 `position: absolute`；挑战比较块整体落在舞台下边界
  之外（top 534.97 > 舞台 bottom 531.41），块中心 `(160, 690)` 在 640px 视口之外，
  `document.elementFromPoint` 为 `null`，所以「你 / 朋友 / 胜」不可见。After 的终局覆盖层是
  `position: fixed; inset: 0; z-index: 40; overflow-y: auto`，舞台提升到 `z-index: 30`，挑战比较块
  完整落在视口内，块中心命中比较块内部元素；「再来一局 / 保存战报 / 发起挑战」三个动作都可命中。
- 320×640 下 After 的卡片高 609.64px，加上下各 12px padding 共 633.64px，小于 640px 的固定层，
  所以这次证据不需要实际滚动就能完整显示；`overflow-y: auto` 是留给更矮视口的滚动路径，
  报告中的 `scrollHeight / clientHeight` 也如实记录为 640 / 640。
- 两种场景在 320×640 下 `document.documentElement` 都没有横向滚动；四张截图都没有 `pageerror`。
- 现有 `docs/screenshots/` 的 READY / 手机 / WebKit 截图与 `capture-sha256-manifest*.json` 不受影响：
  新规则只匹配 `data-status="gameover"` / `"won"` 且视口 ≤560px，READY / playing / paused 仍使用
  原来的舞台内覆盖层。因此本任务没有重拍既有截图，也没有改清单。

## 文件与 sha256

| 文件 | 版本 | 场景 | CSS 视口 / PNG | DPR | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-320x640-settlement.png` | Before | 普通结算 | 320×640 / 320×640 | 1 | `025e970dc42c4b6d8bea15ea303b927d0f204c7d699d30168c29fbc5d0b762da` |
| `before-320x640-challenge.png` | Before | 挑战重开结算 | 320×640 / 320×640 | 1 | `d196da06752b74a439567b91c02a1771ad784ba2ae8616cb62ebb4984d078882` |
| `after-320x640-settlement.png` | After | 普通结算 | 320×640 / 320×640 | 1 | `d55e4a86103581f0170688d36645f7a4c66f6ab3699b2e8fce40f8a5b6910d8c` |
| `after-320x640-challenge.png` | After | 挑战重开结算 | 320×640 / 320×640 | 1 | `7e63a90b359e60e15bcf9c3880d21de7950d53ab1bd188191d6b870d5dd70645` |

### Before：普通结算与挑战结算

![Before 普通结算：结算卡底部仍被舞台裁切](before-320x640-settlement.png)

![Before 挑战重开结算：比较块落在舞台下方，完全看不到](before-320x640-challenge.png)

### After：普通结算与挑战结算

![After 普通结算：固定覆盖层完整显示，动作可达](after-320x640-settlement.png)

![After 挑战重开结算：比较块完整可读，三个动作可达](after-320x640-challenge.png)

## 报告与复现

[`capture-report.json`](capture-report.json) 逐张记录 URL、滚动几何（窗口 / 覆盖层 `scrollTop`、
`scrollHeight`、`clientHeight`）、舞台 / 卡片 / 比较块 / 三个动作的 `boundingBox`、每个中心的
`elementFromPoint` 结果、`pageerror` 和横向溢出。`capture.mjs` 在断言全部通过后才把临时文件
重命名并写出报告；任何失败都不会覆盖已提交的 PNG。

复现命令（Before 树由同一 baseline 提交导出，After 树就是当前分支）：

```sh
mkdir -p .plan/plan-814-before
git archive 6b4bbe3e | tar -x -C .plan/plan-814-before
npm run deps:worktree
npm run screenshots:container -- evidence/plan-814/capture.mjs \
  --after-commit ca38c3aae61dce26af5f6e23c83798723f81e3d9
```

脚本会在固定容器内分别构建 Before 与 After，启动两个 preview 端口（4210 / 4211），按
`普通结算 → 挑战重开结算` 的顺序各截一张，并再次执行 Before 裁切 / After 可读的断言。
证据的哈希会随结算时间标签变化而变化；上表是本次提交的实际字节。

结构守卫是 [`tests/unit/evidence-plan-814.test.ts`](../../tests/unit/evidence-plan-814.test.ts)：
它校验四张 PNG 的清单、IHDR 尺寸、sha256、README 表格与相对链接、`capture-report.json` 的字段，
以及本目录没有把 PNG 复制进 `docs/screenshots/` 或写入任何 `capture-sha256-manifest*.json`。
