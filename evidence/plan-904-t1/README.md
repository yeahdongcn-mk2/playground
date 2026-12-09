# #904 t1：`#/records` 导入存档入口 Before / After

本目录是 Issue #904 第 1 条子任务「战绩册接入导入存档：入口、确认、整份替换与重绘」
的视觉证据。Before 是 `origin/main` 上 t1 改动前的构建
（`e11c90f2f68028064e33ef0dea24e10ed5d7ea11`），After 是 t1 产品提交
（`b6440eff1e0629d20401cd5fb7a8a842473e3cbe`）。两版使用同一条路由
`/#/records`（Before / After 各自预览端口，`4313` / `4312`）、同一组
Playwright 上下文、同一视口、主题、预置数据与等待条件，只是产品构建不同。

12 张 PNG 都是固定 Playwright 容器内真实 Chromium headless 的视口截图，不是
mockup，也不是手工拼接、替换或编辑过的替代图。PNG、采集脚本与
`capture-report.json` 都留在本目录，`capture-report.json` 记录了构建 commit、
镜像 digest、预置数据与每张图的完整状态断言。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `e11c90f2f68028064e33ef0dea24e10ed5d7ea11`（origin/main，t1 改动前，含 #902/#937 的导入模块） | `b6440eff1e0629d20401cd5fb7a8a842473e3cbe`（t1 产品提交；之后的证据提交不改变页面外观） |
| 页面场景 | `/#/records` 空态与列表态 | 同左，另加确认层与导入后两态（After-only） |
| 预置数据（空态） | 不写任何 `playground:v1:` 键 | 同左 |
| 预置数据（列表态） | `report.history` 1 条真实战绩（贪食蛇 / 胜利 / 42），另有 `daily.history` 与 `snake.highscore`，导出键数 3 | 同左 |
| 导入文件 | —（Before 没有导入入口） | #902 格式的 3 键存档：`report.history`（俄罗斯方块 / 失败 / 99）、`daily.history`、`snake.highscore = 128` |
| 视口 | 1440×1000 与 320×640（DPR 1） | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN` | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览；镜像 digest `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-904-t1/capture.mjs` | 同左 |

Before 与 After 的差异只来自构建：Before 的操作区只有「导出存档」「清空战绩」
与「返回大厅」；After 在两个状态的操作区都加了「导入存档」按钮与隐藏的
`<input type="file" accept=".json,application/json" data-testid="save-import-input">`。
选择合法文件后，After 弹出 `role="alertdialog"` 的确认层；确认后整份替换
`playground:v1:`，并把导入的 `report.history` 立刻重绘到列表。

## 截图

| 文件 | 版本 | 场景 | PNG 尺寸 | `scrollWidth` / `clientWidth` | 导入按钮（x, y, 宽×高） | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| `before-records-empty-1440x1000.png` | Before | 空态 | 1440×1000 | 1440 / 1440 | 无 | `087e5ad60cced53d283ced6438e634a4f8c00cc48d4474a0cf027bfacea02266` |
| `after-records-empty-1440x1000.png` | After | 空态 | 1440×1000 | 1440 / 1440 | 475.88, 360.66, 96.88×45.55 | `2d9b911d7814d7d1328c517f4756b7cb702b13fefbe808aba0f9dfcc07d1d799` |
| `before-records-list-1440x1000.png` | Before | 列表态 | 1440×1000 | 1440 / 1440 | 无 | `78668593b0508447a37f70fd81747c327ba963024477ffe0d89674b8623f0b35` |
| `after-records-list-1440x1000.png` | After | 列表态 | 1440×1000 | 1440 / 1440 | 446.88, 392.58, 96.88×45.55 | `77c4cdec4ed05c3a015f7374bbfe6be73341d92d1539f02f20470b060b0b95c3` |
| `after-records-confirm-1440x1000.png` | After | 确认层 | 1440×1000 | 1440 / 1440 | 446.88, 392.58, 96.88×45.55 | `1af7cbd69914846f1dca40477840bb5519207d29f0567db684a13101e2663dcd` |
| `after-records-imported-1440x1000.png` | After | 导入后 | 1440×1000 | 1440 / 1440 | 446.88, 392.58, 96.88×45.55 | `fe27df83636efe09c7d44428d8f06caf44b7aaf603f2f5b8f765add2bace7898` |
| `before-records-empty-320x640.png` | Before | 空态 | 320×640 | 320 / 320 | 无 | `81fa569aa85dc86f5d4159573be8a60fae6427e036509aa785bbae6d5168ce9f` |
| `after-records-empty-320x640.png` | After | 空态 | 320×640 | 320 / 320 | 31.00, 386.38, 258.00×45.55 | `bceb0a0ffefd8e9e2c27ff6db00eb9d487dfeb2983beeeb1b3c13d1fd86c1fb9` |
| `before-records-list-320x640.png` | Before | 列表态 | 320×640 | 320 / 320 | 无 | `92c65946c0b271a216e85d389c80619cf983736743daf0d121117b08b66f3e18` |
| `after-records-list-320x640.png` | After | 列表态 | 320×640 | 320 / 320 | 12.00, 418.09, 296.00×45.55 | `ee52f8a5aaa4d4bb5857447c041da61f2815863b24a3ef6f2523e73d1cb20d07` |
| `after-records-confirm-320x640.png` | After | 确认层 | 320×640 | 320 / 320 | 12.00, 418.09, 296.00×45.55 | `586bb2e6ec7cb900811afedeb4557a6d76972812a001b2fac2592e980b92f24c` |
| `after-records-imported-320x640.png` | After | 导入后 | 320×640 | 320 / 320 | 12.00, 418.09, 296.00×45.55 | `95f5e74f6281cc4662bece2e8aa33f5f0b1b43dfa8c7ad1921db4f3b1e6700b3` |

确认层几何（After-only）：

| 文件 | 视口 | 对话框（x, y, 宽×高） | 取消（x, y, 宽×高） | 确认导入（x, y, 宽×高） | 默认焦点 | 提示文本 |
| --- | --- | --- | --- | --- | --- | --- |
| `after-records-confirm-1440x1000.png` | 1440×1000 | 490.00, 397.69, 460.00×204.61 | 515.00, 531.75, 200.00×45.55 | 725.00, 531.75, 200.00×45.55 | `save-import-cancel` | 将用存档里的 3 个键整份覆盖本机数据。 |
| `after-records-confirm-320x640.png` | 320×640 | 12.00, 12.00, 296.00×292.27 | 29.00, 186.17, 262.00×45.55 | 29.00, 241.72, 262.00×45.55 | `save-import-cancel` | 将用存档里的 3 个键整份覆盖本机数据。 |

所有导入按钮与两个确认动作的高度都是 45.55px（≥44px），而且在两个视口内完整
可见；两个视口的 `scrollWidth` 都等于 `clientWidth`，没有横向滚动。320×640 下
两个确认动作纵向铺满对话框，1440×1000 下并排右对齐。

## 空态

Before（没有导入入口）：

![Before 空态 1440x1000](before-records-empty-1440x1000.png)

![Before 空态 320x640](before-records-empty-320x640.png)

After（空态操作区新增「导入存档」）：

![After 空态 1440x1000](after-records-empty-1440x1000.png)

![After 空态 320x640](after-records-empty-320x640.png)

## 列表态

Before（原有导出 / 清空 / 返回大厅，没有导入入口）：

![Before 列表态 1440x1000](before-records-list-1440x1000.png)

![Before 列表态 320x640](before-records-list-320x640.png)

After（导入按钮与导出、清空、返回大厅同区）：

![After 列表态 1440x1000](after-records-list-1440x1000.png)

![After 列表态 320x640](after-records-list-320x640.png)

## 确认层（After）

合法的 3 键存档被选择后，页面弹出 `role="alertdialog"` 确认层，默认焦点在
「取消」：

![After 确认层 1440x1000](after-records-confirm-1440x1000.png)

![After 确认层 320x640](after-records-confirm-320x640.png)

## 导入后（After）

确认后立即整份替换 `playground:v1:`，并就地重绘列表：导入的俄罗斯方块记录
（失败 / 99）出现在列表里，`role="status"` 报告「已导入 3 个键」：

![After 导入后 1440x1000](after-records-imported-1440x1000.png)

![After 导入后 320x640](after-records-imported-320x640.png)

## 采集断言

采集脚本把每张 PNG 先写成 `<最终名>.tmp`，只有全部 12 张图的断言都通过后才一次性
rename 为最终名；任何断言失败都会删除临时文件，不会覆盖仓库里已有的证据。断言：

- 12 张共同：唯一 `h1` 为「战绩册」，`document.title` 为
  `战绩册 · Playground Arcade`，`scrollY === 0`、无 `pageerror`、reduced-motion
  生效、`document.documentElement.scrollWidth === clientWidth`，PNG IHDR 尺寸
  等于视口。
- Before 空态 / 列表态：不存在 `[data-testid="save-import"]`，列表态恰好 1 条
  预置战绩。
- After 空态 / 列表态：`[data-testid="save-import"]` 是文本为「导入存档」的
  `BUTTON`，高度 45.55px（≥44px），完整落在视口内；隐藏的 file input 的
  `type="file"`、`accept=".json,application/json"`、`hidden` 都正确；空态 0 条、
  列表态 1 条战绩；导入 live region 保持空。
- After 确认层：`role="alertdialog"` 可见，文本包含
  「将用存档里的 3 个键整份覆盖本机数据。」；默认焦点是
  `[data-testid="save-import-cancel"]`；取消与「确认导入」两个按钮都 ≥44px，
  且完整位于视口内；对话框本身也完整位于视口内。
- After 导入后：列表显示导入的「导入的俄罗斯方块」记录，`role="status"` 文本为
  「已导入 3 个键」；`localStorage` 的 `report.history` 与文件逐字节相等，
  `snake.highscore` 为 `128`、`daily.history` 与文件一致，`playground:v1:`
  键恰好 3 个（整份替换而不是追加）。

另外，`tests/unit/records-page.test.ts` 还用 jsdom 覆盖了相同契约（含非法 JSON /
越界键 / 非字符串值 / 超 512 KiB 的具体原因、取消与 Esc 前后快照逐字节不变、
默认焦点在取消、无 fetch / XHR / WebSocket），本目录只负责真实浏览器的视觉证据。

## 复现

Before 基线用 `git archive` 展开，不要在同一棵树里切分支；依赖复用共享缓存：

```sh
mkdir -p .plan/plan-904-t1-before
git archive e11c90f2f68028064e33ef0dea24e10ed5d7ea11 \
  | tar -x -C .plan/plan-904-t1-before
npm run deps:worktree
git rev-parse HEAD > .plan/plan-904-t1-after-commit
npm run screenshots:container -- evidence/plan-904-t1/capture.mjs
```

采集脚本在容器内分别构建 Before 与 After 的 `dist/` 并托管两个预览端口；
`PREVIEW_PORT` 可覆盖 After 端口（Before 自动用 +1）。没有 git 的容器环境会
回退读取 `.plan/plan-904-t1-after-commit`，也可以显式传
`--after-commit <40 位 sha>`。
