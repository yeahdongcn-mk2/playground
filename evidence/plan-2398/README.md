# 外壳、大厅、战报与路由态大字适配 Before / After 证据（Issue #2398 / 子任务 t1）

本目录是 Issue #2398 子任务 t1（PR #2412）的真实应用 Before / After 视觉证据。它覆盖外壳、大厅、战报深链与战报错误态、未知路由错误态、路由加载态，以及《镇煞》字标 / 朱印从 px clamp 改为等价 rem clamp 后随根字号缩放的页头。Before 与 After 都由宿主上的 `git archive` 还原固定产品树，在同一固定 Playwright 容器里重新构建并用真实 Chromium 截图；没有 mock、没有手工改图、没有伪造基线。

## 固定产品 revision

- **Before 基线**：`944fe30e97a5d6d6ab53b0cc0382844b68326fa5`（`944fe30e`，采集时 `origin/main` 的基线提交）。`body` 保持固定 `16px`，外壳 / 大厅 / 战报 / 路由态没有 large / xlarge 重排规则；《镇煞》字标与朱印使用 px clamp。
- **After 产品提交**：`42a8f4069967773d081cf033e9608bdcc17ddca7`（`42a8f406`，PR #2412 分支 `agent/plan-2398-t0` 的修复提交）。`body` 改为 `1rem`，`src/styles/app.css` 增加 37 条 scoped 适配规则（含 1 条 `@media (max-width: 560px)`），《镇煞》字标与朱印改为等价 rem clamp；共享 `.button` 覆盖关系也已记录并补测试。
- **证据提交**：本目录、采集报告与只读守卫在后续证据提交入库；PR 描述中的 Before / After 链接固定到该证据提交的完整 commit SHA。证据提交不改变产品树；该证据之后 main 继续合入产品改动并同步到 PR #2412 分支，当前产品树不再与 After 产品提交逐字节一致。After 证据固定对应上表的 After 产品提交。

| 阶段 | 产品提交 | 产品树 sha256 | 产品文件数 |
| --- | --- | --- | --- |
| Before | `944fe30e97a5d6d6ab53b0cc0382844b68326fa5` | `43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810` | 205 |
| After | `42a8f4069967773d081cf033e9608bdcc17ddca7` | `25e89349ac87bdf39db0a0a3ead128e4074689192620e06dad6ab232c43445f6` | 205 |

## 采集环境与场景

- 固定 Playwright 容器：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，平台 `linux/amd64`，Chromium `156.0.8078.80`，Playwright `1.64.1`，Node `v26.13.0`。
- 浏览器上下文：DPR `1`、`colorScheme: dark`、`reducedMotion: no-preference`、`locale: zh-CN`、`timezone: UTC`，固定时钟 `2026-12-28T12:00:00.000Z`。
- 每个场景分别以 `large` 和 `xlarge` 两档捕获；同一场景、档位、视口下 Before / After 使用完全相同的上下文与滚动位置（页面顶部）。

| 场景 id | 路由 | 说明 |
| --- | --- | --- |
| `hub` | `#/` | 大厅（含页头、hero、六张游戏卡、本机幽灵与关于入口） |
| `report` | `#/report/snake/eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJzbmFrZSIsImdhbWVUaXRsZSI6Iui0qumjn-ibhyIsInJlc3VsdCI6IndvbiIsInByaW1hcnlOdW1iZXIiOjEyMCwic2Vjb25kYXJ5TnVtYmVycyI6WzQsMTMyXSwidGltZUxhYmVsIjoiMjAyNi0xMi0wMyAyMToyNSIsImFjY2VudCI6IiNhM2U2MzUifQ` | 战报深链有效态（卡片、结果、动作与元信息） |
| `report-error` | `#/report/snake/AAAA` | 战报深链不可用态 |
| `route-error` | `#/not-a-real-route` | 未知路由错误态 |
| `route-loading` | `#/report/snake/eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJzbmFrZSIsImdhbWVUaXRsZSI6Iui0qumjn-ibhyIsInJlc3VsdCI6IndvbiIsInByaW1hcnlOdW1iZXIiOjEyMCwic2Vjb25kYXJ5TnVtYmVycyI6WzQsMTMyXSwidGltZUxhYmVsIjoiMjAyNi0xMi0wMyAyMToyNSIsImFjY2VudCI6IiNhM2U2MzUifQ` | 路由加载占位态（战报懒加载 chunk 被暂挂） |
| `zhen-sha` | `#/games/zhen-sha?debug=1` | 镇煞页面（rem clamp 字标与页头） |

## 截图清单

| 文件 | 阶段 | 场景 | 档位 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | --- | ---: | --- |
| [`before-hub-large-1440x1000.png`](before-hub-large-1440x1000.png) | Before | `hub` | `large` | 1440×1000 | 427109 | `8a249b9562b6481fca8731b08e7bcebfcc64391c2bd42fa5ad9c01b308803a49` |
| [`before-hub-xlarge-1440x1000.png`](before-hub-xlarge-1440x1000.png) | Before | `hub` | `xlarge` | 1440×1000 | 499769 | `4ce740f22ae21d14dbef9b49c21b2a1bd62f9ae9d022a0b2aa6c4fa8baa515bc` |
| [`before-hub-large-320x640.png`](before-hub-large-320x640.png) | Before | `hub` | `large` | 320×640 | 129567 | `cdd25e6686c74e46ccd52f88fb0093cd3c0a4b9483cf4a80aafdf3cb79202447` |
| [`before-hub-xlarge-320x640.png`](before-hub-xlarge-320x640.png) | Before | `hub` | `xlarge` | 320×640 | 123524 | `e2cd6289d40d4862bba39730c245544c93170d12b6717c38d8937226a65f03aa` |
| [`before-report-large-320x640.png`](before-report-large-320x640.png) | Before | `report` | `large` | 320×640 | 82329 | `be770a27b18b5f13124d897279fb014add0ad8ffa544700d75c6c2dddf8fd063` |
| [`before-report-xlarge-320x640.png`](before-report-xlarge-320x640.png) | Before | `report` | `xlarge` | 320×640 | 87919 | `2318ec0bcbb1c655951900f821340c4875e1a70ae51250db0bf3aeefe3dc3e1c` |
| [`before-report-error-large-320x640.png`](before-report-error-large-320x640.png) | Before | `report-error` | `large` | 320×640 | 169529 | `35a338aaf5ad76951c91df3736243fd153108a6d6f03bd65ae7f08468f636b5a` |
| [`before-report-error-xlarge-320x640.png`](before-report-error-xlarge-320x640.png) | Before | `report-error` | `xlarge` | 320×640 | 187022 | `a0994419ea32f80efa8c26969067b450de675a322edf640fa79101d7fc291e20` |
| [`before-route-error-large-320x640.png`](before-route-error-large-320x640.png) | Before | `route-error` | `large` | 320×640 | 162362 | `f7ba77e0e1c36960543952de7f329efc9c437c35d6aabebf771359cbd6d9194f` |
| [`before-route-error-xlarge-320x640.png`](before-route-error-xlarge-320x640.png) | Before | `route-error` | `xlarge` | 320×640 | 164454 | `097453fe7fa0304e06464919185ec69459daf6a5c3deb03e4151c1559ddea914` |
| [`before-route-loading-large-320x640.png`](before-route-loading-large-320x640.png) | Before | `route-loading` | `large` | 320×640 | 134403 | `454ef1e79c73f9c7ca371d83919ad44e17527ca73166c19c3e06b5e57ce58200` |
| [`before-route-loading-xlarge-320x640.png`](before-route-loading-xlarge-320x640.png) | Before | `route-loading` | `xlarge` | 320×640 | 135834 | `d42c128f6c7daf2f251d2f1e1a75eeb700f2769f1c5fb95b1abdd95e5565c0b8` |
| [`before-zhen-sha-large-1440x1000.png`](before-zhen-sha-large-1440x1000.png) | Before | `zhen-sha` | `large` | 1440×1000 | 639331 | `92b4c260eea7008262a401bc5b58b20599c5308f2be5014501d8642998114e5f` |
| [`before-zhen-sha-xlarge-320x640.png`](before-zhen-sha-xlarge-320x640.png) | Before | `zhen-sha` | `xlarge` | 320×640 | 159082 | `e43829b8f61b186c604def47557b867613cf936d0e1296fffa96bcbbf36023a5` |
| [`after-hub-large-1440x1000.png`](after-hub-large-1440x1000.png) | After | `hub` | `large` | 1440×1000 | 417100 | `761b56138227a9b8c06c53a7b7a128b815f39b8238daa7493c58430a7446ba79` |
| [`after-hub-xlarge-1440x1000.png`](after-hub-xlarge-1440x1000.png) | After | `hub` | `xlarge` | 1440×1000 | 516605 | `e14a9fb8d9ef00da62f905584eb73ed63e08fcea023fdd5628f6c509d737325b` |
| [`after-hub-large-320x640.png`](after-hub-large-320x640.png) | After | `hub` | `large` | 320×640 | 115073 | `116e4d704b27762b3c170f0c9a81fa13a4e447fa2cd442d10b2786cae38390b5` |
| [`after-hub-xlarge-320x640.png`](after-hub-xlarge-320x640.png) | After | `hub` | `xlarge` | 320×640 | 117198 | `2eb654ea69c438200ae6d0f81fc1b2102361251229ad5247db8ad4e20f964c1c` |
| [`after-report-large-320x640.png`](after-report-large-320x640.png) | After | `report` | `large` | 320×640 | 78106 | `3eb5b5009c818eb8a075875d8b29f4937e588f8cc28cd4cb39dc03c5de7fbe0d` |
| [`after-report-xlarge-320x640.png`](after-report-xlarge-320x640.png) | After | `report` | `xlarge` | 320×640 | 86475 | `80ba9802d151f06aa8f55ca0ac7650dacd081f5e83783c8bf987a9cd57d52840` |
| [`after-report-error-large-320x640.png`](after-report-error-large-320x640.png) | After | `report-error` | `large` | 320×640 | 161321 | `42dc87fded451433614aaf1f2709089f9824703d1def200f6cf4395ca80a5e39` |
| [`after-report-error-xlarge-320x640.png`](after-report-error-xlarge-320x640.png) | After | `report-error` | `xlarge` | 320×640 | 174261 | `ad9eebdcd5da63cdfbd19a47b2e1fb1eea7f2fa1cd503b0710352d5f45c1c1db` |
| [`after-route-error-large-320x640.png`](after-route-error-large-320x640.png) | After | `route-error` | `large` | 320×640 | 163726 | `b8d62182ae7eafc306cb5b7c7b2dced3eebc006fab1ead061b39e38698b3a4ce` |
| [`after-route-error-xlarge-320x640.png`](after-route-error-xlarge-320x640.png) | After | `route-error` | `xlarge` | 320×640 | 145611 | `abe9c2e8cdab94c0eb14a876154b5852c7b54dd594c6403ea8152ba8c42a53f1` |
| [`after-route-loading-large-320x640.png`](after-route-loading-large-320x640.png) | After | `route-loading` | `large` | 320×640 | 116066 | `dc15202e1c9c0d6554f300ef82d7ce1f1919304bcf04e212a045ea87a8a8cc09` |
| [`after-route-loading-xlarge-320x640.png`](after-route-loading-xlarge-320x640.png) | After | `route-loading` | `xlarge` | 320×640 | 121099 | `1ff656d9737ccfd0985eebadf2cd9b37c88919fcf4a8f0a0e70e064c8407c5ae` |
| [`after-zhen-sha-large-1440x1000.png`](after-zhen-sha-large-1440x1000.png) | After | `zhen-sha` | `large` | 1440×1000 | 639490 | `1aeac9aa8e46a2aa44b1fe165fa437b10d38f943441359f3470fd7fb4e4f3aab` |
| [`after-zhen-sha-xlarge-320x640.png`](after-zhen-sha-xlarge-320x640.png) | After | `zhen-sha` | `xlarge` | 320×640 | 138603 | `5746d7f0f54dd6f3d2281588913bddbda2f7c9100765167b8a16b9c9650685cd` |

全部 14 组同场景、同档位、同视口的 Before / After 截图字节都不同：

| 场景 | 档位 | 视口 | Before 文件 | After 文件 | 字节不同 |
| --- | --- | --- | --- | --- | --- |
| `hub` | `large` | 1440×1000 | [`before-hub-large-1440x1000.png`](before-hub-large-1440x1000.png) | [`after-hub-large-1440x1000.png`](after-hub-large-1440x1000.png) | 是 |
| `hub` | `xlarge` | 1440×1000 | [`before-hub-xlarge-1440x1000.png`](before-hub-xlarge-1440x1000.png) | [`after-hub-xlarge-1440x1000.png`](after-hub-xlarge-1440x1000.png) | 是 |
| `hub` | `large` | 320×640 | [`before-hub-large-320x640.png`](before-hub-large-320x640.png) | [`after-hub-large-320x640.png`](after-hub-large-320x640.png) | 是 |
| `hub` | `xlarge` | 320×640 | [`before-hub-xlarge-320x640.png`](before-hub-xlarge-320x640.png) | [`after-hub-xlarge-320x640.png`](after-hub-xlarge-320x640.png) | 是 |
| `report` | `large` | 320×640 | [`before-report-large-320x640.png`](before-report-large-320x640.png) | [`after-report-large-320x640.png`](after-report-large-320x640.png) | 是 |
| `report` | `xlarge` | 320×640 | [`before-report-xlarge-320x640.png`](before-report-xlarge-320x640.png) | [`after-report-xlarge-320x640.png`](after-report-xlarge-320x640.png) | 是 |
| `report-error` | `large` | 320×640 | [`before-report-error-large-320x640.png`](before-report-error-large-320x640.png) | [`after-report-error-large-320x640.png`](after-report-error-large-320x640.png) | 是 |
| `report-error` | `xlarge` | 320×640 | [`before-report-error-xlarge-320x640.png`](before-report-error-xlarge-320x640.png) | [`after-report-error-xlarge-320x640.png`](after-report-error-xlarge-320x640.png) | 是 |
| `route-error` | `large` | 320×640 | [`before-route-error-large-320x640.png`](before-route-error-large-320x640.png) | [`after-route-error-large-320x640.png`](after-route-error-large-320x640.png) | 是 |
| `route-error` | `xlarge` | 320×640 | [`before-route-error-xlarge-320x640.png`](before-route-error-xlarge-320x640.png) | [`after-route-error-xlarge-320x640.png`](after-route-error-xlarge-320x640.png) | 是 |
| `route-loading` | `large` | 320×640 | [`before-route-loading-large-320x640.png`](before-route-loading-large-320x640.png) | [`after-route-loading-large-320x640.png`](after-route-loading-large-320x640.png) | 是 |
| `route-loading` | `xlarge` | 320×640 | [`before-route-loading-xlarge-320x640.png`](before-route-loading-xlarge-320x640.png) | [`after-route-loading-xlarge-320x640.png`](after-route-loading-xlarge-320x640.png) | 是 |
| `zhen-sha` | `large` | 1440×1000 | [`before-zhen-sha-large-1440x1000.png`](before-zhen-sha-large-1440x1000.png) | [`after-zhen-sha-large-1440x1000.png`](after-zhen-sha-large-1440x1000.png) | 是 |
| `zhen-sha` | `xlarge` | 320×640 | [`before-zhen-sha-xlarge-320x640.png`](before-zhen-sha-xlarge-320x640.png) | [`after-zhen-sha-xlarge-320x640.png`](after-zhen-sha-xlarge-320x640.png) | 是 |

## 断言范围

- 每张截图都断言：`html[data-text-scale]` 等于请求档位；根字号两阶段都保持 `large = 20px`、`xlarge = 24px` 的既有契约；`localStorage` 中的档位与请求一致；页面没有 `pageerror`、没有 `console.error`、没有 fetch / XHR / WebSocket 请求；截图像素尺寸等于命名视口。
- **Before** 所有场景的 `body` 计算字号都是固定 `16px`；**After** 的 `body` 计算字号随根字号变为 `large = 20px`、`xlarge = 24px`，直接证明 `font-size: 1rem` 的共享变化。
- 每张截图都断言场景实际渲染：大厅有 hero 标题、7 张游戏卡（1 张主推 + 6 张网格）、本机幽灵与关于入口；战报有效态有卡片、结果文案与至少 2 个动作；战报错误态为「战报链接不可用」；未知路由为「没有找到这个页面」；加载态显示「正在加载战报…」（战报懒加载 chunk 被暂挂）；《镇煞》页面与 `.zhen-sha-wordmark` 计算字号存在。
- **After** 的外壳 / 大厅 / 战报 / 路由态截图额外断言文档无横向溢出；Before 的 320×640 截图中，大厅、战报、战报错误、路由错误、路由加载的 `scrollWidth` 均为 327（large）或 355（xlarge），超过 320px 视口，After 全部回到视口内。《镇煞》游戏页截图只用于核对 rem clamp 字标随根字号缩放（Before 28px / 21px，After 35px / 31.5px），整页大字重排属于其他子任务，因此不对该场景断言无横向溢出。
- 报告中的 2 条汇总断言（全部单图断言通过、所有 Before / After 字节不同）也必须通过。

## 复现

在仓库根的生成工作树中执行：

```sh
mkdir -p .plan/plan-2398-before .plan/plan-2398-after
git archive 944fe30e97a5d6d6ab53b0cc0382844b68326fa5 | tar -x -C .plan/plan-2398-before
git archive 42a8f4069967773d081cf033e9608bdcc17ddca7 | tar -x -C .plan/plan-2398-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2398/capture.mjs
```

脚本会先按固定 sha256 与文件数校验两棵树（Before `43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810` / 205 个文件，After `25e89349ac87bdf39db0a0a3ead128e4074689192620e06dad6ab232c43445f6` / 205 个文件），再在容器中分别构建并启动本地 preview，按固定场景表重新生成 28 张 PNG 与 `capture-report.json`。After 产品提交尚未合入 `main`，因此复现 After 需要该提交对象在当前仓库对象库中可用（PR 分支或合并后的历史都可）。

## 目录边界

本目录只包含 `capture.mjs`、`capture-report.json`、本 README 与 28 张应用截图；不改 `docs/screenshots/` 索引或截图 manifest，不改预算 / e2e 计数文档，也不改产品源码。PR 描述的证据链接固定到本目录入库的证据提交 SHA。
