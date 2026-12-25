# #632 t1 扫雷结算「保存战报」Before / After 证据

本目录记录 `src/games/minesweeper/view.ts` 在结算遮罩接入共享「保存战报」前后的真实浏览器截图。Before 只有结算主按钮；After 在同一位置、同一状态多出且只多出一个共享保存按钮，并且该按钮能导出 1080×1440 PNG。

## 冻结声明（Issue #972）

本目录是**冻结证据**：**不要重采、不要覆盖现有 5 张 PNG**。

- **不可逐字节重采**：结算遮罩会渲染本局墙钟用时（「本局用时 …」），导出的战报卡也保留 `timeLabel`；重跑时这些时间值必然变化，5 张 PNG 的 sha256 也随之变化。已提交的 PNG 是 main 可达的 After 提交 `b67b488a` 产品树在固定 Playwright 容器里跑出来的**历史字节**，不是可以由当前源码重新生成的产物。历史 PR 分支提交 `048cf47e` 与 `b67b488a` 的产品树逐字节一致，仅作为 provenance 说明保留。
- 需要新的扫雷保存战报证据时，新增独立的证据目录 / 采集 lane，不要用新一次运行的字节覆盖这里的历史证据。
- `capture.mjs` 现在会在任何 `vite build` 之前校验产品树：Before 归档必须等于 `git archive d8a0e6c4` 的固定清单（`before-product-tree.json`），After checkout 必须等于 `b67b488a` 的产品树清单（`after-product-tree.json`）。任一树漂移或 `--after-commit` 不等于固定 After 提交时，脚本拒绝采集并列出 added / removed / modified 文件；当前 main 已有后续产品改动，因此**按设计无法重新执行采集**。
- `capture-report.json` 的 `provenance` / `afterBuildTree` 块由固定的产品树清单补写（**本次没有重采**），不改变 `rows` 里记录的既有 PNG 字节、sha256 与尺寸。

## 对比口径

| 项目 | Before | After |
| --- | --- | --- |
| 被构建的产品提交 | `d8a0e6c4`（本单基线 `main`） | `b67b488a`（PR #672 在 `main` 上的 squash 合并提交；与历史 `048cf47e` 产品树一致） |
| 游戏 / 状态 | 扫雷 · `lost`（「踩到地雷」） | 同左 |
| 场景 URL | `#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=1&safeFirst=0&mines=0,0` | 同左 |
| 视口 | 1440×1000（DPR 1）；320×640（DPR 2，PNG 640×1280） | 同左 |
| 主题 / 动效 | `dark` / `reducedMotion: reduce` | 同左 |
| 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览 | 同左 |
| 状态断言 | 遮罩可见、主按钮聚焦、无横向溢出；保存按钮 0 个 | 遮罩可见、主按钮聚焦、无横向溢出；保存按钮恰好 1 个、位于 stage 与首屏内、可键盘聚焦 |

场景不依赖随机数或计时：单击唯一的雷格 (0,0)，立即进入「踩到地雷」结算遮罩；无需计时或随机输入。

## 产品树 provenance

- Before 产品提交 `d8a0e6c46b775bd5e00aa28a097760eaa9a6fc02`（`d8a0e6c4`），产品树 digest `e9228c667147b3dc7338662debc1afbd76938823813acc17d536895684df45de`，共 99 个产品文件。
- After 产品提交 `b67b488a2584a2b71c41b7406a39c88adccf3bc5`（`b67b488a`，PR #672 在 `main` 上的 squash 合并提交），产品树 digest `3567dc6e3f14446216a0d2acf4707c8b8c458e51a68e5b054a1fe26709949941`，共 99 个产品文件。
- 历史 PR 分支提交 `048cf47ea991c26b98760a68625a40dc255ba451`（`048cf47e`）的产品树与 `b67b488a` 逐字节一致；它仅作为历史 provenance 说明保留，不再出现在复现命令中。
- 清单 `before-product-tree.json` / `after-product-tree.json` 分别由 `git archive d8a0e6c4` / `git archive b67b488a` 过滤共享构建输入生成：`index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`public`、`src`，再加根级 `.env*`（Vite 会读取）；共享 `PRODUCT_TREE_ROOTS` 还包含受控的 `scripts/` 构建输入（`scripts/lib/pages-deploy.mjs`、`scripts/generate-pwa.mjs`、`scripts/lib/pwa-build.mjs`、`scripts/pwa/`），缺失的历史构建脚本根跳过，这两棵归档早于这些脚本，因此清单仍只含上述 99 个文件。测试源与 `.DS_Store` 不计入，因为 `vite build` 不打包它们。
- `capture-report.json` 用三个独立字段区分事实：`provenance.before` / `provenance.after` 记录证据对应的产品提交、固定 digest 与文件数，`afterBuildTree` 记录被构建的树（checkout 根 `.`）。本目录的报告块是冻结时按清单补写的，没有重新采集。
- `capture.mjs` 在构建前调用 `assertProductTrees`（内部为 `assertBeforeProductTree` / `assertAfterProductTree`）；`--after-commit` 必须经 `assertRecordedAfterCommit` 校验为固定 After 提交，不再回退 `git rev-parse HEAD`。
- 复核两份清单（不会覆盖任何 PNG）：

```sh
mkdir -p .plan/plan-632-minesweeper-before .plan/plan-632-minesweeper-after
git archive d8a0e6c4 | tar -x -C .plan/plan-632-minesweeper-before
git archive b67b488a | tar -x -C .plan/plan-632-minesweeper-after
node evidence/plan-632-minesweeper/provenance.mjs .plan/plan-632-minesweeper-before --lane before
node evidence/plan-632-minesweeper/provenance.mjs .plan/plan-632-minesweeper-after --lane after
```

两条 `git archive` 与 `--after-commit` 都使用 `origin/main` 可达提交，仅含 `origin/main` 的干净克隆即可展开两棵固定树并复核 provenance；历史 PR 分支提交 `048cf47e` 不在复现命令中。

输出应与对应 `*-product-tree.json` 一致；加 `--manifest` 可去掉 `root` 字段后逐字节比对。也可用 `node evidence/plan-632-minesweeper/provenance.mjs <archive-root> --lane <before|after>` 直接复核任意展开归档。

## 截图

所有 PNG 都是容器入口在同一构建、同一场景下的实际页面截图；320×640 的 PNG 是 640×1280，因为手机上下文固定 DPR 2。

| 文件 | 阶段 | 视口 | PNG | DPR | 字节 | sha256 |
| --- | --- | --- | --- | --- | ---: | --- |
| `before-minesweeper-lost-1440x1000.png` | before | 1440x1000 | 1440×1000 | 1 | 364758 | `7a291d7c004ae6d1cd1dd562a1561c0771c387846c98edf0c68540a01d293156` |
| `before-minesweeper-lost-320x640.png` | before | 320x640 | 640×1280 | 2 | 412032 | `dc550c1484f81ce65220b440d6e7bc1a089cbfb6938382c035b721b35dbc19c4` |
| `after-minesweeper-lost-1440x1000.png` | after | 1440x1000 | 1440×1000 | 1 | 361456 | `4f766f409f58efb310f197343efffd6bd956daccc32ffa46cd21f441b1a3e1eb` |
| `after-minesweeper-lost-320x640.png` | after | 320x640 | 640×1280 | 2 | 400743 | `5cfd727ef77ddbbdc017d553916a90f12c9f3d76dec774d32c69ecc884c7947e` |
| `after-minesweeper-save-report-1080x1440.png` | after（下载） | 1440x1000 | 1080×1440 | 1 | 118450 | `eba1e62d0251a380754cc9c3556b026db8d904499752aa5da8784bf49c57410b` |

### Before / After 对照

**1440x1000**

Before：

![Before 扫雷 1440x1000](before-minesweeper-lost-1440x1000.png)

After：

![After 扫雷 1440x1000](after-minesweeper-lost-1440x1000.png)

**320x640**

Before：

![Before 扫雷 320x640](before-minesweeper-lost-320x640.png)

After：

![After 扫雷 320x640](after-minesweeper-lost-320x640.png)

下载得到的实际战报卡（1080×1440）：

![扫雷 战报卡](after-minesweeper-save-report-1080x1440.png)

## 几何与交互断言

| 视口 | 主按钮（宽×高） | 保存按钮（宽×高） | 保存按钮在 stage 内 | 保存按钮在首屏内 | 主按钮聚焦 |
| --- | --- | --- | --- | --- | --- |
| 1440x1000 | 274.00×45.55 | 274.00×45.55 | True | True | True |
| 320x640 | 252.00×45.55 | 252.00×45.55 | True | True | True |

- 保存按钮是共享 `createReportSaveAction` 创建的真实按钮，`tabIndex === 0`，可通过键盘聚焦；实测高度均为 45.55px，满足共享样式的 ≥44px 触控目标。
- After 的保存按钮追加在原有主按钮之后，桌面与 320px 窄屏都保持主按钮在上、保存按钮在下的单列布局；主按钮文本、焦点与重开/下一关行为不变。
- `before-*.png` 与 `after-*.png` 使用同一 URL、同一视口、同一主题与同一结算状态；After 只多出保存按钮一个控件。

## 导出证明

在 After 的 1440×1000 桌面页面上点击保存按钮，Chromium 收到下载 `report-card-minesweeper-1796382116137.png`，落盘为 `after-minesweeper-save-report-1080x1440.png`，IHDR 实测 **1080×1440**，非空且 sha256 见上表；页面 announcer 同时出现「战报已保存」。这证明接入的是真实共享导出链路，不是截图里的假按钮。

## 复现（历史采集方式；本 lane 已冻结，不要用它覆盖证据）

```bash
mkdir -p .plan/plan-632-minesweeper-before
git archive d8a0e6c4 | tar -x -C .plan/plan-632-minesweeper-before
npm run deps:worktree
# 只有 checkout 的产品源码恰好等于 b67b488a、且 --after-commit 等于该提交时
# 才会通过守卫；当前 main 已漂移，脚本按设计会拒绝采集，不要覆盖历史 PNG。
# 历史 PR 分支提交 048cf47e 与 b67b488a 产品树一致，仅作 provenance 说明。
npm run screenshots:container -- evidence/plan-632-minesweeper/capture.mjs \
  --after-commit b67b488a2584a2b71c41b7406a39c88adccf3bc5
```

脚本会构建 Before 基线树与当前树、各自启动 preview、打开上面的确定性场景，写出 PNG、下载的战报卡与 `capture-report.json`。容器会固定镜像、Chromium 与字体；宿主直接运行时 `imageDigest` 记为 `host`。`--after-commit` 现在必须显式传入且必须等于固定 After 提交 `b67b488a`；由于本 lane 已冻结，这段命令只用于说明历史采集方式，不要用它覆盖现有 5 张 PNG。

## 局限

- 截图哈希是本次容器采集的字节哈希；不同 Chromium/字体/宿主可能产生不同 PNG 字节，但场景、视口与断言一致。
- 遮罩使用 `backdrop-filter`，其后的游戏 canvas 最后一帧可能因采集时 rAF 有极微小差异；结算遮罩、卡片与控件本身由上面的几何/状态断言约束，对比重点是新增的保存按钮。
- 320×640 下 stage 为 320×320，新增的保存按钮完整位于 stage 与首屏内；主按钮与保存按钮都完整可见。
- 结算遮罩的「本局用时 …」与战报卡 `timeLabel` 来自运行时墙钟，重跑必然改变 PNG 字节；本目录锁定的是 `b67b488a` 那次提交的历史字节（与历史 PR 分支提交 `048cf47e` 的产品树逐字节一致），**冻结后不再重采**。
- 本目录只覆盖 #632 t1 的结算遮罩接线；跨桌面/手机/WebKit e2e 与证据索引属于同计划后续任务。
