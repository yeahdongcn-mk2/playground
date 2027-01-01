# 幽灵墙页大字适配 Before / After 证据（Issue #2398 / t1）

本目录是 Issue #2398 幽灵墙页（`#/ghosts`）大字适配的真实应用 Before / After 视觉证据，覆盖空态、列表与清空确认三态在 `large` / `xlarge` 两档、1440×1000 与 320×640 两个视口的对照。Before 与 After 都由宿主上的 `git archive` 还原固定产品树，在同一固定 Playwright 容器里重新构建并用真实 Chromium 截图；不是 mockup、没有手工改图、没有伪造基线。

## 固定产品 revision

- **Before 基线**：`e7f653e2f344b14f4597c33c95f661f14a65bac2`（`e7f653e2`，采集时 `origin/main` 头）。`settings.textScale` 契约已把档位镜像到根元素（`large` 20px / `xlarge` 24px），外壳与每日一局等页面已有大字适配，但 `src/app/ghosts-page.css` 还没有 `large` / `xlarge` 规则。
- **After 产品提交**：`3fad32f01c62c642f9336230b18e4a1f1a69eb7f`（`3fad32f0`，本子任务产品提交）。相对 Before，产品树只在 `src/app/ghosts-page.css` 增加限定在 `html[data-text-scale="large" | "xlarge"]` 下的换行、重排、最小宽度、防裁切与 44px 命中区规则；`tests/unit/text-scale-ghosts.test.ts`、证据目录与只读守卫都不在构建用产品树内。游戏逻辑、存储键、设置契约、文案与 normal 档视觉不变。
- **证据提交**：本目录、采集报告与只读守卫在后续证据提交入库；PR 描述中的 Before / After 链接固定到该证据提交的完整 commit SHA 或 `main`。证据提交不改变产品树。
- **归档提交可达性限制**：After `3fad32f0` 是本任务分支上的产品提交，当前不是 `origin/main` 可达提交；若以 squash / rebase 合入且分支被删除，默认 clone 需要先获取对应提交对象（或保留的归档副本）才能重新执行上面的 `git archive`。Before `e7f653e2` 在 `main` 可达。当前守卫只在 After 提交仍被 `refs/remotes/origin/*` 引用时要求它从 `HEAD` 或 `origin/main` 可达；仅存在于本地残留对象、没有远程引用证明的提交会被跳过，浅克隆或缺少 `origin/main` 等无法证明的情况也跳过。

| 阶段 | 产品提交 | 产品树 sha256 | 产品文件数 |
| --- | --- | --- | --- |
| Before | `e7f653e2f344b14f4597c33c95f661f14a65bac2` | `eaa32fe52c77718ebfd46408714934de2694fac934dba7e084a743d56b4650b2` | 205 |
| After | `3fad32f01c62c642f9336230b18e4a1f1a69eb7f` | `8c8b3cfed99e99aec337dc18a35372b5cc3fc8e0ee5f042c9e4e6ed788705d42` | 205 |

## 采集环境与场景

- 固定 Playwright 容器：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`，平台 `linux/amd64`，Chromium `156.0.8078.80`，Playwright `1.64.1`，Node `v26.13.0`。
- 浏览器上下文：DPR `1`、`colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN`、`timezone: UTC`，固定时钟 `2026-12-28T12:00:00.000Z`。
- 两个阶段都预置相同的本地设置（`playground:v1:settings.textScale` 取当前档位、`settings.motion = reduce`、`settings.sound = off`、`settings.volume = 65`），再刷新页面后截图。空态场景不写入幽灵账本（`playground:v1:ghost.history` 缺失）；列表与清空确认场景写入同样的两条合法镇煞幽灵记录（2026-12-28 10:30 胜、2026-12-28 09:50 负）。
- 场景只点开页面内的清空确认面板，不确认清空；不修改 DOM、CSS、存储值或图片，也不安装任何游戏调试接缝。

| 场景 id | 状态 | 路由 | 滚动目标 | 动作 | 幽灵账本种子 | 时钟 |
| --- | --- | --- | --- | --- | --- | --- |
| empty | 空态 | `#/ghosts` | `.ghosts-page__empty` | 无 | 缺失（空态） | 固定 |
| list | 列表 | `#/ghosts` | `.ghosts-page__list` | 无 | 两条幽灵（胜 / 负） | 固定 |
| confirm | 清空确认 | `#/ghosts` | `[data-testid="ghosts-clear-confirm"]` | 点击「清空幽灵墙」打开确认面板 | 两条幽灵（胜 / 负） | 固定 |

## 截图清单

| 文件 | 阶段 | 场景 | 状态 | 档位 | 视口 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- | ---: | --- |
| [`before-empty-large-1440x1000.png`](./before-empty-large-1440x1000.png) | `before` | `empty` | `empty` | `large` | `1440x1000` | 413206 | `149d51b2f838eca4437dfc0b7e6334dae435ac5338bdf230a40c23a219bd4703` |
| [`before-list-large-1440x1000.png`](./before-list-large-1440x1000.png) | `before` | `list` | `list` | `large` | `1440x1000` | 398334 | `e71371c634a8b2d77026197a68be60e68b2b45a47ac4f2deb401b752938da6ae` |
| [`before-confirm-large-1440x1000.png`](./before-confirm-large-1440x1000.png) | `before` | `confirm` | `confirm` | `large` | `1440x1000` | 440475 | `9adc3fb774263eadab8c47096ef8a159e09c2ff77f0d2319d0cd4650dc56360e` |
| [`before-empty-large-320x640.png`](./before-empty-large-320x640.png) | `before` | `empty` | `empty` | `large` | `320x640` | 114620 | `d2a49763df8f6d492ff4c328c978f660f1bb0d6eed378d70a2aa99c324edde67` |
| [`before-list-large-320x640.png`](./before-list-large-320x640.png) | `before` | `list` | `list` | `large` | `320x640` | 93372 | `b0866e9da15884b13ee5ec588f4b31fe21caab771f861415a70816dc8d708a51` |
| [`before-confirm-large-320x640.png`](./before-confirm-large-320x640.png) | `before` | `confirm` | `confirm` | `large` | `320x640` | 82289 | `7a0690f55b6864ab4b272f22fc084dbe7c1abcdcc0c0d191057b978a68bedf18` |
| [`before-empty-xlarge-1440x1000.png`](./before-empty-xlarge-1440x1000.png) | `before` | `empty` | `empty` | `xlarge` | `1440x1000` | 517925 | `eeef57a2fe6d4e8732ae8d5ade78b04f2ce394c6c001fba575938e3edce88bf9` |
| [`before-list-xlarge-1440x1000.png`](./before-list-xlarge-1440x1000.png) | `before` | `list` | `list` | `xlarge` | `1440x1000` | 500020 | `7d888d5b56863975d96d86eceafd2f1004a8d5bf9a13b8b7088a8afe6b405fe8` |
| [`before-confirm-xlarge-1440x1000.png`](./before-confirm-xlarge-1440x1000.png) | `before` | `confirm` | `confirm` | `xlarge` | `1440x1000` | 547053 | `24348fc1da996edfe649947fc9ff19d8ffe8f3ce447af572afdb255f1b553679` |
| [`before-empty-xlarge-320x640.png`](./before-empty-xlarge-320x640.png) | `before` | `empty` | `empty` | `xlarge` | `320x640` | 117692 | `e3a000977745459d5582a699c99385801763d02e2945c69a03ea75209864c60b` |
| [`before-list-xlarge-320x640.png`](./before-list-xlarge-320x640.png) | `before` | `list` | `list` | `xlarge` | `320x640` | 94142 | `40704ea06866ef73dabb910f1ec79286729575644caa632b6ac8746c9900836a` |
| [`before-confirm-xlarge-320x640.png`](./before-confirm-xlarge-320x640.png) | `before` | `confirm` | `confirm` | `xlarge` | `320x640` | 85899 | `f9a57f78de22dc7a9865395b0efb6f29c629529b9a71f4adc0b2c2642b0d5551` |
| [`after-empty-large-1440x1000.png`](./after-empty-large-1440x1000.png) | `after` | `empty` | `empty` | `large` | `1440x1000` | 412693 | `dc9e5e2d8596ff69ee63624076977c7297fb55dbef8c97a0870e85aaa9d2b51b` |
| [`after-list-large-1440x1000.png`](./after-list-large-1440x1000.png) | `after` | `list` | `list` | `large` | `1440x1000` | 398337 | `e8c7fcf762864121b43d88d68dd1e24d5ba542b2632f886835a102960c595b5c` |
| [`after-confirm-large-1440x1000.png`](./after-confirm-large-1440x1000.png) | `after` | `confirm` | `confirm` | `large` | `1440x1000` | 435598 | `6838e8ecd7122831db12c10035b5fbdca05a16672990a106d7d12968d47c302c` |
| [`after-empty-large-320x640.png`](./after-empty-large-320x640.png) | `after` | `empty` | `empty` | `large` | `320x640` | 114620 | `d2a49763df8f6d492ff4c328c978f660f1bb0d6eed378d70a2aa99c324edde67` |
| [`after-list-large-320x640.png`](./after-list-large-320x640.png) | `after` | `list` | `list` | `large` | `320x640` | 93374 | `832cda637fa12e141d7aef09ac02e3ba856d24feb429be5db3ede7f9ad2a526c` |
| [`after-confirm-large-320x640.png`](./after-confirm-large-320x640.png) | `after` | `confirm` | `confirm` | `large` | `320x640` | 87944 | `b21f16e9c1423ec18a64f8b747317e45dee31182f99bde396d3a9328fcd3e879` |
| [`after-empty-xlarge-1440x1000.png`](./after-empty-xlarge-1440x1000.png) | `after` | `empty` | `empty` | `xlarge` | `1440x1000` | 517467 | `535e0b0471b132a485375c480f1600112ee88ea9e830dbc59524201355ca6cb7` |
| [`after-list-xlarge-1440x1000.png`](./after-list-xlarge-1440x1000.png) | `after` | `list` | `list` | `xlarge` | `1440x1000` | 499782 | `dca0adb68ff2688b44588f318ca46013dfa3f10f3c54b48e348819fb2270cdfe` |
| [`after-confirm-xlarge-1440x1000.png`](./after-confirm-xlarge-1440x1000.png) | `after` | `confirm` | `confirm` | `xlarge` | `1440x1000` | 541187 | `654edab516f5d4e2c6e732fd4cdc565731c1a7237c9e41bb682af337f23fe652` |
| [`after-empty-xlarge-320x640.png`](./after-empty-xlarge-320x640.png) | `after` | `empty` | `empty` | `xlarge` | `320x640` | 117692 | `e3a000977745459d5582a699c99385801763d02e2945c69a03ea75209864c60b` |
| [`after-list-xlarge-320x640.png`](./after-list-xlarge-320x640.png) | `after` | `list` | `list` | `xlarge` | `320x640` | 94476 | `6bbb353caa5de5ecd5e16349a41e6cfeaabfd2bbdd2d9d823b6f626ad893dea5` |
| [`after-confirm-xlarge-320x640.png`](./after-confirm-xlarge-320x640.png) | `after` | `confirm` | `confirm` | `xlarge` | `320x640` | 88157 | `623b76e735ee50ced2d7f69e9e47a18de750d624ae1658779d173aa8db31bf29` |

## Before / After 对照

| 场景 | 状态 | 档位 | 视口 | 字节 | 计算样式签名 | >8 像素差数 | 最大通道差 | 文档横向溢出 | 可见视觉差异 |
| --- | --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `empty` | `empty` | `large` | `1440x1000` | `different` | `different` | 3195 | 158 | `same` | `yes` |
| `list` | `list` | `large` | `1440x1000` | `different` | `different` | 2052 | 219 | `same` | `yes` |
| `confirm` | `confirm` | `large` | `1440x1000` | `different` | `different` | 60276 | 226 | `same` | `yes` |
| `empty` | `empty` | `large` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `list` | `list` | `large` | `320x640` | `different` | `different` | 1981 | 129 | `same` | `yes` |
| `confirm` | `confirm` | `large` | `320x640` | `different` | `different` | 87530 | 223 | `same` | `yes` |
| `empty` | `empty` | `xlarge` | `1440x1000` | `different` | `different` | 3848 | 156 | `same` | `yes` |
| `list` | `list` | `xlarge` | `1440x1000` | `different` | `different` | 2629 | 219 | `same` | `yes` |
| `confirm` | `confirm` | `xlarge` | `1440x1000` | `different` | `different` | 66951 | 228 | `same` | `yes` |
| `empty` | `empty` | `xlarge` | `320x640` | `identical` | `different` | 0 | 0 | `same` | `no` |
| `list` | `list` | `xlarge` | `320x640` | `different` | `different` | 16825 | 219 | `same` | `yes` |
| `confirm` | `confirm` | `xlarge` | `320x640` | `different` | `different` | 74071 | 224 | `same` | `yes` |

## 断言

- 每张截图都断言：PNG / 窗口 / 请求视口尺寸一致；场景滚动到指定内容区块；根元素 `data-text-scale` 与根字号镜像当前档位；实际 DOM 与固定种子的空态 / 列表 / 清空确认文案一致；无 pageerror、无 console.error、零 fetch / XHR / WebSocket；预置设置与幽灵账本在采集后保持不变。
- After 每张截图额外断言：页面与文档无横向溢出、无溢出外壳元素；选中文字留在卡片与水平视口内且无裁切；页面内每个可见交互目标 ≥44×44 CSS px；标题 / 导语继承放大根字号并任意换行；幽灵条目的时间、结果胶囊、用时与「再打一局」重排并允许换行；空态标题 / 文案 / 操作组与清空确认面板的文案 / 按钮换行、不裁切并保持 44px 命中区；操作按钮标签允许换行且命中区 ≥44px。
- 报告顶层断言：全部 24 张截图通过通用渲染、档位、存储与网络检查；After 的全部布局 / 裁切 / 换行 / 44px 检查通过；After 的 320×640 截图在页面与文档均无横向滚动且无溢出外壳元素；每对 Before / After 的计算样式签名不同且文档横向溢出一致；Before 产品树缺少、After 产品树包含 `#2398` 幽灵墙适配标记与入口选择器；恰好捕获 24 张预期 PNG。
- **可见差异说明**：12 对对照中 10 对有 >8 通道差的可见像素差异；空态在 large/xlarge 的 320×640 两对字节相同（基础样式已经让短文案换行，适配规则主要补齐收缩约束与 44px 命中区），但计算样式签名仍不同。列表与清空确认在全部档位 / 视口都有可见差异：结果胶囊与「再打一局」不再强制单行，窄屏条目重排为单列、确认区按钮竖排撑满。

## 复现

在仓库根的生成工作树中执行：

```sh
mkdir -p .plan/plan-2398-ghosts-before .plan/plan-2398-ghosts-after
git archive e7f653e2f344b14f4597c33c95f661f14a65bac2 | tar -x -C .plan/plan-2398-ghosts-before
git archive 3fad32f01c62c642f9336230b18e4a1f1a69eb7f | tar -x -C .plan/plan-2398-ghosts-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-2398-ghosts/capture.mjs
```

脚本会先按固定 sha256 与文件数校验两棵树（Before `eaa32fe52c77718ebfd46408714934de2694fac934dba7e084a743d56b4650b2` / 205 个文件，After `8c8b3cfed99e99aec337dc18a35372b5cc3fc8e0ee5f042c9e4e6ed788705d42` / 205 个文件），再在容器中分别构建并启动本地 preview，按固定场景表重新生成 24 张 PNG 与 `capture-report.json`。After 产品提交尚未合入 `main`，因此复现 After 需要该提交对象在当前仓库对象库中可用（任务分支或合并后的历史都可）。

## 目录边界

- **结构守卫**：[`tests/unit/evidence-plan-2398-ghosts.test.ts`](../../tests/unit/evidence-plan-2398-ghosts.test.ts) 只读校验固定 commit、产品树 digest / 文件数、文件清单、每张 PNG 的尺寸 / 字节数 / sha256、报告场景 / 种子 / 断言 / 像素对照、Before / After 签名、本 README 的复采命令 / 链接 / 清单逐行字节与 sha256 对应、目录边界；不启动浏览器、不构建、不写仓库文件。
- 本目录只包含 [`capture.mjs`](./capture.mjs)、[`capture-report.json`](./capture-report.json)、本 README 与 24 张应用截图；不改 `docs/screenshots/` 索引或截图 manifest，不改预算 / e2e 计数文档，也不改产品源码。PR 描述的证据链接固定到本目录入库的证据提交 SHA。
