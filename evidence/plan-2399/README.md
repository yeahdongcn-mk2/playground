# 共享游戏壳层与结算动作层大字适配 Before / After 证据（Issue #2399 / 子任务 t1）

本目录是 Issue #2399 子任务 t1（PR #2413）的真实应用 Before / After 视觉证据。它覆盖共享游戏页壳层（`game-heading`、`back-link`、`route-pill`、`challenge-notice`、`panel-card`、`control-list`、`panel-actions`、`.button`）以及共享结算 / 动作层（`report-save-action`、`challenge-settlement`、`achievement-settlement`、`ghost-link-action`、`report-link-action`）在 320×640 窄屏与 1440×1000 桌面、`large` / `xlarge` 两档下的真实显示。Before 与 After 都由宿主上的 `git archive` 还原固定产品树，在同一固定 Playwright 容器里重新构建并用真实 Chromium 截图；没有 mock、没有手工改图、没有伪造基线。

## 固定产品 revision

- **Before 基线**：`944fe30e97a5d6d6ab53b0cc0382844b68326fa5`（`944fe30e`，`origin/main`，也是 PR #2413 分支的 merge-base）。共享游戏壳层没有 large / xlarge 重排规则：`game-heading` 保持桌面三列 / 窄屏两列，`.back-link` 与 `.route-pill` 仍是 `white-space: nowrap`，`.challenge-notice` 仍 `align-items: baseline`，`.panel-card` 不是内部滚动容器，`.control-list dd` 默认换行，`.route-pill` 在桌面仍是普通块级元素，结算 / 动作层沿用 `align-items: center`。
- **After 产品提交**：`2358f369b19d1b58ad8c6065f1712e90d384b197`（`2358f369`，PR #2413 分支的修复提交，也是上一轮评审通过 head）。`src/styles/app.css` 增加 8 组 `html[data-text-scale="large" | "xlarge"] .view--game` 适配规则（含 `@media (min-width: 861px)` 与 `@media (max-width: 720px)` 两个媒体分支），5 个共享结算 / 动作 CSS 增加对应 scoped 规则。`body` 仍为固定 `16px`（t1 只调整共享游戏壳层与结算动作层，不改变 normal 16px 契约）。
- **证据提交**：本目录、采集报告与只读守卫在后续证据提交入库；PR 描述中的 Before / After 链接固定到该证据提交的完整 commit SHA。证据提交不改变产品树，因此当前产品树与 After 产品提交逐字节一致。

| 阶段 | 产品提交 | 产品树 sha256 | 产品文件数 |
| --- | --- | --- | --- |
| Before | `944fe30e97a5d6d6ab53b0cc0382844b68326fa5` | `43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810` | 205 |
| After | `2358f369b19d1b58ad8c6065f1712e90d384b197` | `4bbcac802841bd9cf907ab54d03a1c654c78f0ca69cab4d6181fd56ed4d465cf` | 205 |

## 采集环境与场景

- 固定 Playwright 容器：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，平台 `linux/amd64`，Chromium `156.0.8078.80`，Playwright `1.64.1`，Node `v26.13.0`。
- 浏览器上下文：DPR `1`、`colorScheme: dark`、`reducedMotion: reduce`（冻结空白页画布脉冲与转场，保证截图字节稳定）、`locale: zh-CN`、`timezone: UTC`，固定时钟 `2026-12-28T12:00:00.000Z`。
- 每个场景分别以 `large` 和 `xlarge` 两档捕获；同一场景、档位、视口下 Before / After 使用完全相同的上下文与滚动位置（页面顶部）。

| 场景 id | 路由 | 说明 |
| --- | --- | --- |
| `blank` | `#/games/blank?debug=1` | 空白游戏页（共享 game-heading / route-pill / panel-card / control-list / panel-actions / button） |
| `snake` | `#/games/snake?debug=1&food=11,10` | 贪食蛇 READY 页（共享 game-heading / panel-card / control-list / panel-actions） |
| `snake-notice` | `#/games/snake?challenge=!!!` | 无效挑战链接提示（共享 challenge-notice 的对齐方式） |
| `2048-gameover` | `#/games/2048?debug=1&board=2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8&seed=135` | 2048 结算覆盖层（共享 report-save-action / challenge-settlement / achievement-settlement / button） |
| `zhen-sha` | `#/games/zhen-sha?debug=1` | 镇煞游戏页（共享 panel-card / control-list / panel-actions / button） |

## 截图清单

| 文件 | 阶段 | 场景 | 档位 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | --- | ---: | --- |
| [`before-blank-large-1440x1000.png`](before-blank-large-1440x1000.png) | Before | `blank` | `large` | 1440×1000 | 474461 | `45d8c852cd68a0a5d395d6bdc78d8d2120cbd8ceb6c1e3c5913e5479ccd9f856` |
| [`before-blank-xlarge-1440x1000.png`](before-blank-xlarge-1440x1000.png) | Before | `blank` | `xlarge` | 1440×1000 | 485024 | `3d7b46776a1cfdad48b2fdafcae03bc57bb03818450d0f93e4fb59469424b2e0` |
| [`before-blank-large-320x640.png`](before-blank-large-320x640.png) | Before | `blank` | `large` | 320×640 | 112552 | `39fe5d24ede4541ba63d93cbbded9fddf5593079dfe972804b840222764a1ed3` |
| [`before-blank-xlarge-320x640.png`](before-blank-xlarge-320x640.png) | Before | `blank` | `xlarge` | 320×640 | 120138 | `9d940f688dd3e8a43e77dc97c4aad5c6de40da5138873fc4cf8f79d87fbef71e` |
| [`before-snake-large-320x640.png`](before-snake-large-320x640.png) | Before | `snake` | `large` | 320×640 | 138496 | `51bc52af60dec9b40ddb97284334d28411fc722dc00576cda9c4ef6f51feb193` |
| [`before-snake-xlarge-320x640.png`](before-snake-xlarge-320x640.png) | Before | `snake` | `xlarge` | 320×640 | 135799 | `262a48c08b4ce928c386d1ebf76c6eec99d92e669ad37314a0671245b7db719a` |
| [`before-snake-notice-large-320x640.png`](before-snake-notice-large-320x640.png) | Before | `snake-notice` | `large` | 320×640 | 150832 | `5b328bc17720c194164f3503dbc7f7b3b933de782b7ec449f988afbd7bb78cdd` |
| [`before-snake-notice-xlarge-320x640.png`](before-snake-notice-xlarge-320x640.png) | Before | `snake-notice` | `xlarge` | 320×640 | 139957 | `a5991ae1cf82a9ad165ae868cef2ca6e7eaea39baf7dd71fae8246616343242f` |
| [`before-2048-gameover-large-320x640.png`](before-2048-gameover-large-320x640.png) | Before | `2048-gameover` | `large` | 320×640 | 137772 | `d356a354a9a8489416e7ff4a195420664e1adf3285663d702ae3f1b0d0260ba4` |
| [`before-2048-gameover-xlarge-320x640.png`](before-2048-gameover-xlarge-320x640.png) | Before | `2048-gameover` | `xlarge` | 320×640 | 137536 | `ec8d67c8c25c232afa9bc98ddd58411252aaa46060c93e3a788e810c47f88a48` |
| [`before-zhen-sha-large-320x640.png`](before-zhen-sha-large-320x640.png) | Before | `zhen-sha` | `large` | 320×640 | 171694 | `5c09bc7fa278d6b4ad41fcfb97f8e2255b59040cc2e892a135530a8d433bfd59` |
| [`before-zhen-sha-xlarge-320x640.png`](before-zhen-sha-xlarge-320x640.png) | Before | `zhen-sha` | `xlarge` | 320×640 | 155990 | `259aa215b8993725617cf4a2406887dcf96ffc0c6957f350c99537e9ba33da12` |
| [`after-blank-large-1440x1000.png`](after-blank-large-1440x1000.png) | After | `blank` | `large` | 1440×1000 | 468066 | `e0051a927a2721f89868457015ab8bc0f2128157c9391a7db129b2e3a4b828f8` |
| [`after-blank-xlarge-1440x1000.png`](after-blank-xlarge-1440x1000.png) | After | `blank` | `xlarge` | 1440×1000 | 481024 | `e9f9ad5fcb7ab6245eee420f0490037f16a91029a8ec5f59061481e1971e537e` |
| [`after-blank-large-320x640.png`](after-blank-large-320x640.png) | After | `blank` | `large` | 320×640 | 113866 | `d9c75a4dbfd47fe53879e40eeb73d7482c7e5ca3a3ec00e9363bfac7d54fd21d` |
| [`after-blank-xlarge-320x640.png`](after-blank-xlarge-320x640.png) | After | `blank` | `xlarge` | 320×640 | 118279 | `cdc91abf8451ddf2ee0a6079c0c96b02550c63084b7388fbe8c7502c1526f0e0` |
| [`after-snake-large-320x640.png`](after-snake-large-320x640.png) | After | `snake` | `large` | 320×640 | 137463 | `e969e686eb5f5b23d7bc1766397dc87a226cd79d58f04bd0d85fb95ffd0aa790` |
| [`after-snake-xlarge-320x640.png`](after-snake-xlarge-320x640.png) | After | `snake` | `xlarge` | 320×640 | 131353 | `8424de7afd75a6f03e561b2838757864b23ea0dd9ac63f20d3e08a5e8e9f457a` |
| [`after-snake-notice-large-320x640.png`](after-snake-notice-large-320x640.png) | After | `snake-notice` | `large` | 320×640 | 143725 | `b33ab9b25760239215f7a4dde8390662cb948a09f501e30dac100caf87d2d65d` |
| [`after-snake-notice-xlarge-320x640.png`](after-snake-notice-xlarge-320x640.png) | After | `snake-notice` | `xlarge` | 320×640 | 138250 | `47c3972f7859ae7052cb33c4c406df6b59775174a9b58eeb4db27fb99c108732` |
| [`after-2048-gameover-large-320x640.png`](after-2048-gameover-large-320x640.png) | After | `2048-gameover` | `large` | 320×640 | 136137 | `f3ae867001e707a54f922e3f25cdc878181ecb8e7f7f291cb88da1e1923da4b8` |
| [`after-2048-gameover-xlarge-320x640.png`](after-2048-gameover-xlarge-320x640.png) | After | `2048-gameover` | `xlarge` | 320×640 | 137831 | `996594c35475ec858da23f0de7f30d194330806d9c534d09efcde7df85bd73c3` |
| [`after-zhen-sha-large-320x640.png`](after-zhen-sha-large-320x640.png) | After | `zhen-sha` | `large` | 320×640 | 165669 | `5a1ee92396917ee7eb49d69014dfd20bd925c7cf97232822911c11800ef6ac7f` |
| [`after-zhen-sha-xlarge-320x640.png`](after-zhen-sha-xlarge-320x640.png) | After | `zhen-sha` | `xlarge` | 320×640 | 156698 | `fc3ce9defa4b3696a07bbbfec4a6bfbeb7626e7dbf2c9bfaf8ad3ad8501045b1` |

全部 12 组同场景、同档位、同视口的 Before / After 截图字节都不同：

| 场景 | 档位 | 视口 | Before 文件 | After 文件 | 字节不同 |
| --- | --- | --- | --- | --- | --- |
| `blank` | `large` | 1440×1000 | [`before-blank-large-1440x1000.png`](before-blank-large-1440x1000.png) | [`after-blank-large-1440x1000.png`](after-blank-large-1440x1000.png) | 是 |
| `blank` | `xlarge` | 1440×1000 | [`before-blank-xlarge-1440x1000.png`](before-blank-xlarge-1440x1000.png) | [`after-blank-xlarge-1440x1000.png`](after-blank-xlarge-1440x1000.png) | 是 |
| `blank` | `large` | 320×640 | [`before-blank-large-320x640.png`](before-blank-large-320x640.png) | [`after-blank-large-320x640.png`](after-blank-large-320x640.png) | 是 |
| `blank` | `xlarge` | 320×640 | [`before-blank-xlarge-320x640.png`](before-blank-xlarge-320x640.png) | [`after-blank-xlarge-320x640.png`](after-blank-xlarge-320x640.png) | 是 |
| `snake` | `large` | 320×640 | [`before-snake-large-320x640.png`](before-snake-large-320x640.png) | [`after-snake-large-320x640.png`](after-snake-large-320x640.png) | 是 |
| `snake` | `xlarge` | 320×640 | [`before-snake-xlarge-320x640.png`](before-snake-xlarge-320x640.png) | [`after-snake-xlarge-320x640.png`](after-snake-xlarge-320x640.png) | 是 |
| `snake-notice` | `large` | 320×640 | [`before-snake-notice-large-320x640.png`](before-snake-notice-large-320x640.png) | [`after-snake-notice-large-320x640.png`](after-snake-notice-large-320x640.png) | 是 |
| `snake-notice` | `xlarge` | 320×640 | [`before-snake-notice-xlarge-320x640.png`](before-snake-notice-xlarge-320x640.png) | [`after-snake-notice-xlarge-320x640.png`](after-snake-notice-xlarge-320x640.png) | 是 |
| `2048-gameover` | `large` | 320×640 | [`before-2048-gameover-large-320x640.png`](before-2048-gameover-large-320x640.png) | [`after-2048-gameover-large-320x640.png`](after-2048-gameover-large-320x640.png) | 是 |
| `2048-gameover` | `xlarge` | 320×640 | [`before-2048-gameover-xlarge-320x640.png`](before-2048-gameover-xlarge-320x640.png) | [`after-2048-gameover-xlarge-320x640.png`](after-2048-gameover-xlarge-320x640.png) | 是 |
| `zhen-sha` | `large` | 320×640 | [`before-zhen-sha-large-320x640.png`](before-zhen-sha-large-320x640.png) | [`after-zhen-sha-large-320x640.png`](after-zhen-sha-large-320x640.png) | 是 |
| `zhen-sha` | `xlarge` | 320×640 | [`before-zhen-sha-xlarge-320x640.png`](before-zhen-sha-xlarge-320x640.png) | [`after-zhen-sha-xlarge-320x640.png`](after-zhen-sha-xlarge-320x640.png) | 是 |

## 断言范围

- 每张截图都断言：`html[data-text-scale]` 等于请求档位；根字号两阶段都保持 `large = 20px`、`xlarge = 24px` 的既有契约；`body` 计算字号两阶段都是固定 `16px`（t1 不改变 normal 16px 契约）；`localStorage` 中的档位与请求一致；页面没有 `pageerror`、没有 `console.error`、没有 fetch / XHR / WebSocket 请求；截图像素尺寸等于命名视口。
- 每张截图都断言场景实际渲染：`blank` 有空白游戏页、至少 2 个面板卡、操作列表与面板动作；`snake` 有贪食蛇 READY 页与控制列表；`snake-notice` 显示「挑战链接不可用」提示并挂载贪食蛇页；`2048-gameover` 通过 `?debug=1&board=...&seed=135` 与一次 `ArrowLeft` 进入「新纪录！」覆盖层，并同时渲染 `report-save-action`、`challenge-settlement` 与 `achievement-settlement`（种子进度解锁至少 1 个徽章）；`zhen-sha` 有镇煞游戏页与控制列表。
- **Before** 断言：共享 `.back-link` 与桌面 `.route-pill` 仍 `white-space: nowrap`；320×640 的 `large` 下 `.back-link` 高度低于 44px（`42.9px`）；320×640 的 `game-heading` 仍是两列、`.back-link` 仍为内容宽度（≤ 160px）；桌面 `.route-pill` 仍是块级元素且高度低于 44px（`large 36.4px` / `xlarge 40.9px`）；除《镇煞》外 `.control-list dd` 仍是默认 `overflow-wrap: normal`；`.challenge-notice` 仍 `align-items: baseline`；2048 结算动作仍 `flex-wrap: nowrap` 且 `align-items: center`；`.panel-card` 的 `overflow-x` 为 `visible`。
- **After** 断言：共享 `.back-link` 与桌面 `.route-pill` 高度都 ≥ 44px 且 `white-space: normal`；320×640 下 `game-heading` 重排为单列（`296px`）且 `.back-link` 铺满该列；桌面 `.route-pill` 计算 display 为 `flex`（`inline-flex` 作为 grid item 被 blockify）并居中；`.control-list dd`（除《镇煞》外）`overflow-wrap: anywhere`；`.challenge-notice` 为 `align-items: flex-start`；`.panel-card` 为 `overflow-x: auto`；2048 的 `report-save-action` 为 `flex-wrap: wrap` + `align-items: stretch`、`challenge-settlement__actions` 为 `align-items: stretch`，结算按钮均 ≥ 44px，覆盖层与动作区均不超出视口且没有内部横向滚动；`.view--game` 壳层、`game-heading`、最大 `panel-card` 右缘与最大 `.button` 右缘都在视口内。
- 已知边界：320×640 下文档仍存在横向溢出（`large` 327 / `xlarge` 355，Before 与 After 相同），其来源是 `.site-header` 等外壳 chrome，位于 `#view` 之外；外壳大字适配属于 Issue #2398 子任务 t1（PR #2412）。因此 After 的页面级断言改为「所有仍溢出的元素都在 `#view` 之外」，游戏壳层自己的重排由上面的壳层原子断言与字节差异证明。
- 报告中的 2 条汇总断言（全部单图断言通过、所有 Before / After 字节不同）也必须通过。

## 复现

在仓库根的生成工作树中执行：

```sh
mkdir -p .plan/plan-2399-before .plan/plan-2399-after
git archive 944fe30e97a5d6d6ab53b0cc0382844b68326fa5 | tar -x -C .plan/plan-2399-before
git archive 2358f369b19d1b58ad8c6065f1712e90d384b197 | tar -x -C .plan/plan-2399-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2399/capture.mjs
```

脚本会先按固定 sha256 与文件数校验两棵树（Before `43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810` / 205 个文件，After `4bbcac802841bd9cf907ab54d03a1c654c78f0ca69cab4d6181fd56ed4d465cf` / 205 个文件），再在容器中分别构建并启动本地 preview，按固定场景表重新生成 24 张 PNG 与 `capture-report.json`。After 产品提交尚未合入 `main`，因此复现 After 需要该提交对象在当前仓库对象库中可用（PR 分支或合并后的历史都可）。

## 目录边界

本目录只包含 `capture.mjs`、`capture-report.json`、本 README 与 24 张应用截图；不改 `docs/screenshots/` 索引或截图 manifest，不改预算 / e2e 计数文档，也不改产品源码。PR 描述的证据链接固定到本目录入库的证据提交 SHA。
