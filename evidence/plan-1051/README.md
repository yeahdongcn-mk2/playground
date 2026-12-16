# #1051 社交预览图证据（1200×630，含 #1150 重拍）

## 结论

`public/social-preview.png` 是从生产构建的大厅路由 `/` 真实截取的 1200×630
首屏，作为 `index.html` 的 `og:image` / `twitter:image` 来源。它是实际页面
捕获，不是示意图，也不是 mockup：没有手绘、拼贴或单独合成的画面，每个像素
都来自仓库实际运行的大厅页面。

本目录的图最初由 #1051 从旧大厅首屏（「一块画布 / SHARED GAME SHELL /
Vite + TypeScript + Phaser」）捕获；#1140/#1151 把首屏改成「街机厅开场，今天
这一局」后，由 #1150 用同一脚本、同一固定容器重拍为当前图片。旧图保留为真实
的 Before，见下文。

## Before → After（真实捕获）

| 版本 | 文件 | 说明 |
| --- | --- | --- |
| Before | `evidence/plan-1051/before-social-preview.png` | #1051 首次捕获的旧大厅首屏（「一块画布，无限种玩法。」+ 旧技术栈底座文案）。基线提交 `e22d5879fe730a645f54751f886fe5ebd8a0e9d2` 里的 `public/social-preview.png` 就是这 276189 字节的旧图。 |
| After | `public/social-preview.png` | #1150 从当前街机厅开场首屏重拍的 1200×630 图片，捕获提交 `977777c26c31bcb76b10c51e399ff5fab42a66f4`。 |

Before（#1051 旧图，基线 `e22d5879`）：

![1200×630 旧大厅首屏社交预览图（#1051 真实捕获）](before-social-preview.png)

After（#1150 重拍，捕获提交 `977777c2`）：

![1200×630 街机厅开场社交预览图（#1150 真实捕获）](../../public/social-preview.png)

两张图都是同一场景（`/`、1200×630、DPR 1、深色、reduced motion、视口截图、
两帧稳定门）的固定容器 Chromium 捕获，差别只在产品构建：Before 是旧首屏，
After 是街机厅开场。

## 捕获场景

| 项 | 值 |
| --- | --- |
| 页面 | `/`（生产构建 `dist/`，由 `vite preview` 提供） |
| 浏览器 | 固定 Playwright 捕获容器内的 Chromium（只支持 Chromium，拒绝 WebKit 标志） |
| 视口 | 1200×630，DPR 1 |
| 主题 / 动效 | 深色主题；`prefers-reduced-motion: reduce` |
| 截图范围 | 视口截图（`fullPage: false`），只取大厅首屏 |
| 稳定化 | 等待字体、共享页眉 `.site-header` 合成与大厅 hero 动画状态稳定，再用两帧一致门截取 |
| 首屏守卫 | 写 PNG 前断言渲染后的 `.hero` 含「街机厅开场」「今天这一局」，且不含「一块画布」「SHARED GAME SHELL」「Vite」「TypeScript」「Phaser」「Three.js」「共享游戏底座」「框架能力」 |
| 复现性 | 同一固定容器内连续重拍两次，SHA-256 与字节数完全一致（见「连续重拍（确定性）」） |
| 输出 | `public/social-preview.png` |

捕获环境（容器日志中的指纹）：

- Playwright 镜像：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
- Playwright 1.64.1 / Chromium 156.0.8078.80 / Node v26.13.0
- `capture-env: source=container target=desktop dpr=1 platform=linux/amd64`
  （完整字体与 EGL 指纹见容器捕获日志 `test-results/capture-container/`）

## 连续重拍（确定性）

同一固定容器、同一份生产构建连续重拍两次，每次覆盖
`public/social-preview.png` 后立即取 `sha256sum` 与字节数：

| 次数 | 容器日志时间戳（`test-results/capture-container/`） | SHA-256 | 字节数 |
| --- | --- | --- | --- |
| 第 1 次 | `2026-12-12T22-53-14-999Z` | `cd90bc55d731585bdbdd8c9d6b1fbb47eac0236adae0ea5a1baa7470e2ff3dec` | 265980 字节 |
| 第 2 次 | `2026-12-12T22-53-30-007Z` | `cd90bc55d731585bdbdd8c9d6b1fbb47eac0236adae0ea5a1baa7470e2ff3dec` | 265980 字节 |

两次的 SHA-256 与字节数完全一致，才把该字节作为提交的 After 图。
`tests/unit/social-preview-image.test.ts` 会解析本表，要求两次记录都等于
提交 PNG 的 `PREVIEW_SHA256` / `PREVIEW_BYTES`，所以「两跑一致」不再是口头声明。
容器日志本身留在本地 `test-results/capture-container/`（不提交）。

脚本路径：`evidence/plan-1051/capture-social-preview.mjs`。它通过
`--print-capture-targets` 声明 `desktop` 目标和自带的默认预览端口 4360，
容器入口据此注入 `CAPTURE_TARGET` / `PREVIEW_PORT`。

脚本只捕获 Chromium，并拒绝 `--webkit`、`--webkit-narrow`、
`--webkit-narrow-before` 等 WebKit 标志（直接非零退出）；其他未知参数同样
拒绝。这样不会再出现「声明为 desktop、实际却用 WebKit 渲染」的指纹错配。

## 重拍命令

```bash
npm run build && npm run screenshots:container -- evidence/plan-1051/capture-social-preview.mjs
```

只有这条容器命令产生的字节才是提交的证据；直接跑宿主 `node` 只适合调试。

## 捕获提交与产品树摘要

- 本次捕获所用产品提交：`977777c26c31bcb76b10c51e399ff5fab42a66f4`
  （`977777c2`，即 #1151 合并后的 main）。
- 产品树摘要（sha256）：`bfa3db504057a3fac968321bd47918b5e6da86986de7a34acc0a953a4baf1f4d`
  （149 个产品文件，按 `scripts/lib/product-tree-provenance.mjs` 的
  `PRODUCT_TREE_ROOTS` 计算：`index.html` / `package.json` /
  `package-lock.json` / `tsconfig.json` / `vite.config.ts` / `public/` /
  `src/`，以及受控的 `scripts/` 构建输入 `scripts/lib/pages-deploy.mjs` /
  `scripts/generate-pwa.mjs` / `scripts/lib/pwa-build.mjs` / `scripts/pwa/`）。

复算基线摘要：

```bash
tmp=$(mktemp -d)
git archive 977777c26c31bcb76b10c51e399ff5fab42a66f4 | tar -x -C "$tmp"
node scripts/lib/product-tree-provenance.mjs "$tmp" --commit 977777c26c31bcb76b10c51e399ff5fab42a66f4
rm -rf "$tmp"
```

输出里的 `productTreeSha256` 应等于上面的摘要。`public/` 属于产品树，而重拍后
的工作树 PNG 字节已与基线不同，所以必须对基线提交的 `git archive` 复算，
不能直接对当前工作树复算。

## 文件与校验

| 文件 | 版本 | 尺寸 | 说明 |
| --- | --- | --- | --- |
| `public/social-preview.png` | After（#1150） | 1200×630 | 当前街机厅开场首屏捕获 |
| `evidence/plan-1051/before-social-preview.png` | Before（#1051） | 1200×630 | 重拍前保留的旧大厅首屏捕获 |
| `evidence/plan-1051/capture-social-preview.mjs` | — | — | 捕获脚本（含首屏产品守卫） |
| `evidence/plan-1051/social-preview-content.mjs` | — | — | 守卫的纯函数实现与 DOM 读取入口，供单测直接覆盖 |

After（#1150 重拍）PNG SHA-256：`cd90bc55d731585bdbdd8c9d6b1fbb47eac0236adae0ea5a1baa7470e2ff3dec`（265980 字节）。
Before（#1051 首次捕获）PNG SHA-256：`d02dcaa104db29dc6e5e2b5cb8c1af04c08e2fd0f1d1845befee0249147d0072`（276189 字节）。

`tests/unit/social-preview-image.test.ts` 直接读取两张 PNG 的 IHDR，断言尺寸
恰为 1200×630，并把提交字节的 SHA-256 / 大小与本 README 的记录对齐；它同时
固定捕获配置（视口、DPR 1、深色主题、reduced motion、视口截图、两帧稳定门、
等待大厅 hero 渲染、写图前的首屏守卫），并通过 `--print-capture-targets`
校验脚本声明（`desktop`、`social-preview.png` 输出文件名和自带默认端口），
以及 WebKit 标志会被拒绝。

## 首屏产品守卫

捕获脚本在 `captureScreenshot` 之前调用
`evidence/plan-1051/social-preview-content.mjs` 的
`assertRenderedArcadeHero(page, '.hero')`：helper 先读取浏览器里真实渲染的
`.hero` 文本（`page.locator(selector).innerText()`），再把这段文本交给
`assertArcadeHero` 断言：

- 必含「街机厅开场」「今天这一局」；
- 不含「一块画布」「SHARED GAME SHELL」「Vite」「TypeScript」「Phaser」
  「Three.js」「共享游戏底座」「框架能力」。

旧首屏或旧构建会在这里失败，不会写出或覆盖 `public/social-preview.png`。
`assertArcadeHero` 是纯函数，单测覆盖当前首屏、块级换行、空首屏、缺词和每个
退役旧栈词；`assertRenderedArcadeHero` 另有一个假 page 单测，证明守卫收到的就是
`locator(selector).innerText()` 的返回值，而不是常量。脚本源码测试还固定了
「读取 `.hero` 的守卫必须在 `captureScreenshot` 之前调用」。

## 为什么不是 mockup

- 像素来源：脚本在固定 Playwright 容器内打开生产构建的 `/`，截取真实 DOM
  的视口首屏；没有使用设计稿、画布绘制或图片拼接。
- 可重拍：上面的容器命令可以重新生成同一场景的 PNG，脚本还声明了容器所需的
  capture target 与预览端口。
- 可校验：测试直接解析提交 PNG 的 IHDR，而不是检查一份手写的元数据；首屏
  文案由渲染后的 DOM 守卫固定，旧图不可能冒充当前产品。
