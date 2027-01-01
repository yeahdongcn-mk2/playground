# 设置页「正文大小」Before / After 证据（Issue #2397 / 子任务 t0）

本目录是 Issue #2397（`yeahdongcn-mk2/playground#2397`）第 0 条子任务
t0 的真实、可复核 Before / After 证据：在 `src/app/settings-page.ts` 的
设置卡列表新增「正文大小」卡（`section.settings-card` +
`aria-labelledby="settings-text-scale-title"`，`<fieldset>` / `<legend>`），
包含三个原生 radio（`name="settings-text-scale"`，`value` 为
`normal` / `large` / `xlarge`，`data-testid` 为
`settings-text-normal` / `settings-text-large` / `settings-text-xlarge`，
可见文案「标准」「大」「特大」）；说明文字点明会立即改变整站文字大小并
作用于六款游戏界面；选中状态由 `SettingsService` 驱动，用户选择时调用
`setTextScale()`，订阅与 `refresh()` 后回显当前档位；CSS 补齐布局、
44px 命中区、图例与 label 关联和可见焦点；既有音效 / 音量 / 动画三项控制
的语义、文案与 testid 保持不变。

- **Before 基线**：`d11de418ed4fbd340b3dc2888e278b8d7804f26d`（`d11de418`，
  本程起点 / `main` 基线）。设置页只有音效、音量、动画与「本机数据」四张
  卡，没有「正文大小」卡、三档 radio 或提示文案。
- **After 产品提交**：`448c2574c320cbfda67098056f9e624856a32b43`（`448c2574`，
  本任务产品提交，包含实现与单测；不包含本目录证据、守卫单测与
  `docs/screenshots/README.md` 登记）。设置页在「动画」与「本机数据」之间
  出现「正文大小」卡，默认选中「标准」，切到「特大」后根字号为 24px。
- **采集脚本**：[`capture.mjs`](./capture.mjs)
- **采集报告**：[`capture-report.json`](./capture-report.json)（逐项断言、
  实测 DOM 与布局、截图字节与 sha256、键盘交互验证）
- **只读结构守卫**：
  [`tests/unit/evidence-plan-2397.test.ts`](../../tests/unit/evidence-plan-2397.test.ts)

## 固定产品树与来源锁定

两棵产品树都从固定 commit 的 `git archive` 展开；`capture.mjs` 在构建前用
`scripts/lib/product-tree-provenance.mjs` 的 `computeProductTreeDigest`
校验整棵产品树的 digest 与文件数，任一漂移都会在 `vite build` 前失败。
证据来自这两棵固定树在固定 Playwright 容器内的真实构建与真实 Chromium
截图，不是当前工作树的近似值，也不是 mockup，不是当前工作树混采。

| 阶段 | 提交 | 产品树 digest | 文件数 |
| --- | --- | --- | --- |
| Before | `d11de418ed4fbd340b3dc2888e278b8d7804f26d` | `657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd` | 204 |
| After | `448c2574c320cbfda67098056f9e624856a32b43` | `43c261f3db477e1ded02b0cebb5f1794601014210adeb097bde86bd5d0ffbb2a` | 205 |

## 采集环境与场景

- **固定容器**：
  `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
  （`linux/amd64`）；`source=container`、`target=desktop`、`engine=chromium`、
  Playwright `1.64.1`、Chromium headless `156.0.8078.80`、Node `v26.13.0`、
  `dpr=1`、`colorScheme=dark`、`reducedMotion=no-preference`、`locale=zh-CN`、
  `timezone=UTC`。
- **同一设置页场景**：两阶段都在同一上下文参数下打开真实路由 `#/settings`，
  等待 `[data-testid="settings-page"]` 与 `[data-testid="settings-home"]`
  后滚动到目标卡（Before 为「本机数据」卡，After 为「正文大小」卡），让目标
  卡完整落在视口内；After「特大」态先聚焦 `settings-text-normal`，用两次
  原生 `ArrowRight` 从「标准」切到「大」再到「特大」，再滚动到「正文大小」
  卡。截图前统一调用 `settleCapturePaint` 与
  `captureStableBytes({ animations: 'disabled' })`。没有替换任何页面 DOM 或
  CSS，没有 mockup。
- **视口**：桌面 `1440×1000` 与窄屏 `320×640`，均为视口截图
  （`fullPage: false`），PNG 尺寸与视口逐项断言相等。

## 实测截图与 sha256

| 文件 | 阶段 | 场景 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `before-settings-1440x1000.png` | Before | 设置页默认态（无「正文大小」卡） | 1440×1000 | 129073 | `1e781593a060c467857c7dd9fa904d9de5a75e7efc1d690a7db5f5b22524f9a5` |
| `before-settings-320x640.png` | Before | 设置页默认态（无「正文大小」卡） | 320×640 | 53547 | `79ea28bb1f28cc9b8d9a9ba9dc70f5c42d8251be57c1adb7f9243590b6dcbc09` |
| `after-settings-default-1440x1000.png` | After | 默认态（选中「标准」） | 1440×1000 | 114715 | `44da6cd85746f01fb9e6e2d78f52233e598a6eb4c66732743b8898f06824bb5f` |
| `after-settings-xlarge-1440x1000.png` | After | 键盘切到「特大」 | 1440×1000 | 180487 | `affdb075cf90a7dbdc4743b6ec1ca007ceb2799dd99bf81603a6825d7fdf59b5` |
| `after-settings-default-320x640.png` | After | 默认态（选中「标准」） | 320×640 | 40987 | `6c4cac20e8aebd67f47585a80cb506bf0268676f4b4e68510f0f20110c668d04` |
| `after-settings-xlarge-320x640.png` | After | 键盘切到「特大」 | 320×640 | 52895 | `0981af894f91b844f0195a532cb42138885ea188fbe097bdbddcea986556b951` |

## 采集断言与交互验证

- **六张截图逐项断言**：视口与截图尺寸一致；无 pageerror 与 console.error；
  页面自身零 `fetch` / XHR / WebSocket；Before 断言无「正文大小」卡片、
  fieldset / legend 与三个 text-scale radio，正文不含「正文大小」或
  「六款游戏界面」，`html` 无 `data-text-scale` 且根字号 16px，卡序为
  音效 / 音量 / 动画 / 本机数据，既有五个控制与「返回大厅」可见且标签 /
  testid / 默认值不变，存储键为空。
- **After 默认态（两视口）**：断言「正文大小」`section.settings-card` 的
  `aria-labelledby`、`h2#settings-text-scale-title`、fieldset / legend、
  提示文案含「立即改变整站文字大小」与「六款游戏界面」；三个原生 radio 的
  `name` / `value` / 可见文案 / label 关联 / `aria-checked` 正确，默认仅
  「标准」选中；三个 radio 命中区均 ≥44×44 CSS px；卡序在「动画」与
  「本机数据」之间；「正文大小」卡完全落在视口内且不与既有卡片或
  「返回大厅」重叠；`html[data-text-scale="normal"]`、根字号 16px、
  `playground:v1:settings.textScale` 未写入；代表性 `.settings-page__lede`
  实测 15.2px、提示文字 13.76px。
- **After「特大」态（两视口）**：断言仅「特大」选中且 `aria-checked` 同步，
  `html[data-text-scale="xlarge"]`、根字号 24px、代表性正文 22.8px、
  提示文字 20.64px（>16px），存储键恰好只有
  `playground:v1:settings.textScale = 'xlarge'`；「正文大小」卡完整落在
  视口内、不与既有卡片 / 返回入口重叠。After 默认态与「特大」态各跑一次
  原生键盘交互：聚焦「标准」后按 `ArrowRight` 依次切到「大」（20px、
  写入 `large`、焦点与 `aria-checked` 移到 `settings-text-large`）和
  「特大」（24px、写入 `xlarge`、焦点与 `aria-checked` 移到
  `settings-text-xlarge`），过程零网络、无 console error。
- **Before / After 对比**：`settings` 场景（Before 默认态 vs After 默认态）与
  `after-text-scale` 场景（After 默认态 vs After「特大」态）在 1440×1000、
  320×640 两对截图 sha256 均不同，`visibleVisualDifference=true`，差异即
  新增「正文大小」卡与字号放大。

## 已知边界

- After 在 `320×640` 选中「特大」时，「正文大小」卡与三个 radio 自身没有
  横向溢出：卡 `rect` 为 `left=12, right=308, width=296`，完全落在视口内，
  所有 radio 与标签均在卡内；但整页 `documentElement.scrollWidth=355` 大于
  `clientWidth=320`，越界元素仅为站点页眉的 `.site-nav`（`right=354.88`）与
  `[data-testid="enter-settings"]` 链接（`right=354.88`）。这是字号契约后
  既有页眉在大字号下的布局问题，由 #2398「大厅与八个页面在 150% 字号下不
  溢出」负责修复，不在 #2397/t0 的范围（本任务不改页面 / 游戏排版，也不改
  `src/styles/app.css`）。采集脚本把这一已登记实例记成断言
  `document horizontal overflow at 320px xlarge is limited to the pre-existing site header nav (#2398)`，
  并校验越界元素只可能是 `site-nav` / `enter-settings`；其余五张截图仍逐张
  断言 `document has no horizontal scroll`（Before 两视口与 After 默认态两
  视口均 `scrollWidth == clientWidth`）。#2398 修复后重新采集时应移除该已知
  边界。
- 本次证据只覆盖设置页单页的默认 / 特大状态与单位键盘交互；三端 e2e、
  导入导出往返与清空本机数据回显由后续子任务与既有单测覆盖。

## 固定归档展开与复采

```bash
mkdir -p .plan/plan-2397-before .plan/plan-2397-after
git archive d11de418ed4fbd340b3dc2888e278b8d7804f26d | tar -x -C .plan/plan-2397-before
git archive 448c2574c320cbfda67098056f9e624856a32b43 | tar -x -C .plan/plan-2397-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2397/capture.mjs
```

两棵固定树（Before `d11de418`、After `448c2574`）从仓库对象展开后，采集脚本
会在容器内校验 product tree digest 与文件数，再真实构建并截图；不要用当前
工作树替代固定树采集，也不要手工改 PNG 或报告里的字节 / sha256。复采后
运行 `npx vitest run tests/unit/evidence-plan-2397.test.ts` 校验证据结构与
字节一致性；`docs/screenshots/README.md` 的「设置页『正文大小』Before/After
来源」一节登记了本目录与本守卫。
