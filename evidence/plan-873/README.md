# #873 work2-t3：三浏览器 PWA 离线入口全量门禁与收口证据

本目录是 Issue #873 收口子任务的执行证据。本单只补齐 Issue 验收仍缺的
证据与文档计数：新增本 README 与 `tests/unit/evidence-plan-873.test.ts`
守卫，按既有流程同步计数文档。**无视觉改动，无 Before/After 截图**：
manifest、图标、service worker 与离线语义都不改变可见界面，因此这里不用
截图作为证据，也不新增或改动 `docs/screenshots/` 下的截图与清单。

- 执行日期：2026-12-09（Asia/Shanghai；对应 UTC 2026-12-08）
- 被测 commit：`3965ed4a621df2ee00aba3eef6d14fdca65a5332`（`origin/main`，
  PR #898 三套 PWA 离线入口与 PR #900 离线语义文档合入之后的最新提交）
- 执行分支：`agent/plan-873-t0`
- 产品代码：本单不改 `src/`、游戏规则、计分或存储形状；门禁跑在
  3965ed4a 的产品代码上，本单只在其上追加证据、守卫测试和计数文档。

## 全量门禁

在仓库根目录按 AGENTS.md 先复用共享依赖，再走容器入口执行全量门禁：

```sh
npm run deps:worktree
npm run ci:container -- --e2e
```

结果：退出码 0。容器按固定顺序执行 `install`（复用已有 `node_modules`，
未重新 `npm ci`）、`typecheck`、`lint`、`test:unit`、`build`、`check:pwa`、
`check:budget`、`check:budget-docs`、`check:score-baseline`，`--e2e` 再
追加 `test:e2e`。其中：

- `build`：通过，`tsc --noEmit && vite build && node scripts/generate-pwa.mjs`
  全部成功。
- `check:pwa`：通过，`dist/pwa-build.json` 的 precache 清单、`cacheName`、
  `fileCount` 与 `dist/sw.js` 一致，manifest 与三枚图标、apple touch icon /
  meta 都通过。
- `typecheck` / `lint` / `test:unit`：通过；Vitest 报告 `numTotalTests=4460`
  （既有 4454 + 本单新增的 6 个证据守卫用例，见下一节）。
- `check:budget` / `check:budget-docs` / `check:score-baseline`：通过。

### 三套 Playwright 项目

`npm run ci:container -- --e2e` 的 `test:e2e` 阶段覆盖 `playwright.config.ts`
的三个项目；三套 PWA 离线入口都只调用共享模块
`tests/e2e/pwa-offline-cases.ts`，各自 6 个用例，没有复制断言：

| Playwright 项目 | PWA 离线入口 | 用例数与结果 |
| --- | --- | --- |
| `chromium`（桌面 Chromium） | `tests/e2e/pwa-offline.spec.ts` | 6 passed |
| `mobile`（Pixel 7） | `tests/e2e/pwa-offline.mobile.spec.ts` | 6 passed |
| `mobile-webkit`（Linux 模拟 WebKit） | `tests/e2e/pwa-offline.mobile.webkit.spec.ts` | 6 passed |

Chromium 桌面与 Pixel 7 全部通过。WebKit 在固定 Playwright 容器内也全部通过，
没有 skip；这只能证明 Linux 上的模拟 WebKit，不等于真实 iOS 真机，真实 iOS
离线行为仍需人工验收。若后续 WebKit 需要显式 `test.skip`，本目录必须写明具体
原因，并明确 skip 不算通过，不能把它记成通过。

本次全量 e2e 共 304 passed、0 failed、0 skipped、0 flaky：`chromium` 157 passed、
`mobile` 74 passed、`mobile-webkit` 73 passed。三套 PWA 入口各 6 passed，合计
18 个 PWA 离线用例，全部出现在 Playwright JSON 报告
（`test-results/e2e-report.json`）中。

## 宿主侧检查

在宿主工作树（已 `npm run deps:worktree`）执行：

```sh
npm run score
npm run verify:screenshots:sha256
npm run verify:screenshots:doc-dims
npm run verify:screenshots:webkit
```

结果：四条命令退出码均为 0。

- `npm run score`：通过，与 `docs/score-baseline.json` 比较无回归。
- `npm run verify:screenshots:sha256`：通过，输出
  `16 screenshot sha256 entries verified across 3 manifests`。
- `npm run verify:screenshots:doc-dims`：通过，输出
  `30 个文件 / 30 行 README`，尺寸与 sha256 全部一致。
- `npm run verify:screenshots:webkit`：通过，输出
  `23 WebKit screenshot artifacts verified`。

本单不新增截图，也不改动 `docs/screenshots/` 下的图片和清单；以上三项只是
复核既有截图仍然自洽。

## 单测计数

新增 `tests/unit/evidence-plan-873.test.ts` 会改变单测计数，因此按既有流程
先写计数再复核：

```sh
npm run docs:counts:write
npm run verify:doc-counts
npm run check:budget-docs
```

结果：`docs:counts:write` 把实测 `numTotalTests=4460` 写入 `README.md`、
`docs/framework.md`、`docs/snake-design.md` 与 `docs/score-baseline.json`；
`verify:doc-counts` 输出「单测计数均为 4460，与 Vitest numTotalTests 一致」，
`check:budget-docs` 输出「预算数字与 dist 实测一致」，随后的 `npm run score`
也通过。`docs/score-baseline.json` 只由该既有流程更新，本单没有手改字节数值。

## 复核命令

```sh
npx vitest run tests/unit/evidence-plan-873.test.ts
npm run ci:container -- --e2e
npm run score
npm run verify:screenshots:sha256
npm run verify:screenshots:doc-dims
npm run verify:screenshots:webkit
```

## 已知限制

- 本单不提供 Before/After 截图，因为没有任何可见界面变化；用命令输出而不是
  截图作为离线闭环的证据。
- WebKit 的离线重载是在 Linux 容器里的 Playwright WebKit 上验证的，不覆盖
  真实 iOS Safari；真机验收留给后续节点。
- `npm run score` 与截图三项校验读取当前工作树；本单没有修改 `src/` 与
  `docs/screenshots/`，所以它们复核的是既有基线而不是本单引入的变化。
