# Issue #1271 t2 — 四款游戏难度 Before / After 证据

本目录是 Issue #1271 子任务 2（难度收口）的四款游戏难度视觉证据：贪食蛇
（snake）、俄罗斯方块（tetris）、2048 与打砖块（breakout）各两个视口、两个阶段，
共 4 场景 × 2 视口 × 2 阶段 = **16 张 PNG**。产物路径、尺寸、报告形状与校验逻辑
由 `scripts/lib/plan-1271-evidence.mjs` 的固定契约（`EVIDENCE_MATRIX`、
`parseCaptureReport`、`captureSha256Manifest` / `assertEvidenceSha256Manifest`）
定义。

- **Before**：固定基线 `3b556a49ab49dde302585df575a463c64077b802`（`3b556a49`，
  难度这一程开始前的 `main`）。四款游戏都没有难度选择器，也没有本地难度偏好。
- **After**：难度这一程的最终产品树提交
  `08b1fe70a8399ce59eafe019579361977ea0195a`（`08b1fe70`）。四款游戏都渲染
  三档难度选择器（简单 / 普通 / 困难，默认普通，44px 触控高度），并把显式切档
  写入本地偏好。证据 / 测试 / 文档改动不属于产品树，因此后续提交不改变这个
  After 产品树摘要。

16 张图全部由固定 Playwright 容器内的真实 Chromium headless 渲染捕获，**不是
mockup**；没有裁切、拼接、复制或手绘。Before / After 各自的 8 张图来自两棵独立
产品树的独立构建与独立捕获，16 张图的 sha256 全部不同（Before 缺少选择器，
After 多了三档按钮与对应面板高度）。

## 固定产品树与 provenance

脚本在 `vite build` 之前用 `scripts/lib/product-tree-provenance.mjs` 的
`computeProductTreeDigest` 校验两棵固定树（`src/`、`index.html`、`package.json`、
`package-lock.json`、`tsconfig.json`、`vite.config.ts`、根 `.env*`、`public/`
与受控 `scripts/` 构建输入，测试文件除外），并检查阶段源码标记：

- Before 没有 `src/share/difficulty.ts`、四款游戏的 `difficulty.ts`，视图也不含
  `difficulty-selector` / `readDifficulty` / `writeDifficulty`；
- After 有共享难度契约与四款游戏的 `difficulty.ts`，视图含 `difficulty-selector`、
  `data-difficulty`、`aria-pressed`、`readDifficulty` 与 `writeDifficulty`。

| 产品树 | 提交 | 文件数 | `computeProductTreeDigest` sha256 |
| --- | --- | --- | --- |
| Before | `3b556a49ab49dde302585df575a463c64077b802` | 151 | `5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f` |
| After | `08b1fe70a8399ce59eafe019579361977ea0195a` | 156 | `31ec9a6831cae0088e6f71b84ee1242b0acfc0ce6ec83f1736b748621d46ab95` |

Before / After 的提交与产品树摘要均不同。任何树漂移（错误提交、未重抽的旧
`.plan` 树、改动产品输入）都会在写出 PNG 之前失败。

## 场景、视口与主题口径

| 游戏 | READY 路由 / 固定 debug hash | READY 标题 | 状态 |
| --- | --- | --- | --- |
| 贪食蛇（snake） | `#/games/snake?debug=1&food=11,10` | 吃掉果实，别撞墙 | 无状态行 |
| 俄罗斯方块（tetris） | `#/games/tetris?debug=1&seed=135&piece=T&board=<固定 20 行棋盘>` | 堆出你的最高分 | 待开始 |
| 2048 | `#/games/2048?debug=1&seed=135` | 合并出 2048 | 准备开始 |
| 打砖块（breakout） | `#/games/breakout?debug=1&seed=135` | 击碎整面砖墙 | 待开始（3 条命） |

全部截图使用同一固定口径：

| 项目 | 值 |
| --- | --- |
| 阶段 | `before`（`3b556a49`）与 `after`（`08b1fe70`） |
| 视口 | 桌面 `1440×1000` 与手机 `320×640`；两者都走 `desktop` 目标、DPR 1，PNG 像素等于 CSS 视口 |
| 主题 / 动效 | `colorScheme: 'dark'` / `reducedMotion: 'reduce'` |
| 语言 / 时区 | `locale: 'zh-CN'` / `timezoneId: 'UTC'` |
| 截图方式 | 视口截图（非整页），`stable: true` 连续帧一致后才写出 |
| 引擎 | 固定 `mcr.microsoft.com/playwright:v1.64.1-noble` 容器内 Chromium headless（`linux/amd64`，宿主 uid/gid） |
| 镜像摘要 | `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` |
| 桌面滚动 | 除俄罗斯方块外 `scrollY = 0`；俄罗斯方块侧栏高于 1000px，滚动到侧栏最后一张卡片（Before 为状态卡，After 为难度卡）使选择器进入视口 |
| 手机滚动 | 320×640 把侧栏滚动到卡片顶部（贪食蛇 / 2048 / 打砖块为侧栏顶部，俄罗斯方块为侧栏最后一张卡片），让 After 选择器完整可见，Before 在同一位置展示没有选择器的同一侧栏 |

选择器契约：Before 的 8 张图 `selectorCount = 0` 且没有按钮；After 的 8 张图
`selectorCount = 1`、`role="group"`，三枚按钮按 `easy / normal / hard` 顺序显示
`简单 / 普通 / 困难`，`aria-pressed` 仅 `normal` 为 `true`，按钮均为可用状态且
渲染高度 ≥ 44px，选择器完整落在视口内。每张截图前还断言 READY 覆盖层可见、
标题 / 眉题 / 状态 / 命数与固定场景一致、画布有可见 backing store、无 console /
page error、无横向溢出、视口尺寸与 PNG 尺寸精确一致。完整逐图断言、画布与
选择器矩形、滚动位置和 sha256 见 `capture-report.json`。

## 复采命令

在仓库根目录（固定捕获容器入口 `npm run screenshots:container` 会自动使用固定
镜像 / 平台 / 宿主 uid:gid）执行：

```sh
mkdir -p .plan/plan-1271-before .plan/plan-1271-after
git archive 3b556a49ab49dde302585df575a463c64077b802 | tar -x -C .plan/plan-1271-before
git archive 08b1fe70a8399ce59eafe019579361977ea0195a | tar -x -C .plan/plan-1271-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1271/capture.mjs
```

`.plan/` 是 `.gitignore` 忽略的流程目录，绝不提交。脚本在宿主预检与容器内都
重新校验声明（`--print-capture-targets` 返回 `{"script":"evidence/plan-1271/capture.mjs","targets":["desktop"],"previewPort":4520}`），
校验两棵产品树摘要与阶段标记后分别构建、预览并捕获，最后原子写出
`capture-report.json`。重采会覆盖本目录的 16 张 PNG 与报告；未记录的 PNG 或
报告漂移都会被证据守卫单测拒绝。

## 文件与 sha256

| 阶段 | 游戏 | 视口 | 文件 | PNG 尺寸 | 大小 | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| Before | snake | 1440x1000 | [`before-snake-difficulty-1440x1000.png`](before-snake-difficulty-1440x1000.png) | 1440×1000 | 393071 B | `24b8b617b0717693f4230f960c37378cd049306f9afe57ff44a5dbd3294f1773` |
| Before | snake | 320x640 | [`before-snake-difficulty-320x640.png`](before-snake-difficulty-320x640.png) | 320×640 | 33044 B | `e9b7257e7e79edbc9b4ea33ab44c0b171c7791531435252278ed360e28326f86` |
| Before | tetris | 1440x1000 | [`before-tetris-difficulty-1440x1000.png`](before-tetris-difficulty-1440x1000.png) | 1440×1000 | 318659 B | `a5e818bcf5b616cc56d8509bb85a54f04b5008b5ea724a26a67dd701b80b967a` |
| Before | tetris | 320x640 | [`before-tetris-difficulty-320x640.png`](before-tetris-difficulty-320x640.png) | 320×640 | 47274 B | `61e96f7d0f424f3f451ef2f9a9b88cc3b0558dde0e29d0ecca10c0371eeb8854` |
| Before | 2048 | 1440x1000 | [`before-2048-difficulty-1440x1000.png`](before-2048-difficulty-1440x1000.png) | 1440×1000 | 401566 B | `a1c0ac7724697e5cbf1c3a07d91a3c3788d05de0c9fcd191e3daec5a595a98d9` |
| Before | 2048 | 320x640 | [`before-2048-difficulty-320x640.png`](before-2048-difficulty-320x640.png) | 320×640 | 39591 B | `cde738883ae77e6a7cc061e5505edd935a97c9786fa3253c3a68f38b632b5481` |
| Before | breakout | 1440x1000 | [`before-breakout-difficulty-1440x1000.png`](before-breakout-difficulty-1440x1000.png) | 1440×1000 | 393599 B | `f8387b1374f0711526d3816f252f210f1f2bb42f9e1f33e400130a92dd6874a5` |
| Before | breakout | 320x640 | [`before-breakout-difficulty-320x640.png`](before-breakout-difficulty-320x640.png) | 320×640 | 37278 B | `79de86d38a209f94a24c3ddf5a7cf892e48d4bacbc8b61c11365c409200e07cc` |
| After | snake | 1440x1000 | [`after-snake-difficulty-1440x1000.png`](after-snake-difficulty-1440x1000.png) | 1440×1000 | 372942 B | `0e4d83c5453a2636ba231a6019dfb34104c5e73f524b0ddd26e25748adf48f76` |
| After | snake | 320x640 | [`after-snake-difficulty-320x640.png`](after-snake-difficulty-320x640.png) | 320×640 | 32546 B | `b2fa7da84878a0cacc7f362fa478720ee6a916e2a257c46a592adacb6a72d3cd` |
| After | tetris | 1440x1000 | [`after-tetris-difficulty-1440x1000.png`](after-tetris-difficulty-1440x1000.png) | 1440×1000 | 236109 B | `5c95bb2b8dce15e8960dd3fbd6cccc5c5717846b98099b30ae8b666595e20847` |
| After | tetris | 320x640 | [`after-tetris-difficulty-320x640.png`](after-tetris-difficulty-320x640.png) | 320×640 | 50023 B | `071c2622a4d7ab05303166aa5de4c97dfc6770c7389884fa945ead82cedd4500` |
| After | 2048 | 1440x1000 | [`after-2048-difficulty-1440x1000.png`](after-2048-difficulty-1440x1000.png) | 1440×1000 | 368481 B | `004bdafbd0a3578dff65268e4a9fefaa7c23eb26ede5195499b669b00b380c34` |
| After | 2048 | 320x640 | [`after-2048-difficulty-320x640.png`](after-2048-difficulty-320x640.png) | 320×640 | 32164 B | `747c9fb5848a66f21a7327d4410cf719a349fa76bc9cd3b00bc5417e0f7e2164` |
| After | breakout | 1440x1000 | [`after-breakout-difficulty-1440x1000.png`](after-breakout-difficulty-1440x1000.png) | 1440×1000 | 357272 B | `d908729a143dc1721f4f71ab83e8358b4d9346bde4b51cd148a58e52aa69c56a` |
| After | breakout | 320x640 | [`after-breakout-difficulty-320x640.png`](after-breakout-difficulty-320x640.png) | 320×640 | 34154 B | `eb8845476cbbe6700f1c875733a260bc52b238a780b3419f3f5aae2e1125f641` |

## Before / After 逐图

### 贪食蛇（snake）— 桌面 1440×1000

Before（`3b556a49`）：

![snake before desktop 1440x1000](before-snake-difficulty-1440x1000.png)

After（`08b1fe70`）：

![snake after desktop 1440x1000](after-snake-difficulty-1440x1000.png)

### 贪食蛇（snake）— 手机 320×640

Before（`3b556a49`）：

![snake before 320x640](before-snake-difficulty-320x640.png)

After（`08b1fe70`）：

![snake after 320x640](after-snake-difficulty-320x640.png)

### 俄罗斯方块（tetris）— 桌面 1440×1000

Before（`3b556a49`）：

![tetris before desktop 1440x1000](before-tetris-difficulty-1440x1000.png)

After（`08b1fe70`）：

![tetris after desktop 1440x1000](after-tetris-difficulty-1440x1000.png)

### 俄罗斯方块（tetris）— 手机 320×640

Before（`3b556a49`）：

![tetris before 320x640](before-tetris-difficulty-320x640.png)

After（`08b1fe70`）：

![tetris after 320x640](after-tetris-difficulty-320x640.png)

### 2048 — 桌面 1440×1000

Before（`3b556a49`）：

![2048 before desktop 1440x1000](before-2048-difficulty-1440x1000.png)

After（`08b1fe70`）：

![2048 after desktop 1440x1000](after-2048-difficulty-1440x1000.png)

### 2048 — 手机 320×640

Before（`3b556a49`）：

![2048 before 320x640](before-2048-difficulty-320x640.png)

After（`08b1fe70`）：

![2048 after 320x640](after-2048-difficulty-320x640.png)

### 打砖块（breakout）— 桌面 1440×1000

Before（`3b556a49`）：

![breakout before desktop 1440x1000](before-breakout-difficulty-1440x1000.png)

After（`08b1fe70`）：

![breakout after desktop 1440x1000](after-breakout-difficulty-1440x1000.png)

### 打砖块（breakout）— 手机 320×640

Before（`3b556a49`）：

![breakout before 320x640](before-breakout-difficulty-320x640.png)

After（`08b1fe70`）：

![breakout after 320x640](after-breakout-difficulty-320x640.png)

## 验证与来源索引

- 只读证据守卫：`tests/unit/evidence-plan-1271.test.ts` 校验本目录文件集合、PNG
  签名 / IHDR 尺寸 / sha256、`capture-report.json` 契约、README 表格与图片链接、
  来源索引链接与捕获脚本声明；`tests/unit/screenshot-evidence-docs.test.ts`
  钉住 `docs/screenshots/README.md` 里的本证据来源索引入口。守卫不启动浏览器或
  容器。
- 运行守卫与验收命令：
  `npx vitest run tests/unit/evidence-plan-1271.test.ts tests/unit/screenshot-evidence-docs.test.ts`、
  `npm run typecheck`、`npm run lint`、`npm run build`、`npm run test:unit`、
  `npm run verify:screenshots:doc-dims`、`npm run verify:screenshots:sha256`。
- 来源索引：[`docs/screenshots/README.md`](../../docs/screenshots/README.md)
  的「四款游戏难度 Before/After 来源（Issue #1271 / 子任务 2）」一节链接到本
  README。
