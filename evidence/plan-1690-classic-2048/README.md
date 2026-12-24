# 2048 操作面板与键盘暂停闭环 Before / After 证据（Issue #1690）

本目录是 Issue #1690 在最终 `main` 上重采的 2048 键盘闭环、操作面板键帽文案与 ready 主按钮焦点 Before / After 真实构建截图证据。改动把 `src/games/2048/view.ts` 的操作面板 `<kbd>` 改由共享 `src/share/keyboard-controls.ts` 的 `keyboardKeycapFor` / `keyboardKeycapsFor('2048')` 驱动，新增「空格 / Enter 开始 / 继续」与「P / Esc 暂停 / 继续」两行，补齐 `P` / `Esc` 暂停与继续的键盘闭环，并在路由挂载后保留视图设置的 ready 主按钮焦点。

- **Before 基线**：`9cd2abae4877eaff0b2b40a1585fc665993e63fc`（`main`）。操作面板只有方向键 / 触屏 / `R` 三行；按 `P` 没有暂停行为，状态保持「进行中」；ready 主按钮「开始游戏」不持有焦点（焦点落在路由视图容器）。
- **After 变更**：`46026c88548e67a2fc80097c8543f713e45b6959`（固定历史归档树，`origin/main` 可达的 squash 合并提交，产品树与历史 PR 分支提交 `93c2af37782671bde0459954bd8bf00675ddc3e3`（仅作 provenance 说明，不再用于复现命令）一致；包含 ready 主按钮焦点修复，即未合入分支提交 `5c4502f0fd8818915c03f57e0996ea3a44c00110` 的等价合并提交 `eb7e5795ceae20ba2f775fbfa9d56de639a0e833`，`src/` 与该修复一致；`src/app/app.ts` 另接入共享手柄服务下发，不改变本页可见行为）。操作面板 5 行，方向键帽仍按 `W A S D` 排列；ready 主按钮「开始游戏」持有焦点；同一「开始 + ArrowLeft 合并 + P」场景显示「已暂停」并播报「游戏已暂停」。

两棵提交源码树都由宿主 `git archive` 取出，经 `vite build` 与 `generate-pwa.mjs` 真实生产构建后由 `vite preview` 提供页面；采集脚本在构建前按实际决定面板文案与焦点的源码 sha256 钉住两棵树，漂移即拒绝采集。

## 源码钉住（构建前校验 sha256）

| 文件 | Before（`9cd2abae`） | After（`46026c88`） |
| --- | --- | --- |
| `src/games/2048/view.ts` | `3d1b1348b7974773dafdf18b629f8a77186ef8c871e5ab0612202eee8c41bf40` | `157edaaf9b09cae677264a7ca861ae1738dca849a5190e846640733bd62991d5` |
| `src/games/2048/scene.ts` | `668fc386ee55ba5f95e20e7379b1258b1bfc794d30d0dd3e0e89f1f8af35da27` | `668fc386ee55ba5f95e20e7379b1258b1bfc794d30d0dd3e0e89f1f8af35da27` |
| `src/games/2048/2048.css` | `80c21bcf98ef85c2d9571cd1593ee148b69e4d40b43816b1567355bd5dac3130` | `80c21bcf98ef85c2d9571cd1593ee148b69e4d40b43816b1567355bd5dac3130` |
| `src/styles/app.css` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` | `318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa` |
| `src/share/keyboard-controls.ts` | 不存在（基线未引入共享契约） | `b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a` |
| `src/app/app.ts` | `632f8dacbf07eb77fdcab3a65d2fcd80c25c5c5c509ea2e639dd18cf0e3f4ad7` | `ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de` |

### 源码钉住范围

上表全部源码（`src/games/2048/view.ts`、`src/games/2048/scene.ts`、`src/games/2048/2048.css`、`src/styles/app.css`、`src/share/keyboard-controls.ts` 与 `src/app/app.ts`）的 sha256 只属于固定 Before / After 归档树（`9cd2abae` / `46026c88`）的历史 provenance：采集脚本构建前校验的是 `git archive 9cd2abae4877eaff0b2b40a1585fc665993e63fc` / `git archive 46026c88548e67a2fc80097c8543f713e45b6959` 两棵树里的这些文件，并保留在 README 源码行、[`capture-report.json`](capture-report.json) 的 `provenance` 与 [`capture.mjs`](capture.mjs) 对归档树的 sha256 校验中，不随当前工作树变化。历史 PR 分支提交 `93c2af37782671bde0459954bd8bf00675ddc3e3` 仅作 provenance 说明，不再出现在复现命令中。

当前产品源码不再钉在历史 After 哈希上：`tests/unit/evidence-plan-1690-classic-2048.test.ts` 不再读取或比较当前 `src/` 产品源码的 sha256，只保留固定历史 commit、PNG 尺寸 / 字节 / sha256、`capture-report.json` provenance、README 哈希表、`capture.mjs` 归档树校验，以及操作面板键帽、暂停状态与 ready 焦点等既有断言。按 #1892 的建议，参考 #1893 对 plan-1688 镇煞守卫的收窄，并沿用 [`evidence/plan-1690-classic-breakout/README.md`](../plan-1690-classic-breakout/README.md) 的「源码钉住范围」写法，当前 `src/games/2048/scene.ts`、`src/games/2048/2048.css`、`src/styles/app.css` 与 `src/share/keyboard-controls.ts` 的后续改动不再要求等于历史 After 哈希。

后续 2048 视图、场景、样式与共享键位契约改动（例如手柄输入接线）以及 app 外壳改动（例如 `GameServices` 接线）无需重采本目录证据，也无需同步本目录守卫；键盘操作面板与暂停闭环由 `src/games/2048/view.test.ts` 覆盖，场景行为由 `src/games/2048/scene.test.ts` 覆盖，挂载后的 ready 主按钮焦点行为由 `src/app/app.test.ts` 覆盖。仅修改这些产品源码的 PR 仍按现有 UI 路径规则在正文提供固定到 commit SHA（或 `main`）的 Before / After 链接，但不再被迫改动 `evidence/**`。

## 同一采集场景

- 页面：`#/games/2048?debug=1&board=<board>&seed=135`
- 主题 / 动效 / 语言 / 时区 / 时钟：dark / `prefers-reduced-motion: reduce` / `zh-CN` / `UTC` / 固定 `2026-12-22T12:00:00Z`
- 视口：桌面 Chromium `1440×1000`（DPR 1，截取视口）；手机 Chromium `320×640`（DPR 2、移动端 touch，整页截图，PNG 宽 640）
- 引擎：固定 Playwright 容器 `mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f` 的 Chromium 156.0.8078.80
- 断言：状态 / `data-status` / 得分 / announcer / overlay 显隐 / 操作面板逐行键帽与动作文案 / ready 主按钮焦点（`primaryFocused`）/ 焦点不在隐藏元素（`focusedHidden === false`）/ 视口 / 无横向溢出 / 0 个页面错误；每张 PNG 实际尺寸与 sha256 也写入 [`capture-report.json`](capture-report.json)

| 场景 | 操作 | Before 可观察结果 | After 可观察结果 |
| --- | --- | --- | --- |
| `ready` | 打开 `?debug=1&board=2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.&seed=135`，停在 READY | 状态「准备开始」，面板 3 行（方向键 / 触屏 / `R`），主按钮「开始游戏」不持有焦点 | 状态相同，面板 5 行，新增「空格 Enter 开始 / 继续」与「P Esc 暂停 / 继续」，主按钮「开始游戏」持有焦点 |
| `paused` | 打开 `?debug=1&board=2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.&seed=135`，按 `ArrowLeft` 开始并合并（得分 60），再按 `KeyP` | 状态保持「进行中」（`data-status="playing"`），announcer 为「游戏开始」，得分 60，overlay 隐藏 | 状态变为「已暂停」（`data-status="paused"`），announcer 为「游戏已暂停」，得分 60，overlay 隐藏；焦点不在隐藏元素上 |

## 文件清单

### Before（`9cd2abae`）

| 场景 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| ready | desktop-1440x1000 | [`before-2048-ready-desktop-1440x1000.png`](./before-2048-ready-desktop-1440x1000.png) | 1440×1000 | 381154 | `7625863edc06c474d609c49cdd464b428ab74bdc099db408b2895b4529e54ada` |
| paused | desktop-1440x1000 | [`before-2048-paused-desktop-1440x1000.png`](./before-2048-paused-desktop-1440x1000.png) | 1440×1000 | 270585 | `e3e75630970d90c3916f6f348f9283dc16df9de1dff5a6308b0982ea3cc53a81` |
| ready | mobile-320x640 | [`before-2048-ready-mobile-320x640.png`](./before-2048-ready-mobile-320x640.png) | 640×3088 | 536868 | `4b6ec1bc9045dff865d0e0920f2024232c147e08cfa2d71de93468d89458462c` |
| paused | mobile-320x640 | [`before-2048-paused-mobile-320x640.png`](./before-2048-paused-mobile-320x640.png) | 640×3088 | 378135 | `adfda928b9826025495fbb2ec66dd23490e4a373d79ff1df7cacc2631de0e957` |

### After（`46026c88`）

| 场景 | 视口 | 文件 | PNG 尺寸 | 字节 | sha256 |
| --- | --- | --- | --- | --- | --- |
| ready | desktop-1440x1000 | [`after-2048-ready-desktop-1440x1000.png`](./after-2048-ready-desktop-1440x1000.png) | 1440×1000 | 353809 | `f6e44a57c1291710d6f1f1ce7132612c59a916fe6a27fa01265cfe054afe2fcb` |
| paused | desktop-1440x1000 | [`after-2048-paused-desktop-1440x1000.png`](./after-2048-paused-desktop-1440x1000.png) | 1440×1000 | 241243 | `e01f50487a18a38e1a80cd67b5dbdb5cf0cdaff25d2fb98cc114c37ddc3da4b0` |
| ready | mobile-320x640 | [`after-2048-ready-mobile-320x640.png`](./after-2048-ready-mobile-320x640.png) | 640×3326 | 547493 | `b099a92025e6d065fb756c4ccd2f386ac53751bf1368c83a40cc616676164f51` |
| paused | mobile-320x640 | [`after-2048-paused-mobile-320x640.png`](./after-2048-paused-mobile-320x640.png) | 640×3326 | 387225 | `0eb046a425c1d372af7e9e831aa6e1f0998dc5b80ff0d68c865c86094f3e0b1c` |

## 采集与验证

采集脚本：[`capture.mjs`](capture.mjs)。从包含本目录的工作树复现（两个归档源码树放在 gitignored 的 `.plan/` 下）：

```bash
npm run deps:worktree
mkdir -p .plan/plan-1690-classic-2048-before .plan/plan-1690-classic-2048-after
git archive 9cd2abae4877eaff0b2b40a1585fc665993e63fc | tar -x -C .plan/plan-1690-classic-2048-before
git archive 46026c88548e67a2fc80097c8543f713e45b6959 | tar -x -C .plan/plan-1690-classic-2048-after
npm run screenshots:container -- evidence/plan-1690-classic-2048/capture.mjs
```

守卫单测：`tests/unit/evidence-plan-1690-classic-2048.test.ts`。
