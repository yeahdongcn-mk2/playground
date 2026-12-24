# #913 t2：`#/records` 导出失败提示中文映射 Before / After

本目录是「战绩册导出失败提示接入中文映射」这一子任务的视觉证据。页面 `#/records`
预置 201 个 `playground:v1:` 键（比 `SAVE_FILE_MAX_KEYS` 多 1），点击「导出存档」后
真实的 `downloadSaveFile` 以 `too-many-keys` 失败：

- Before 的 `role="alert"` 仍是 save-file 契约的英文 `reason`；
- After 的 `role="alert"` 是本分支 `saveExportFailureMessage(code)` 返回的中文文案。

## 基线口径

Before 是 `origin/main` 的 `27ad4245e4ad6282836f74caaecc37af0676cb58`（本分支的
rebase 基点）。这个提交已包含 #930 的窄屏布局修复（`flex: 0 0 auto; width: 100%`），
320×640 下 alert 完整落在视口内，但失败文案仍是 save-file 契约的英文 `reason`。
After 是 main 可达提交 `8c99db6c2dbf622f059d073176a6df4b193ffbd5`
（`8c99db6c`，包含 `saveExportFailureMessage(code)` 中文映射；其产品树与历史分支
提交 `bf8c28042ba4327f162a0656423d43a713e81046` 逐字节一致，产品树 sha256
`24f0b5acc0115ddae7be60023ab90d0c110a906435ec86538ab004720eca17c5`，共 133 个
文件）。历史分支提交仅作 provenance 说明。两个构建除文案映射外布局一致，因此对比
只体现本单要交付的文案变化。
- **证据提交 revision**：`e049f81815ab3245192774b2376bc32eb9185e0e`（`e049f818`，
  main 可达，包含本目录 PNG 与采集报告）。

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `27ad4245e4ad6282836f74caaecc37af0676cb58`（`origin/main`，含 #930 窄屏修复；alert 为英文 `reason`） | `8c99db6c2dbf622f059d073176a6df4b193ffbd5`（main 可达；`saveExportFailureMessage` 中文映射，产品树与历史 `bf8c2804` 相同） |
| 页面场景 | `/#/records`，空战绩态 | 同左 |
| 预置数据 | 201 个 `playground:v1:fixture-NNN` 键（值 `0`），不写 `report.history` | 同左 |
| 触发动作 | 点击「导出存档」，真实导出报 `too-many-keys` | 同左 |
| 视口 | 1440×1000、320×640（DPR 1） | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`locale: zh-CN` | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览 | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-913/capture-records-export.mjs` | 同左 |

## 预置的 201 个键

采集脚本在每次页面启动前通过 `addInitScript` 写入：

| 键 | 值 |
| --- | --- |
| `playground:v1:fixture-000` … `playground:v1:fixture-200` | `0` |

没有 `report.history`，所以战绩册是空态；201 个键让存储探针通过、按钮可用，点击后
真实导出以 `too-many-keys` 失败。4 张图写的是同一份数据，导出本身不写存储，截图后
201 个键仍在。

## 截图

两版的 alert 文案由采集脚本从 DOM 读取并断言，PNG 尺寸等于 CSS 视口：

| 文件 | 版本 | CSS 视口 / PNG 尺寸 | DPR | 导出按钮盒（x, y, 宽×高） | alert 盒（x, y, 宽×高） | sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| `before-records-export-failure-1440x1000.png` | Before | 1440×1000 / 1440×1000 | 1 | 369, 359.66, 96.88×45.55 | 369, 416.20, 702×22.02 | `b839fc42ab8c3dd498afb033cdb80694ddc44dc5f7bcb022b68b3a459926e2f2` |
| `before-records-export-failure-320x640.png` | Before | 320×640 / 320×640 | 1 | 31, 329.83, 258×45.55 | 31, 441.92, 258×44.03 | `eaee0a6ea5d4348137a6f1e512a45cb3bed2b31060b6c3e98e222aa12afb260b` |
| `after-records-export-failure-1440x1000.png` | After | 1440×1000 / 1440×1000 | 1 | 369, 359.66, 96.88×45.55 | 369, 416.20, 702×22.02 | `7728f0d25deb91e9ffcbae6cc51ac23b4c437f1bd8697629fd1af1484c435ca9` |
| `after-records-export-failure-320x640.png` | After | 320×640 / 320×640 | 1 | 31, 329.83, 258×45.55 | 31, 441.92, 258×22.02 | `435d5b0c808a55e491e39c210ce61e28def8dc2c183ac7b19502385c95856e69` |

桌面 1440×1000：

![Before 导出失败英文提示 1440x1000](before-records-export-failure-1440x1000.png)

![After 导出失败中文提示 1440x1000](after-records-export-failure-1440x1000.png)

窄屏 320×640：

![Before 导出失败英文提示 320x640](before-records-export-failure-320x640.png)

![After 导出失败中文提示 320x640](after-records-export-failure-320x640.png)

## 采集断言

采集脚本把每张 PNG 先写到 `<最终名>.tmp`，只有全部 4 张图的断言都通过后才一次性
rename 为最终名；任何断言失败都会删除临时文件，不会覆盖仓库里已有的证据。断言：

- 共同：唯一 `h1` 为「战绩册」，`document.title` 为
  `战绩册 · Playground Arcade`；空态存在、列表不存在；恰好一个未 `disabled` 的
  `<button>`「导出存档」；`role="status"` 与 `role="alert"` 各一个，失败后 status
  为空；`scrollY === 0`、`scrollWidth === clientWidth`（无横向溢出）、alert 完整
  落在视口内；prefers-reduced-motion 生效；无 `pageerror`；导出后 201 个
  `playground:v1:` 键仍在；PNG IHDR 尺寸等于 CSS 视口。
- Before：alert 恰好等于
  `There are more than 200 saved keys to export.`（save-file 契约英文 `reason`），
  且含英文字母。
- After：alert 恰好等于 `保存的键超过 200 个，无法导出存档。`，不含任何英文字母
  （即不含原始 `reason`）。

`capture-report.json` 记录构建 commit、镜像 digest、201 个预置键、每张图的完整
状态与断言输入。

## 复现

Before 基线用 `git archive` 展开，不要在同一棵树里切分支；依赖复用共享缓存：

```sh
mkdir -p .plan/plan-913-before .plan/plan-913-after
git archive 27ad4245e4ad6282836f74caaecc37af0676cb58 | tar -x -C .plan/plan-913-before
git archive 8c99db6c2dbf622f059d073176a6df4b193ffbd5 | tar -x -C .plan/plan-913-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-913/capture-records-export.mjs
```

采集脚本在容器内分别构建 Before 与 After 的 `dist/`，用 `vite preview` 先后托管
4211（Before）与 4210（After），再抓取 2 个视口。脚本把每张图的尺寸、sha256、
按钮盒与 alert 盒以 JSON 打印到 stdout。采集时 `PREVIEW_PORT` 可覆盖 After 端口
（Before 自动用 +1）；After 固定使用 `8c99db6c` 归档树并在构建前校验产品树
sha256 与文件数，不再读取分支提交或工作树 HEAD。
