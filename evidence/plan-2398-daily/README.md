# 每日一局页大字适配 Before / After 证据（Issue #2398 / PR #2434）

本目录是 Issue #2398 每日一局页（`#/daily`）大字适配的真实应用 Before / After 视觉证据，覆盖未打、已打与非法日期三态在 `large` / `xlarge` 两档、1440×1000 与 320×640 两个视口的对照；每个状态各有顶部与操作 / 空态区块两个场景。Before 与 After 都由宿主上的 `git archive` 还原固定产品树，在同一固定 Playwright 容器里重新构建并用真实 Chromium 截图；不是 mockup、没有手工改图、没有伪造基线。

## 固定产品 revision

- **Before 基线**：`a3427a22aa9d8a5897c562d44fed627b18b69656`（`a3427a22`，PR #2434 的 base / 采集时 `main` 头）。`body` 保持 `1rem` 并随根字号 16/20/24px 缩放；外壳与其它页面已有大字适配，但每日一局页没有 `large` / `xlarge` 规则。
- **After 产品提交**：`c6a40699074fb428e08c1e445eecd5fe70ee1969`（`c6a40699`，PR #2434 的产品提交；其中 c2c815ee 的产品树已经包含适配规则，c6a40699 只同步预算 / 基线文档，不改变产品树）。相对 Before，`src/app/daily-page.css` 增加 129 行限定在 `html[data-text-scale="large" | "xlarge"]` 下的换行、重排、防裁切与 44px / 48px 命中区规则；`src/app/daily-page.ts`、文案、配色、游戏逻辑与存储键不变。
- **证据提交**：本目录、采集报告与只读守卫在后续证据提交入库；PR 描述中的 Before / After 链接固定到该证据提交的完整 commit SHA。证据提交不改变产品树。
- **归档提交可达性限制**：After `c6a40699` 是 PR #2434 分支上的产品提交，当前不是 `origin/main` 可达提交；若 PR 以 squash / rebase 合入且分支被删除，默认 clone 需要先获取对应提交对象（或保留的归档副本）才能重新执行上面的 `git archive`。Before `a3427a22` 在 `main` 可达。当前守卫只在 After 提交仍被 `refs/remotes/origin/*` 引用时要求它从 `HEAD` 或 `origin/main` 可达；仅存在于本地残留对象、没有远程引用证明的提交会被跳过，浅克隆或缺少 `origin/main` 等无法证明的情况也跳过。

| 阶段 | 产品提交 | 产品树 sha256 | 产品文件数 |
| --- | --- | --- | --- |
| Before | `a3427a22aa9d8a5897c562d44fed627b18b69656` | `06ebc438b3fda795f4b2116e265264585567bfd25dd37361daa078f4224ed579` | 205 |
| After | `c6a40699074fb428e08c1e445eecd5fe70ee1969` | `8bb02023553b80bed553407674d1a2742e473a5023354ef48bf74d410c98ebe1` | 205 |

## 采集环境与场景

- 固定 Playwright 容器：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，平台 `linux/amd64`，Chromium `156.0.8078.80`，Playwright `1.64.1`，Node `v26.13.0`。
- 浏览器上下文：DPR `1`、`colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN`、`timezone: UTC`，固定时钟 `2026-12-08T12:00:00.000Z`（`#/daily` 当天轮到 `zhen-sha` /「镇煞」）。
- 两个阶段都预置相同的本地设置（`settings.textScale` 取当前档位、`settings.motion = reduce`、`settings.sound = off`、`settings.volume = 65`）与每日打卡历史：未打场景有 2026-12-07、2026-12-06 两条历史（连续 2 天，今天未打）；已打场景再加 2026-12-08 的长战报（连续 3 天、长标题 / 长数字 / 长时间标签）；非法场景不预置历史。
- 非法日期态通过让零参数 `new Date()` 返回 Invalid Date 的浏览器时钟注入触发，页面按既有逻辑自行渲染「今天的日期不可用」；不修改 DOM、URL 或文案。
- 每个场景分别以 `large` 和 `xlarge` 两档捕获；同一场景、档位、视口下 Before / After 使用完全相同的上下文、种子与滚动位置。

| 场景 id | 状态 | 路由 | 滚动目标 | 种子 | 时钟 |
| --- | --- | --- | --- | --- | --- |
| unplayed-top | 未打（今天还没打） | `#/daily` | 无（页面顶部） | previous-days | fixed |
| unplayed-actions | 未打（今天还没打） | `#/daily` | `.daily-page__actions` | previous-days | fixed |
| played-top | 已打（今天已打） | `#/daily` | 无（页面顶部） | played | fixed |
| played-actions | 已打（今天已打） | `#/daily` | `.daily-page__actions` | played | fixed |
| invalid-top | 非法日期（今天的日期不可用） | `#/daily` | 无（页面顶部） | none | invalid |
| invalid-empty | 非法日期（今天的日期不可用） | `#/daily` | `.daily-page__empty` | none | invalid |

## 截图清单

| 文件 | 阶段 | 场景 | 状态 | 档位 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- | ---: | --- |
| [`before-unplayed-top-large-1440x1000.png`](./before-unplayed-top-large-1440x1000.png) | `before` | `unplayed-top` | `unplayed` | `large` | `1440x1000` | 375667 | `826a15d13caa7ac127e080f99954baa17566d4c3a161d35538b9a60458ee63eb` |
| [`before-unplayed-actions-large-1440x1000.png`](./before-unplayed-actions-large-1440x1000.png) | `before` | `unplayed-actions` | `unplayed` | `large` | `1440x1000` | 375667 | `826a15d13caa7ac127e080f99954baa17566d4c3a161d35538b9a60458ee63eb` |
| [`before-played-top-large-1440x1000.png`](./before-played-top-large-1440x1000.png) | `before` | `played-top` | `played` | `large` | `1440x1000` | 262787 | `868208f23961a92a7bf8880bc4081f1c47895654ee20350f8e755298ce4c6400` |
| [`before-played-actions-large-1440x1000.png`](./before-played-actions-large-1440x1000.png) | `before` | `played-actions` | `played` | `large` | `1440x1000` | 179864 | `3ccf4409e31f0d6b000387dac6a080e146174ce1f265d9cc6e7dabbd83e9559e` |
| [`before-invalid-top-large-1440x1000.png`](./before-invalid-top-large-1440x1000.png) | `before` | `invalid-top` | `invalid` | `large` | `1440x1000` | 403716 | `b00326330451c5771e7b283cd4f5a82a763be1495adc2fa5f4748c7ed7f76519` |
| [`before-invalid-empty-large-1440x1000.png`](./before-invalid-empty-large-1440x1000.png) | `before` | `invalid-empty` | `invalid` | `large` | `1440x1000` | 403716 | `b00326330451c5771e7b283cd4f5a82a763be1495adc2fa5f4748c7ed7f76519` |
| [`before-unplayed-top-large-320x640.png`](./before-unplayed-top-large-320x640.png) | `before` | `unplayed-top` | `unplayed` | `large` | `320x640` | 106779 | `9f0bb609cb2f18bc766d5486eb549345380266e4e004de4913e1015832d24e2f` |
| [`before-unplayed-actions-large-320x640.png`](./before-unplayed-actions-large-320x640.png) | `before` | `unplayed-actions` | `unplayed` | `large` | `320x640` | 74625 | `7370d223ce4217ba1f5f1fabc03ea8fc01e902314f735c9b8c1fb24cb82a3bed` |
| [`before-played-top-large-320x640.png`](./before-played-top-large-320x640.png) | `before` | `played-top` | `played` | `large` | `320x640` | 96503 | `d9f57f4eafd0690263cd45f8be4b134a4988462d55e251a435222e6c9f4c0fa8` |
| [`before-played-actions-large-320x640.png`](./before-played-actions-large-320x640.png) | `before` | `played-actions` | `played` | `large` | `320x640` | 70555 | `8d35d732f22aafac325a60a00e66acb4aef4a8f9b97bc07b1f4d9fa51bada5ee` |
| [`before-invalid-top-large-320x640.png`](./before-invalid-top-large-320x640.png) | `before` | `invalid-top` | `invalid` | `large` | `320x640` | 139020 | `490cdaf4621e92f8c0e3f0d47fa84d816096a2139534bdf55eb0a25517f70f3c` |
| [`before-invalid-empty-large-320x640.png`](./before-invalid-empty-large-320x640.png) | `before` | `invalid-empty` | `invalid` | `large` | `320x640` | 127128 | `fbf8169d2fb33f167b8c35a6567e7f30553f4c92c98611e4b991d7958e3055cc` |
| [`before-unplayed-top-xlarge-1440x1000.png`](./before-unplayed-top-xlarge-1440x1000.png) | `before` | `unplayed-top` | `unplayed` | `xlarge` | `1440x1000` | 454193 | `0d12a8d464bc8407d03038766ce55ad4eaed9b20b8d99bdc6e94fa900381d838` |
| [`before-unplayed-actions-xlarge-1440x1000.png`](./before-unplayed-actions-xlarge-1440x1000.png) | `before` | `unplayed-actions` | `unplayed` | `xlarge` | `1440x1000` | 454193 | `0d12a8d464bc8407d03038766ce55ad4eaed9b20b8d99bdc6e94fa900381d838` |
| [`before-played-top-xlarge-1440x1000.png`](./before-played-top-xlarge-1440x1000.png) | `before` | `played-top` | `played` | `xlarge` | `1440x1000` | 312725 | `eae35a4f6c39e670bf8de5accb50fedea79b438b550e5d9811b8eeb3758e958e` |
| [`before-played-actions-xlarge-1440x1000.png`](./before-played-actions-xlarge-1440x1000.png) | `before` | `played-actions` | `played` | `xlarge` | `1440x1000` | 220240 | `010f967d2b23992934744486d0a9c2d860b9dddd75f79a2d4f630cd123bb6fe4` |
| [`before-invalid-top-xlarge-1440x1000.png`](./before-invalid-top-xlarge-1440x1000.png) | `before` | `invalid-top` | `invalid` | `xlarge` | `1440x1000` | 504881 | `4f24d434ea4f732b03d6f005d2f5d6530b4924a37589a028a466b70ca7542262` |
| [`before-invalid-empty-xlarge-1440x1000.png`](./before-invalid-empty-xlarge-1440x1000.png) | `before` | `invalid-empty` | `invalid` | `xlarge` | `1440x1000` | 504881 | `4f24d434ea4f732b03d6f005d2f5d6530b4924a37589a028a466b70ca7542262` |
| [`before-unplayed-top-xlarge-320x640.png`](./before-unplayed-top-xlarge-320x640.png) | `before` | `unplayed-top` | `unplayed` | `xlarge` | `320x640` | 109228 | `1063c203e2830a422a3ed32251b12d4aa330a5ff6383a4c266dd671edf631242` |
| [`before-unplayed-actions-xlarge-320x640.png`](./before-unplayed-actions-xlarge-320x640.png) | `before` | `unplayed-actions` | `unplayed` | `xlarge` | `320x640` | 81977 | `b27a04e7a98484af6d59ba5a8f01a5825a66e47236d4a096b8765e03779f7f45` |
| [`before-played-top-xlarge-320x640.png`](./before-played-top-xlarge-320x640.png) | `before` | `played-top` | `played` | `xlarge` | `320x640` | 104076 | `62351b2e0824901d7862a56d2b2ad864c0558952ab9f66895e9fb65691daf66f` |
| [`before-played-actions-xlarge-320x640.png`](./before-played-actions-xlarge-320x640.png) | `before` | `played-actions` | `played` | `xlarge` | `320x640` | 75945 | `c11ad241ff335cb35687c91c36734408387be13551e4a53c1870bee0a855e60c` |
| [`before-invalid-top-xlarge-320x640.png`](./before-invalid-top-xlarge-320x640.png) | `before` | `invalid-top` | `invalid` | `xlarge` | `320x640` | 142719 | `8083a7a6793b99d332c6dc6193288e89906b02e4e0c9358a6e52228647dd4f43` |
| [`before-invalid-empty-xlarge-320x640.png`](./before-invalid-empty-xlarge-320x640.png) | `before` | `invalid-empty` | `invalid` | `xlarge` | `320x640` | 124002 | `24350adf7a431592be8f9a2808ef1e988b11d7fcedf15e7341a053fdd3d1d1ad` |
| [`after-unplayed-top-large-1440x1000.png`](./after-unplayed-top-large-1440x1000.png) | `after` | `unplayed-top` | `unplayed` | `large` | `1440x1000` | 376131 | `9fe7ab44fb77dcc8e6cd3433d13289c778e97e11c13770392720b6944ef2826f` |
| [`after-unplayed-actions-large-1440x1000.png`](./after-unplayed-actions-large-1440x1000.png) | `after` | `unplayed-actions` | `unplayed` | `large` | `1440x1000` | 376131 | `9fe7ab44fb77dcc8e6cd3433d13289c778e97e11c13770392720b6944ef2826f` |
| [`after-played-top-large-1440x1000.png`](./after-played-top-large-1440x1000.png) | `after` | `played-top` | `played` | `large` | `1440x1000` | 275268 | `1a83f7a1a84ccdc2395de18930af44c542e779abfc7fa0953b9f64184ffedfe4` |
| [`after-played-actions-large-1440x1000.png`](./after-played-actions-large-1440x1000.png) | `after` | `played-actions` | `played` | `large` | `1440x1000` | 173308 | `3fdfbd1d32e49515bba11ba9f5857cc6da3d1c25628f8aff9c39153f87ca9e00` |
| [`after-invalid-top-large-1440x1000.png`](./after-invalid-top-large-1440x1000.png) | `after` | `invalid-top` | `invalid` | `large` | `1440x1000` | 404211 | `57693e9096c4be065955feff2fc57401af73f1449ac2bca3d389005df1cac1fb` |
| [`after-invalid-empty-large-1440x1000.png`](./after-invalid-empty-large-1440x1000.png) | `after` | `invalid-empty` | `invalid` | `large` | `1440x1000` | 404211 | `57693e9096c4be065955feff2fc57401af73f1449ac2bca3d389005df1cac1fb` |
| [`after-unplayed-top-large-320x640.png`](./after-unplayed-top-large-320x640.png) | `after` | `unplayed-top` | `unplayed` | `large` | `320x640` | 106779 | `9f0bb609cb2f18bc766d5486eb549345380266e4e004de4913e1015832d24e2f` |
| [`after-unplayed-actions-large-320x640.png`](./after-unplayed-actions-large-320x640.png) | `after` | `unplayed-actions` | `unplayed` | `large` | `320x640` | 74625 | `7370d223ce4217ba1f5f1fabc03ea8fc01e902314f735c9b8c1fb24cb82a3bed` |
| [`after-played-top-large-320x640.png`](./after-played-top-large-320x640.png) | `after` | `played-top` | `played` | `large` | `320x640` | 96503 | `d9f57f4eafd0690263cd45f8be4b134a4988462d55e251a435222e6c9f4c0fa8` |
| [`after-played-actions-large-320x640.png`](./after-played-actions-large-320x640.png) | `after` | `played-actions` | `played` | `large` | `320x640` | 70555 | `8d35d732f22aafac325a60a00e66acb4aef4a8f9b97bc07b1f4d9fa51bada5ee` |
| [`after-invalid-top-large-320x640.png`](./after-invalid-top-large-320x640.png) | `after` | `invalid-top` | `invalid` | `large` | `320x640` | 139020 | `490cdaf4621e92f8c0e3f0d47fa84d816096a2139534bdf55eb0a25517f70f3c` |
| [`after-invalid-empty-large-320x640.png`](./after-invalid-empty-large-320x640.png) | `after` | `invalid-empty` | `invalid` | `large` | `320x640` | 127128 | `fbf8169d2fb33f167b8c35a6567e7f30553f4c92c98611e4b991d7958e3055cc` |
| [`after-unplayed-top-xlarge-1440x1000.png`](./after-unplayed-top-xlarge-1440x1000.png) | `after` | `unplayed-top` | `unplayed` | `xlarge` | `1440x1000` | 454193 | `0d12a8d464bc8407d03038766ce55ad4eaed9b20b8d99bdc6e94fa900381d838` |
| [`after-unplayed-actions-xlarge-1440x1000.png`](./after-unplayed-actions-xlarge-1440x1000.png) | `after` | `unplayed-actions` | `unplayed` | `xlarge` | `1440x1000` | 454193 | `0d12a8d464bc8407d03038766ce55ad4eaed9b20b8d99bdc6e94fa900381d838` |
| [`after-played-top-xlarge-1440x1000.png`](./after-played-top-xlarge-1440x1000.png) | `after` | `played-top` | `played` | `xlarge` | `1440x1000` | 310458 | `8d06a000df02200189b4a9beeda6aebbd03f0d38759083c65283b608b16d8a83` |
| [`after-played-actions-xlarge-1440x1000.png`](./after-played-actions-xlarge-1440x1000.png) | `after` | `played-actions` | `played` | `xlarge` | `1440x1000` | 213268 | `6c357a670e45bcce31a91cf2c554b6b527e578f48fc3e07f7a83d34af61616f1` |
| [`after-invalid-top-xlarge-1440x1000.png`](./after-invalid-top-xlarge-1440x1000.png) | `after` | `invalid-top` | `invalid` | `xlarge` | `1440x1000` | 504881 | `4f24d434ea4f732b03d6f005d2f5d6530b4924a37589a028a466b70ca7542262` |
| [`after-invalid-empty-xlarge-1440x1000.png`](./after-invalid-empty-xlarge-1440x1000.png) | `after` | `invalid-empty` | `invalid` | `xlarge` | `1440x1000` | 504881 | `4f24d434ea4f732b03d6f005d2f5d6530b4924a37589a028a466b70ca7542262` |
| [`after-unplayed-top-xlarge-320x640.png`](./after-unplayed-top-xlarge-320x640.png) | `after` | `unplayed-top` | `unplayed` | `xlarge` | `320x640` | 109228 | `1063c203e2830a422a3ed32251b12d4aa330a5ff6383a4c266dd671edf631242` |
| [`after-unplayed-actions-xlarge-320x640.png`](./after-unplayed-actions-xlarge-320x640.png) | `after` | `unplayed-actions` | `unplayed` | `xlarge` | `320x640` | 81977 | `b27a04e7a98484af6d59ba5a8f01a5825a66e47236d4a096b8765e03779f7f45` |
| [`after-played-top-xlarge-320x640.png`](./after-played-top-xlarge-320x640.png) | `after` | `played-top` | `played` | `xlarge` | `320x640` | 104076 | `62351b2e0824901d7862a56d2b2ad864c0558952ab9f66895e9fb65691daf66f` |
| [`after-played-actions-xlarge-320x640.png`](./after-played-actions-xlarge-320x640.png) | `after` | `played-actions` | `played` | `xlarge` | `320x640` | 75945 | `c11ad241ff335cb35687c91c36734408387be13551e4a53c1870bee0a855e60c` |
| [`after-invalid-top-xlarge-320x640.png`](./after-invalid-top-xlarge-320x640.png) | `after` | `invalid-top` | `invalid` | `xlarge` | `320x640` | 142719 | `8083a7a6793b99d332c6dc6193288e89906b02e4e0c9358a6e52228647dd4f43` |
| [`after-invalid-empty-xlarge-320x640.png`](./after-invalid-empty-xlarge-320x640.png) | `after` | `invalid-empty` | `invalid` | `xlarge` | `320x640` | 124002 | `24350adf7a431592be8f9a2808ef1e988b11d7fcedf15e7341a053fdd3d1d1ad` |

## Before / After 对照

| 场景 | 状态 | 档位 | 视口 | 字节 | 计算样式签名 | >8 像素差数 | 最大通道差 | 文档横向溢出 | 可见视觉差异 |
| --- | --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `unplayed-top` | `unplayed` | `large` | `1440x1000` | `different` | `different` | 969 | 154 | `same` | `yes` |
| `unplayed-actions` | `unplayed` | `large` | `1440x1000` | `different` | `different` | 969 | 154 | `same` | `yes` |
| `played-top` | `played` | `large` | `1440x1000` | `different` | `different` | 92277 | 235 | `same` | `yes` |
| `played-actions` | `played` | `large` | `1440x1000` | `different` | `different` | 191251 | 235 | `same` | `yes` |
| `invalid-top` | `invalid` | `large` | `1440x1000` | `different` | `different` | 969 | 154 | `same` | `yes` |
| `invalid-empty` | `invalid` | `large` | `1440x1000` | `different` | `different` | 969 | 154 | `same` | `yes` |
| `unplayed-top` | `unplayed` | `large` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `unplayed-actions` | `unplayed` | `large` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `played-top` | `played` | `large` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `played-actions` | `played` | `large` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `invalid-top` | `invalid` | `large` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `invalid-empty` | `invalid` | `large` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `unplayed-top` | `unplayed` | `xlarge` | `1440x1000` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `unplayed-actions` | `unplayed` | `xlarge` | `1440x1000` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `played-top` | `played` | `xlarge` | `1440x1000` | `different` | `different` | 76684 | 229 | `same` | `yes` |
| `played-actions` | `played` | `xlarge` | `1440x1000` | `different` | `different` | 228368 | 235 | `same` | `yes` |
| `invalid-top` | `invalid` | `xlarge` | `1440x1000` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `invalid-empty` | `invalid` | `xlarge` | `1440x1000` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `unplayed-top` | `unplayed` | `xlarge` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `unplayed-actions` | `unplayed` | `xlarge` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `played-top` | `played` | `xlarge` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `played-actions` | `played` | `xlarge` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `invalid-top` | `invalid` | `xlarge` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `invalid-empty` | `invalid` | `xlarge` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |

## 断言

- 每张截图都断言：PNG / 窗口 / 请求视口尺寸一致；顶部或滚动目标位置正确；根字号与 `data-text-scale` 镜像当前档位；未打 / 已打 / 非法态的实际 DOM 与文案符合固定种子（日期、轮换游戏、连续天数、长战报数字与时间标签、行动链接）；无 pageerror、无 console.error、零 fetch / XHR / WebSocket、未安装游戏调试接缝；预置设置与每日历史在采集后保持不变。
- After 每张截图额外断言：每日一局页与文档无横向溢出；关键文本留在卡片与水平视口内且无裁切；页面内每个可见交互目标 ≥44×44 CSS px；适配块的计算 `overflow-wrap` 为 `anywhere`、网格 / flex 子项 `min-width: 0`；数字卡随根字号重排；战报 canvas 随根字号放大且不超过页面宽度；操作按钮在 320×640 竖排、在 1440×1000 横排，按钮最小宽度 44px、主 CTA 保持 48px；非法空态返回按钮满足命中区。
- 报告顶层断言：全部截图通过通用检查；After 的全部布局 / 裁切 / 换行 / 44px 检查通过；每对 Before / After 的计算样式签名不同且 PNG 尺寸完整；未打、已打、非法三态都至少有一对可见像素差异；Before 产品树缺少、After 产品树包含 `#2398` 每日一局适配标记；恰好捕获 48 张预期 PNG。
- **可见差异说明**：逐对对照中 未打 2/8 对、已打 4/8 对、非法 2/8 对 有 >8 通道差的可见像素差异（守卫固定这 8 对为可见差异配对，其余 16 对为字节相同的签名对照）。未打与非法场景的基础样式已覆盖短文案换行，适配规则主要补齐长文本 / 收缩约束与命中区下限，因此多数配对只有计算样式签名不同而像素相同；未打 / 非法在 large 1440 的少量像素差来自页面顶部导语可用宽度的变化，种子里的长战报文本与 44px 命中区在该视口下没有造成像素变化。已打场景在 1440×1000 下数字卡栅格从固定 `minmax(150px, 1fr)` 改为随根字号缩放的 `minmax(min(100%, 13rem), 1fr)`，战报 canvas 上限从固定 360px 改为 `min(100%, 22.5rem)`（large 450px / xlarge 540px），因此有显著可见差异。报告逐对记录字节、签名、像素差与文档溢出是否相同。

## 复现

在仓库根的生成工作树中执行：

```sh
mkdir -p .plan/plan-2398-daily-before .plan/plan-2398-daily-after
git archive a3427a22aa9d8a5897c562d44fed627b18b69656 | tar -x -C .plan/plan-2398-daily-before
git archive c6a40699074fb428e08c1e445eecd5fe70ee1969 | tar -x -C .plan/plan-2398-daily-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2398-daily/capture.mjs
```

脚本会先按固定 sha256 与文件数校验两棵树（Before `06ebc438b3fda795f4b2116e265264585567bfd25dd37361daa078f4224ed579` / 205 个文件，After `8bb02023553b80bed553407674d1a2742e473a5023354ef48bf74d410c98ebe1` / 205 个文件），再在容器中分别构建并启动本地 preview，按固定场景表重新生成 48 张 PNG 与 `capture-report.json`。After 产品提交尚未合入 `main`，因此复现 After 需要该提交对象在当前仓库对象库中可用（PR 分支或合并后的历史都可）。

## 目录边界

- **结构守卫**：[`tests/unit/evidence-plan-2398-daily.test.ts`](../../tests/unit/evidence-plan-2398-daily.test.ts) 只读校验固定 commit、产品树 digest / 文件数、文件清单、每张 PNG 的尺寸 / 字节数 / sha256、报告场景 / 种子 / 断言 / 像素对照、Before / After 签名、本 README 的复采命令 / 链接 / 清单逐行字节与 sha256 对应、目录边界；不启动浏览器、不构建、不写仓库文件。
- 本目录只包含 [`capture.mjs`](./capture.mjs)、[`capture-report.json`](./capture-report.json)、本 README 与 48 张应用截图；不改 `docs/screenshots/` 索引或截图 manifest，不改预算 / e2e 计数文档，也不改产品源码。PR 描述的证据链接固定到本目录入库的证据提交 SHA。
