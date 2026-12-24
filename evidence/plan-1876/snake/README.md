# 贪食蛇手柄连接提示 Before / After 证据（Issue #1876 / t1）

本目录是 Issue #1876 子任务 t1 的真实浏览器视觉证据：贪食蛇视图
`src/games/snake/snake-view.ts` 接入共享 `GameServices.gamepad` 后，连接标准手柄
时在现有提示 / 操作区出现唯一一处 `data-testid="gamepad-hint"`，文案来自
`gamepadHintFor('snake')`；Before 基线尚未订阅手柄，注入同一个标准手柄仍不出现
该元素。两棵产品树都由宿主 `git archive` 从 `origin/main` 可达基线固定取出（After
再应用仓库内补丁），在固定 Playwright 容器内各自执行真实 `vite build` +
`generate-pwa.mjs`，再由 `vite preview` 提供页面；
截图是真实生产构建，不是 mockup。

- **Before 基线**：`3d82e8f6f0cf3b87a7cc9902443e321a53b9b503`（`main`）。
  贪食蛇页面在 READY 状态，注入标准手柄（`navigator.getGamepads` 返回一个已连接
  standard 映射手柄）后没有 `gamepad-hint`，`.snake-hint` 仍只有原有 1 条。
- **After 变更**：`3d82e8f6f0cf3b87a7cc9902443e321a53b9b503`（`origin/main` 可达基线）
  加仓库内补丁 [`after-product.patch`](./after-product.patch)，重建历史 PR 分支产品提交
  `b980c13a3826e794bdb686bae399647a0f2c2ef2` 的同一产品树。同一场景出现
  唯一一处 `gamepad-hint`，文本为「方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始」，
  位于 `.snake-panel` 现有 `.snake-hint` 紧前方；断开手柄后提示移除，重新连接后
  再次出现。
- **不可变源码链接**：
  - Before [`src/games/snake/snake-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/3d82e8f6f0cf3b87a7cc9902443e321a53b9b503/src/games/snake/snake-view.ts)
  - After [`src/games/snake/snake-view.ts`](https://github.com/yeahdongcn-mk2/playground/blob/15546480dc67b4ac93cc57ed9211a50b7f0e6027/src/games/snake/snake-view.ts)
    （`origin/main` 上的 squash 合并提交，该文件内容与采样的 After 树逐字节相同）
  - 共享契约 [`src/share/gamepad-controls.ts`](https://github.com/yeahdongcn-mk2/playground/blob/15546480dc67b4ac93cc57ed9211a50b7f0e6027/src/share/gamepad-controls.ts)
    与运行时 [`src/core/gamepad.ts`](https://github.com/yeahdongcn-mk2/playground/blob/15546480dc67b4ac93cc57ed9211a50b7f0e6027/src/core/gamepad.ts)
    两棵树内容一致，未修改共享文件。

`origin/main` 上没有产品树与 `b980c13a` 完全相同的 squash 合并提交（`15546480` 还包含
期间其他游戏的手柄改动），因此按 #1908 约定，After 改为 main 可达基线 `3d82e8f6`
加仓库内可复现补丁 `after-product.patch`（sha256
`391663905f47b5720fc94ad1c4f13700ccf4234d31d3469aea6dfce576a1ea19`，包含
`src/games/snake/snake-view.ts` 与 `src/games/snake/snake-view.test.ts` 的零上下文
unified diff，应用时带 `--unidiff-zero`）；应用后产品树摘要为
`dfa0ade2365415d5695dfcde3a0171838427a1280a6bfa2acc168df06f67c4ec`（178 个产品文件），
与历史 `b980c13a` 的产品树逐字节一致。历史提交只保留为 provenance 说明，不再作为
复现 pin。已提交 PNG 的字节、尺寸与 sha256 未变。

## 固定产品树与 provenance

`capture.mjs` 在构建前按 `src/games/snake/snake-view.ts` 的 sha256 钉住两棵归档树，
同时校验 `src/share/gamepad-controls.ts` 与 `src/core/gamepad.ts` 的 sha256 未漂移；
漂移即拒绝采集：

| 阶段 | 产品 commit | `src/games/snake/snake-view.ts` sha256 | 归档根目录 |
| --- | --- | --- | --- |
| Before | `3d82e8f6f0cf3b87a7cc9902443e321a53b9b503` | `fcad483d28a3b394ac920651cc4a38085752d201a60663fe64bbc40059be9b8e` | `.plan/plan-1876-snake-before` |
| After | `3d82e8f6f0cf3b87a7cc9902443e321a53b9b503` + `after-product.patch` | `19e54112f985127a52b641792b36fe3e40da261fa09d85c553a1ff2f0fc14772` | `.plan/plan-1876-snake-after` |

共享文件在两棵树上保持一致：

- `src/share/gamepad-controls.ts`：`feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119`
- `src/core/gamepad.ts`：`30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c`

## 同一采集场景

- 页面：`#/games/snake?debug=1&food=11,10`（停在 READY 状态）
- 输入：在页面初始化前注入 `navigator.getGamepads`，返回一个 `mapping: 'standard'`、
  已连接、未按下任何按钮的 index 0 手柄；Before / After 使用同一注入
- 主题 / 动效 / 语言 / 时区：`colorScheme: dark`、`prefers-reduced-motion: reduce`、`locale: zh-CN`、`timezoneId: UTC`
- 视口：
  - 桌面 Chromium `1440×1000`（DPR 1，截取视口；截图前对现有 `.snake-hint` 调用 `scrollIntoView({ block: 'center' })`（受页面高度限制时停在最大滚动位置），使 After 的 `gamepad-hint`（紧邻其前）落入视口）
  - 手机 Chromium `320×640`（DPR 2、移动端 touch、整页截图，PNG 宽 640；Before 高 3728、After 高 3830）
- 引擎：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` 的 Chromium `156.0.8078.80`
- 断言：READY 状态与 `snake-game` 根节点存在；标准手柄已注入（`gamepads === 1`）；
  原有 `.snake-hint` 恰好 1 条且文案不变；无横向溢出（`scrollWidth <= clientWidth + 1`）；
  Before 的 `gamepad-hint` 数量为 0、After 为 1；After 的文案等于
  `gamepadHintFor('snake')`，位于 `.snake-panel` 现有 `.snake-hint` 紧前方且已渲染（桌面要求 `hintInViewport` 为真，即 boundingRect 与 1440×1000 视口相交；手机整页截图覆盖该元素）；
  断开手柄后两棵树提示数都为 0，重新连接后 Before 保持 0、After 恢复 1；
  0 个页面错误；每张 PNG 的实际尺寸、字节数、sha256 与页面探测状态都写入
  [`capture-report.json`](capture-report.json)

## 截图清单

| 文件 | 阶段 | 场景 / 视口 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| [`before-connected-desktop-1440x1000.png`](before-connected-desktop-1440x1000.png) | Before | 已连接手柄，桌面 | 1440×1000 | 324178 | `78598bd1a80ec6747da42e27ba040cadb0f2ad9999f3bb27e200c229988b1ba6` |
| [`before-connected-mobile-320x640.png`](before-connected-mobile-320x640.png) | Before | 已连接手柄，手机 | 640×3728 | 516548 | `c8a3dc5a27db07dba8c14ccd1b1368e8c74d845a5297715c7634caadc6946a4c` |
| [`after-connected-desktop-1440x1000.png`](after-connected-desktop-1440x1000.png) | After | 已连接手柄，桌面 | 1440×1000 | 305182 | `2cecdfd57483ae266ad9251abed173f94f1f5fc4aad624859c1038981049c630` |
| [`after-connected-mobile-320x640.png`](after-connected-mobile-320x640.png) | After | 已连接手柄，手机 | 640×3830 | 531834 | `8eb59cac6269e8359fbe8fb3261c83c5cd0efe1b4ebe5eda5624cb48f7276093` |

## 复采步骤

`.plan/` 是流程产物（已在 `.gitignore` 中），不入库；容器看不到 git 元数据，
所以先在宿主展开两棵固定树：

```bash
rm -rf .plan/plan-1876-snake-before .plan/plan-1876-snake-after
mkdir -p .plan/plan-1876-snake-before .plan/plan-1876-snake-after
git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1876-snake-before
git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1876-snake-after
git apply --unidiff-zero --directory=.plan/plan-1876-snake-after evidence/plan-1876/snake/after-product.patch
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1876/snake/capture.mjs
```

两棵归档树都由 `origin/main` 可达的 `3d82e8f6` 展开，仅含 `origin/main` 的干净克隆
即可复现；After 再应用仓库内补丁 `after-product.patch` 重建历史 `b980c13a` 的同一
产品树。历史提交只保留为 provenance 说明，不出现在复现命令中。

## 截图

Before（`3d82e8f6`，已连接标准手柄但没有 `gamepad-hint`）：

![Before snake connected gamepad 1440x1000](before-connected-desktop-1440x1000.png)

After（`3d82e8f6` + `after-product.patch`，现有提示区出现唯一 `gamepad-hint`）：

![After snake connected gamepad 1440x1000](after-connected-desktop-1440x1000.png)
