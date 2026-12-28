# 设置页「清空本机数据」Before / After 证据（Issue #2135 / 子任务 t0）

本目录是 Issue #2135（`yeahdongcn-mk2/playground#2135`）子任务 t0 的真实、
可复核 Before / After 证据：在 `src/app/settings-page.ts` 设置卡列表新增
「本机数据」卡与 `data-testid="settings-reset"`「清空本机数据」按钮，点击后
展开 `data-testid="settings-reset-confirm"` 二次确认区；`SettingsPageOptions`
增加可选的 `clearLocalData` 回调（未注入时调用 `src/share/local-data-reset.ts`
的共享 `resetLocalData` 契约），确认按钮 `settings-reset-confirm-yes`
（「确认清空」）调用一次并立即禁用，成功以 `role="status"` 的
`settings-reset-status` 播报已清空条数，失败以 `role="alert"` 的
`settings-reset-alert` 播报失败；`settings-reset-cancel`（「取消」）或
Escape 只收起确认区并把焦点归还 `settings-reset`。本任务不改
`src/app/app.ts`，外壳刷新由 #2136 接线。

- **Before 基线**：`7f78af7e645983b9840681894e88305660d667ea`（`7f78af7e`，
  `main` 基线）。设置页只有音量、动画与音效三张卡，没有「本机数据」卡、
  清空入口或确认区。
- **After 产品提交**：`eb262c4dce457349091976075e97d637a1364f11`（`eb262c4d`，
  本任务产品提交，包含实现、单测、预算文档与精确基线字节；不包含本目录
  证据与守卫单测）。设置页底部出现「本机数据」卡与两步确认入口。
- **采集脚本**：[`capture.mjs`](./capture.mjs)
- **采集报告**：[`capture-report.json`](./capture-report.json)（逐项断言、
  实测 DOM 与布局、截图字节与 sha256、交互验证）
- **只读结构守卫**：[`tests/unit/evidence-plan-2135.test.ts`](../../tests/unit/evidence-plan-2135.test.ts)

## 固定产品树与来源锁定

两棵产品树都从固定 commit 的 `git archive` 展开；`capture.mjs` 在构建前用
`scripts/lib/product-tree-provenance.mjs` 的 `computeProductTreeDigest`
校验整棵产品树的 digest 与文件数，任一漂移都会在 `vite build` 前失败。
证据来自这两棵固定树在固定 Playwright 容器内的真实构建与真实 Chromium
截图，不是当前工作树的近似值，也不是 mockup，不是当前工作树混采。

| 阶段 | 提交 | 产品树 digest | 文件数 |
| --- | --- | --- | --- |
| Before | `7f78af7e645983b9840681894e88305660d667ea` | `1d7f82567caf6f29d76690f07b58f37344bbb98810c13faaeb5025089ffc9eb1` | 185 |
| After | `eb262c4dce457349091976075e97d637a1364f11` | `19c531041aed00dc5c1798111f132d73c3904c03a40edd13805596d037497af7` | 185 |

## 采集环境与场景

- **固定容器**：
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）；`source=container`、`target=desktop`、`engine=chromium`、
  Playwright `1.64.1`、Chromium headless `156.0.8078.80`、Node `v26.13.0`、
  `dpr=1`、`colorScheme=dark`、`reducedMotion=reduce`、`locale=zh-CN`、
  `timezone=UTC`。
- **同一设置页场景**：两阶段都在同一上下文参数下打开真实路由 `#/settings`，
  等待 `[data-testid="settings-page"]` 与 `[data-testid="settings-home"]`
  后滚动到页面底部，让「本机数据」卡与页脚落在视口内；Before 只有既有三张
  设置卡与页脚，After 默认态显示未展开的「本机数据」卡。After 另打开确认区
  并再次滚动到确认面板，种子键仅为 `playground:v1:report.history` 与
  `playground:v1:snake.best.normal`，确认前未点击确认按钮，存储保持不变；
  截图前统一调用 `settleCapturePaint` 与
  `captureStableBytes({ animations: 'disabled' })`。没有替换任何页面 DOM 或
  CSS，没有 mockup。
- **视口**：桌面 `1440×1000` 与窄屏 `320×640`，均为视口截图
  （`fullPage: false`），PNG 尺寸与视口逐项断言相等。

## 实测截图与 sha256

| 文件 | 阶段 | 场景 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-settings-1440x1000.png` | Before | 设置页默认态 | 1440×1000 | 162592 | `1459f24992d81c327818821e2f3241e0cfd032ba6eebdd45bac8a2eeaf6a3a26` |
| `before-settings-320x640.png` | Before | 设置页默认态 | 320×640 | 56263 | `d99d9ff6fc11bc6e02c1eff10713d8ed158f6a3f9be1001c8766920e774d3ba1` |
| `after-settings-1440x1000.png` | After | 设置页默认态 | 1440×1000 | 129073 | `1e781593a060c467857c7dd9fa904d9de5a75e7efc1d690a7db5f5b22524f9a5` |
| `after-settings-320x640.png` | After | 设置页默认态 | 320×640 | 53547 | `79ea28bb1f28cc9b8d9a9ba9dc70f5c42d8251be57c1adb7f9243590b6dcbc09` |
| `after-confirm-1440x1000.png` | After | 确认区展开 | 1440×1000 | 108730 | `f6efc4116d6192c874772f0476fbe1e2947b0bc23577690a93a1c086b3ba97ae` |
| `after-confirm-320x640.png` | After | 确认区展开 | 320×640 | 56517 | `2577b35a5de05d1824adb285d2c44bac7136706bfd126dc5c98baa623f8b4c45` |

## 采集断言与交互验证

- **六张截图逐项断言**：无横向滚动；无 pageerror 与 console.error；页面自身
  零 `fetch` / XHR / WebSocket。Before 断言无「本机数据」卡、无
  `settings-reset` / 确认区 / status / alert，既有五个设置控件可见且存储为
  空；After 默认态断言按钮文案「清空本机数据」、`aria-expanded="false"`、
  确认区 `hidden`、确认 / 取消按钮文案、status 与 alert 的 role 且内容为空、
  触发按钮命中区 ≥44×44 CSS px；After 确认态断言 `aria-expanded="true"`、
  确认区可见、说明包含「本机最高分」「战绩册」「每日打卡」「成就」「幽灵」
  「未完成续玩」「设置」且「不会碰其他应用的数据」、确认 / 取消是可用的原生
  按钮、三个按钮命中区均 ≥44×44 CSS px、确认区不遮挡既有五个控件（检查
  矩形相交为空）、打开确认区未删除种子键、焦点仍在 `settings-reset`。
- **After × 两视口交互**：打开确认区前不删任何键且焦点留在入口；焦点顺序
  自然为 `settings-reset` → `确认清空` → `取消` → `返回大厅`；取消只收起
  确认区、把焦点归还 `settings-reset` 且不删键；Escape 同样只收起、归还
  焦点且不删键；点击确认后按钮立即禁用（`yesDisabled=true`），只删除
  `playground:v1:` 前缀键并保留 `other-app:keep` / `playground:v10:keep`，
  status 播报「已清空 3 条」，alert 为空，确认区收起且焦点回到
  `settings-reset`；全程不刷新页面、不导航（marker 存活且 `framenavigated`
  计数不变）、页面自身零 `fetch` / XHR / WebSocket、无 pageerror /
  console.error。失败播报（`role="alert"`）由
  `tests/unit/settings-page.test.ts` 的回调失败与抛出分支覆盖。
- **Before / After 对比**：`settings` 场景在 1440×1000 与 320×640 两对截图
  sha256 均不同，`visibleVisualDifference=true`，差异即新增的「本机数据」卡
  与清空入口。

## 已知边界

- 清空成功后确认区收起并把焦点归还 `settings-reset`，确认按钮保持 disabled；
  重新打开确认区会重置按钮与播报内容。
- 默认路径只调用共享 `resetLocalData` 契约；清空后当前页的设置控件仍显示
  内存中的旧值，刷新页面或由 #2136 接入 `clearLocalData` 回调触发外壳刷新
  后更新。
- 清空只覆盖本应用 `playground:v1:` 命名空间，不触碰其他应用数据，不提供
  撤销；失败时确认区保持展开、确认按钮重新可用并恢复焦点、由 `role="alert"`
  播报失败，可直接重试；重新打开确认区会清空上一次的按钮状态与播报内容。
- 本证据未模拟注入回调（#2136 才接线 `src/app/app.ts`）；注入回调替换默认
  存储调用的行为由 `tests/unit/settings-page.test.ts` 覆盖。

## 固定归档展开与复采

```bash
mkdir -p .plan/plan-2135-before .plan/plan-2135-after
git archive 7f78af7e645983b9840681894e88305660d667ea | tar -x -C .plan/plan-2135-before
git archive eb262c4dce457349091976075e97d637a1364f11 | tar -x -C .plan/plan-2135-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2135/capture.mjs
```

两棵固定树（Before `7f78af7e`、After `eb262c4d`）从仓库对象展开后，采集脚本
会在容器内校验 product tree digest 与文件数，再真实构建并截图；不要用当前
工作树替代。
