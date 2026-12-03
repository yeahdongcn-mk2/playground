# AGENTS.md

本文件面向在**生成工作树**（`~/dsh-3090/work/<节点目录>/`，目录名形如 `plan-<issue>-<阶段>-<序号>-<12 位 hex>`）里干活的 agent。生成工作树是流水线自动创建的临时 checkout，不是主仓库；下面三条是**强制规则**，不是建议。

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

## 根因

- **容器默认 root**：容器步骤默认以 root 运行，写出的 `dist/`、`test-results/`、`node_modules/.vite/` 在宿主归 uid 0，宿主用户删不掉，清理后磁盘仍然只增不减。
- **每树一份依赖**：每棵生成工作树各存一份 `node_modules`，磁盘占用随任务数线性增长；十几棵树同时存在时，依赖副本是主要增量。

## 边界

- 宿主侧 prepare（创建工作树、初始安装）不在本仓库内；本仓库只提供上述脚本与容器入口。
- 部署侧仍需把 prepare 里的每树 `npm ci` 改成调用 `npm run deps:worktree`，并让构建、测试、截图步骤走 `ci:container` / `screenshots:container`。只改本仓库不会改变现有流水线的 prepare 行为。
- 本仓库不会自动执行这些命令：`deps:worktree`、`ci:container`、`screenshots:container`、`reclaim:root-owned` 都需要调用者显式运行，仓库自身的 CI 也不会替生成工作树执行它们。
