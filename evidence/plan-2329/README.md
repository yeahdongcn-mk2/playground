# PR #2328 共享辅助收口 / 去重 Before / After 非视觉证据（Issue #2329）

本目录是 Issue #2329 为 PR #2328 补充的 Before / After 证据说明。
PR #2328（#2198/t1，分支 `agent/plan-2198-t0`）把页面层与共享层重复的辅助实现
收口到单一实现，属于内部共享辅助收口 / 去重的非视觉重构：页面 DOM、样式、文案、
存储格式与分享链接格式全部保持不变，应用界面没有可见变化。本目录沿用
[`evidence/plan-2211/README.md`](../plan-2211/README.md) 与
[`evidence/plan-2178/README.md`](../plan-2178/README.md) 的非视觉记录方式：只提供
可核对的不可变 commit 源码对比，如实说明应用界面没有可见变化，**不伪造截图**；
这里没有任何截图文件、`capture.mjs` 或 mockup。

- **Before 基线**：`ce8d16374d7886dbf3c1b86c83dc250b159a139f`（`main`，PR #2328 的
  merge-base 基线提交）。此时共享编解码、存储信封校验与排序去重、数字校验与
  页面中文标题表仍分散在页面与共享模块中。
- **After 改动 revision**：`ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b`（PR #2328
  收口共享辅助并去重页面层实现的提交，即追加本证据前的 PR #2328 head）。
- **证据提交 revision**：本目录与守卫单测追加在 PR #2328 的 head 分支
  `agent/plan-2198-t0` 上；PR #2328 描述中的 Before / After 证据链接固定到完整
  commit SHA 或 `main`，不使用会被清理的分支链接。

## 为什么没有界面截图

PR #2328 改的是内部实现：页面 DOM 结构、样式、文案、存储键与信封格式、挑战 /
幽灵 / 战报链接格式均保持不变，用户看到并操作到的应用界面在改动前后一致。
对它拍摄 Before / After 界面截图只会得到两张相同的应用界面，或者一张与实现无关
的 mockup；两者都不是真实证据。因此本目录以源码 revision 对比作为证据，并明确
记录「非视觉内部共享辅助收口 / 去重、应用界面没有可见变化」这一限制。

PR #2328 改动的 `src/` 非测试模块按 `scripts/lib/pr-evidence-links.mjs` 的分类规则
仍被判为 `ui` 路径并触发 Before / After 证据门禁。本次不修改分类规则、不删除或
关闭检查，而是补齐真实的 Before / After 分组与不可变链接。

## Before

基线 `ce8d16374d7886dbf3c1b86c83dc250b159a139f` 尚未抽取出新增共享模块，
重复实现仍分散在下列页面、共享模块与单测中：

### Before：页面与共享页面辅助

- [`src/app/achievements-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/app/achievements-page.ts) — 页面内重复的中文游戏标题表与数字校验。
- [`src/app/daily-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/app/daily-page.ts) — 页面内重复的中文游戏标题与格式化辅助。
- [`src/app/page-shared.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/app/page-shared.ts) — 页面层共享辅助仍保留与新共享层重复的校验和格式化实现。
- [`src/app/records-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/app/records-page.ts) — 页面内重复的中文游戏标题、存储条目渲染与数字格式化。
- [`src/app/report-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/app/report-page.ts) — 页面内重复的中文游戏标题与战报格式化辅助。

### Before：共享层与校验

- [`src/core/validation.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/core/validation.ts) — 尚缺共享的 `isNonNegativeFinite` / `isCount` / `hasDenseNumbers` 校验导出。
- [`src/share/achievements.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/achievements.ts) — 本地 `GAME_TITLES`、`isCount` 与 `isPlainObject`。
- [`src/share/base64url.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/base64url.ts) — 独立的 base64url / UTF-8 编解码实现。
- [`src/share/best-score-lock.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/best-score-lock.ts) — 与 `best-scores` 重复的档位 / 分数校验解析。
- [`src/share/best-scores.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/best-scores.ts) — 本地档位 / 分数校验与解析。
- [`src/share/challenge-link.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/challenge-link.ts) — 本地 base64url + UTF-8 + JSON 与战报卡字段校验。
- [`src/share/daily-record.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/daily-record.ts) — 本地存储信封解析、排序与去重。
- [`src/share/ghost-contract.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/ghost-contract.ts) — 本地 `isPlainObject` 与 `isCount`。
- [`src/share/ghost-ledger.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/ghost-ledger.ts) — 本地存储信封解析、排序与去重。
- [`src/share/ghost-link.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/ghost-link.ts) — 本地 base64url + UTF-8 + JSON 编解码。
- [`src/share/report-card.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/report-card.ts) — 本地战报卡字段校验与占位值。
- [`src/share/report-history.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/report-history.ts) — 本地存储信封解析、排序与去重。
- [`src/share/report-link.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/report-link.ts) — 本地 base64url + UTF-8 + JSON 与战报卡字段校验。
- [`src/share/report-summary.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/report-summary.ts) — 独立重复的默认战报摘要构造。
- [`src/share/run-save.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/run-save.ts) — 本地 `isPlainObject` / 计数校验与 UTF-8 字节长度计算。
- [`src/share/save-file.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/save-file.ts) — 本地对象校验与 UTF-8 字节长度计算。

### Before：单测

- [`src/app/page-shared.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/app/page-shared.test.ts)
- [`src/share/best-scores.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/best-scores.test.ts)
- [`src/share/run-save.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/src/share/run-save.test.ts)
- [`tests/unit/achievements.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/tests/unit/achievements.test.ts)
- [`tests/unit/base64url.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/tests/unit/base64url.test.ts)
- [`tests/unit/challenge-link.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/tests/unit/challenge-link.test.ts)
- [`tests/unit/daily-record.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/tests/unit/daily-record.test.ts)
- [`tests/unit/framework-records-best-docs.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/tests/unit/framework-records-best-docs.test.ts)
- [`tests/unit/ghost-ledger.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/tests/unit/ghost-ledger.test.ts)
- [`tests/unit/ghost-link.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/tests/unit/ghost-link.test.ts)
- [`tests/unit/report-history.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/tests/unit/report-history.test.ts)
- [`tests/unit/report-link.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/tests/unit/report-link.test.ts)
- [`tests/unit/report-summary-contract.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/tests/unit/report-summary-contract.test.ts)

### Before：构建配置

- [`vite.config.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ce8d16374d7886dbf3c1b86c83dc250b159a139f/vite.config.ts) — 尚无共享纯辅助 chunk 分组，共享校验与编解码会在多个懒加载 chunk 中重复。

## After

改动 revision `ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b` 新增共享模块、收口重复实现
并同步单测（应用界面仍无可见变化）：

### After：新增共享模块

- [`src/share/link-codec.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/link-codec.ts) — 挑战 / 幽灵 / 战报链接共用的 base64url + UTF-8 + JSON 编解码与战报卡传输字段校验单一实现。
- [`src/share/stored-entries.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/stored-entries.ts) — 每日一局 / 幽灵账本 / 战报历史共用的存储信封解析、排序与去重单一实现。
- [`src/share/utf8.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/utf8.ts) — 存储与存档契约复用的 UTF-8 编解码与字节长度入口。
- [`src/share/game-titles.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/game-titles.ts) — 页面与成就契约共用的六款游戏中文标题表。
- [`src/share/report-card-wire.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/report-card-wire.ts) — 战报卡传输字段校验的稳定导入入口。

### After：改动源码

- [`src/app/achievements-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/app/achievements-page.ts) — 改用共享 `GAME_TITLES` 与校验辅助，删除本地标题表与重复校验。
- [`src/app/daily-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/app/daily-page.ts) — 改用共享标题与格式化辅助。
- [`src/app/page-shared.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/app/page-shared.ts) — 精简重复校验与未使用分支，复用共享层。
- [`src/app/records-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/app/records-page.ts) — 改用共享标题、存储条目与数字格式化辅助。
- [`src/app/report-page.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/app/report-page.ts) — 改用共享标题与战报格式化辅助。
- [`src/core/validation.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/core/validation.ts) — 新增共享 `isNonNegativeFinite`、`isCount`、`hasDenseNumbers` 校验导出。
- [`src/share/achievements.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/achievements.ts) — 删除本地标题表与对象 / 计数校验，改用共享实现。
- [`src/share/base64url.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/base64url.ts) — 与共享编解码收口为单一实现。
- [`src/share/best-score-lock.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/best-score-lock.ts) — 复用 `best-scores` 的档位 / 分数校验解析。
- [`src/share/best-scores.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/best-scores.ts) — 统一档位 / 分数校验与解析实现。
- [`src/share/challenge-link.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/challenge-link.ts) — 改用共享 `link-codec` 与 `report-card-wire`，保留原有错误码、错误文案与链接格式。
- [`src/share/daily-record.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/daily-record.ts) — 改用共享 `stored-entries`，保留存储键与条目契约。
- [`src/share/ghost-contract.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/ghost-contract.ts) — 删除本地 `isPlainObject` / `isCount`，改用共享校验。
- [`src/share/ghost-ledger.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/ghost-ledger.ts) — 改用共享 `stored-entries`，保留存储键与条目契约。
- [`src/share/ghost-link.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/ghost-link.ts) — 改用共享 `link-codec`，保留原有错误码、错误文案与链接格式。
- [`src/share/report-card.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/report-card.ts) — 字段校验与占位值收口为共享实现。
- [`src/share/report-history.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/report-history.ts) — 改用共享 `stored-entries`，保留存储键与条目契约。
- [`src/share/report-link.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/report-link.ts) — 改用共享 `link-codec` 与 `report-card-wire`，保留原有错误码、错误文案与链接格式。
- [`src/share/report-summary.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/report-summary.ts) — 战报默认值收口到共享战报卡契约，保留原有汇总行为。
- [`src/share/run-save.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/run-save.ts) — 改用共享校验与 UTF-8 字节长度辅助，保留续玩信封格式。
- [`src/share/save-file.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/save-file.ts) — 改用共享对象校验与 UTF-8 字节长度辅助，保留存档格式。
- [`vite.config.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/vite.config.ts) — 增加共享纯辅助 chunk 分组，避免入口与懒加载 chunk 重复携带同一实现。

### After：单测

- [`src/app/page-shared.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/app/page-shared.test.ts) — 同步精简后的共享辅助契约断言。
- [`src/share/best-scores.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/best-scores.test.ts) — 同步校验解析收口语义。
- [`src/share/run-save.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/src/share/run-save.test.ts) — 同步共享校验与 UTF-8 辅助行为。
- [`tests/unit/achievements.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/tests/unit/achievements.test.ts) — 同步共享标题与校验接入。
- [`tests/unit/base64url.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/tests/unit/base64url.test.ts) — 同步共享 base64url / UTF-8 实现。
- [`tests/unit/challenge-link.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/tests/unit/challenge-link.test.ts) — 同步共享链接编解码接入。
- [`tests/unit/daily-record.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/tests/unit/daily-record.test.ts) — 同步共享存储信封解析、排序与去重。
- [`tests/unit/framework-records-best-docs.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/tests/unit/framework-records-best-docs.test.ts) — 同步模块纯度与文档断言。
- [`tests/unit/ghost-ledger.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/tests/unit/ghost-ledger.test.ts) — 同步共享存储信封解析、排序与去重。
- [`tests/unit/ghost-link.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/tests/unit/ghost-link.test.ts) — 同步共享链接编解码接入。
- [`tests/unit/report-history.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/tests/unit/report-history.test.ts) — 同步共享存储信封解析、排序与去重。
- [`tests/unit/report-link.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/tests/unit/report-link.test.ts) — 同步共享链接编解码接入。
- [`tests/unit/report-summary-contract.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/tests/unit/report-summary-contract.test.ts) — 同步战报摘要默认值契约。
- [`tests/unit/shared-layer-contracts.test.ts`](https://github.com/yeahdongcn-mk2/playground/blob/ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b/tests/unit/shared-layer-contracts.test.ts) — 新增共享层纯模块、接线与去重契约测试。

`README.md`、`docs/framework.md` 与 `docs/score-baseline.json` 同步了实测体积与基线数字，
不属于视觉证据；生成的单测计数由 CI 维护。

守卫单测：[`tests/unit/evidence-plan-2329.test.ts`](../../tests/unit/evidence-plan-2329.test.ts)。

## 验证

本目录只包含说明文本，没有视觉截图需要重采。守卫单测只读校验本目录的
Before / After 分组、不可变 commit 链接与路径存在性，并复用 PR 证据门禁契约，
不启动浏览器或网络。按仓库规则，检查与完整门禁都通过固定容器入口执行：

```bash
npm run check:pr-evidence-links -- --body-file .plan/pr-body.md --changed-files .plan/pr-files.txt --check-urls
npm run ci:container -- --e2e
```
