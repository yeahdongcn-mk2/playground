# #1053 work0-t5：非法幽灵链接的 Before / After

本目录是 Issue #1053 第 5 条子任务「幽灵链接路由：解析 `?ghost=` 并透传到镇煞开局」
的视觉证据。Before 是本任务改动前的 `origin/main`（`a8986d5e…`），After 由同一 `origin/main` 可达基线加
仓库内补丁 [`after-product.patch`](./after-product.patch) 重建历史 PR 分支产品提交
`d7fc7268` 的同一产品树，两版都从各自固定源码树的 `dist/` 预览，在同一固定 Playwright
容器内用同一组上下文、视口、主题与等待条件截取，只差产品构建。历史提交只作
provenance 说明，不再作为复现 pin。

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `a8986d5e655649961e290e0fbe4beae8a82d4cf7`（origin/main，t5 改动前） | `a8986d5e655649961e290e0fbe4beae8a82d4cf7`（main 可达基线）+ [`after-product.patch`](./after-product.patch)（重建历史 `d7fc7268` 产品树） |
| 路由 | `#/games/zhen-sha?debug=1&ghost=not-a-ghost-code` | 同左 |
| 非法幽灵码 | `not-a-ghost-code`（base64url 可用但内容不是幽灵记录，路由判为 `malformed-code`） | 同左 |
| 期望可见结果 | 页面忽略 `?ghost=`，只显示镇煞对局，没有提示 | 对局上方显示独立、polite 的 `ghost-notice`：「幽灵链接不可用幽灵记录已损坏，本局未加载幽灵。」，对局照常打开 |
| 视口（DPR 1） | 1440×1000 与 320×640 | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN` | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium（镜像 digest `sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`） | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-1053-t5/capture.mjs` | 同左 |

`?debug=1` 把镇煞的帧循环固定住，所以两版画布内容一致、截图可复现；它同时证明
`?ghost=` 的解析不会影响 `?debug=` 接缝（采集脚本断言 `window.__playground`
的 `gameId` 仍是 `zhen-sha`）。Before 没有幽灵路由，页面既没有提示，也照常挂载。

## 截图

| 文件 | 版本 | 场景 | PNG 尺寸 | sha256 |
| --- | --- | --- | --- | --- |
| `before-invalid-ghost-1440x1000.png` | Before | 非法幽灵链接，无提示 | 1440×1000 | `c7c2b3ba75fa3e18e5b65fb51173959375008602cfa7ada425a8d7ef45c8e863` |
| `after-invalid-ghost-1440x1000.png` | After | 非法幽灵链接，显示原因提示 | 1440×1000 | `a14f174f1630d63a3f763e07b8ab68d34af8ec9afada0a7784ad8be66bee84df` |
| `before-invalid-ghost-320x640.png` | Before | 非法幽灵链接，无提示 | 320×640 | `5a6c5ffa9ddb1b5918630da23e41d00144fe67d349d05584a11cb1773c7399f2` |
| `after-invalid-ghost-320x640.png` | After | 非法幽灵链接，显示原因提示 | 320×640 | `0da05acfe97b96716ac5b004be6613a610bffcc1683d10b36c23113a02b982ce` |

同一固定容器内连续重拍两次，四张 PNG 的 sha256 完全一致（`?debug=1` 固定了帧循环）。

After 提示框几何（采集脚本断言它完整落在视口内）：

| 文件 | 视口 | `ghost-notice`（x, y, 宽×高） | 文本 |
| --- | --- | --- | --- |
| `after-invalid-ghost-1440x1000.png` | 1440×1000 | 24, 98.05, 1392×43.75 | 幽灵链接不可用幽灵记录已损坏，本局未加载幽灵。 |
| `after-invalid-ghost-320x640.png` | 320×640 | 12, 89, 296×69.5 | 同上 |

## Before（main `a8986d5e`，无提示）

![Before 非法幽灵链接 1440x1000](before-invalid-ghost-1440x1000.png)

![Before 非法幽灵链接 320x640](before-invalid-ghost-320x640.png)

## After（main 基线 `a8986d5e` + `after-product.patch`，显示原因提示）

![After 非法幽灵链接 1440x1000](after-invalid-ghost-1440x1000.png)

![After 非法幽灵链接 320x640](after-invalid-ghost-320x640.png)

## 采集断言

脚本对每张图检查：无 `pageerror`、单一个「镇煞 Zhen Sha」`h1`、`document.title`
为 `镇煞 · Playground Arcade`、`scrollY === 0`、无横向滚动、
`prefers-reduced-motion` 与深色主题生效、`?debug=1` 接缝仍为 `zhen-sha`、
PNG IHDR 尺寸等于视口。Before 断言 `ghost-notice` 数量为 0；After 断言数量为 1、
元素是 `P`、`role="status"`、文案逐字等于
「幽灵链接不可用幽灵记录已损坏，本局未加载幽灵。」、位于 `.game-mount` 之外，
且边界框完整落在视口内。四张 PNG 先写 `<name>.png.tmp`，全部断言通过后才一次
rename 为最终文件。

路由本身的逻辑由 `tests/unit/ghost-start.test.ts` 与 `src/app/app.test.ts` 的 jsdom
用例覆盖（三态、重复参数取首个、非 zhen-sha 路由、valid 进入 `start.ghost`、
invalid 显示提示且仍挂载、与 `?daily=` / `?challenge=` 同现、无 ghost 时无提示），
本目录只负责真实浏览器的视觉证据。

## 复现

```sh
mkdir -p .plan/plan-1053-t5-before .plan/plan-1053-t5-after
git archive a8986d5e655649961e290e0fbe4beae8a82d4cf7 \
  | tar -x -C .plan/plan-1053-t5-before
git archive a8986d5e655649961e290e0fbe4beae8a82d4cf7 \
  | tar -x -C .plan/plan-1053-t5-after
git apply --unidiff-zero --directory=.plan/plan-1053-t5-after \
  evidence/plan-1053-t5/after-product.patch
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1053-t5/capture.mjs
```

两棵固定树都从 `origin/main` 可达的 `a8986d5e` 展开；After 再应用仓库内补丁
`after-product.patch`（sha256 `a78008817cf14ae5cddb769c75348097dabec7c7fedb9c097d5ba32d4b0a5f7e`）
重建历史 `d7fc7268` 的同一产品树。采集脚本在构建前校验两棵树的摘要（Before
`1dc29025200546a1b402df939852f2c7ecb4737d4458185c3de5937322c0a809`，After
`c0eb021dc8bf8087fe621499796944ffeebb49b206081501da031ea72065d301`）与源码标记，
不再构建当前 checkout。脚本在容器内分别构建 Before 与 After 的 `dist/` 并托管两个
预览端口（After 4362 / Before 4363，均可用 `PREVIEW_PORT` 覆盖 After 端口）。它只接受
Chromium；WebKit 标志会被拒绝。
