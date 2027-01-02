# AGENTS.md

本文件面向在**生成工作树**（`~/dsh-3090/work/<节点目录>/`，目录名形如 `plan-<issue>-<阶段>-<序号>-<12 位 hex>`）里干活的 agent。生成工作树是流水线自动创建的临时 checkout，不是主仓库；下面五条是**强制规则**，不是建议。

## 1. 构建、测试与截图必须走容器入口（强制）

- 构建、类型检查、lint、单测、e2e：用 `npm run ci:container`。需要 e2e 时用 `npm run ci:container -- --e2e`，只跑部分步骤用 `npm run ci:container -- --steps build,lint`，只想看 argv 用 `npm run ci:container -- --dry-run`。
- 截图：用 `npm run screenshots:container -- <target>`。`<target>` 与宿主截图脚本同名，例如 `npm run screenshots:container -- screenshots`、`npm run screenshots:container -- screenshots:webkit`。
- 禁止裸 `docker run -v`：不要自己拼 `docker run ... -v "$PWD":/work ...` 绕过入口。镜像、平台、挂载点与工作目录由 `scripts/lib/container-run.mjs` 统一决定。
- 容器必须以调用者身份运行：`--user "$(id -u):$(id -g)"`。上面两个入口已经内置；直接调用 `buildContainerArgs` 时也必须传宿主 uid / gid。绝不能用 root 跑构建、测试或截图，否则产物归 root，宿主清理不掉。

## 2. 依赖复用共享缓存（强制）

- 在生成工作树里先跑 `npm run deps:worktree`。它把本树的 `node_modules` 硬链接到 `<workRoot>/.node_modules-cache/<package-lock 的 sha256>/node_modules`；同一 lockfile 的后续工作树只做链接。
- 不得每棵树重复 `npm ci`。只有 `deps:worktree` 发现缓存缺失时才会安装一次；不要自己再跑 `npm ci`，也不要把 `node_modules` 复制进工作树。
- `npm run deps:worktree -- --status` 只报告计划、不改文件；`npm run deps:worktree -- --prune` 清理没有工作树引用的缓存。

## 3. root-owned 产物用脚本回收（强制）

- 看到 `dist/`、`test-results/`、`node_modules/.vite/` 归 root（uid 0）、宿主删不掉时，跑 `npm run reclaim:root-owned`。默认根是 `~/dsh-3090/work`，可用 `npm run reclaim:root-owned -- --root <绝对路径>`；先看数量可加 `--dry-run`。
- 禁止 `sudo` 手删：不要 `sudo rm -rf` 这些目录。回收脚本只把 root-owned 路径 chown 回调用者，不删除、不改写文件；sudo 手删既危险，也会掩盖容器为什么还在以 root 写产物。

## 4. 生成产物与拆解范围（强制）

- 生成产物清单以 `scripts/lib/generated-artifacts.mjs` 为唯一来源：哪些文件是生成产物、哪类改动会波及它、用哪条命令同步与校验，都只查这个模块，不要在文档或脚本里另抄一份清单。
- 拆解与开工前运行 `npm run plan:check-scope .plan/tasks.json` 自检；计划文件缺失或校验失败时先补齐计划与 `scope`，不要带着不合格的拆解开工。
- 任务 scope 精确列出仓库中存在的 `X.mjs` 或 `X.js`、且同目录存在 `X.d.mts` 声明文件时，必须同时覆盖该 `X.d.mts`（目录前缀同时覆盖两者时不报错），文件存在性以仓库根（CLI 当前工作目录）为准。
- 命中 `commit=with-change` 产物触发前缀的任务，必须按产物的 `scopeCoverage` 在 `scope` 里覆盖其全部 `paths`：`scopeCoverage='self'` 的 `e2e-test-counts` 必须由命中任务自身 `scope` 覆盖全部 paths，不能交给下游收尾任务；`scopeCoverage='self-or-downstream'` 的其他 `with-change` 产物可由命中任务自身或 `depends_on` 传递闭包内的收尾任务（即依赖该任务的任务）覆盖。
- 任务验收标准 `acceptance` 要求跑通 `test:unit`（含「单测」）或 `ci:container` 时对应该任务 scope 命中的全部 `commit=with-change` 产物；命中时该任务必须在自身 scope 覆盖对应产物的全部 paths，与 `scopeCoverage='self'` 同口径，不能由 `depends_on` 下游收尾任务代缴；未要求这些检查时仍按各产物自身的 `scopeCoverage` 规则覆盖；`check:budget-docs` 与 `check:score-baseline` 仍是防漂移校验命令，但对应的 `budget-docs` / `score-baseline-bytes` 属于「CI 生成、PR 不提交」的生成产物（见下方预算文档与基线字节说明），不再要求任务 scope 覆盖。
- `with-change` 产物涉及：`README.md` / `docs/framework.md` 的 e2e 计数、`docs/snake-design.md` 的 e2e 计数、`tests/unit/e2e-doc-counts.test.ts`、`tests/unit/browser-coverage-docs.test.ts`、`tests/unit/snake-design-docs.test.ts`、`docs/zhen-sha-production-size.json`。
- 触及 `tests/e2e/` 或 `playwright.config.ts` 的任务命中 `e2e-test-counts`（`scopeCoverage='self'`），必须在自身 `scope` 显式列出全部 e2e 计数路径：`README.md`、`docs/framework.md`、`docs/snake-design.md`、`tests/unit/e2e-doc-counts.test.ts`、`tests/unit/browser-coverage-docs.test.ts`、`tests/unit/snake-design-docs.test.ts`；不能只由下游收尾任务代缴。
- `commit=never` 的单测计数（`README.md` / `docs/framework.md` / `docs/snake-design.md` / `docs/score-baseline.json` 的计数片段）属于「CI 生成、PR 不提交」：由 CI 的 Generate doc test counts 生成，合并后由 doc-counts-sync 提交；只有 `docs/snake-design.md` 的单测计数行属于明确豁免，其 e2e 计数必须按 `commit=with-change` 的 `e2e-test-counts` 随清单同步。
- `commit=never` 的预算文档与基线字节（`README.md`「验证」段的预算数字、`docs/framework.md` 第 14 节的预算数字，以及 `docs/score-baseline.json` 的 `entryGzipBytes` / `totalJsGzipBytes` 精确字节）属于「CI 生成、PR 不提交」：由 `npm run budget:docs:write` 按 `dist/` 生成，PR 的 CI 工作区准备步骤 `Generate budget docs` 只生成不提交，合并后由 `doc-counts-sync` 写回 main；`check:budget-docs` 与 `check:score-baseline` 仍按 `dist/` 校验防漂移，但不再要求任务 scope 覆盖。

## 5. PR 描述证据链接固定到 commit SHA 或 main（强制）

- PR 描述中的 Before/After 证据链接必须固定到 commit SHA 或 `main` 的 `blob` / `raw` 链接（例如 `https://github.com/yeahdongcn-mk2/playground/blob/fc29ca9285d1a0e784bc3ef6ec2329410aac50d6/evidence/plan-1480/README.md` 或 `https://github.com/yeahdongcn-mk2/playground/blob/main/...`）；合并后 ticket 分支会被清理，只有不可变 revision 才能继续解析。
- 禁止 `blob/agent/...` 等分支链接作为 PR 描述中的 Before/After 证据链接；提交 PR 前逐条验证证据 URL 返回 200，已合并 PR 描述中的失效证据链接也按本约定改写到固定 commit SHA 或 `main` 并重新验证。
- 清单内的 view/scene 源文件若只是非视觉的回调 / 信号改动，可以在 PR 描述里用单独一行声明，语法与 `scripts/lib/pr-evidence-links.mjs` 的 `NON_VISUAL_DECLARATION_SYNTAX` 一致：`Non-visual change: <path> — <reason>`（可写成 Markdown 列表项，围栏代码块内的示例不算声明）。只有 `scripts/lib/pr-evidence-links.mjs` 的 `NON_VISUAL_SRC_TEST_PAIRS` 清单内列出的 view/scene 源文件可声明（例如 `src/games/2048/scene.ts` 配对同目录 `src/games/2048/scene.test.ts`、`src/games/zhen-sha/zhen-sha-view.ts` 配对同目录 `src/games/zhen-sha/zhen-sha-view.test.ts`）；源文件必须出现在本次 `changedFiles`，且同一个 PR 必须同时改动其同目录配对单测；理由不能为空；每个源文件只能声明一次。
- 边界与失败行为：绘制 / 布局 / 配色 / 文案 / 视觉反馈改动即使在清单内也仍需 Before/After 证据；格式错误（`malformed`）、未在清单内（`source-not-paired`）、空理由（`empty-reason`）、重复声明（`duplicate`）、声明未改动文件（`source-not-changed`）或缺配对单测（`missing-paired-test`）都属于无效声明，`npm run check:pr-evidence-links` 会退出 1 并逐条打印行号、代码与原因。

## 根因

- **容器默认 root**：容器步骤默认以 root 运行，写出的 `dist/`、`test-results/`、`node_modules/.vite/` 在宿主归 uid 0，宿主用户删不掉，清理后磁盘仍然只增不减。
- **每树一份依赖**：每棵生成工作树各存一份 `node_modules`，磁盘占用随任务数线性增长；十几棵树同时存在时，依赖副本是主要增量。

## 边界

- 宿主侧 prepare（创建工作树、初始安装）不在本仓库内；本仓库只提供上述脚本与容器入口。
- 部署侧仍需把 prepare 里的每树 `npm ci` 改成调用 `npm run deps:worktree`，并让构建、测试、截图步骤走 `ci:container` / `screenshots:container`。只改本仓库不会改变现有流水线的 prepare 行为。
- 本仓库不会自动执行这些命令：`deps:worktree`、`ci:container`、`screenshots:container`、`reclaim:root-owned` 都需要调用者显式运行，仓库自身的 CI 也不会替生成工作树执行它们。
