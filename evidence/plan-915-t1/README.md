# #915 t1：`#/records` 导出反馈 320×640 Before / After

本目录是「战绩册导出反馈在 320×640 横向溢出」的视觉证据。Before 是未修复的
`origin/main`（`a6fb51bc`），After 是修复后的本任务产品提交（`f9369bcd`）。两版
使用同一条 URL、同一组 Playwright 上下文、同一视口、主题、预置战绩与等待条件，
只是产品构建不同。

4 张 PNG 都是固定 Playwright 容器内真实 Chromium headless 的视口截图，不是
mockup，也不是手工拼接或替换过的替代图。PNG、采集脚本与 `capture-report.json`
都留在 `evidence/plan-915-t1/`，`capture-report.json` 记录了构建 commit、镜像
digest、预置数据与每张图的完整状态断言。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `a6fb51bc9de8a12258032fb37202f5ee3468e7c8`（origin/main，含 #912/#914/#917/#918/#919/#921） | `f9369bcdb8ee5458ecd9078084af2d4b9f9f8f3f`（本任务修复产品代码；之后的证据提交不改变页面外观） |
| 页面场景 | `/#/records` | 同左 |
| 预置数据 | `playground:v1:report.history` 1 条真实战绩（贪食蛇 / 胜利 / 42），另有 `playground:v1:daily.history` 与 `playground:v1:snake.highscore`，导出键数 3 | 同左 |
| 视口 | 320×640（DPR 1） | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN` | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览；镜像 digest `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-915-t1/capture.mjs` | 同左 |

采集脚本在容器内分别构建 Before 与 After 的 `dist/`，用 `vite preview` 先后
托管 4213（Before）与 4212（After），再对两个场景各抓一张 320×640 视口图。两个
场景的等待条件完全一致：`page.goto(..., { waitUntil: 'networkidle' })`、
`document.fonts.ready`、页面唯一 `h1` 可见、点击「导出存档」、等待对应
`role="status"` / `role="alert"` 文本出现，再等 300 ms 让绘制稳定。

Before 与 After 的差异只来自构建：Before 的反馈节点在 320×640 的
`flex-direction: column` 下被 `flex-basis: 100%` 按纵轴撑开，排到第二个 flex
列、超出视口右侧；After 把宽度放回 `width: 100%`，反馈留在按钮下方并从 x=12
撑满操作区。

## 截图

| 文件 | 版本 | 场景 | PNG 尺寸 | `scrollWidth` / `clientWidth` | 提示盒（x, y, 宽×高） | 提示盒右 / 下 | sha256 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `before-export-success-320x640.png` | Before | 导出成功（status） | 320×640 | 403 / 320 | 318, 362.55, 85.25×188.66 | 403.25 / 551.20 | `d3a46d7e0d8e035bffec310c146899045fd54ffc2013c0049e25d0d0317a8b01` |
| `before-export-failure-320x640.png` | Before | 导出失败（alert） | 320×640 | 538 / 320 | 318, 362.55, 220×188.66 | 538 / 551.20 | `90972cb7568444e31751dbf5e91c5d25679e06434f5ed969f8823dcbbf4ebc6f` |
| `after-export-success-320x640.png` | After | 导出成功（status） | 320×640 | 320 / 320 | 12, 529.19, 296×22.02 | 308 / 551.20 | `eb9ae2c1b2d008877377d8b9c8d38f6ee1b7215c14343ad321506837b8543491` |
| `after-export-failure-320x640.png` | After | 导出失败（alert） | 320×640 | 320 / 320 | 12, 529.19, 296×22.02 | 308 / 551.20 | `04139746879a817783a7b0fb7f2bc27f9e942521e04486b34da622f4e2ab782d` |

导出按钮本身在两版中都是 `x=12, y=361.55, 296×45.55`，始终在视口内；缺陷只影响
反馈节点。Before 的 feedback 高度 188.66 是 `flex-basis: 100%` 作用在纵轴的结果，
宽度 85.25 / 220 则是第二个 flex 列的内容宽度。

成功场景 Before：

![Before 导出成功 320x640](before-export-success-320x640.png)

成功场景 After：

![After 导出成功 320x640](after-export-success-320x640.png)

失败场景 Before（`URL.createObjectURL` 被 stub 为抛错）：

![Before 导出失败 320x640](before-export-failure-320x640.png)

失败场景 After：

![After 导出失败 320x640](after-export-failure-320x640.png)

## 采集断言

采集脚本把每张 PNG 先写到 `<最终名>.tmp`，只有全部 4 张图的断言都通过后才一次性
rename 为最终名；任何断言失败都会删除临时文件，不会覆盖仓库里已有的证据。断言：

- 4 张共同：唯一 `h1` 为「战绩册」，`document.title` 为
  `战绩册 · Playground Arcade`，1 条预置战绩按真实字段渲染，恰好各 1 个
  `role="status"` 与 `role="alert"` live region，`scrollY === 0`、无 `pageerror`、
  reduced-motion 生效、PNG IHDR 尺寸等于 320×640。
- Before 成功：status 文本为「已导出 3 个键」、alert 为空；
  `scrollWidth (403) > clientWidth (320)`，status 盒右边界 403.25 超出视口，
  且盒 x=318 位于第二个 flex 列。
- Before 失败：alert 文本为「无法开始下载存档文件，导出失败。」、status 为空；
  `scrollWidth (538) > clientWidth (320)`，alert 盒右边界 538 超出视口，
  且盒 x=318 位于第二个 flex 列。
- After 成功：status 文本为「已导出 3 个键」、alert 为空；
  `scrollWidth === clientWidth === 320`，status 盒完整落在 320×640 视口内。
- After 失败：alert 文本为「无法开始下载存档文件，导出失败。」、status 为空；
  `scrollWidth === clientWidth === 320`，alert 盒完整落在 320×640 视口内。
- After 还断言导出没有改写预置的 `playground:v1:report.history`。

本任务只采集 320×640 的移动端反馈；桌面 1440×1000 的 row + wrap 布局不回归由
后续 e2e（t2）断言覆盖。

## 复现

Before 基线用 `git archive` 展开，不要在同一棵树里切分支；依赖复用共享缓存：

```sh
mkdir -p .plan/plan-915-t1-before
git archive a6fb51bc9de8a12258032fb37202f5ee3468e7c8 \
  | tar -x -C .plan/plan-915-t1-before
npm run deps:worktree
git rev-parse HEAD > .plan/plan-915-t1-after-commit
npm run screenshots:container -- evidence/plan-915-t1/capture.mjs
```

采集脚本在容器内分别构建 Before 与 After 的 `dist/` 并托管两个预览端口；
`PREVIEW_PORT` 可覆盖 After 端口（Before 自动用 +1）。没有 git 的容器环境会
回退读取 `.plan/plan-915-t1-after-commit`，也可以显式传 `--after-commit <40 位 sha>`。
