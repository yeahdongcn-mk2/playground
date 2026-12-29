# PR #2210 页面层共享辅助模块 Before / After 非视觉证据（Issue #2211 子任务 t0）

本目录是 Issue #2211 子任务 t0 为 PR #2210 补充的 Before / After 证据说明。
PR #2210（#2198/t1，分支 `agent/plan-2198-t0`）只新增内部共享辅助模块
`src/app/page-shared.ts` 及其契约测试 `src/app/page-shared.test.ts`：收拢页面与外壳层
重复的 Document 获取与校验、HTML 转义模板、按钮 / 卡片 / 列表 / 空状态 / 行骨架、
记录可渲染判断与排序包装、数字与战报结果文案格式化、canvas 文本替代、失败结果
构造以及 `role="status"` / `role="alert"` 播报辅助。该模块尚未接入任何页面或外壳，
现有页面文件一个都没有改动，因此不改变任何页面的 DOM、样式、文案或行为，应用界面
没有可见变化。本目录沿用 [`evidence/plan-2178/README.md`](../plan-2178/README.md)
与 [`evidence/plan-2117/README.md`](../plan-2117/README.md) 的非视觉记录方式：
只提供可核对的不可变 commit 源码对比，如实说明应用界面没有可见变化，
**不伪造截图**；这里没有任何 PNG、`capture.mjs` 或 mockup。

- **Before 基线**：`4d7cd84cbc6d80f1e189d6922aec7c2e83e1787d`（`main`，PR #2210 的
  merge-base 基线提交）。此时还没有 `src/app/page-shared.ts`，重复的页面级辅助
  仍分散在下列页面与存档模块中。
- **After 改动 revision**：`a800a05a335f3a97bad00b4e13f9a1b7c2d5852e`（PR #2210
  新增页面层共享辅助模块与契约测试的改动提交，即本证据入库前的 PR #2210 head）。
  `git diff --name-status` 只显示新增 `src/app/page-shared.ts` 与
  `src/app/page-shared.test.ts`，没有修改任何页面、样式、文案或应用入口。
- **证据提交 revision**：本目录与守卫单测随 PR #2210 的 head 分支
  `agent/plan-2198-t0` 入库；PR #2210 描述中的 Before / After 证据链接固定到完整
  commit SHA 或 `main`，不使用会被清理的分支链接。

## 为什么没有界面截图

PR #2210 只新增一个尚未被任何页面或外壳导入的内部共享辅助模块及其单测；这些
文件都不参与现有页面渲染，也不改变任何样式、组件、文案或用户可见行为。运行
应用看不到由它产生的新界面。对它拍摄 Before / After 界面截图只会得到两张相同的
应用界面，或者一张与实现无关的 mockup；两者都不是真实证据。因此本目录以源码
revision 对比作为证据，并明确记录「非视觉内部共享辅助、应用界面没有可见变化」
这一限制。

PR #2210 的 `src/app/page-shared.ts` 是非测试 `src/` 模块，按
`scripts/lib/pr-evidence-links.mjs` 的分类规则仍被判为 `ui` 路径并触发 Before /
After 证据门禁。本次不修改分类规则、不删除或关闭检查，而是补齐真实的 Before /
After 分组与不可变链接。

## Before

基线 `4d7cd84cbc6d80f1e189d6922aec7c2e83e1787d` 尚未抽取出共享辅助模块，页面与
存档层仍各自保留重复实现：

- [`src/app/hub.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4d7cd84cbc6d80f1e189d6922aec7c2e83e1787d/src/app/hub.ts) — 大厅卡片与空状态骨架、`formatCount` 等重复辅助。
- [`src/app/daily-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4d7cd84cbc6d80f1e189d6922aec7c2e83e1787d/src/app/daily-page.ts) — 页面内 `requireDocument`、`RESULT_LABELS` / `resultLabel`、`formatNumber`、`canvasTextAlternative`。
- [`src/app/records-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4d7cd84cbc6d80f1e189d6922aec7c2e83e1787d/src/app/records-page.ts) — 页面内 `requireDocument`、`isRenderableEntry` / `sortedEntries`、`formatNumber`、`resultLabel`、`entryMarkup` / `listMarkup` / `emptyMarkup` 与状态 / 警报播报。
- [`src/app/report-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4d7cd84cbc6d80f1e189d6922aec7c2e83e1787d/src/app/report-page.ts) — 页面内 `requireDocument`、`RESULT_LABELS`、`canvasTextAlternative`。
- [`src/app/ghosts-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4d7cd84cbc6d80f1e189d6922aec7c2e83e1787d/src/app/ghosts-page.ts) — 页面内 `requireDocument`、`isRenderableEntry` / `sortedEntries`、`formatDuration`、`entryMarkup` / `listMarkup` / `emptyMarkup` 与状态播报。
- [`src/app/achievements-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4d7cd84cbc6d80f1e189d6922aec7c2e83e1787d/src/app/achievements-page.ts) — 页面内 `requireDocument` 与重复的页面骨架。
- [`src/app/save-export.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4d7cd84cbc6d80f1e189d6922aec7c2e83e1787d/src/app/save-export.ts) — 本地 `failure` 失败结果构造。
- [`src/app/save-import.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4d7cd84cbc6d80f1e189d6922aec7c2e83e1787d/src/app/save-import.ts) — 本地 `failure` 失败结果构造。

## After

改动 revision `a800a05a335f3a97bad00b4e13f9a1b7c2d5852e` 新增共享辅助模块与契约测试
（应用界面仍无可见变化）：

- [`src/app/page-shared.ts`](https://github.com/yeahdongcn-mk2/playground/blob/a800a05a335f3a97bad00b4e13f9a1b7c2d5852e/src/app/page-shared.ts) — 新增内部共享辅助模块；只依赖 `../core/dom`，不导入任何页面、外壳或游戏模块，且尚未被任何页面或外壳接入。
- [`src/app/page-shared.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/a800a05a335f3a97bad00b4e13f9a1b7c2d5852e/src/app/page-shared.test.ts) — 为每个导出补充正常、边界与非法输入的契约单测。

其余页面与存档文件在改动 revision 中保持原样，未修改 DOM、样式、文案或行为。

守卫单测：[`tests/unit/evidence-plan-2211.test.ts`](../../tests/unit/evidence-plan-2211.test.ts)。

## 验证

本目录只包含说明文本，没有视觉截图需要重采。守卫单测只读校验本目录的
Before / After 分组、不可变 commit 链接与路径，并复用 PR 证据门禁契约，不启动
浏览器或网络。按仓库规则，检查与完整门禁都通过固定容器入口执行：

```bash
npm run check:pr-evidence-links -- --body-file .plan/pr-body.md --changed-files .plan/pr-files.txt --check-urls
npm run ci:container -- --e2e
```
