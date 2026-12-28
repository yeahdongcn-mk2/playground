# PR #2176 产品树 provenance 元数据同步 Before / After 非视觉证据（Issue #2178 t1）

本目录是 Issue #2178 子任务 t1 为 PR #2176 补充的 Before / After 证据说明。
PR #2176（#2172/t1，分支 `agent/plan-2172-t0`）只同步产品树 provenance 元数据：
在 `scripts/lib/product-tree-provenance.mjs` 的 `BUILD_SCRIPT_ROOTS` 中纳入
`scripts/generate-playbook.ts` 与 `scripts/playbook`，同步更新相关单测，并刷新
16 份 `evidence/**/capture-report.json` 的 `provenance.productTreeRoots`。
改动不触及 `src/`、样式、文案、路由或任何应用入口，应用界面没有可见变化。
因此本目录沿用 [`evidence/plan-1833/README.md`](../plan-1833/README.md) 与
[`evidence/plan-2117/README.md`](../plan-2117/README.md) 的非视觉记录方式：
只提供可核对的不可变 commit 源码 / 报告对比，如实说明应用界面没有可见变化，
**不伪造截图**；这里没有任何 PNG、`capture.mjs` 或 mockup。

- **Before 基线**：`95ba6f3bbe3c7b883230ad4c7af0a98cf413e97c`（`main`，PR #2176 的
  基线提交）。此时 provenance 根清单与历史截图报告还没有纳入 playbook 构建输入。
- **After 改动 revision**：`653f635086da074a4156e790dbd04cba79ea341e`（PR #2176
  引入 provenance 元数据同步的改动提交，即本证据入库前的 PR #2176 head）。新增
  playbook 构建根并同步相关单测与 16 份 capture-report 元数据，不改变渲染、布局、
  配色或文案。
- **证据提交 revision**：本目录与守卫单测随 PR #2176 的 head 分支
  `agent/plan-2172-t0` 入库；PR #2176 描述中的 Before / After 证据链接固定到完整
  commit SHA 或 `main`，不使用会被清理的分支链接。

## 为什么没有界面截图

PR #2176 只调整产品树 provenance 的构建根清单、对应单测与历史截图报告的元数据；
这些文件都不参与页面渲染，也不改变任何样式、组件或文案。运行应用看不到由它产生
的新界面。对它拍摄 Before / After 界面截图只会得到两张相同的应用界面，或者一张
与实现无关的 mockup；两者都不是真实证据。因此本目录以源码 / 报告 revision 对比
作为证据，并明确记录「非视觉元数据同步、应用界面没有可见变化」这一限制。

`evidence/**/capture-report.json` 在 `scripts/lib/pr-evidence-links.mjs` 中按
evidence 路径分类，即使只改元数据也会触发 Before / After 门禁。本次不修改分类
规则、不删除或关闭检查，而是补齐真实的 Before / After 分组与不可变链接。

## Before

基线 `95ba6f3bbe3c7b883230ad4c7af0a98cf413e97c` 的 provenance 构建根、单测期望与
历史 capture-report 尚未包含 `scripts/generate-playbook.ts` 与 `scripts/playbook`：

- [`scripts/lib/product-tree-provenance.mjs`](https://github.com/yeahdongcn-mk2/playground/blob/95ba6f3bbe3c7b883230ad4c7af0a98cf413e97c/scripts/lib/product-tree-provenance.mjs) — 产品树构建根清单尚未包含 playbook 生成器与内容目录。
- [`tests/unit/product-tree-provenance.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/95ba6f3bbe3c7b883230ad4c7af0a98cf413e97c/tests/unit/product-tree-provenance.test.ts) — 根清单与摘要 fixture 尚未覆盖 playbook 构建输入。
- [`evidence/plan-1102/capture-report.json`](https://github.com/yeahdongcn-mk2/playground/blob/95ba6f3bbe3c7b883230ad4c7af0a98cf413e97c/evidence/plan-1102/capture-report.json) — 历史报告的 `provenance.productTreeRoots` 缺少 playbook 根。
- [`evidence/plan-903/capture-report.json`](https://github.com/yeahdongcn-mk2/playground/blob/95ba6f3bbe3c7b883230ad4c7af0a98cf413e97c/evidence/plan-903/capture-report.json) — 历史报告的 `provenance.productTreeRoots` 缺少 playbook 根。
- [`evidence/plan-632-minesweeper/capture-report.json`](https://github.com/yeahdongcn-mk2/playground/blob/95ba6f3bbe3c7b883230ad4c7af0a98cf413e97c/evidence/plan-632-minesweeper/capture-report.json) — 历史报告的 `provenance.productTreeRoots` 缺少 playbook 根。
- [`evidence/plan-1446-t1/capture-report.json`](https://github.com/yeahdongcn-mk2/playground/blob/95ba6f3bbe3c7b883230ad4c7af0a98cf413e97c/evidence/plan-1446-t1/capture-report.json) — 历史报告的 `provenance.productTreeRoots` 缺少 playbook 根。
- [`tests/unit/evidence-plan-1102.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/95ba6f3bbe3c7b883230ad4c7af0a98cf413e97c/tests/unit/evidence-plan-1102.test.ts) — 报告根清单守卫尚未按新的可选根规则放行历史归档。
- [`tests/unit/evidence-plan-903.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/95ba6f3bbe3c7b883230ad4c7af0a98cf413e97c/tests/unit/evidence-plan-903.test.ts) — 报告根清单与缺失根集合尚未覆盖 playbook 根。

## After

改动 revision `653f635086da074a4156e790dbd04cba79ea341e` 将 playbook 构建根纳入
provenance 并同步单测与报告元数据（应用界面仍无可见变化）：

- [`scripts/lib/product-tree-provenance.mjs`](https://github.com/yeahdongcn-mk2/playground/blob/653f635086da074a4156e790dbd04cba79ea341e/scripts/lib/product-tree-provenance.mjs) — 在 `BUILD_SCRIPT_ROOTS` 中纳入 `scripts/generate-playbook.ts` 与 `scripts/playbook`，并更新模块注释。
- [`tests/unit/product-tree-provenance.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/653f635086da074a4156e790dbd04cba79ea341e/tests/unit/product-tree-provenance.test.ts) — 补充 fixture、roots 期望与可选根跳过用例。
- [`evidence/plan-1102/capture-report.json`](https://github.com/yeahdongcn-mk2/playground/blob/653f635086da074a4156e790dbd04cba79ea341e/evidence/plan-1102/capture-report.json) — `provenance.productTreeRoots` 加入 playbook 根，历史产品树 digest 不变。
- [`evidence/plan-903/capture-report.json`](https://github.com/yeahdongcn-mk2/playground/blob/653f635086da074a4156e790dbd04cba79ea341e/evidence/plan-903/capture-report.json) — `provenance.productTreeRoots` 加入 playbook 根，历史产品树 digest 不变。
- [`evidence/plan-632-minesweeper/capture-report.json`](https://github.com/yeahdongcn-mk2/playground/blob/653f635086da074a4156e790dbd04cba79ea341e/evidence/plan-632-minesweeper/capture-report.json) — `provenance.productTreeRoots` 加入 playbook 根，历史产品树 digest 不变。
- [`evidence/plan-1446-t1/capture-report.json`](https://github.com/yeahdongcn-mk2/playground/blob/653f635086da074a4156e790dbd04cba79ea341e/evidence/plan-1446-t1/capture-report.json) — `provenance.productTreeRoots` 加入 playbook 根，历史产品树 digest 不变。
- [`tests/unit/evidence-plan-1102.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/653f635086da074a4156e790dbd04cba79ea341e/tests/unit/evidence-plan-1102.test.ts) — 按新的可选根规则放行历史归档并覆盖报告根清单。
- [`tests/unit/evidence-plan-903.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/653f635086da074a4156e790dbd04cba79ea341e/tests/unit/evidence-plan-903.test.ts) — 更新缺失根集合与报告根清单断言。

其余受影响的 12 份 `evidence/**/capture-report.json` 与其余 10 份
`tests/unit/evidence-plan-*.test.ts` 同步更新同一根清单，未改变任何截图或产品树
digest；上表只列出代表性文件。

守卫单测：[`tests/unit/evidence-plan-2178.test.ts`](../../tests/unit/evidence-plan-2178.test.ts)。

## 验证

本目录只包含说明文本，没有视觉截图需要重采。守卫单测只读校验本目录的
Before / After 分组、不可变 commit 链接与路径，并复用 PR 证据门禁契约，不启动
浏览器或网络。按仓库规则，检查与完整门禁都通过固定容器入口执行：

```bash
npm run check:pr-evidence-links -- --body-file .plan/pr-body.md --changed-files .plan/pr-files.txt --check-urls
npm run ci:container -- --e2e
```
