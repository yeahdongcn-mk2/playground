# Issue #1208 收口证据：四款游戏与空白示例 Before / After

本目录是 Issue #1208 收口的 Before / After 视觉证据：2048、贪食蛇（snake）、
打砖块（breakout）、俄罗斯方块（tetris）与空白示例（blank）各两张视口，
共 5 场景 × 2 视口 × 2 阶段 = **20 张 PNG**。产物路径、尺寸与报告形状全部复用
`scripts/lib/plan-1208-evidence.mjs` 的固定契约（`EVIDENCE_MATRIX`、
`parseCaptureReport`、`captureSha256Manifest` / `assertEvidenceSha256Manifest`）。

- **Before**：固定基线 `5161223d12b1bd6397935e350d7e0e2e2285ef32`（`5161223d`，
  #1203–#1207 迁移前的 `main`），2D 场景仍继承 `Phaser.Scene`，视图加载
  `engine/phaser2d`。
- **After**：收口分支的最终产品树提交
  `e40920fc0c9f4861fe4c9479eca0218ce712679c`（`e40920fc`），2D 场景改用
  Canvas 2D 运行时，不再带 Phaser 适配层。证据与测试改动不属于产品树，因此
  后续提交只要不碰产品输入就保持同一个 After 产品树摘要。

20 张图全部由固定 Playwright 容器内的真实 Chromium headless 渲染捕获，**不是
mockup**；没有裁切、拼接、复制或手绘。每个场景的 Before 与 After 都是独立的
产品树构建与独立捕获，10 组对应文件的 sha256 全部不同（引擎实现与眉题文案
「Phaser 4」→「Canvas 2D」随迁移变化；空白示例眉题不变但底层运行时已更换）。

## 固定产品树与 provenance

脚本在 `vite build` 之前用 `scripts/lib/product-tree-provenance.mjs` 的
`computeProductTreeDigest` 校验两棵固定树（`src/`、`index.html`、`package.json`、
`package-lock.json`、`tsconfig.json`、`vite.config.ts`、根 `.env*`、
`public/` 与受控 `scripts/` 构建输入，测试文件除外），并检查阶段源码标记。

| 产品树 | 提交 | 文件数 | `computeProductTreeDigest` sha256 |
| --- | --- | --- | --- |
| Before | `5161223d12b1bd6397935e350d7e0e2e2285ef32` | 151 | `c1d6adbd2dfeb02445b3aa0d41150f70fedae92ab2e0a62f5b72717c369db29e` |
| After | `e40920fc0c9f4861fe4c9479eca0218ce712679c` | 151 | `5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f` |

Before / After 的提交与产品树摘要均不同。任何树漂移（错误提交、未重抽的旧
`.plan` 树、改动产品输入）都会在写出 PNG 之前失败。

## 场景、视口与主题口径

全部截图使用同一固定口径：

| 项目 | 值 |
| --- | --- |
| 场景 | `2048` / `snake` / `breakout` / `tetris` / `blank` 的 READY 状态 |
| 路由 | `#/games/2048`、`#/games/snake`、`#/games/breakout`、`#/games/tetris`、`#/games/blank` |
| 视口 | 桌面 `1440×1000` 与手机 `320×640`；两者都走 `desktop` 目标、DPR 1，PNG 像素等于 CSS 视口 |
| 主题 / 动效 | `colorScheme: 'dark'` / `reducedMotion: 'reduce'` |
| 语言 / 时区 | `locale: 'zh-CN'` / `timezoneId: 'UTC'` |
| 截图方式 | 视口截图（非整页），`scrollY = 0` |
| 引擎 | 固定 `mcr.microsoft.com/playwright:v1.64.1-noble` 容器内 Chromium headless（`linux/amd64`，宿主 uid/gid） |
| 镜像摘要 | `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` |

各场景固定 READY 场景的调试参数（两阶段共用同一 URL；历史 `renderer=canvas`
让 Before 的 Phaser 画布保持可读，After 忽略该未知参数）：

- `2048`：`#/games/2048?debug=1&board=2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.&seed=135&renderer=canvas`
  的 READY 覆盖层（标题「合并出 2048」，状态「准备开始」）。
- `snake`：`#/games/snake?debug=1&food=11,10` 的 READY 覆盖层
  （标题「吃掉果实，别撞墙」）。
- `breakout`：`#/games/breakout?debug=1&seed=7&renderer=canvas` 的 READY
  覆盖层（标题「击碎整面砖墙」，状态「待开始」）。
- `tetris`：`#/games/tetris?debug=1&seed=135&piece=T&board=<固定 20 行棋盘>`
  的 READY 覆盖层（标题「堆出你的最高分」，状态「待开始」）。
- `blank`：`#/games/blank` 的 `[data-testid="blank-stage"][data-state="ready"]`
  与隐藏加载层（状态「资源就绪 · 画布可交互」）。

每张截图前都断言：READY 标记、阶段对应的 `.eyebrow` 文案、可见且有尺寸的
canvas、无 console / page error、无横向滚动、`scrollY = 0`、视口尺寸与 PNG
尺寸精确一致。完整逐图断言、画布矩形与 sha256 见 `capture-report.json`。

## 文件与 sha256

| 阶段 | 场景 | 视口 | 文件 | PNG 尺寸 | 大小 | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| Before | 2048 | 1440x1000 | [`before-2048-ready-1440x1000.png`](before-2048-ready-1440x1000.png) | 1440×1000 | 411101 B | `da2bea1bb952df538ade8a809ad83ff7c275076489d57966e2d3b4e610095a9c` |
| Before | 2048 | 320x640 | [`before-2048-ready-320x640.png`](before-2048-ready-320x640.png) | 320×640 | 132368 B | `ce463234a577da87b4f23cb81db659a6e377fbc6c4a0fede9c56bc68a3d06faf` |
| Before | snake | 1440x1000 | [`before-snake-ready-1440x1000.png`](before-snake-ready-1440x1000.png) | 1440×1000 | 393821 B | `cb8949ed69d18d295008e482803196619cd02441475d58d0775d90838ef0fe18` |
| Before | snake | 320x640 | [`before-snake-ready-320x640.png`](before-snake-ready-320x640.png) | 320×640 | 121873 B | `0fc6bc25424698047e350ea4c745a282a8958091413e0ee623071c07f14711d9` |
| Before | breakout | 1440x1000 | [`before-breakout-ready-1440x1000.png`](before-breakout-ready-1440x1000.png) | 1440×1000 | 393764 B | `0ab4187a973362aa821188a4472ec8df144efb67bfca0219de64f505cdf4c66d` |
| Before | breakout | 320x640 | [`before-breakout-ready-320x640.png`](before-breakout-ready-320x640.png) | 320×640 | 133133 B | `91ccd1b5c46fc2497d5edfc8317133c407f0ffd99f4a04639334cd1eedcc5d6b` |
| Before | tetris | 1440x1000 | [`before-tetris-ready-1440x1000.png`](before-tetris-ready-1440x1000.png) | 1440×1000 | 341016 B | `b136db58f8fda060880758c337678e7f5ab31651c75aed9a8fe12f103b5c7813` |
| Before | tetris | 320x640 | [`before-tetris-ready-320x640.png`](before-tetris-ready-320x640.png) | 320×640 | 131390 B | `d97f956789f283891fe30e22b5120b79532afaaeb04a19c11eedfabc0a70c2bb` |
| Before | blank | 1440x1000 | [`before-blank-ready-1440x1000.png`](before-blank-ready-1440x1000.png) | 1440×1000 | 440593 B | `0611f77e3cf1e701673b363a840d9d23c218751394e46ee72f93961bc6c3ba5e` |
| Before | blank | 320x640 | [`before-blank-ready-320x640.png`](before-blank-ready-320x640.png) | 320×640 | 98952 B | `5fb3c4adb2a17d33f3f2ae8b58bf4d4ba759a8993ccc71ec1863e99b60a4fbd4` |
| After | 2048 | 1440x1000 | [`after-2048-ready-1440x1000.png`](after-2048-ready-1440x1000.png) | 1440×1000 | 410720 B | `d60e05a026352dd1caa09781519e8ad453988cadbb8e3669b33fb15ff581f5c2` |
| After | 2048 | 320x640 | [`after-2048-ready-320x640.png`](after-2048-ready-320x640.png) | 320×640 | 137463 B | `6268e5d07591089a98aa71a07855ca50951acb469331077fb7c5b0d8c83786b7` |
| After | snake | 1440x1000 | [`after-snake-ready-1440x1000.png`](after-snake-ready-1440x1000.png) | 1440×1000 | 393071 B | `24b8b617b0717693f4230f960c37378cd049306f9afe57ff44a5dbd3294f1773` |
| After | snake | 320x640 | [`after-snake-ready-320x640.png`](after-snake-ready-320x640.png) | 320×640 | 122586 B | `e5b340d8d267388fd36445bcfc89c3bb4a8f1b2dd0a0efe87ab5f8be648621cb` |
| After | breakout | 1440x1000 | [`after-breakout-ready-1440x1000.png`](after-breakout-ready-1440x1000.png) | 1440×1000 | 393599 B | `f8387b1374f0711526d3816f252f210f1f2bb42f9e1f33e400130a92dd6874a5` |
| After | breakout | 320x640 | [`after-breakout-ready-320x640.png`](after-breakout-ready-320x640.png) | 320×640 | 137077 B | `84289ec11414f7122df23c0dd43de4321a37f1b93f3cf004808f1f261f79fdcf` |
| After | tetris | 1440x1000 | [`after-tetris-ready-1440x1000.png`](after-tetris-ready-1440x1000.png) | 1440×1000 | 341497 B | `aa9a402b688867389d84878d25cf94a1e916e098113e83eefbde08a3167f428e` |
| After | tetris | 320x640 | [`after-tetris-ready-320x640.png`](after-tetris-ready-320x640.png) | 320×640 | 131872 B | `31b3de0e1b47492686fc0a93c6e74451c20b2cc18e08073d8a40445e54a8f3cf` |
| After | blank | 1440x1000 | [`after-blank-ready-1440x1000.png`](after-blank-ready-1440x1000.png) | 1440×1000 | 444151 B | `f0e83d475e4770c8f7487d6fac46b70f2ab6bd9d0a91ca6351db07f5f9790261` |
| After | blank | 320x640 | [`after-blank-ready-320x640.png`](after-blank-ready-320x640.png) | 320×640 | 99158 B | `30445cb2f1822f9f401106717c22ffc6dac09a1b70111a12b8463be31f4cd2d0` |

## 报告与守卫

- `capture-report.json`：`parseCaptureReport` 校验 Before 固定基线、After 与
  Before 不同的提交和产品树摘要、固定场景 / 容器环境与 20 条契约 capture；
  `assertEvidenceSha256Manifest` 再逐文件核对 sha256 无缺漏、无重复。
- `capture.mjs`：固定容器捕获脚本，`--print-capture-targets` 声明
  `desktop` 目标与预览端口 `4496`，不构建、不启动浏览器。脚本会在构建前校验
  两棵树的 product-tree digest 与阶段源码标记，截图前校验 READY / 眉题 / 画布 /
  溢出 / console error，并断言 PNG 尺寸。
- `tests/unit/evidence-plan-1208.test.ts`：只读已提交字节与文本的守卫，校验
  20 张 PNG 的签名 / IHDR 尺寸 / sha256、报告契约、README 表格、来源索引链接与
  capture 脚本声明，不启动浏览器或容器。
- 来源索引入口：`docs/screenshots/README.md` 链接到本文件。

## 复现

两棵固定产品树展开到被 gitignore 的 `.plan/` 目录（不要提交它）：

```bash
mkdir -p .plan/plan-1208-before .plan/plan-1208-after
git archive 5161223d12b1bd6397935e350d7e0e2e2285ef32 | tar -x -C .plan/plan-1208-before
git archive e40920fc0c9f4861fe4c9479eca0218ce712679c | tar -x -C .plan/plan-1208-after
npm run deps:worktree
```

After 树与当前 worktree 锁定同一套依赖，脚本会链接共享的 `node_modules`。
Before 的锁文件仍锁定已从 After 移除的 Phaser 4.2.1（及其 `eventemitter3`），
因此 Before 树需要它自己的锁文件对应的依赖集合；可复用共享缓存中该锁文件
hash 的 `node_modules`（本锁文件 sha256 为
`7dcd978dfb30f7f3ce503122a3216fba4d4e20f4742123266849759ca8df1a0d`），或在
抽取树内一次性安装：

```bash
(cd .plan/plan-1208-before && npm ci --ignore-scripts)
```

然后运行固定容器入口（从仓库根目录）：

```bash
npm run screenshots:container -- evidence/plan-1208/capture.mjs
```

脚本按阶段各自 `vite build` + `generate-pwa.mjs`、各自启动本地 preview 端口
（`4496` / `4497`），顺序捕获 20 张视口 PNG 并原子重写
`capture-report.json`。任何树漂移、源码标记不符、非 READY、眉题不对、画布缺失、
console / page error、横向溢出、视口或 PNG 尺寸不符、报告契约不通过都会以非零
退出，不会留下半写入的报告。
