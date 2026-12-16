# #1102 `#/ghosts` 幽灵墙 Before / After 证据

本目录是 Issue #1102（`#/ghosts` 本机幽灵墙）的 Before / After 视觉证据。8 张 PNG
全部来自固定 Playwright 容器内真实 Chromium headless 的应用捕获，**不是 mockup**，
没有裁切、拼接或手绘；Before 与 After 使用同一组上下文参数（深色、`reducedMotion:
reduce`、`zh-CN`、UTC、固定时钟）与相同等待条件，唯一差别是产品构建。

## 两个固定提交

| 车道 | 产品提交 | 说明 |
| --- | --- | --- |
| Before | `55ade0831744afcdbf97c94ab7ff87fb48eca8e9`（`55ade083`） | #1112 合入前的 main。没有 `src/app/ghosts-page.ts`，路由也不认识 `#/ghosts`，同一 URL 落入通用「没有找到这个页面 / 路由 #ghosts 不存在」路由错误页。 |
| After | `c6d7f7b866e21728b248e671409e81269d4b9079`（`c6d7f7b8`） | 当前 main。含页面模块（#1112）、外壳路由与懒加载（#1115）以及 e2e（#1117）。 |

两棵树都由 `git archive` 展开成固定产品树后独立构建；采集脚本**不构建当前
checkout 作为 After**，也不读取 `git rev-parse HEAD` 冒充 After 标签。`--after-commit`
是必填参数，且必须等于固定的 After 提交。

## 场景与 fixture

两个场景在 Before / After 各采一次：

- `list`：在同一个确定性 fixture 下打开 `#/ghosts`。`localStorage` 的
  `playground:v1:ghost.history` 预置为 `{ version: 1, entries }`，含 3 条真实、可编码
  的幽灵记录（胜利 / 失败 / 胜利，用时 4.76 秒 / 12.5 秒 / 9 秒），存储顺序刻意按
  `at` 乱序（`2026-12-11`、`2026-12-10`、`2026-12-12`）。After 页面必须按时间倒序
  渲染为 `2026-12-12`、`2026-12-11`、`2026-12-10`，每条带日期、结果、用时和
  `#/games/zhen-sha?ghost=<code>` 回放入口；Before 没有页面，显示路由错误页。
- `empty`：清空账本（`playground:v1:ghost.history` 不存在）。After 页面渲染空态，
  含「还没有幽灵」标题与「在镇煞里打完一局，结算时会把这一局冻结成本机幽灵；之后
  回到这里，就能再打一局。」的「怎么留下第一道影子」说明，以及「去镇煞打一局」
  链接；Before 同样显示路由错误页。

fixture 的原始 run 与 `tests/e2e/ghosts-cases.ts` / `tests/unit/ghosts-page.test.ts`
共用同一套固定 tick 计划，因此页面能把每条记录编码成既有回放路由，不需要现场打一局。

## 采集上下文

| 项目 | Before | After |
| --- | --- | --- |
| 引擎 | Chromium `156.0.8078.80`（固定 Playwright 容器） | 同左 |
| 颜色主题 | `colorScheme: 'dark'` | 同左 |
| 动效 | `reducedMotion: 'reduce'` | 同左 |
| 语言 / 时区 | `locale: 'zh-CN'`、`timezoneId: 'UTC'` | 同左 |
| 时钟 | `clock.setFixedTime('2026-12-12T12:00:00Z')` | 同左 |
| 桌面视口 | 1440×1000，DPR 1（PNG 1440×1000） | 同左 |
| 手机视口 | 320×640，DPR 2（PNG 640×1280，触控 / mobile 上下文） | 同左 |
| 等待条件 | `networkidle` → `document.fonts.ready` → 首个 `h1` 可见 → 300ms 落定 | 同左 |

固定容器镜像：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`。
采集端口：After `4212`、Before `4213`。

## 产品树 provenance

`provenance.mjs` 固定两个产品提交与两棵产品树的确定性 sha256，并在任何 `vite build`
之前用 `assertProductTrees` 校验 `before-product-tree.json` / `after-product-tree.json`；
`--after-commit` 与固定 After 提交不符、或任一归档树漂移（added / removed /
modified）时，脚本非 0 退出并列出差异文件，**不会构建、不会写出或覆盖已提交证据**。

- Before 产品树：`be80b24c866ead5d654e076f7a651670f096c16db83570a8b3eb50755b931e44`（147 个文件），清单 [before-product-tree.json](before-product-tree.json)
- After 产品树：`4575a95297cf19321b12cc297db5313efef56b245ebe3eafe4da0c2b16e2d1d1`（149 个文件），清单 [after-product-tree.json](after-product-tree.json)
- `capture-report.json` 的 `provenance` 记录证据对应的两个产品提交，`afterBuildTree`
  单独记录实际构建并校验过的 After 归档树；二者不能互相冒充。

产品树只覆盖 Vite 构建输入（`index.html`、`package.json`、`package-lock.json`、
`tsconfig.json`、`vite.config.ts`、`public/`、`src/`、受控的 `scripts/` 构建输入
`scripts/lib/pages-deploy.mjs` / `scripts/generate-pwa.mjs` /
`scripts/lib/pwa-build.mjs` / `scripts/pwa/` 以及根目录 `.env*`），测试源码与
其它截图 / CI / 工具脚本不计入。该 lane **可从两棵固定归档重采，不是冻结**。

## 复采命令

```sh
mkdir -p .plan/plan-1102-before .plan/plan-1102-after
git archive 55ade083 | tar -x -C .plan/plan-1102-before
git archive c6d7f7b8 | tar -x -C .plan/plan-1102-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1102/capture.mjs --after-commit c6d7f7b866e21728b248e671409e81269d4b9079
```

脚本对缺失的本地归档会在宿主机尝试 `git archive` 展开；容器内 `.git` 不在挂载范围内，
所以归档必须在宿主先展开。

## 漂移复核

只读复核两棵已展开的产品树（不会写 PNG、不会覆盖已提交证据）：

```sh
node evidence/plan-1102/provenance.mjs .plan/plan-1102-before --lane before
node evidence/plan-1102/provenance.mjs .plan/plan-1102-after --lane after
```

输出 `{ root, commit, productTreeSha256, fileCount, files }`，退出码 0 表示与提交的
清单逐文件一致；漂移时以非 0 退出并列出 `added` / `removed` / `modified`。

## 文件与 sha256

| 文件 | 版本 | 场景 | CSS 视口 / PNG 尺寸 | DPR | 幽灵条数 | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| `before-ghosts-list-1440x1000.png` | Before | list | 1440×1000 / 1440×1000 | 1 | 0 | `8a0c71e3e97671cb703d4d2ad3c2a144ef37a23870069096f5c6a00b43e9cdc8` |
| `after-ghosts-list-1440x1000.png` | After | list | 1440×1000 / 1440×1000 | 1 | 3 | `7595e6d4400da80e465c7b7a07147df215c92e1c37ffd55a8fdba5808a92beb6` |
| `before-ghosts-empty-1440x1000.png` | Before | empty | 1440×1000 / 1440×1000 | 1 | 0 | `8a0c71e3e97671cb703d4d2ad3c2a144ef37a23870069096f5c6a00b43e9cdc8` |
| `after-ghosts-empty-1440x1000.png` | After | empty | 1440×1000 / 1440×1000 | 1 | 0 | `30c83b187faf5c8ac0c9480baadfff2097f08e46e3a52e0d3f4510b5b43224f9` |
| `before-ghosts-list-320x640.png` | Before | list | 320×640 / 640×1280 | 2 | 0 | `d5bc21ec9ea37adff9c0aac6f2c6b4ad6b6dbf0ce019fe65fcbbf1f11adf9dcd` |
| `after-ghosts-list-320x640.png` | After | list | 320×640 / 640×1280 | 2 | 3 | `48df2d2dde0490e1498b34dfa1c6c10fd561b5cac3aab635157390c0be8ac173` |
| `before-ghosts-empty-320x640.png` | Before | empty | 320×640 / 640×1280 | 2 | 0 | `d5bc21ec9ea37adff9c0aac6f2c6b4ad6b6dbf0ce019fe65fcbbf1f11adf9dcd` |
| `after-ghosts-empty-320x640.png` | After | empty | 320×640 / 640×1280 | 2 | 0 | `7099870affdbeff957e9dc04aa2faff384ffaab1f0b83666d2dc18dc37f7f6ab` |

Before 的 list 与 empty 两张 PNG 逐字节相同是预期结果：Before 路由不识别
`#/ghosts`，两种账本状态都落到同一个未知路由页，说明 Before 确实没有幽灵墙。

![Before（55ade083）：#/ghosts 未知路由页，1440×1000](before-ghosts-list-1440x1000.png)

![After（c6d7f7b8）：幽灵墙列表，1440×1000](after-ghosts-list-1440x1000.png)

![Before（55ade083）：#/ghosts 未知路由页，1440×1000 DPR 1](before-ghosts-empty-1440x1000.png)

![Before（55ade083）：#/ghosts 未知路由页，320×640 DPR 2](before-ghosts-list-320x640.png)

![After（c6d7f7b8）：幽灵墙列表，320×640 DPR 2](after-ghosts-list-320x640.png)

![Before（55ade083）：#/ghosts 未知路由页，320×640 DPR 2](before-ghosts-empty-320x640.png)

![After（c6d7f7b8）：空账本空态，1440×1000](after-ghosts-empty-1440x1000.png)

![After（c6d7f7b8）：空账本空态，320×640 DPR 2](after-ghosts-empty-320x640.png)

## 结构守卫

`tests/unit/evidence-plan-1102.test.ts` 校验本目录的文件集合、每张 PNG 的实际 IHDR
尺寸与 sha256、证据 README 的相对链接、两份产品树清单与 digest、`capture-report.json`
的 provenance / `afterBuildTree` 字段，并断言 `docs/screenshots/` 没有新增本 lane 的
PNG、`capture-sha256-manifest*.json` 未登记这些文件。`tests/unit/evidence-provenance-docs.test.ts`
同时把 `docs/screenshots/README.md` 的 #1102 索引章节纳入共享契约。
