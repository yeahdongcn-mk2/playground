# #903 t1：`#/records`「导出存档」按钮 Before / After

本目录是「战绩册接入导出存档按钮」这一子任务的视觉证据。Before 是导出模块已合入、
但战绩册还没有接线的构建 `da8ceedb`；After 是本分支产品代码
`5e1221fca82763fb351b15874ffbf3294bd04a79`。两版使用同一条 URL、同一组
Playwright 上下文、同一视口、主题、预置战绩与等待条件，只是产品构建不同。

本目录的 4 张 PNG 都是固定 Playwright 容器内真实 Chromium headless 的视口截图，
不是 mockup，也不是手工拼接或替换过的替代图。PNG、采集脚本与来源说明都留在
`evidence/plan-903/`。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `da8ceedb74fde6efcf0b6468401b1b383ce2553b`（#909 合入导出模块后的提交；战绩册操作区没有导出按钮） | `5e1221fca82763fb351b15874ffbf3294bd04a79`（视觉 After；之后的证据、文档与评审修补提交不改变页面外观） |
| 页面场景 | `/#/records` | 同左 |
| 预置数据 | `localStorage` 键 `playground:v1:report.history` 中 2 条真实战绩（snake / tetris） | 同左 |
| 视口 | 1440×1000、320×640（DPR 1） | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN` | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览 | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-903/capture-records-export.mjs` | 同左 |

等待条件对 4 张图完全一致：`page.goto(..., { waitUntil: 'networkidle' })`、
`document.fonts.ready`、页面唯一 `h1` 可见，再等 300 ms 让绘制稳定。

## 预置的 2 条真实战绩

脚本在页面启动前写入与 `src/share/report-history.ts` 相同的版本化结构，卡片字段
与游戏保存的真实战报卡一致（新在前）：

| 顺序 | 游戏 | 结果 | 主数字 | 附加数字 | 时间 |
| --- | --- | --- | --- | --- | --- |
| 1（最新） | 贪食蛇 | 胜利 | 42 | 12.5、3 | 2026-12-05 21:30 |
| 2 | 俄罗斯方块 | 结束 | 1280 | 8 | 2026-12-04 19:05 |

Before 也写入同一份数据，因此记录页 Before 与 After 的差异只来自构建：Before 的
操作区只有「清空战绩」「返回大厅」；After 在同一操作区多出「导出存档」。

## 截图

| 文件 | 版本 | CSS 视口 / PNG 尺寸 | DPR | 导出按钮数量 | 按钮盒（x, y, 宽×高） | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| `before-records-1440x1000.png` | Before | 1440×1000 / 1440×1000 | 1 | 0 | — | `e24c3535c7665896101f55764ee3c5e6379977ebd26dae21cc7b24ce47de8497` |
| `after-records-1440x1000.png` | After | 1440×1000 / 1440×1000 | 1 | 1 | 340, 523.23, 96.88×45.55 | `b31c001f5aca7adb9ebd588337e8d0d3f5a98be6896df5bf7c0294c4082c1ccf` |
| `before-records-320x640.png` | Before | 320×640 / 320×640 | 1 | 0 | — | `8c234ef7d8067974cd2dc4573578e1ec659ad797c9dd70bcf3b533c32f05a248` |
| `after-records-320x640.png` | After | 320×640 / 320×640 | 1 | 1 | 12, 508.59, 296×45.55 | `df29c1d47943169158521a25a4ba934de76e4a4bccc6238f002ef48696138725` |

桌面 1440×1000：

![Before 记录页 1440x1000](before-records-1440x1000.png)

![After 记录页 1440x1000](after-records-1440x1000.png)

窄屏 320×640：

![Before 记录页 320x640](before-records-320x640.png)

![After 记录页 320x640](after-records-320x640.png)

## 采集断言

采集脚本把每张 PNG 先写到 `<最终名>.tmp`，只有全部 4 张图的断言都通过后才一次性
rename 为最终名；任何断言失败都会删除临时文件，不会覆盖仓库里已有的证据。断言：

- Before / After 共同：唯一 `h1` 为「战绩册」，`document.title` 为
  `战绩册 · Playground Arcade`；2 条预置战绩按顺序渲染，每条都是 `#/report/...`
  深链且文本含游戏名、结果、主数字与时间；清空按钮存在、空态不存在；无
  `pageerror`、reduced-motion 生效、`scrollY === 0`、
  `scrollWidth === clientWidth`、PNG IHDR 尺寸等于 CSS 视口。
- Before `#/records`：`[data-testid="save-export"]` 数量为 0，页面文本不出现
  「导出存档」。
- After `#/records`：恰好一个 `<button>`「导出存档」，未 `disabled`，没有
  `aria-describedby`；按钮计算高度 45.55px（≥44px），在 1440×1000 与 320×640
  首屏内完整可见且不横向溢出；`role="status"` 与 `role="alert"` 两个 live region
  各一个；预置的 `playground:v1:` 键仍在。

## 复现

Before 基线用 `git archive` 展开，不要在同一棵树里切分支；依赖复用共享缓存：

```sh
mkdir -p .plan/plan-903-before
git archive da8ceedb | tar -x -C .plan/plan-903-before
npm run deps:worktree
git rev-parse HEAD > .plan/plan-903-after-commit
npm run screenshots:container -- evidence/plan-903/capture-records-export.mjs
```

采集脚本在容器内分别构建 Before 与 After 的 `dist/`，用 `vite preview` 先后托管
4209（Before）与 4208（After），再抓取 2 个视口。脚本把每张图的尺寸、sha256、
按钮数量与按钮盒以 JSON 打印到 stdout；`capture-report.json` 记录构建 commit、
镜像 digest、预置战绩和每张图的完整状态断言。采集时 `PREVIEW_PORT` 可覆盖 After
端口（Before 自动用 +1）；没有 git 的容器环境会回退读取
`.plan/plan-903-after-commit`，也可以显式传 `--after-commit <40 位 sha>`。
