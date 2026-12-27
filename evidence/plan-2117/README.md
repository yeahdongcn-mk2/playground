# PR #2115 外壳 PWA 更新控制器 Before / After 非视觉证据（Issue #2117 t1）

本目录是 Issue #2117 子任务 t1 为 PR #2115 补充的 Before / After 证据说明。
PR #2115（#2110/t1，分支 `agent/plan-2110-t0`）只新增了可注入测试的外壳 PWA
更新控制器 `src/app/pwa-update.ts`，并把它接入 `src/app/pwa.ts` 的 Service
Worker 注册流程，同时更新对应单测与预算文档数字。该改动不改变渲染、布局、
配色或文案，应用界面没有可见变化。因此本目录沿用
[`evidence/plan-1833/README.md`](../plan-1833/README.md) 对「无可见界面变化」
记录方式：只提供可核对的不可变源码对比，如实说明应用界面没有可见变化，
**不伪造截图**；这里没有任何 PNG、`capture.mjs` 或 mockup。

- **Before 基线**：`51be759804f0c47be668b45ed33c67174f18facd`（`main`，PR #2115 的
  基线提交）。此时只有外壳 Service Worker 注册逻辑 `src/app/pwa.ts` 与
  `tests/unit/pwa-entry.test.ts`，还没有可注入的更新控制器模块
  `src/app/pwa-update.ts`。
- **After 产品 revision**：`e6fca8167659339eca9059b31234e9cdf9636902`（PR #2115
  引入更新控制器并接入注册流程的功能提交，即证据入库前的产品 head）。新增
  `src/app/pwa-update.ts` 并接入 `src/app/pwa.ts`，同步更新注册与更新控制器
  单测；不改变渲染、布局、配色或文案。
- **证据提交 revision**：本目录与守卫单测随 PR #2115 的 head 分支
  `agent/plan-2110-t0` 入库；PR #2115 描述中的 Before / After 证据链接固定到
  完整 commit SHA 或 `main`，不使用会被清理的分支链接。

## 为什么没有界面截图

更新控制器只在已有注册结果上观察等待中的 Service Worker，并由外壳显式调用
`apply()` 后才向 worker 发送消息并在 `controllerchange` 后重载页面；注册流程
仍然不 await、不阻塞首屏。它不渲染任何 DOM、不引入样式或调色板、不改动文案，
运行应用看不到由它产生的新界面。对它拍摄 Before / After 界面截图只会得到两张
相同的应用界面，或者一张与实现无关的 mockup；两者都不是真实证据。因此本目录
以源码 revision 对比作为证据，并明确记录「应用界面没有可见变化」这一限制。

## Before

基线 `51be759804f0c47be668b45ed33c67174f18facd` 只有原有的非阻塞 Service
Worker 注册逻辑，没有更新控制器：

- [`src/app/pwa.ts`](https://github.com/yeahdongcn-mk2/playground/blob/51be759804f0c47be668b45ed33c67174f18facd/src/app/pwa.ts) — 原有 Service Worker 注册判断与注册入口。
- [`tests/unit/pwa-entry.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/51be759804f0c47be668b45ed33c67174f18facd/tests/unit/pwa-entry.test.ts) — 原有注册判断与接入单测。

## After

产品 revision `e6fca8167659339eca9059b31234e9cdf9636902` 新增可注入的更新控制器
并接入注册流程（应用界面仍无可见变化）：

- [`src/app/pwa.ts`](https://github.com/yeahdongcn-mk2/playground/blob/e6fca8167659339eca9059b31234e9cdf9636902/src/app/pwa.ts) — 在注册流程中创建更新控制器，保持非阻塞注册。
- [`src/app/pwa-update.ts`](https://github.com/yeahdongcn-mk2/playground/blob/e6fca8167659339eca9059b31234e9cdf9636902/src/app/pwa-update.ts) — 新增的 PWA 更新控制器，仅观察等待中的 worker 并按需发送换班消息。
- [`tests/unit/pwa-entry.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/e6fca8167659339eca9059b31234e9cdf9636902/tests/unit/pwa-entry.test.ts) — 更新接线后的注册流程断言。
- [`tests/unit/pwa-update.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/e6fca8167659339eca9059b31234e9cdf9636902/tests/unit/pwa-update.test.ts) — 新增的更新控制器行为单测。

守卫单测：[`tests/unit/evidence-plan-2117.test.ts`](../../tests/unit/evidence-plan-2117.test.ts)。

## 验证

本目录只包含说明文本，没有视觉截图需要重采。守卫单测只读校验上方文件与
PR 证据门禁，不启动浏览器；更新控制器与注册接线行为由对应单测覆盖。按仓库
规则，单测与完整门禁都通过固定容器入口执行：

```bash
npm run ci:container -- --steps test:unit
npm run ci:container -- --e2e
```

历史说明：PR #2115 提交时，PR 证据门禁确实把 `src/app/pwa.ts` 与
`src/app/pwa-update.ts` 判为需要 Before / After 证据的 UI 路径，因此本目录保留
Before / After 分组与不可变链接。`#2116` 之后，这两对 PWA 管道
（`src/app/pwa.ts` ↔ `tests/unit/pwa-entry.test.ts`、
`src/app/pwa-update.ts` ↔ `tests/unit/pwa-update.test.ts`）已在
`scripts/lib/pr-evidence-links.mjs` 的 `PLUMBING_SRC_TEST_PAIRS` 中登记为
配对豁免：源文件与配对单测同时改动时不再要求 Before / After 证据。本目录的
分组与不可变链接仅作为 PR #2115 的历史证据保留：

```bash
npm run check:pr-evidence-links -- --body-file .plan/pr-body.md --changed-files .plan/pr-files.txt --check-urls
```
