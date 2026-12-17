# Issue #1317 收口 Before / After 证据（子任务 t2）

本目录是 Issue #1317 收口节点的独立 Before / After 证据线，覆盖三组用户可见场景：

1. 四款游戏（贪食蛇、俄罗斯方块、2048、打砖块）READY 初始状态的分档最高分 HUD；
2. 战绩册 `#/records` 的「本机最高分」分区；
3. 打砖块「新纪录！」结算（1 条命、已打碎至少一块砖、得分 > 0、当前困难档预置更低旧纪录）。

Before / After 都从固定的 `git archive` 产品树真实构建并截图，**不是 mockup**，没有裁切、拼接或复制旧图冒充分支。目录共 24 张 PNG，桌面 1440×1000 与手机 320×640 各 12 张。

- 索引：`docs/screenshots/README.md` 的「分档最高分收口 Before/After 来源（Issue #1317 / 收口子任务）」一节只索引本目录，不复制 PNG 进 `docs/screenshots/`、不新增截图表格行、不改 `capture-sha256-manifest*.json`。
- 结构守卫：`tests/unit/evidence-plan-1317.test.ts`。
- 采集脚本：[`capture.mjs`](./capture.mjs)；采集报告：[`capture-report.json`](./capture-report.json)；provenance 校验：[`provenance.mjs`](./provenance.mjs) / [`provenance.d.mts`](./provenance.d.mts)。
- 产品树清单：[`before-product-tree.json`](./before-product-tree.json) / [`after-product-tree.json`](./after-product-tree.json)。

## 固定版本与产品树 provenance

| 阶段 | 产品提交 | 简称 | 产品树 sha256 | 文件数 |
| --- | --- | --- | --- | --- |
| Before | `c304abcd9914dae5b18b99178b43da2b229076b7` | `c304abcd` | `4857972acc947b4f20af15b48150fca7ee0a33ea460b812cef31b167ee71b9df` | 156 |
| After | `1415818d091656f88d57fb6f01f36e585aae7b3e` | `1415818d` | `301503aa2b1a83ceb0ce25f4a2eef5c519c02a85fbd7a702a3871120f97e1ca8` | 157 |

- Before `c304abcd` 是 Issue #1317 的起点 main：没有 `src/share/best-scores.ts`，四款游戏没有分档最高分（贪食蛇只有旧单键 `snake.highscore`，2048 只有旧单键 `2048.best`，俄罗斯方块与打砖块没有最高分 HUD），战绩册没有「本机最高分」分区，打砖块结算只有「生命用完了」。
- After `1415818d` 是当前 main 产品提交：四款游戏共用 `src/share/best-scores.ts` 并渲染困难档「最高分」，战绩册新增 12 个分档值，打砖块结算在刷新纪录时显示「新纪录！」与「这局刷新了你的最高分。」。
- 本子任务只新增证据 / 文档 / 测试，不改产品源码，所以 After 产品树与 `1415818d` 相同（157 个文件）。`capture-report.json` 的 `provenance` / `afterBuildTree` 区分证据对应的产品提交与实际构建树；`afterBuildTree.root` 为 `.plan/plan-1317-after`。
- 共享产品树根来自 `scripts/lib/product-tree-provenance.mjs`：`index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`public`、`src`、`scripts/lib/pages-deploy.mjs`、`scripts/generate-pwa.mjs`、`scripts/lib/pwa-build.mjs`、`scripts/pwa`。
- 构建前，脚本按两份已提交清单校验两棵树摘要与文件数，再运行 `assertPhaseMarkers` 校验阶段源码标记（Before 无 `src/share/best-scores.ts`、保留旧单键，After 有四游戏分档最高分、战绩册分区与打砖块新纪录文案）；任一棵树漂移都会在 `vite build` 前失败，且报告会列出 added / removed / modified。
- 该 lane **仍可从两棵固定归档重采，不是冻结**；复采只写 `evidence/plan-1317/`，不修改既有截图清单或历史 PNG。
- 既有打砖块「生命用完了」证据（`evidence/plan-632-breakout/`、`docs/screenshots/after-breakout-gameover-*.png`）与 `evidence/plan-1315`（2048 / 打砖块分档最高分）未被本子任务触碰，其原有守卫测试继续运行。

## 采集环境

- 固定 Playwright 容器镜像：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`（`linux/amd64`），真实 Chromium headless（脚本声明 `engine: chromium` / target `desktop`，由容器入口以当前宿主 uid / gid 运行）。
- 视口与状态：1440×1000 与 320×640，DPR 1，深色主题，`reducedMotion: reduce`，`locale: zh-CN`，`timezone: UTC`；游戏页面在 READY 状态停留，难度选择器选中「困难」，`[data-testid="best"]` 与选择器完整可见。截图落定使用 `settleCapturePaint`，不是定时等待碰运气。
- 截图范围：游戏桌面 1440×1000 为视口截图，俄罗斯方块桌面因难度选择器位于 y≈1135、低于 1000px，采用同一 1440×1000 视口的整页截图（1440×1445）；所有游戏手机图与打砖块新纪录手机图为 320×640 视口整页截图，让 HUD 与侧栏难度选择器同框；战绩册两视口均为视口截图（`#/records` 分区可见）。
- 无横向滚动：全部 24 个页面状态满足 `scrollWidth === clientWidth`（桌面 1440 / 手机 320），难度按钮高度 ≥44px，各控件在截图范围内且互不重叠；报告逐行记录断言名、DOM 文本、几何框、存储快照与 PNG 尺寸 / sha256。
- 游戏最高分预置：四款游戏都预置难度偏好 `hard` 与 12 个分档项、两个旧单键（`playground:v1:snake.highscore=90`、`playground:v1:2048.best=65536`）。普通档刻意让旧蛇值低于新值、旧 2048 值高于新值，以覆盖 legacy 回退与 `max(old, new)` 两个方向；困难档各项为 snake 2048、tetris 2560、2048 8192、breakout 500。

### 场景差异

- **四款游戏 READY**：Before 贪食蛇只显示旧单键 `90`（三档相同）、俄罗斯方块没有最高分 HUD、2048 只显示旧单键 `65536`、打砖块没有最高分 HUD，难度选择器都选中「困难」；After 四款都在困难档显示各自分档值：贪食蛇 `2048`、俄罗斯方块 `2560`、2048 `8192`、打砖块 `500`，并显示「最高分」标签与 HUD。
- **战绩册 `#/records`**：同一份存储预置两条有效战报（贪食蛇胜利、俄罗斯方块结束，与 e2e 固定卡片一致）和上述 12 个分档最高分 / 两个旧键。Before 只有动作区与战报列表，没有「本机最高分」分区；After 在动作区与战报列表之间新增分区，12 个值依次为 snake `12/120/2048`、tetris `640/1280/2560`、2048 `512/65536/8192`、breakout `100/250/500`，带中文游戏名与难度标签且互不重叠。桌面分区 `x=340, y=317.47, 760×541.70`；手机分区 `x=12, y=494.23, 296×133.09`，完整位于 320×640 视口内。
- **打砖块「新纪录！」**：两版都打开 `#/games/breakout?debug=1&seed=99&lives=1&bricks=0,0;0,1&ball=44,130,0,-600`，预置困难档、旧最高分 `playground:v1:breakout.best.hard=5`（easy 120 / normal 250 也预置），初始 1 条命、2 块砖；真实物理让球打碎 1 块砖并耗尽生命，结算时 `score=10`、`lives=0`、剩余 1 块砖、`status=gameover`、`seed=99`。Before 标题为「生命用完了」、正文「按 R 或点击按钮，再来一局。」，没有最高分 HUD，存储困难键保持 `5`；After 标题为「新纪录！」、正文「这局刷新了你的最高分。」，HUD 最高分为 `10`，存储困难键更新为 `10`，easy / normal 键保持 `120` / `250`，难度偏好保持 `hard`。

## 复采

宿主展开两棵固定产品树（不覆盖 Vite 产物，只读归档）：

```bash
mkdir -p .plan/plan-1317-before .plan/plan-1317-after
git archive c304abcd9914dae5b18b99178b43da2b229076b7 | tar -x -C .plan/plan-1317-before
git archive 1415818d091656f88d57fb6f01f36e585aae7b3e | tar -x -C .plan/plan-1317-after
npm run deps:worktree
node evidence/plan-1317/provenance.mjs .plan/plan-1317-before --lane before
node evidence/plan-1317/provenance.mjs .plan/plan-1317-after --lane after
npm run screenshots:container -- evidence/plan-1317/capture.mjs
```

- provenance 复核只读：漂移时以非 0 退出，并列出 added / removed / modified；错误信息同时给出 `git archive <short> | tar -x -C` 的修复命令。
- 采集命令必须经过容器入口：`npm run screenshots:container -- evidence/plan-1317/capture.mjs`。脚本先校验两份固定产品树与阶段源码标记，再分别用 Vite 构建并以 `vite preview` 在 4600 / 4601 端口提供预览，全部 DOM / 几何 / 存储断言通过后才原子写出 24 张 PNG 与 `capture-report.json`。
- 需要重新生成清单时：`node scripts/lib/product-tree-provenance.mjs <archive-root> --commit <full-sha> --manifest > evidence/plan-1317/<phase>-product-tree.json`，随后运行 `npm run ci:container -- --steps typecheck,lint,test:unit,build,verify:screenshots:doc-dims,verify:screenshots:sha256,verify:screenshots:webkit`。

## 文件与 sha256

| 文件 | 阶段 | 场景 | 视口 / PNG 尺寸 | 字节数 | sha256 |
| --- | --- | --- | --- | --- | --- |
| [`before-snake-best-1440x1000.png`](./before-snake-best-1440x1000.png) | Before | 游戏 · 贪食蛇 | 1440x1000 / 1440×1000 | 374036 | `3699604d39f8d92f18f8d7d24e3c5a93894b8aaf61033e84a5ac039ed559ca4f` |
| [`before-snake-best-320x640.png`](./before-snake-best-320x640.png) | Before | 游戏 · 贪食蛇 | 320x640 / 320×1864 | 189119 | `89fae8ed79b7c5033c6cb74d402d7fbb6843790f1d53be70adeed82d301e33fe` |
| [`before-tetris-best-1440x1000.png`](./before-tetris-best-1440x1000.png) | Before | 游戏 · 俄罗斯方块 | 1440x1000 / 1440×1445 | 406047 | `203c04b9d343863ff4fca66ace5e642f9bacba825a55f922e4e68183a2a8d7d9` |
| [`before-tetris-best-320x640.png`](./before-tetris-best-320x640.png) | Before | 游戏 · 俄罗斯方块 | 320x640 / 320×2136 | 209188 | `249cac33ffcbdbfa8f51cef3ad4c4a648eb672d81d8ae3daca365c128a816a97` |
| [`before-2048-best-1440x1000.png`](./before-2048-best-1440x1000.png) | Before | 游戏 · 2048 | 1440x1000 / 1440×1000 | 372863 | `9cd6f89f819a998460d08e81508593df8ae214762f1d9c693910c452faf5fd14` |
| [`before-2048-best-320x640.png`](./before-2048-best-320x640.png) | Before | 游戏 · 2048 | 320x640 / 320×1544 | 190709 | `845fe614bc0db8cfa9ec879b19862a70e8fd81575601405e899f326c0949311b` |
| [`before-breakout-best-1440x1000.png`](./before-breakout-best-1440x1000.png) | Before | 游戏 · 打砖块 | 1440x1000 / 1440×1000 | 357432 | `b0136ccb1f576bcfd5288fa6909b5361080fa110f090cdf9080069ffe4763045` |
| [`before-breakout-best-320x640.png`](./before-breakout-best-320x640.png) | Before | 游戏 · 打砖块 | 320x640 / 320×1826 | 212047 | `318b275694fd9c79cb7696da82b6780e0f3c5158157bce74b719d398e480014d` |
| [`before-records-1440x1000.png`](./before-records-1440x1000.png) | Before | 战绩册 · 本机最高分 | 1440x1000 / 1440×1000 | 301802 | `671ed5e5c639d0f961c5a5bc0aa3b6651e27ca0f9ce814f3b2106c3c187f4098` |
| [`before-records-320x640.png`](./before-records-320x640.png) | Before | 战绩册 · 本机最高分 | 320x640 / 320×640 | 108091 | `4f19405267ca4e56862df4fa622bf97dd1407da19349427515387282d2440835` |
| [`before-breakout-new-record-1440x1000.png`](./before-breakout-new-record-1440x1000.png) | Before | 新纪录结算 · 打砖块 | 1440x1000 / 1440×1000 | 344204 | `468a98a058ad0f730e98251e853f9a85fdace912a9b8441c6ae35441e6e1a1f0` |
| [`before-breakout-new-record-320x640.png`](./before-breakout-new-record-320x640.png) | Before | 新纪录结算 · 打砖块 | 320x640 / 320×1826 | 206477 | `0c47e254eaa464707a5b0ef1fa360cacc8b619045c6e088af43696a53dc60410` |
| [`after-snake-best-1440x1000.png`](./after-snake-best-1440x1000.png) | After | 游戏 · 贪食蛇 | 1440x1000 / 1440×1000 | 374628 | `0bae36144d61cb0cffe41aba28612770f5a8f9fd0f45a2b4fa58f4403a072ec1` |
| [`after-snake-best-320x640.png`](./after-snake-best-320x640.png) | After | 游戏 · 贪食蛇 | 320x640 / 320×1864 | 189513 | `6390dff28db070646333475aa59cdbae7739501c0d7e4b33f37ff0cec6173b3d` |
| [`after-tetris-best-1440x1000.png`](./after-tetris-best-1440x1000.png) | After | 游戏 · 俄罗斯方块 | 1440x1000 / 1440×1445 | 408022 | `edc04eed8219c610b2fb074afc35b5775ff8c40ac77cb14d5f9f6fe16701280d` |
| [`after-tetris-best-320x640.png`](./after-tetris-best-320x640.png) | After | 游戏 · 俄罗斯方块 | 320x640 / 320×2134 | 213752 | `502028b461eeeec9ca1a605ec024b80a0265a73b7ac7040551a236d262b6e361` |
| [`after-2048-best-1440x1000.png`](./after-2048-best-1440x1000.png) | After | 游戏 · 2048 | 1440x1000 / 1440×1000 | 372625 | `36ab0e9e6901a54b15cc3a74b622b1109b01906c6740cab85190c903a667fc4c` |
| [`after-2048-best-320x640.png`](./after-2048-best-320x640.png) | After | 游戏 · 2048 | 320x640 / 320×1544 | 190232 | `4d00e3149c3b61b85cc4a58d51dd6b13a67471354c1d532ff8daf21436f28726` |
| [`after-breakout-best-1440x1000.png`](./after-breakout-best-1440x1000.png) | After | 游戏 · 打砖块 | 1440x1000 / 1440×1000 | 358514 | `c6d96df8c51efcf80c88a30b7a885b6febbb999ead25314bcfff6f83f2de6d62` |
| [`after-breakout-best-320x640.png`](./after-breakout-best-320x640.png) | After | 游戏 · 打砖块 | 320x640 / 320×1826 | 213780 | `e042a207241a5168558ba42b541dbc04be90c718badb1e838207becddd4cd642` |
| [`after-records-1440x1000.png`](./after-records-1440x1000.png) | After | 战绩册 · 本机最高分 | 1440x1000 / 1440×1000 | 245318 | `dfa8268ca9c514ef23b2e52c086b463365acaff1e013c55eb10358434c58918f` |
| [`after-records-320x640.png`](./after-records-320x640.png) | After | 战绩册 · 本机最高分 | 320x640 / 320×640 | 115405 | `fc99fb908b5f7d5f3c15c59b69ea4cfb0a2e96acc3740ab2e5b3b97dc332d7e8` |
| [`after-breakout-new-record-1440x1000.png`](./after-breakout-new-record-1440x1000.png) | After | 新纪录结算 · 打砖块 | 1440x1000 / 1440×1000 | 344388 | `7bc17ea659de0ca908ae161b8a4ddc322f49be0264b539cca636a1f0550f626b` |
| [`after-breakout-new-record-320x640.png`](./after-breakout-new-record-320x640.png) | After | 新纪录结算 · 打砖块 | 320x640 / 320×1826 | 207880 | `db4ed15868a801bc41dafb98f0ef59da9290d1db5122dfe10427d6712142f671` |

以上 24 张 PNG 的尺寸、字节数与 sha256 均由 `tests/unit/evidence-plan-1317.test.ts` 从磁盘字节重新计算并与本表、报告逐项对照；证据目录清单固定为 24 张 PNG + 7 个支持文件（capture.mjs / provenance.mjs / provenance.d.mts / 两份产品树清单 / 报告 / README），不包含临时文件。

## 视觉证据说明

- 游戏 READY 四款都同框展示 HUD 最高分与下方难度选择器；手机图以整页截图覆盖 320×640 视口之外的选择器位置，且保留了真实页面宽度与状态。
- 战绩册 After 图展示新增「本机最高分」分区；Before 同场景图无该分区，可直接与 [`evidence/plan-1316-records/`](../plan-1316-records/README.md) 对照（本 lane 的两张战绩册 PNG 与 `plan-1316-records` 的对应 PNG 逐字节一致，因为 After 产品树中战绩册分区未被本收口任务改动）。
- 打砖块新纪录结算同场景复用了 [`evidence/plan-632-breakout/`](../plan-632-breakout/README.md) 既有的「生命用完了」真实结算场景，但 Before 这里还额外预置了低分旧纪录，用于证明 After 只在刷新最高分时显示「新纪录！」；既有 gameover 证据 PNG 与 `evidence/plan-1315` 的守卫均保持不变。
