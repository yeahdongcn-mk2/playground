# #716 t1：大厅「战绩册」入口与 `#/records` Before / After

本目录是「补齐大厅战绩册入口与 `#/records` 的 Before/After 截图证据」这一子任务的
视觉证据。Before 是 #742 接线前的构建 `c0769bf2`，After 是固定产品提交
`b87f25e6` 的 `git archive` 构建；两版使用同一条 URL、同一组 Playwright 上下文、
同一视口、主题与等待条件，只是产品构建不同。当前合并后的工作区早已离开这两个
提交，因此两棵树都必须由固定归档展开，不能直接构建当前 checkout。

本目录的 8 张 PNG 都是固定 Playwright 容器内真实 Chromium headless 的视口截图，
不是 mockup，也不是手工拼接或替换过的替代图。PNG、采集脚本与来源说明都留在
`evidence/`，`docs/screenshots/` 只增加一节索引，不复制 PNG，也不改
`capture-sha256-manifest*.json`；索引章节见
[`docs/screenshots/README.md`](../../docs/screenshots/README.md)。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `c0769bf28b7e15b60dbf1fc58c90f00e3b9ce7a5`（#742 接线前的父提交，还没有战绩册入口与 `#/records` 路由） | `b87f25e61d65a6627910eb43d9b012ee14363184`（固定产品提交；之后只增加证据、文档与测试，`dist/` 不变） |
| 大厅场景 | `/` | 同左 |
| 记录页场景 | `/#/records` | 同左 |
| 预置数据 | `localStorage` 键 `playground:v1:report.history` 中 3 条真实战绩（snake / tetris / minesweeper） | 同左 |
| 视口 | 1440×1000、320×640（DPR 1） | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN` | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览 | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-716-records/capture-records.mjs` | 同左 |

等待条件对 8 张图完全一致：`page.goto(..., { waitUntil: 'networkidle' })`、
`document.fonts.ready`、页面唯一 `h1` 可见，再等 300 ms 让绘制稳定。

## 预置的 3 条真实战绩

脚本在页面启动前写入与 `src/share/report-history.ts` 相同的版本化结构，卡片字段
与游戏保存的真实战报卡一致（新在前）：

| 顺序 | 游戏 | 结果 | 主数字 | 附加数字 | 时间 |
| --- | --- | --- | --- | --- | --- |
| 1（最新） | 贪食蛇 | 胜利 | 42 | 12.5、3 | 2026-12-05 21:30 |
| 2 | 俄罗斯方块 | 结束 | 1280 | 8 | 2026-12-04 19:05 |
| 3（最旧） | 扫雷 | 失败 | 45 | 12、8 | 2026-12-03 18:20 |

Before 也写入同一份数据，因此记录页 Before 与 After 的差异只来自构建：Before 的
`#/records` 仍是共享路由的「没有找到这个页面」，After 才渲染这三条记录。

## 截图

| 文件 | 页面 | 版本 | CSS 视口 / PNG 尺寸 | DPR | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-hub-1440x1000.png` | 大厅 | Before | 1440×1000 / 1440×1000 | 1 | `b48eca116910821d9c62221cef54ba917373a3d89ac8a251f662cd656fc5e9b0` |
| `after-hub-1440x1000.png` | 大厅 | After | 1440×1000 / 1440×1000 | 1 | `9014780914290917a8e8dce11c44726458314c7dbfc5d85d296de0fbea1d2114` |
| `before-hub-320x640.png` | 大厅 | Before | 320×640 / 320×640 | 1 | `45ba120c12821e3b998521a5df81ab9c92f721d4370cf46b8c58a3df5dd9481f` |
| `after-hub-320x640.png` | 大厅 | After | 320×640 / 320×640 | 1 | `b39c500327925a6f49ffffbd2dc0fe97922992dfddd765dcbb036d17c5997860` |
| `before-records-1440x1000.png` | `#/records` | Before | 1440×1000 / 1440×1000 | 1 | `a42983c884d76efa76635e69bc2d44292bd4ee43de1fb077c94d453738ee19c6` |
| `after-records-1440x1000.png` | `#/records` | After | 1440×1000 / 1440×1000 | 1 | `6f4c1cdd53047e6dce59f94ea804474136cfd3f8983dc6cc4dc1d9a26e0437fb` |
| `before-records-320x640.png` | `#/records` | Before | 320×640 / 320×640 | 1 | `e167e997b30a6971cffd447ac9a0fd3688d3f950b06424696cad71874ae43bb1` |
| `after-records-320x640.png` | `#/records` | After | 320×640 / 320×640 | 1 | `87559cfd461f5fdf7071290ae5c932db29438f5fc1e57265573c6b7568933d35` |

### 大厅：Before 没有入口，After 有「战绩册」

桌面 1440×1000：

![Before 大厅 1440x1000](before-hub-1440x1000.png)

![After 大厅 1440x1000](after-hub-1440x1000.png)

窄屏 320×640：

![Before 大厅 320x640](before-hub-320x640.png)

![After 大厅 320x640](after-hub-320x640.png)

### `#/records`：Before 未找到，After 渲染预置记录

桌面 1440×1000：

![Before 记录页 1440x1000](before-records-1440x1000.png)

![After 记录页 1440x1000](after-records-1440x1000.png)

窄屏 320×640：

![Before 记录页 320x640](before-records-320x640.png)

![After 记录页 320x640](after-records-320x640.png)

## 采集断言

采集脚本把每张 PNG 先写到 `<最终名>.tmp`，只有全部 8 张图的断言都通过后才一次性
rename 为最终名；任何断言失败都会删除临时文件，不会覆盖仓库里已有的证据。断言：

- Before 大厅：`.hub` 已渲染、唯一 `h1`；`[data-testid="enter-records"]` 数量为 0，
  指向 `#/records` 的链接数量为 0，页面文本不出现「战绩册」。
- After 大厅：唯一 `[data-testid="enter-records"]`，是 `<a href="#/records">`，
  文案含「战绩册」，可见盒在 320×640 与 1440×1000 首屏内且不横向溢出。
- Before `#/records`：唯一 `h1` 为「没有找到这个页面」，没有
  `[data-testid="records-page"]`、没有记录行，未找到文案为「路由 #records 不存在」。
- After `#/records`：唯一 `h1` 为「战绩册」，`document.title` 为
  `战绩册 · Playground Arcade`；3 条记录按预置顺序渲染，每条都是
  `#/report/...` 深链，文本含对应游戏名、结果、主数字与时间；清空按钮存在、
  空态不存在。
- 8 张图共同断言：无 `pageerror`、reduced-motion 生效、`scrollY === 0`、
  `scrollWidth === clientWidth`、唯一 `h1`、PNG IHDR 尺寸等于 CSS 视口。

## 产品树 provenance

`capture-records.mjs` 不从当前 checkout 构建，而是从两个固定归档树构建：

| 阶段 | 产品 commit | 产品树 sha256 | 逐文件清单 |
| --- | --- | --- | --- |
| Before | `c0769bf28b7e15b60dbf1fc58c90f00e3b9ce7a5` | `2ff8b5ce7858034c7c40fa26cde0d85b41bb24539b125adb4b08c84e8a4ee99a` | `before-product-tree.json` |
| After | `b87f25e61d65a6627910eb43d9b012ee14363184` | `b80f65aa1ccc21ddf29c6b455f442b4e170ac5541d9c060447cf59a1b2318117` | `after-product-tree.json` |

产品树指纹由共享的 `scripts/lib/product-tree-provenance.mjs` 计算，覆盖
`index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、
`vite.config.ts`、`public/`、`src/`、受控的 `scripts/` 构建输入（缺失的历史
构建脚本根跳过；这两棵归档早于这些脚本）与工作区里存在的 `.env*`；测试源与
`.DS_Store` 不计入，因为 Vite 不会打包它们。两份清单由
`git archive <commit> | tar -x` 展开后运行共享 CLI 生成，提交在本目录，因此
容器内不需要 git 历史。

`capture-records.mjs` 在 **任何 `vite build` 之前**对两棵树执行
`assertProductTree`：树漂移时列出全部 `added` / `removed` / `modified` 文件并
拒绝采集；`--after-commit` 必须等于固定的 After 产品提交，否则同样在构建前失败。
`capture-report.json` 同时记录两类事实：`provenance`（Before / After 产品 commit
与产品树 digest）和 `afterBuildTree` / `beforeBuildTree`（实际构建树的
digest / root）。复核某一棵树：

```sh
node evidence/plan-716-records/provenance.mjs .plan/plan-716-after --lane after
```

## 复现

Before 与 After 基线都用 `git archive` 展开，不要在同一棵树里切分支；依赖复用共享缓存：

```sh
mkdir -p .plan/plan-716-before .plan/plan-716-after
git archive c0769bf2 | tar -x -C .plan/plan-716-before
git archive b87f25e6 | tar -x -C .plan/plan-716-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-716-records/capture-records.mjs \
  --after-commit b87f25e61d65a6627910eb43d9b012ee14363184
```

采集脚本在容器内分别构建 `.plan/plan-716-before` 与 `.plan/plan-716-after`，
用 `vite preview` 先后托管 4207（Before）与 4206（After），再抓取 4 组页面/视口
组合。脚本把每张图的尺寸、sha256、`h1`、入口数量和记录数量以 JSON 打印到
stdout；`capture-report.json` 记录构建 commit、镜像 digest、产品树 provenance、
实际构建树、预置战绩和每张图的状态断言。采集时 `PREVIEW_PORT` 可覆盖 After
端口（Before 自动用 +1），`BEFORE_ROOT` / `AFTER_ROOT` 可覆盖归档目录。
`.plan/plan-716-after-commit` 只是容器便利：其中的值同样要经固定的
`--after-commit` 校验，不能用来标另一个提交。

## 局限

- 接入 provenance 后在固定 Playwright 容器内按上述归档重采 8 张 PNG，尺寸与
  sha256 与已提交值逐字节相同，未用新字节覆盖历史证据。
- sha256 是本次容器采集字节的记录；脚本保证场景、状态、几何与等待条件一致，
  不承诺在不同主机或不同镜像上逐字节相同。
- 本目录只覆盖大厅入口与 `#/records` 两个页面在 1440×1000 / 320×640 的视觉对比；
  WebKit、Pixel 7 与更多交互流程由仓库的 e2e 测试覆盖，不在本目录重复。
- 为了满足「PNG 尺寸等于视口」，两个视口都用 DPR 1；这与既有证据目录里
  320×640 用 DPR 2 的手机矩阵口径不同，比较时以本 README 的 DPR 列与
  `capture-report.json` 为准。
