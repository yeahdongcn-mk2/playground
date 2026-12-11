# PR #1094 t1 Before / After 视觉证据

本目录保存 Issue #1094 第 0 条子任务（非标准开局拒绝与提示接线）的同一场景修改前 / 修改后证据。两张图都由真实产品代码、真实生产构建和固定 Playwright 容器内的 Chromium headless 生成，不是 mockup。

## 对照口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `168660dd966506eb33dcd9393c2513d11b7e79e5`（本子任务的 PR 基线 `origin/main`，用 `git archive` 取出） | 本分支 `agent/plan-1094-t0` 的工作树（基线之上加入本子任务的改动） |
| 场景 | `/#/games/zhen-sha?debug=1&seed=7&ghost=<code>`，其中 code 的 `firstTelegraphTicks` 是 240（`validateGhostRun` 与 `decodeGhostLink` 都接受，但不是镇煞标准开局） | 同一 URL、同一 code |
| 页面状态 | 路由把 240 tick 录制当作有效幽灵：对局挂载，`ghost-row` 可见，没有 `ghost-notice` | 路由以 `non-standard-opening` 拒绝：对局照常挂载，`ghost-notice` 可见（`role="status"`），`ghost-row` 保持隐藏 |
| 视口 / 主题 / 语言 | 1280×800，DPR 1，深色，`reducedMotion: reduce`，`zh-CN`，Chromium headless | 同左 |

After 的 `ghost-notice` 文案为：

```text
幽灵链接不可用这局幽灵的开局节奏不是镇煞标准开局，本局未加载幽灵。
```

`debug=1` 让教程标记为完成并使用固定 tick 调试接缝，`seed=7` 固定本地记录用的种子；幽灵 code 本身也带 `seed: 7`。两版使用完全相同的路由与链接，因此页面差异只来自「路由是否拒绝非标准开局」。

## 构造的幽灵链接

完整 code（base64url，无填充）：

```text
eyJ2ZXJzaW9uIjoxLCJzZWVkIjo3LCJmaXJzdFRlbGVncmFwaFRpY2tzIjoyNDAsImlucHV0cyI6W1swLDI0MF0sWzEsNTYwXSxbMiw1NzBdXSwicmVzdWx0Ijp7InN0YXR1cyI6IndvbiIsImVsYXBzZWRNcyI6NDc1OC4zMzMzMzMzMzMzMzMsInBlcmZlY3RzIjoxfX0
```

URL：

```text
http://127.0.0.1:4210/#/games/zhen-sha?debug=1&seed=7&ghost=eyJ2ZXJzaW9uIjoxLCJzZWVkIjo3LCJmaXJzdFRlbGVncmFwaFRpY2tzIjoyNDAsImlucHV0cyI6W1swLDI0MF0sWzEsNTYwXSxbMiw1NzBdXSwicmVzdWx0Ijp7InN0YXR1cyI6IndvbiIsImVsYXBzZWRNcyI6NDc1OC4zMzMzMzMzMzMzMzMsInBlcmZlY3RzIjoxfX0
```

重新生成同一个 code：

```sh
./node_modules/.bin/tsx -e "import { encodeGhostLink } from './src/share/ghost-link.ts'; console.log(encodeGhostLink({ version: 1, seed: 7, firstTelegraphTicks: 240, inputs: [{ action: 'block', tick: 240 }, { action: 'charge', tick: 560 }, { action: 'strike', tick: 570 }], result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 1 } }));"
```

## 证据如何产生

`capture-notice.mjs` 在一次容器运行里完成 Before / After 两阶段：

1. 校验 `.plan/plan-1094-baseline` 的 `.origin-commit` 等于基线 `168660dd966506eb33dcd9393c2513d11b7e79e5`，并确认该树的路由源码仍不含 `non-standard-opening`、本工作树已包含该 reason 与提示文案；任一不符会在构建前退出。
2. 对两棵树分别执行 `npm run build`（生产 `dist`），用 `vite preview` 在同一个端口启动，再由同一个 Chromium context 打开同一 URL。
3. Before 阶段等待 `ghost-row` 可见，断言 `ghost-notice` 不存在、对局已挂载；After 阶段断言 `ghost-notice` 的 `role` 为 `status`、文案完全匹配、`ghost-row` 隐藏且对局仍挂载。
4. 两阶段断言都通过后才把暂存 PNG 重命名为最终文件；任一阶段失败都会保留已提交的旧图并删除暂存文件。

准备 Before 树（在仓库根目录执行）：

```sh
mkdir -p .plan/plan-1094-baseline
git archive 168660dd966506eb33dcd9393c2513d11b7e79e5 | tar -x -C .plan/plan-1094-baseline
printf '%s\n' 168660dd966506eb33dcd9393c2513d11b7e79e5 > .plan/plan-1094-baseline/.origin-commit
ln -s ../../node_modules .plan/plan-1094-baseline/node_modules
```

复采命令：

```sh
npm run screenshots:container -- evidence/plan-1094-t1/capture-notice.mjs
```

把 `.plan/plan-1094-baseline` 换成别的提交、删除基线树里的 `.origin-commit`、或在 Before 树里提前带上本修复，都会让脚本在任何构建前报错；删除 After 的路由判定或提示文案会让 After 断言失败。因此这组图与单测互补，而不是重复单测。

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | sha256 |
| --- | --- | --- | --- |
| `before-1280x800.png` | Before（`168660dd966506eb33dcd9393c2513d11b7e79e5`） | 1280×800 / 1280×800 | `e46e4b3972d211c8cf80f6ce28639309fba8021a06de974bc25e0ea077cb0668` |
| `after-1280x800.png` | After（本分支工作树） | 1280×800 / 1280×800 | `56e048ac3d0008a4cda8a5fef868e53204399bc5a5400627265f024f727c5a6c` |

Before：240 tick 录制被当作有效幽灵，对局旁有幽灵 HUD，没有提示条。

![Before：非标准开局仍进入对局并回放幽灵，没有 ghost-notice](before-1280x800.png)

After：同一链接显示 `ghost-notice`，幽灵不再加载，本地对局照常开始。

![After：同一非标准开局链接显示 ghost-notice，对局照常挂载](after-1280x800.png)

`capture-environment.txt` 记录本次采集的脚本、基线提交、路由、视口与引擎。
