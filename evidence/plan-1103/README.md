# #1103 大厅「本机幽灵」与镇煞结算双动作 Before / After 证据

本目录是 Issue #1103 的 Before / After 视觉证据：大厅账本非空时的「本机幽灵」
区块，以及镇煞录制结算里的「再打这个影子 + 复制幽灵链接」。8 张 PNG 全部来自
固定 Playwright 容器内真实 Chromium headless 的应用捕获，**不是 mockup**，没有
裁切、拼接或手绘；Before 与 After 使用同一组上下文参数（深色、`reducedMotion:
reduce`、`zh-CN`、UTC、固定时钟）与相同等待条件，唯一差别是产品构建。

## 两个固定提交

| 车道 | 产品提交 | 说明 |
| --- | --- | --- |
| Before | `b206908e6d83cda787e1ec3e7962c97434c6ac1e`（`b206908e`） | 两处改动都未合入的 main：#1122 之前的大厅没有「本机幽灵」区块；#1121 之前的录制结算只有「复制幽灵链接」。 |
| After | `5e3d38d3b6af667f572501649d95783c9e74e230`（`5e3d38d3`） | 当前 main：含大厅「本机幽灵」区块（#1122）与结算「再打这个影子」（#1121），两处均已合入。 |

两棵树都由 `git archive` 展开成固定产品树后独立构建；采集脚本**不构建当前
checkout 作为 After**，也不读取 `git rev-parse HEAD` 冒充 After 标签。`--after-commit`
是必填参数，且必须等于固定的 After 提交。

## 场景与 fixture

两个场景在 Before / After 各采一次：

- `hub`：`localStorage` 的 `playground:v1:ghost.history` 预置为 `{ version: 1,
  entries }`，含两条真实、可编码的幽灵记录：较旧的失败局（用时 3.2 秒）与较新的
  胜利局（用时 4.76 秒），存储顺序刻意是旧在前。打开 `#/` 后，After 在 hero 与
  「游戏大厅」之间渲染最新一条的「本机幽灵」区块，带「胜利」「用时 4.76 秒」与
  「再打一局」回放入口；Before 完全相同的位置没有这个区块。两种版本都滚动到同一
  锚点：`#games` 标题距视口顶部 400 CSS px（桌面 1440×1000）/ 420 CSS px（手机
  320×640），所以区块（或它缺失的位置）在画面内。大厅渲染只读账本，不写存储。
- `settlement`：打开 `#/games/zhen-sha?debug=1&seed=7`，通过生产构建里的
  `?debug=1` seam 走固定胜利输入：tick 180 / 360 / 540 三次完美格挡，随后
  charge + strike 终结（与 `tests/e2e/zhen-sha-helpers.ts` 的 `playFixedWin`
  完全一致）。After 的录制结算在「复制幽灵链接」旁多出「再打这个影子」；Before
  只有复制按钮。两种版本都是录制模式（不是 `?ghost=` 回放），结算都会把这一局写入
  本机幽灵账本。

桌面 1440×1000 下结算卡（约 710 CSS px）高于 9:14 的游戏舞台（约 653 CSS px），
默认 overlay 会裁掉卡片底部；两版都在截图前把 overlay 向下滚动相同的 74 CSS px，
让 44px 高的幽灵动作行完整入镜，代价是卡片顶部（标题带）同时上移出画面。手机
320×640 的结算 overlay 固定铺满视口，无需滚动，卡片完整可见。
因此 Before / After 的像素差异只落在幽灵动作行：桌面为 `(405, 786)–(682, 830)`，
手机为 CSS `(51, 572)–(269, 616)`。

## 采集上下文

| 项目 | Before | After |
| --- | --- | --- |
| 引擎 | Chromium `156.0.8078.80`（固定 Playwright 容器） | 同左 |
| 颜色主题 | `colorScheme: 'dark'` | 同左 |
| 动效 | `reducedMotion: 'reduce'` | 同左 |
| 语言 / 时区 | `locale: 'zh-CN'`、`timezoneId: 'UTC'` | 同左 |
| 时钟 | `clock.setFixedTime('2026-12-12T12:00:00Z')` | 同左 |
| 桌面视口 | 1440×1000，DPR 1（PNG 1440×1000） | 同左 |
| 手机视口 | 320×640，DPR 2（PNG 640×1280，触控 / mobile 上下文） | 同左 |
| 等待条件 | `networkidle` → `document.fonts.ready` → 首个 `h1` 可见 → 场景动作 → 2 帧 + 300ms 落定 | 同左 |

固定容器镜像：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`。
采集端口：After `4218`、Before `4219`。

## 产品树 provenance

`provenance.mjs` 固定两个产品提交与两棵产品树的确定性 sha256，并在任何 `vite build`
之前用 `assertProductTrees` 校验 `before-product-tree.json` / `after-product-tree.json`；
`--after-commit` 与固定 After 提交不符、或任一归档树漂移（added / removed /
modified）时，脚本非 0 退出并列出差异文件，**不会构建、不会写出或覆盖已提交证据**。

- Before 产品树：`33a9ce2edab80f05a72f51ef36839d5cdef25a63e708cbdd88342a22afb0f078`（149 个文件），清单 [before-product-tree.json](before-product-tree.json)
- After 产品树：`a97313287990a0b4a720367250cc871aaf0735f198910b620fb90bbf881b98ae`（149 个文件），清单 [after-product-tree.json](after-product-tree.json)
- `capture-report.json` 的 `provenance` 记录证据对应的两个产品提交，`afterBuildTree`
  单独记录实际构建并校验过的 After 归档树；二者不能互相冒充。

产品树只覆盖 Vite 构建输入（`index.html`、`package.json`、`package-lock.json`、
`tsconfig.json`、`vite.config.ts`、`public/`、`src/`、受控的 `scripts/` 构建输入
`scripts/lib/pages-deploy.mjs` / `scripts/generate-pwa.mjs` /
`scripts/lib/pwa-build.mjs` / `scripts/pwa/` 以及根目录 `.env*`），测试源码与
其它截图 / CI / 工具脚本不计入。该 lane **可从两棵固定归档重采，不是冻结**。

## 复采命令

```sh
mkdir -p .plan/plan-1103-before .plan/plan-1103-after
git archive b206908e | tar -x -C .plan/plan-1103-before
git archive 5e3d38d3 | tar -x -C .plan/plan-1103-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1103/capture.mjs --after-commit 5e3d38d3b6af667f572501649d95783c9e74e230
```

脚本对缺失的本地归档会在宿主机尝试 `git archive` 展开；容器内 `.git` 不在挂载范围内，
所以归档必须在宿主先展开。重复运行会重写 `capture-report.json` 的 `capturedAt`，但
8 张 PNG 在固定容器内逐字节可复现。

## 漂移复核

只读复核两棵已展开的产品树（不会写 PNG、不会覆盖已提交证据）：

```sh
node evidence/plan-1103/provenance.mjs .plan/plan-1103-before --lane before
node evidence/plan-1103/provenance.mjs .plan/plan-1103-after --lane after
```

输出 `{ root, commit, productTreeSha256, fileCount, files }`，退出码 0 表示与提交的
清单逐文件一致；漂移时以非 0 退出并列出 `added` / `removed` / `modified`。

## 文件与 sha256

| 文件 | 版本 | 场景 | CSS 视口 / PNG 尺寸 | DPR | 幽灵动作 | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| `before-hub-ghost-1440x1000.png` | Before | hub | 1440×1000 / 1440×1000 | 1 | 无区块 | `8cc6a283f3f262f3f70ff1230863060c75c5ed94da46cc759d6833a68bf95012` |
| `after-hub-ghost-1440x1000.png` | After | hub | 1440×1000 / 1440×1000 | 1 | 本机幽灵 + 再打一局 | `dc4147549c305c20a6b3ec244d2a82550855b709f2073d9abb8c31ee811ac43e` |
| `before-zhen-sha-settlement-1440x1000.png` | Before | settlement | 1440×1000 / 1440×1000 | 1 | 复制幽灵链接 | `6fe433ab6c82a9c6c188afa2f5f6fb873101401ce5fcfd711a1b9e342d98cb04` |
| `after-zhen-sha-settlement-1440x1000.png` | After | settlement | 1440×1000 / 1440×1000 | 1 | 再打这个影子 + 复制幽灵链接 | `6177cbdd62b678cfe4d6cc65ff6b408cf384880d8f3c664f123b7efe3d0b6078` |
| `before-hub-ghost-320x640.png` | Before | hub | 320×640 / 640×1280 | 2 | 无区块 | `d7bc232c3118d093b44e30a8d894f5c3dfccef29eaad2f37d30588f7aca5a6ae` |
| `after-hub-ghost-320x640.png` | After | hub | 320×640 / 640×1280 | 2 | 本机幽灵 + 再打一局 | `97f9ef975d1effef6acf89c235b912679ba4307d0a995cd0564d45c621c7bcc0` |
| `before-zhen-sha-settlement-320x640.png` | Before | settlement | 320×640 / 640×1280 | 2 | 复制幽灵链接 | `fd90bfbbae7d06f77455853f2e34339cd2a57b5f06305188f228c36d5b716acc` |
| `after-zhen-sha-settlement-320x640.png` | After | settlement | 320×640 / 640×1280 | 2 | 再打这个影子 + 复制幽灵链接 | `93682c2e44f685ed19c9d70a0793c9134bf95b4e95d7352e7a38024d45d18437` |

hub 的两版都把「游戏大厅」标题固定在同一视口高度；After 在该标题上方多出
「本机幽灵」区块，Before 的同一位置是 hero 底部。因为区块插在 hero 与大厅之间，
为保持锚点一致，After 的页面滚动量比 Before 大，hero 在画面中被上移；所以 hub 的
整图 diff 覆盖 hero 与区块带，而结算的 diff 只落在幽灵动作行。

![Before（b206908e）：大厅没有本机幽灵区块，1440×1000](before-hub-ghost-1440x1000.png)

![After（5e3d38d3）：大厅本机幽灵区块，1440×1000](after-hub-ghost-1440x1000.png)

![Before（b206908e）：结算只有复制幽灵链接，1440×1000](before-zhen-sha-settlement-1440x1000.png)

![After（5e3d38d3）：结算再打这个影子 + 复制幽灵链接，1440×1000](after-zhen-sha-settlement-1440x1000.png)

![Before（b206908e）：大厅没有本机幽灵区块，320×640 DPR 2](before-hub-ghost-320x640.png)

![After（5e3d38d3）：大厅本机幽灵区块，320×640 DPR 2](after-hub-ghost-320x640.png)

![Before（b206908e）：结算只有复制幽灵链接，320×640 DPR 2](before-zhen-sha-settlement-320x640.png)

![After（5e3d38d3）：结算再打这个影子 + 复制幽灵链接，320×640 DPR 2](after-zhen-sha-settlement-320x640.png)

## 结构守卫

`tests/unit/evidence-plan-1103.test.ts` 校验本目录的文件集合、每张 PNG 的实际 IHDR
尺寸与 sha256、证据 README 的相对链接、两份产品树清单与 digest、`capture-report.json`
的 provenance / `afterBuildTree` / 场景 fixture 字段，并断言 `docs/screenshots/` 没有
新增本 lane 的 PNG、`capture-sha256-manifest*.json` 未登记这些文件、`docs/screenshots/
README.md` 的 #1103 索引小节与证据 README 一致。
