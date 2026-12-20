# 打砖块续玩写盘限频 Before / After 行为证据（Issue #1635 / PR #1662）

本目录记录 Issue #1635 第 0 条子任务（沿用 PR #1662、head 分支 `agent/plan-1635-t0`）的
行为证据：`src/games/breakout/view.ts` 在 rAF `onUpdate` 的续玩写盘路径加入 300ms 限频，
并在暂停 / 页面隐藏 / `pagehide` 时强制写入最新 engine 快照。证据由真实 `BreakoutEngine`
在同一 Vitest + jsdom mock 接缝上对两棵固定源码树实测得到，不是 mockup。

- **Before 基线**：`020117a6b1461f94738f0347773aa84d22c0854d`（`020117a6`，原实测时的 `main`；
  此后到本轮 PR 基线 `959a1c01` 的 `src/` 产品树未变）。每帧 `onUpdate` 直接调用
  `writeCurrentRunSave()`，`savedAt` 为写入时刻，快照指纹随球位置 / accumulator 每帧变化，
  因此连续 rAF 帧逐帧 `JSON.stringify` 并同步写 `playground:v1:breakout.run`。
- **After 产品提交**：`22fb1e425e06231610ba5288b9d180531e77e4a6`（`22fb1e42`，PR #1662
  rebase 到 `959a1c01` 后包含限频实现的产品提交；本证据与测试提交不改产品源码）。`onUpdate` 帧路径在
  `RUN_SAVE_THROTTLE_MS = 300` 窗口内直接返回，不 snapshot、不序列化、不写存储；窗口外首帧
  写入最新快照；`blur` 暂停、`visibilitychange(hidden)` 与 `pagehide` 绕过窗口强制写入最新
  engine 快照并刷新 `savedAt`；`clearStoredRunSave` 重置窗口时间戳。
- **本次证据提交**：新增 `evidence/plan-1635/README.md` 与 `write-counts.json`；不改产品源码、
  不改既有证据、不提交 CI 生成的单测计数行（第三轮 rebase 后只更新修订号引用，实测数据不变）。

## 同一场景的实测记录

固定时钟 `Date.now` 为 2026-12-04T00:05:30Z 起的 `t0`，开局后依次调用 `onUpdate` 60 帧，
每帧间隔 16ms（覆盖 `t0` .. `t0+944ms`），每帧推进真实 engine 一帧；统计对
`playground:v1:breakout.run` 的 `setItem` 次数。原始记录见 [`write-counts.json`](./write-counts.json)。

| 阶段 | 60 帧内写盘次数 | 最后一次帧写 `savedAt` | `t0+1000ms` 窗口内帧写盘 | `t0+1020ms` blur 强制写盘 |
| --- | --- | --- | --- | --- |
| Before（`020117a6`） | 60（每帧 1 次） | `t0+944ms` | 1（仍逐帧写） | 1，`savedAt=t0+1020ms`，engine 等于最新快照 |
| After（`22fb1e42`） | 4（`t0` / `t0+304ms` / `t0+608ms` / `t0+912ms`） | `t0+912ms` | 0（距上次写 88ms，落在 300ms 窗口内） | 1，`savedAt=t0+1020ms`，engine 等于最新快照 |

After 的 60 帧内第 1 帧开窗，随后 300ms 窗口内的连续帧不 snapshot / 不序列化 / 不写盘；
窗口到期后的首个帧写入该时刻最新快照。blur 强制写盘在窗口内仍立即发生，且写入的是推进后的
最新 engine 快照（不是上次缓存的旧快照）。

## 可复现的自动化断言

同一行为由 `src/games/breakout/view.test.ts` 的 `breakout resume save` 用例集固定，命令：

```bash
npm run test:unit -- src/games/breakout/view.test.ts
```

关键用例：

- `throttles per-frame onUpdate saves inside the window and writes after it`：窗口内 4 帧
  0 写盘、不调用 `engine.snapshot()`、不序列化续玩快照；窗口外 `t0+500ms` 写入最新快照。
- `forces the latest snapshot on pause, hidden and pagehide inside the throttle window`：
  `blur` / `visibilitychange(hidden)` / `pagehide` 在窗口内各强制写一次最新快照。
- `keeps hiding and restoring a resumed round working and force-saves its latest snapshot`：
  续玩恢复后隐藏强制落盘、恢复继续运行，窗口过后继续写盘。
- `resets the throttle window when a restart clears the saved round` 与
  `restarts the throttle window after a forced pause save`：重开窗口的清理路径与强制写盘后
  的时间戳重置。

可证伪性：删除 `onUpdate` 的限频判断会让 4 条用例失败；把 `force` 从 `lastRunSaveAt`
更新时间条件中移除会让 `restarts the throttle window after a forced pause save` 失败；
删除 `clearStoredRunSave` 里的 `lastRunSaveAt` 重置会让 `resets the throttle window when a
restart clears the saved round` 失败。
