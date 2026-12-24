# PR #1098 Before / After 视觉证据

本目录保存 PR #1098 的两组真实应用证据：失败态按钮，以及长录制结算页的「复制幽灵链接」动作。两组都使用固定 Playwright 容器内的 Chromium headless、真实产品代码与真实页面，不是 mockup。

## 固定版本与产品树

| 车道 | 复采 commit | 产品树 sha256 | 文件数 |
| --- | --- | --- | --- |
| 结算级 Before | `44ea81c0f1f44f0050869fa7f5dcbee9ceb92ba4` | `cecdbdcc29ca3ddae81a0215fc4628454223475554c846087782bee59464dcc4` | 146 |
| 失败态 Before | `44ea81c0f1f44f0050869fa7f5dcbee9ceb92ba4` + [`before-failure-product.patch`](./before-failure-product.patch) | `c7d5628910a0655d381337981d5f583777b21add66e90c4a35e83bd45a98dfe4` | 146 |
| After | `741ff8093a240144ced5109632bc9dcf5fc8088b` | `3707f878a5bce53ec1cc1391743825ca43e8b8088018a047b21127560a0700e9` | 146 |

All reproduction pins are reachable from `origin/main`. Historical PR branch commits
`e0c36883ff0544fda0d8f7e9473effa7aef8accd`（`e0c36883`，失败态 Before）与
`45d59aa89026830334efc3a54959e78dc141197d`（`45d59aa8`，After）只作为历史产品说明：
`e0c36883` 由 `44ea81c0` 加 `before-failure-product.patch`（sha256
`d63bff33aba9474876e22e172120b41d01a4963bd209144e08ac832e4ded8a1b`）重建，
`45d59aa8` 与 `origin/main` 上 squash 合并的 `741ff809` 产品树逐字节相同。两者都不再作为
`git archive` 或 `--after-commit` 复采 pin。

## 对照口径

### 结算级：长录制结算的复制动作

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `44ea81c0`（`origin/main` 基线，`GHOST_LINK_MAX_CODE_LENGTH = 8192`） | `741ff809`（`origin/main` 上 PR #1098 的 squash 合并提交） |
| 场景 | 真实应用 `#/games/zhen-sha?debug=1&seed=7`，教程标记为已完成（180 tick 标准开局），通过生产 debug seam 排入 1500 条 `block@180`，走完一局到失败结算 | 同一场景 |
| 断言 | 结算页出现、`ghost-action` 数量为 0、保存战绩符可用 | `ghost-action` 数量为 1、按钮可见（314×44，位于视口内）、链接可由页面自己的生产 `decodeGhostLink` 解回 1500 条输入与相同结算结果、点击后播报复制/回退成功、保存战绩符仍可用 |
| 视口 / 主题 / 语言 | 1280×800，DPR 1，深色，`reducedMotion: reduce`，`zh-CN` | 同左、同滚动位置（两版都把 `.zhen-sha-overlay-actions` 滚到视口中央） |

1500 条输入在 `GHOST_MAX_INPUTS`（2048）以内，但编码后超过旧的 8192 上限：Before 的产品树在视图层 catch `TypeError` 后不追加复制动作；After 的上限覆盖契约内所有合法录制，视图直接 append 返回的动作。

### 失败态：按钮真正隐藏与文案按 code 区分

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `44ea81c0` + `before-failure-product.patch`（重建历史提交 `e0c36883` 的失败态树） | `741ff809`（`origin/main` 上 PR #1098 的 squash 合并提交） |
| 场景 | 生产 `createGhostLinkAction` 收到非法 run（`seed: 1.5`），挂进真实 `.zhen-sha-overlay-actions` 结算动作组 | 同一场景 |
| 断言 | 按钮 `display:flex`、98×61、可聚焦；状态文案「本局录制过长，无法生成链接」 | 按钮 `display:none`、0×0、不可聚焦；状态文案「本局录制无效，无法生成链接」 |

Before 的失败态只设 `button.hidden`，但按钮带着 `.button { display: inline-flex }`，作者样式压过浏览器 UA 的 `[hidden] { display: none }`；After 在 `src/games/ghost-link-action.css` 增加 `.ghost-link-action__button[hidden] { display: none; }` 后才真正退出布局、tab 顺序与命中测试。同一张 After 图也覆盖文案修复：非法 run 不再误报“录制过长”。

## 证据如何产生

结算级 Before / After 直接加载两棵树各自的应用入口与路由，不额外提供页面外壳。失败态无法从合法录制触发（32768 上限覆盖契约内所有合法 run），所以 `harness.html` 只补真实的 `.zhen-sha-overlay-actions` 外壳，再由生产 action 按它文档约定的方式 append 自己；页面、样式、action 模块都来自对应提交，Before / After 使用同一份 harness（复现命令会把当前 harness 覆盖进 Before 树），仅产品代码不同。

## 浏览器实测

### 结算级（`capture-settlement.mjs`）

| 版本 | 结算页 | `ghost-action` | 按钮 | 链接 | 复制路径 | 保存战绩符 |
| --- | --- | --- | --- | --- | --- | --- |
| Before（`44ea81c0`） | 出现，动作组 4 项 | 0 | 不存在 | 无 | 无 | 可用 |
| After（`741ff809`） | 出现，动作组 5 项 | 1 | `display:flex`，314×44，视口内 `(324,430)` | 16,217 字符；code 16,172 字符，解回 1500 条 `block@180` 与 `lost / 6458.333… / 1` | 播报「剪贴板不可用，已为你选中幽灵链接，请手动复制」（headless 无剪贴板权限，走回退路径） | 可用 |

### 失败态（`capture-failure.mjs`）

| 版本 | 按钮 `display` | 按钮盒子 | 按钮可聚焦 | 状态文案 |
| --- | --- | --- | --- | --- |
| Before（`e0c36883`，由 `44ea81c0` + 补丁重建） | `flex` | 98×61 | 是 | 本局录制过长，无法生成链接 |
| After（`741ff809`） | `none` | 0×0 | 否 | 本局录制无效，无法生成链接 |

两版的失败状态段落都保持可见（`display: block`，208×26）。

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | sha256 |
| --- | --- | --- | --- |
| `before-settlement-1280x800.png` | 结算级 Before（`44ea81c0`） | 1280×800 / 1280×800 | `14ac3566d7ecc90d4a41c2b27b4680e2e949211affc440aec3daae1b1d3d409b` |
| `after-settlement-1280x800.png` | 结算级 After（`741ff809`） | 1280×800 / 1280×800 | `d93c25e815afca8b88f4d5c5d56a3ab97210a1681c9402842918b09328dce0c2` |
| `before-1280x800.png` | 失败态 Before（`e0c36883`，由 `44ea81c0` + 补丁重建） | 1280×800 / 1280×800 | `a050ec5251a5d16bf5a1bcff4e54236f9d732744147bf5ea8059fe40073f1e29` |
| `after-1280x800.png` | 失败态 After（`741ff809`） | 1280×800 / 1280×800 | `484cc6fa5c3921261640472223727dce9eee8d1c71b84eb27bf178283f780edd` |

结算级：

![Before：长录制结算没有复制幽灵链接动作](before-settlement-1280x800.png)

![After：长录制结算出现复制幽灵链接动作，链接可解回本局](after-settlement-1280x800.png)

失败态：

![Before：失败按钮仍可见（display:flex，98×61）且可聚焦](before-1280x800.png)

![After：失败按钮已隐藏（display:none，0×0），文案改为“本局录制无效”](after-1280x800.png)

## 复现

三个固定产品树都从 `origin/main` 可达提交用 `git archive` 取出并加补丁，`.plan/` 已在 `.gitignore` 中，不提交：

```sh
mkdir -p .plan/plan-1093-before .plan/plan-1093-main-before .plan/plan-1093-after
git archive 44ea81c0f1f44f0050869fa7f5dcbee9ceb92ba4 | tar -x -C .plan/plan-1093-before
git apply --directory=.plan/plan-1093-before evidence/plan-1093-fix-0/before-failure-product.patch
git archive 44ea81c0f1f44f0050869fa7f5dcbee9ceb92ba4 | tar -x -C .plan/plan-1093-main-before
git archive 741ff8093a240144ced5109632bc9dcf5fc8088b | tar -x -C .plan/plan-1093-after
ln -s ../../node_modules .plan/plan-1093-before/node_modules
ln -s ../../node_modules .plan/plan-1093-main-before/node_modules
ln -s ../../node_modules .plan/plan-1093-after/node_modules
mkdir -p .plan/plan-1093-before/evidence/plan-1093-fix-0
cp evidence/plan-1093-fix-0/harness.html evidence/plan-1093-fix-0/harness.ts \
  .plan/plan-1093-before/evidence/plan-1093-fix-0/
```

`741ff809` 的归档已自带同一份 `harness.html` / `harness.ts`。两组图分别通过固定容器入口一次采集，脚本会先校验 Before / After 产品树摘要和源码标记，默认只构建上述固定树，不再把当前工作树当作 After：

```sh
npm run screenshots:container -- evidence/plan-1093-fix-0/capture-settlement.mjs
npm run screenshots:container -- evidence/plan-1093-fix-0/capture-failure.mjs
```

两个脚本都只在同一轮的 Before / After 采集与断言全部通过后才替换已提交的 PNG，所以任一阶段的采集或断言失败都不会改动现有证据。替换本身是两个文件连续的 `renameSync`，中途 I/O 失败会直接报错，不会把失败当成成功。把结算脚本的 1500 条输入降回旧上限以内、把 `GHOST_LINK_MAX_CODE_LENGTH` 降回 8192、或移除视图的 action append，都会让结算级 After 阶段失败；删除 `[hidden]` 的 CSS 规则会让失败态 After 断言失败。真实浏览器证据因此与单测互补，而不是重复单测。
