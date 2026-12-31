# PR #2388 游戏动作模块统一复用 `requireDocument` Before / After 非视觉证据（Issue #2326 子任务 t1）

本目录是 Issue #2326 子任务 t1 为 PR #2388 补充的 Before / After 证据说明。
PR #2388（分支 `agent/plan-2326-t0`）把五个游戏动作 / 结算模块
`src/games/ghost-link-action.ts`、`src/games/challenge-settlement.ts`、
`src/games/report-link-action.ts`、`src/games/report-save-action.ts` 与
`src/games/achievement-settlement.ts` 本地重复的文档获取 / 校验包装统一改为
`src/core/dom` 导出的 `requireDocument(candidate, missingMessage)`，并同步扩展单测。
这是一次内部共享辅助收口：页面 DOM 结构、样式、文案、存储格式与用户可见行为
保持不变，应用界面没有可见变化。本目录沿用
[`evidence/plan-2211/README.md`](../plan-2211/README.md) 与
[`evidence/plan-2196/README.md`](../plan-2196/README.md) 的非视觉记录方式：只提供
可核对的不可变 commit 源码对比，如实说明应用界面没有可见变化，**不伪造截图**；
这里没有任何 PNG、`capture.mjs` 或 mockup。

- **Before 基线**：`7bde15271d3f497c6d28e1b6e9707bb5a180d819`（`main`，PR #2388 的
  merge-base 基线提交）。此时四个模块各自持有本地 `requireDocument` 包装，缺失文档
  时经由共享 `resolveDocument` 抛出现有 `Error` 文案；`achievement-settlement.ts`
  则自建本地文档探测并抛出相同语义的 `Error`。
- **After 改动 revision**：`4af4c70356125d28c0f4092013e6486898cefe6f`（统一复用
  `core/dom` 的 `requireDocument` 并按评审意见收紧错误类型断言后的提交）。五个模块
  直接调用共享 `requireDocument`，保留各自原有的缺失文档错误文案；注入非 Document
  候选时由共享 `isDocumentCandidate` 校验提前抛出 `TypeError('Expected a Document.')`，
  这是采用共享 helper 的预期行为收紧。界面仍无可见变化。
- **证据提交 revision**：本目录与守卫单测随 PR #2388 的 head 分支
  `agent/plan-2326-t0` 入库；PR #2388 描述中的 Before / After 证据链接固定到上述
  完整 commit SHA 或 `main`，不使用会被清理的分支链接。

## 为什么没有界面截图

PR #2388 改的是内部文档解析 helper 的复用与对应单测：五个模块创建的按钮、输入框、
状态区域、结算反馈 DOM 结构、CSS 类名、文案与交互行为均保持不变。用户看到并操作到
的应用界面在改动前后一致。对它拍摄 Before / After 界面截图只会得到两张相同的应用
界面，或者一张与实现无关的 mockup；两者都不是真实证据。因此本目录以源码 revision
对比作为证据，并明确记录「非视觉内部共享辅助收口、应用界面没有可见变化」这一限制。

这五个 `src/games/*.ts` 路径按 `scripts/lib/pr-evidence-links.mjs` 的分类规则仍被判为
`ui` 路径并触发 Before / After 证据门禁，且不在 `PURE_RULE_SRC_FILES` 或
`NON_VISUAL_SRC_TEST_PAIRS` 白名单内。本次不修改分类规则、不删除或关闭检查，而是补齐
真实的 Before / After 分组与不可变链接；把这类非视觉 DOM 动作 / 结算模块纳入豁免
清单已作为既有后续单 #2370 的新实例记录。

## Before

基线 `7bde15271d3f497c6d28e1b6e9707bb5a180d819` 的五个模块各自维护本地文档解析：

- [`src/games/ghost-link-action.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/ghost-link-action.ts) — 本地 `requireDocument` 包装 `resolveDocument`，缺失文档错误文案在模块内。
- [`src/games/challenge-settlement.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/challenge-settlement.ts) — 本地 `requireDocument` 包装 `resolveDocument`，两个解析点，缺失文档错误文案在模块内。
- [`src/games/report-link-action.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/report-link-action.ts) — 本地 `requireDocument` 包装 `resolveDocument`，两个解析点，缺失文档错误文案在模块内。
- [`src/games/report-save-action.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/report-save-action.ts) — 本地 `requireDocument` 包装 `resolveDocument`，缺失文档错误文案在模块内。
- [`src/games/achievement-settlement.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/achievement-settlement.ts) — 本地文档探测函数，缺失文档错误文案在模块内。
- [`tests/unit/shared-helper-reuse.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/tests/unit/shared-helper-reuse.test.ts) — 复用守卫仍断言导入 `resolveDocument`，未覆盖五个模块。

相关模块单测在基线 revision 的对应文件（改动 revision 中同步更新）：

- [`tests/unit/challenge-wiring.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/tests/unit/challenge-wiring.test.ts)
- [`tests/unit/ghost-link-action.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/tests/unit/ghost-link-action.test.ts)
- [`tests/unit/report-link-action.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/tests/unit/report-link-action.test.ts)
- [`tests/unit/report-save-action.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/tests/unit/report-save-action.test.ts)
- [`src/games/achievement-settlement.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/7bde15271d3f497c6d28e1b6e9707bb5a180d819/src/games/achievement-settlement.test.ts)

## After

改动 revision `4af4c70356125d28c0f4092013e6486898cefe6f` 统一复用共享
`requireDocument` 并同步单测（应用界面仍无可见变化）：

- [`src/games/ghost-link-action.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4af4c70356125d28c0f4092013e6486898cefe6f/src/games/ghost-link-action.ts) — 改为导入并调用共享 `requireDocument`，删除本地包装，保留错误文案「复制幽灵链接需要在浏览器文档中创建」。
- [`src/games/challenge-settlement.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4af4c70356125d28c0f4092013e6486898cefe6f/src/games/challenge-settlement.ts) — 两个解析点均改为共享 `requireDocument`，保留错误文案「发起挑战需要在浏览器文档中创建」。
- [`src/games/report-link-action.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4af4c70356125d28c0f4092013e6486898cefe6f/src/games/report-link-action.ts) — 两个解析点均改为共享 `requireDocument`，保留错误文案「复制战报链接需要在浏览器文档中创建」。
- [`src/games/report-save-action.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4af4c70356125d28c0f4092013e6486898cefe6f/src/games/report-save-action.ts) — 改为导入并调用共享 `requireDocument`，删除本地包装，保留错误文案「保存战报需要在浏览器文档中创建」。
- [`src/games/achievement-settlement.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4af4c70356125d28c0f4092013e6486898cefe6f/src/games/achievement-settlement.ts) — 删除本地文档探测，改为共享 `requireDocument`，保留错误文案「成就反馈需要在浏览器文档中创建」。
- [`tests/unit/shared-helper-reuse.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4af4c70356125d28c0f4092013e6486898cefe6f/tests/unit/shared-helper-reuse.test.ts) — 守卫改为断言导入 `requireDocument`、排除 `resolveDocument` 调用与本地声明；同步五个模块单测的错误构造器、原文案与非法注入候选断言。

相关模块单测（改动 revision，覆盖缺失文档 `Error` 构造器 / 原文案、合法注入文档与非法注入候选 `TypeError`）：

- [`tests/unit/challenge-wiring.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4af4c70356125d28c0f4092013e6486898cefe6f/tests/unit/challenge-wiring.test.ts)
- [`tests/unit/ghost-link-action.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4af4c70356125d28c0f4092013e6486898cefe6f/tests/unit/ghost-link-action.test.ts)
- [`tests/unit/report-link-action.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4af4c70356125d28c0f4092013e6486898cefe6f/tests/unit/report-link-action.test.ts)
- [`tests/unit/report-save-action.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4af4c70356125d28c0f4092013e6486898cefe6f/tests/unit/report-save-action.test.ts)
- [`src/games/achievement-settlement.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/4af4c70356125d28c0f4092013e6486898cefe6f/src/games/achievement-settlement.test.ts)

其余界面、样式、文案与对外接口在改动 revision 中保持原样，未改变渲染结果。

守卫单测：[`tests/unit/evidence-plan-2326.test.ts`](../../tests/unit/evidence-plan-2326.test.ts)。

## 验证

本目录只包含说明文本，没有视觉截图需要重采。守卫单测只读校验本目录的
Before / After 分组、不可变 commit 链接与路径，并复用 PR 证据门禁契约，不启动
浏览器或网络。按仓库规则，检查与完整门禁都通过固定容器入口执行：

```bash
npm run check:pr-evidence-links -- --body-file .plan/pr-body.md --changed-files .plan/pr-files.txt --check-urls
npm run ci:container -- --e2e
```
