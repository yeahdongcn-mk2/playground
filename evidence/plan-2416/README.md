# Issue #2416 / 子任务 t1：战绩册与成就墙 large / xlarge 正文大小 Before / After 证据

本目录是 Issue #2416 子任务 t1 的只读证据：PR #2415（#2398/t2）为 `#/records` 战绩册与 `#/achievements` 成就墙加入 `large` / `xlarge` 正文字号适配后，在固定视口 `1440×1000` 与 `320×640` 上对照 Before 基线与 After 产品提交的真实 Chromium 截图。每个页面覆盖顶部视图与滚动内容视图（`records-list` / `achievements-badges`），因此被适配的战绩列表、徽章网格与状态换行实际出现在画面中；两个阶段使用同一份预置的本机战绩、最高分与成就进度，同一主题、同一状态。全部截图由真实应用构建渲染，**不是 mockup**。

## 固定产品树与复采

- **Before 基线提交**：`944fe30e97a5d6d6ab53b0cc0382844b68326fa5`（`944fe30e`，`origin/main` 基线）。它已有 `settings.textScale` 到根节点的映射，但没有任何战绩册 / 成就墙页面适配规则。
- **After 产品提交**：`15640a0487c6f4837a9a8496f7a68850893234d6`（`15640a04`，PR #2415 分支产品提交）。其父提交 `471e6496` 新增 `src/app/records-page.css` 与 `src/app/achievements-page.css` 的 `#2398` 适配规则与相关测试；`15640a04` 本身只同步 PR #2415 的预算文档与 score 基线字节。因此 After 产品树包含 `471e6496` 的页面规则；本证据目录与守卫测试的提交不改产品树。
- **产品树 provenance**：Before 的 `computeProductTreeDigest` 结果为 `43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810`（205 个文件），After 为 `1286a6411e80695456741ad0a14276126d010d52ca269b7dc4ee0f71a371b849`（205 个文件）。`capture.mjs` 在构建前校验两棵树的 product tree digest 与文件数（与固定 commit 归档一致），不读取 git 元数据；commit 本身由宿主的 `git archive` 固定。
- **固定归档展开**（在宿主执行；链接工作树的 git 目录不挂进固定容器）：

```bash
mkdir -p .plan/plan-2416-before .plan/plan-2416-after
git archive 944fe30e97a5d6d6ab53b0cc0382844b68326fa5 | tar -x -C .plan/plan-2416-before
git archive 15640a0487c6f4837a9a8496f7a68850893234d6 | tar -x -C .plan/plan-2416-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2416/capture.mjs
```

- **复采命令**：[`capture.mjs`](./capture.mjs) 的入口是 `npm run screenshots:container -- evidence/plan-2416/capture.mjs`。截图只在固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`）内由真实 Chromium 产生，不是 mockup，也不是当前工作树混采。
- **固定条件**：DPR 1、深色主题（`dark`）、`prefers-reduced-motion: reduce`、`zh-CN`、`UTC`；视口为 `1440×1000` 与 `320×640`；正文大小 `large`（根字号 20px）与 `xlarge`（根字号 24px），由 `playground:v1:settings.textScale` 选择。浏览器时钟固定在 `2026-12-28T12:00:00.000Z`。
- **预置数据（两阶段完全相同）**：`playground:v1:report.history` 含 4 条战绩（3 条可打开长标题 / 长数字 / 长日期记录，以及 1 条 `blank` 不可生成链接记录，显示“返回大厅”），最高分覆盖四款游戏共 12 个难度档，`playground:v1:achievement.progress` 为六款游玩次数与 3 日打卡，页面显示 `已解锁 8 / 18`、7 个分组、18 枚徽章。详细值见 [`capture-report.json`](./capture-report.json) 的 `seed`。
- **归档提交可达性限制**：After `15640a04` 位于 PR #2415 分支，不是 `origin/main` 可达提交；PR 合并且分支被删除后，默认 clone 需要先获取对应提交对象（或保留的归档副本）才能重新执行上面的 `git archive`，Before `944fe30e` 在 `main` 可达。

## 场景与 Before / After 对照

Before 与 After 各覆盖 4 个场景 × 2 个字号 × 2 个视口，共 32 张真实 Chromium 截图；下面按同一场景 / 字号 / 视口给出 16 组对照：

| 场景 | 路由 | 字号 | 视口 | Before | After | 关键差异 |
| --- | --- | --- | --- | --- | --- | --- |
| `records-top` | `#/records` 战绩册 | `large`（根字号 20px） | `1440x1000` | [`before-records-top-large-1440x1000.png`](./before-records-top-large-1440x1000.png) | [`after-records-top-large-1440x1000.png`](./after-records-top-large-1440x1000.png) | 页首、操作区与最高分板；记录列表在折叠线下，顶部无可辨像素差异（样式签名不同） |
| `records-top` | `#/records` 战绩册 | `large`（根字号 20px） | `320x640` | [`before-records-top-large-320x640.png`](./before-records-top-large-320x640.png) | [`after-records-top-large-320x640.png`](./after-records-top-large-320x640.png) | 页首与最高分板；窄屏最高分板从 4 列重排为 2 列 |
| `records-top` | `#/records` 战绩册 | `xlarge`（根字号 24px） | `1440x1000` | [`before-records-top-xlarge-1440x1000.png`](./before-records-top-xlarge-1440x1000.png) | [`after-records-top-xlarge-1440x1000.png`](./after-records-top-xlarge-1440x1000.png) | 页首、操作区与最高分板；记录列表在折叠线下，顶部无可辨像素差异（样式签名不同） |
| `records-top` | `#/records` 战绩册 | `xlarge`（根字号 24px） | `320x640` | [`before-records-top-xlarge-320x640.png`](./before-records-top-xlarge-320x640.png) | [`after-records-top-xlarge-320x640.png`](./after-records-top-xlarge-320x640.png) | 页首、操作区与最高分板；记录列表在折叠线下，顶部无可辨像素差异（样式签名不同） |
| `records-list` | `#/records` 战绩册 | `large`（根字号 20px） | `1440x1000` | [`before-records-list-large-1440x1000.png`](./before-records-list-large-1440x1000.png) | [`after-records-list-large-1440x1000.png`](./after-records-list-large-1440x1000.png) | 战绩列表：数字独占行、查看战报与长标题可换行、不可用记录“返回大厅”保留 44px 目标 |
| `records-list` | `#/records` 战绩册 | `large`（根字号 20px） | `320x640` | [`before-records-list-large-320x640.png`](./before-records-list-large-320x640.png) | [`after-records-list-large-320x640.png`](./after-records-list-large-320x640.png) | 战绩列表：数字独占行、查看战报与长标题可换行、不可用记录“返回大厅”保留 44px 目标 |
| `records-list` | `#/records` 战绩册 | `xlarge`（根字号 24px） | `1440x1000` | [`before-records-list-xlarge-1440x1000.png`](./before-records-list-xlarge-1440x1000.png) | [`after-records-list-xlarge-1440x1000.png`](./after-records-list-xlarge-1440x1000.png) | 战绩列表：数字独占行、查看战报与长标题可换行、不可用记录“返回大厅”保留 44px 目标 |
| `records-list` | `#/records` 战绩册 | `xlarge`（根字号 24px） | `320x640` | [`before-records-list-xlarge-320x640.png`](./before-records-list-xlarge-320x640.png) | [`after-records-list-xlarge-320x640.png`](./after-records-list-xlarge-320x640.png) | 战绩列表：数字独占行、查看战报与长标题可换行、不可用记录“返回大厅”保留 44px 目标 |
| `achievements-top` | `#/achievements` 成就墙 | `large`（根字号 20px） | `1440x1000` | [`before-achievements-top-large-1440x1000.png`](./before-achievements-top-large-1440x1000.png) | [`after-achievements-top-large-1440x1000.png`](./after-achievements-top-large-1440x1000.png) | 页首、下一枚徽章与成就徽章：状态从标题同行改为标题下方并可换行；徽章组网格由 3 轨（含空轨）收敛为 2 列 |
| `achievements-top` | `#/achievements` 成就墙 | `large`（根字号 20px） | `320x640` | [`before-achievements-top-large-320x640.png`](./before-achievements-top-large-320x640.png) | [`after-achievements-top-large-320x640.png`](./after-achievements-top-large-320x640.png) | 页首、下一枚徽章与成就徽章：状态从标题同行改为标题下方并可换行；徽章组保持 1 列 |
| `achievements-top` | `#/achievements` 成就墙 | `xlarge`（根字号 24px） | `1440x1000` | [`before-achievements-top-xlarge-1440x1000.png`](./before-achievements-top-xlarge-1440x1000.png) | [`after-achievements-top-xlarge-1440x1000.png`](./after-achievements-top-xlarge-1440x1000.png) | 页首、下一枚徽章与成就徽章：状态从标题同行改为标题下方并可换行；徽章组网格由 3 轨（含空轨）收敛为 2 列 |
| `achievements-top` | `#/achievements` 成就墙 | `xlarge`（根字号 24px） | `320x640` | [`before-achievements-top-xlarge-320x640.png`](./before-achievements-top-xlarge-320x640.png) | [`after-achievements-top-xlarge-320x640.png`](./after-achievements-top-xlarge-320x640.png) | 页首、下一枚徽章与成就徽章：状态从标题同行改为标题下方并可换行；徽章组保持 1 列 |
| `achievements-badges` | `#/achievements` 成就墙 | `large`（根字号 20px） | `1440x1000` | [`before-achievements-badges-large-1440x1000.png`](./before-achievements-badges-large-1440x1000.png) | [`after-achievements-badges-large-1440x1000.png`](./after-achievements-badges-large-1440x1000.png) | 徽章网格：状态落在标题下方并可换行，徽章卡由双列标题+状态改为单列堆叠；徽章组网格由 3 轨（含空轨）收敛为 2 列 |
| `achievements-badges` | `#/achievements` 成就墙 | `large`（根字号 20px） | `320x640` | [`before-achievements-badges-large-320x640.png`](./before-achievements-badges-large-320x640.png) | [`after-achievements-badges-large-320x640.png`](./after-achievements-badges-large-320x640.png) | 徽章网格：状态落在标题下方并可换行，徽章卡由双列标题+状态改为单列堆叠；徽章组保持 1 列 |
| `achievements-badges` | `#/achievements` 成就墙 | `xlarge`（根字号 24px） | `1440x1000` | [`before-achievements-badges-xlarge-1440x1000.png`](./before-achievements-badges-xlarge-1440x1000.png) | [`after-achievements-badges-xlarge-1440x1000.png`](./after-achievements-badges-xlarge-1440x1000.png) | 徽章网格：状态落在标题下方并可换行，徽章卡由双列标题+状态改为单列堆叠；徽章组网格由 3 轨（含空轨）收敛为 2 列 |
| `achievements-badges` | `#/achievements` 成就墙 | `xlarge`（根字号 24px） | `320x640` | [`before-achievements-badges-xlarge-320x640.png`](./before-achievements-badges-xlarge-320x640.png) | [`after-achievements-badges-xlarge-320x640.png`](./after-achievements-badges-xlarge-320x640.png) | 徽章网格：状态落在标题下方并可换行，徽章卡由双列标题+状态改为单列堆叠；徽章组保持 1 列 |

## 截图清单（32 张）

| 文件 | 阶段 | 场景 | 字号 | 视口 | 字节数 | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| [`before-records-top-large-1440x1000.png`](./before-records-top-large-1440x1000.png) | `before` | `records-top` | `large` | `1440x1000` | 306510 | `ef625a688837edaa5619ad32644e3eda092b5809d62d2a47fd8decfa6e4ec5a9` |
| [`before-records-list-large-1440x1000.png`](./before-records-list-large-1440x1000.png) | `before` | `records-list` | `large` | `1440x1000` | 230094 | `5bc7be81630710ccb35b9e9e28110448854f5d6074b3f344598accdbc737de0e` |
| [`before-achievements-top-large-1440x1000.png`](./before-achievements-top-large-1440x1000.png) | `before` | `achievements-top` | `large` | `1440x1000` | 303446 | `be40daefd2103979ef6bcf20a9bd8615928c41e6a232a1274a3e5549fcd10795` |
| [`before-achievements-badges-large-1440x1000.png`](./before-achievements-badges-large-1440x1000.png) | `before` | `achievements-badges` | `large` | `1440x1000` | 159503 | `caf0f655ce912b0493a0459534ff8cb8a34ff4022dcc9249a8d9d4ce4f8cea83` |
| [`before-records-top-large-320x640.png`](./before-records-top-large-320x640.png) | `before` | `records-top` | `large` | `320x640` | 129647 | `cf7e888ecc569c1343b9dc8c9887ad2e0a16c833b1a68c0048ceef446ec3ba18` |
| [`before-records-list-large-320x640.png`](./before-records-list-large-320x640.png) | `before` | `records-list` | `large` | `320x640` | 63721 | `99eb4daf48e2ceb0362bf8f9f4487ab9ba7657af23f1eb2d7ca66b25aa5d3f9d` |
| [`before-achievements-top-large-320x640.png`](./before-achievements-top-large-320x640.png) | `before` | `achievements-top` | `large` | `320x640` | 131097 | `53628ff222e937888e1f0177ed13cfdb4ea9d4e4ac10e144147eb7af1bf7283c` |
| [`before-achievements-badges-large-320x640.png`](./before-achievements-badges-large-320x640.png) | `before` | `achievements-badges` | `large` | `320x640` | 84992 | `3a4a70d89bc7530eda5afe94013942b82d6f3a470375640f389cec0d41338ad2` |
| [`before-records-top-xlarge-1440x1000.png`](./before-records-top-xlarge-1440x1000.png) | `before` | `records-top` | `xlarge` | `1440x1000` | 353845 | `2dc2ff8dbaa5daf422cb6565041cf57ab0dac9fa96799154a5bae9c3e31f6c2b` |
| [`before-records-list-xlarge-1440x1000.png`](./before-records-list-xlarge-1440x1000.png) | `before` | `records-list` | `xlarge` | `1440x1000` | 257205 | `d8249bdf652d465f6d698e584e7ac90fc5541eafaa607b9b2ad8445a783fde75` |
| [`before-achievements-top-xlarge-1440x1000.png`](./before-achievements-top-xlarge-1440x1000.png) | `before` | `achievements-top` | `xlarge` | `1440x1000` | 368831 | `01ff4816b508727e8663278fcd0d085d7131eccc297e255d95a7e416485d5bfc` |
| [`before-achievements-badges-xlarge-1440x1000.png`](./before-achievements-badges-xlarge-1440x1000.png) | `before` | `achievements-badges` | `xlarge` | `1440x1000` | 176980 | `6af50d0074974692e5d22f7ccb63c28b34947233857335c0bf7ac352cd51b668` |
| [`before-records-top-xlarge-320x640.png`](./before-records-top-xlarge-320x640.png) | `before` | `records-top` | `xlarge` | `320x640` | 125286 | `12dca55e398fae957eebd92d84a5bb3fd2eb2535ba95b66125cf96cd61ccd51d` |
| [`before-records-list-xlarge-320x640.png`](./before-records-list-xlarge-320x640.png) | `before` | `records-list` | `xlarge` | `320x640` | 67857 | `8af9689eb407f3e8d30a4308a10f0c9d772500c823ddc247a2858aace1f6353d` |
| [`before-achievements-top-xlarge-320x640.png`](./before-achievements-top-xlarge-320x640.png) | `before` | `achievements-top` | `xlarge` | `320x640` | 134792 | `b9aa87a5b93109bf824baec82ce2a09ef59205e7943249a3fea37c272b185d14` |
| [`before-achievements-badges-xlarge-320x640.png`](./before-achievements-badges-xlarge-320x640.png) | `before` | `achievements-badges` | `xlarge` | `320x640` | 96853 | `93801f59ac786693093b797f4dd99f55f7035e79d82f8c7750a915beec0dac41` |
| [`after-records-top-large-1440x1000.png`](./after-records-top-large-1440x1000.png) | `after` | `records-top` | `large` | `1440x1000` | 289891 | `6571f31a6e7149351d25568d40f6515e75af62963042e4697a04a0a5babfe85f` |
| [`after-records-list-large-1440x1000.png`](./after-records-list-large-1440x1000.png) | `after` | `records-list` | `large` | `1440x1000` | 216694 | `ba562eeec8d2df9283a7c80d8f299f98b7fe3bf8d5bfe8965420c3731f734850` |
| [`after-achievements-top-large-1440x1000.png`](./after-achievements-top-large-1440x1000.png) | `after` | `achievements-top` | `large` | `1440x1000` | 286357 | `73fb8191477bcbb5a05946f1bd1a612004fc0c7a05e871424c064ce8e7a30bad` |
| [`after-achievements-badges-large-1440x1000.png`](./after-achievements-badges-large-1440x1000.png) | `after` | `achievements-badges` | `large` | `1440x1000` | 138959 | `1f6620d478ea60393f01905224206a81dfe037ed048b81524b7a74b08a988746` |
| [`after-records-top-large-320x640.png`](./after-records-top-large-320x640.png) | `after` | `records-top` | `large` | `320x640` | 122811 | `7aa3fa1d38f1ae29f95202635339faec61827e0515ab95172533922cbd544dc5` |
| [`after-records-list-large-320x640.png`](./after-records-list-large-320x640.png) | `after` | `records-list` | `large` | `320x640` | 63686 | `4953638d6b5acf5db36f9b38e867faade2170886a5fbd23a3003f5ba6c89b4de` |
| [`after-achievements-top-large-320x640.png`](./after-achievements-top-large-320x640.png) | `after` | `achievements-top` | `large` | `320x640` | 126360 | `61da3bd9bba7885cfcb6dba624bc708cbf1502d4f5bc57e7f7f4d2b371345491` |
| [`after-achievements-badges-large-320x640.png`](./after-achievements-badges-large-320x640.png) | `after` | `achievements-badges` | `large` | `320x640` | 78970 | `ffb7e58b2cae49ed9e786df791f245453b27315bc90568f810787e7935fb1342` |
| [`after-records-top-xlarge-1440x1000.png`](./after-records-top-xlarge-1440x1000.png) | `after` | `records-top` | `xlarge` | `1440x1000` | 351071 | `dd2ff1429171624525aa4f44551b1d6da8746abe8f013bc81e6a3196cbc3d7c6` |
| [`after-records-list-xlarge-1440x1000.png`](./after-records-list-xlarge-1440x1000.png) | `after` | `records-list` | `xlarge` | `1440x1000` | 202770 | `c762b6d388348be0f0311bb0f1815bb3d1fa900650a8dd1f89eb0d8f2d0deecc` |
| [`after-achievements-top-xlarge-1440x1000.png`](./after-achievements-top-xlarge-1440x1000.png) | `after` | `achievements-top` | `xlarge` | `1440x1000` | 348809 | `1060fc67ed0a4b4fea92481387e9c6a87ff99a1a2a2f7938c3ab9ad81b1d00b0` |
| [`after-achievements-badges-xlarge-1440x1000.png`](./after-achievements-badges-xlarge-1440x1000.png) | `after` | `achievements-badges` | `xlarge` | `1440x1000` | 156444 | `b0a0299859ea211650f096d613e97172d18d93992c761d7264a6e909961812e4` |
| [`after-records-top-xlarge-320x640.png`](./after-records-top-xlarge-320x640.png) | `after` | `records-top` | `xlarge` | `320x640` | 125401 | `718a05097051969127c82e9166c90d222ccfeae5df0e8c7bff15c6bc466d5b9f` |
| [`after-records-list-xlarge-320x640.png`](./after-records-list-xlarge-320x640.png) | `after` | `records-list` | `xlarge` | `320x640` | 66851 | `60d5f45f2435fca324da15ad1b738fafb9bfe54b3f13606cb32cac0300f60a32` |
| [`after-achievements-top-xlarge-320x640.png`](./after-achievements-top-xlarge-320x640.png) | `after` | `achievements-top` | `xlarge` | `320x640` | 128067 | `7916c9836cd7cbd66a50c7ac380e9df8fa9321983e05566655b1bc8be11b670e` |
| [`after-achievements-badges-xlarge-320x640.png`](./after-achievements-badges-xlarge-320x640.png) | `after` | `achievements-badges` | `xlarge` | `320x640` | 84917 | `81cdf65476057103f8ed96aaf1ea0b6e1d34dc1ef0e67c9321d0744d3c6d3b8b` |

## 截图断言与报告

- **每张截图共同断言（8 项）**：PNG、window 与目标视口尺寸一致；场景滚动位置符合预期（top 场景 `scrollY=0`，滚动场景目标位于视口上半部）；`<html data-text-scale>`、根元素 `font-size` 与存储中的 `settings.textScale` 一致；页面渲染全部预置内容（战绩标题、`123456789`、长日期、“返回大厅”、最高分表；成就墙 `已解锁 8 / 18`、7 组、18 枚徽章、8 枚已解锁、下一枚徽章）；无 `pageerror`、无 `console.error`、页面自身 `fetch` / XHR / WebSocket 计数为 0（同源静态资源加载不计入）；预置战绩条数、动画设置、音效设置与成就进度保持完整。
- **After 额外断言（6 项）**：页面区自身无横向溢出；所选文本节点都在各自卡片与横向视口边界内且无横向裁切 / 溢出；页面区内所有可见交互目标至少 `44×44` CSS px；战绩数字 `flex-basis: 100%`、“查看战报”`white-space: normal`、窄屏最高分面板 2 列、不可用记录的“返回大厅”最小点击区 44px；成就徽章单列且状态标签位于标题下方并可换行、组网格在 1440 为 2 列、320 为 1 列。
- **Before / After 对照**：16 组全部 `bytesIdentical: false`、`signatureDiffers: true`、`documentOverflowIdentical: true`。报告的 `pixelDifference` 用 RGB 每像素最大通道差、阈值 8 计算；`visibleVisualDifference = pixelDifference.pixelsOverThreshold > 0`。13 组存在可见像素差异（全部 `records-list`、`achievements-top`、`achievements-badges` 与 `320×640 large` 的 `records-top`）；4 组 `records-top` 中，`1440×1000` 的 `large` / `xlarge` 与 `320×640` 的 `xlarge` 因记录列表位于折叠线下而顶部无可辨像素差异（最大通道差 1–2，无超过阈值 8 的像素），报告因此标记 `visibleVisualDifference: false`，记录列表适配由 `records-list` 的可见差异、DOM/样式签名与内容断言覆盖。
- **报告**：[`capture-report.json`](./capture-report.json) 记录固定 commit、树 digest / 文件数、固定时钟、完整 seed、容器环境、`shellOverflow`、每张截图的尺寸 / 字节数 / sha256 / 断言明细 / 滚动位置 / 计算样式签名、`pixelDifference`、16 组对照与 7 条顶层断言；本 README 的表格与数值来自该报告。

## 已知边界与目录边界

- **视口截图**：每页截图覆盖顶部视图与滚动内容视图，只展示固定视口内的画面，不是整页长截图；顶部 `records-top` 场景在 `1440×1000` 等视口下记录列表位于折叠线下，因此该场景不声称可见差异，实际列表适配由 `records-list` 场景展示，首屏之外的记录与徽章仍由 DOM 内容断言、溢出 / 裁切断言和布局签名覆盖。
- **外壳页头溢出（不在本 PR 范围）**：在 `320×640` 的 `large` / `xlarge` 下，文档 `scrollWidth` 分别为 327 / 355，`clientWidth` 为 320；报告的 `shellOverflow` 记录到外壳 `.site-nav` 与其 `#enter-settings` 控件右边界超出视口（例如 large 下 `right=326.8125`），Before 与 After 数值相同。本 PR #2415 只修改战绩册与成就墙页面文件；外壳 / 大厅适配属于 `#2398/t0`（PR #2412），本证据只断言页面区自身无横向溢出，不把外壳问题算作本 PR 的修复，也没有改动它。
- **固定渲染环境**：只在固定 Chromium 容器、深色主题、减少动画、`zh-CN`、`UTC`、DPR 1 下采集；未覆盖其它浏览器 / 主题 / 语言。
- **数据边界**：预置的长标题、长数字与长日期用于覆盖换行与不裁切，两阶段完全一致，不是用户真实数据；页面不发起 fetch / XHR / WebSocket 请求，断言不覆盖同源静态资源加载。
- **目录边界**：本证据只写入 `evidence/plan-2416/`，共 32 张 PNG、[`capture.mjs`](./capture.mjs)、[`capture-report.json`](./capture-report.json) 与本 README；不向 `docs/screenshots/` 复制 PNG、不修改历史截图 / 清单或 `docs/screenshots/README.md`。
- **结构守卫**：[`tests/unit/evidence-plan-2416.test.ts`](../../tests/unit/evidence-plan-2416.test.ts) 只读校验固定 commit、产品树 digest / 文件数、文件清单、每张 PNG 的尺寸 / 字节数 / sha256、报告场景 / 滚动位置 / 外壳溢出 / 断言 / 像素对照、Before / After 签名、本 README 的复采命令 / 链接 / 清单逐行字节与 sha256 对应、目录边界；不启动浏览器、不构建、不写仓库文件。
