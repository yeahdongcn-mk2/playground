# #632 t0：只读战报深链页 Before / After

本目录最初由 PR #653（#633 t1）采集。本条子任务把同一页面落到当前 main 后，
用同一脚本、同一深链、同一组 Playwright 上下文，在 `9db41b39`（采集时的 main，
还没有报告页）与报告页产品提交 `eb85d8f` 的 `dist/` 上重拍；四张 PNG 的
sha256 与 PR #653 原证据逐字节一致。两版使用同一个深链、同一视口、主题与动效偏好。

PR #666 现已 rebase 到 `c498505c`（新 main），产品提交改写为 `384190e7`；
rebase 只把文档计数与预算数字随新 main 重新同步，报告页渲染代码与 CSS 未变，
因此本目录四张 PNG 与上面的采集口径仍然对应当前分支。Before 截图仍来自
`9db41b39`，未随 main 之后的 #673 重拍；#673 只给通用「没有找到这个页面」
错误页补了 `overflow-wrap: anywhere`，改变的是 Before 侧长 hash 的换行，
不改变报告页（After）的渲染。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `9db41b39`（采集时的 main，还没有报告页；main 之后的 #673 只改了该错误页的换行） | `eb85d8f`（原始产品提交，rebase 后为 `384190e7`；含 `src/app/report-page.ts` 与 `app.ts` 分派；其后的 review-fix 提交只恢复 router 再导出并同步预算数字，未改渲染） |
| 场景 | `#/report/snake/<code>` 深链 | 同左 |
| 页面状态 | 共享 router 不认识报告路径，落到「没有找到这个页面」 | 懒加载只读战报页，绘制共享 1080×1440 战报卡 |
| 视口 | 1440×1000、320×640（DPR 1） | 同左 |
| 主题 / 动效 | 深色（`colorScheme: dark`），`reducedMotion: reduce`，`locale: zh-CN` | 同左 |
| 渲染 | 各自 `dist/` 静态预览 + Chromium headless，视口截图（非整页） | 同左 |

两版的差异只来自报告页产品代码；场景 URL、等待条件（`document.fonts.ready`、
After settle 300ms）、视口、主题与截图参数完全相同。

深链使用共享编解码器对一条完整战报卡编码：

```text
#/report/snake/eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJzbmFrZSIsImdhbWVUaXRsZSI6Iui0qumjn-ibhyIsInJlc3VsdCI6IndvbiIsInByaW1hcnlOdW1iZXIiOjEyMCwic2Vjb25kYXJ5TnVtYmVycyI6WzQsMTMyXSwidGltZUxhYmVsIjoiMjAyNi0xMi0wMyAyMToyNSIsImFjY2VudCI6IiNhM2U2MzUifQ
```

## 截图

| 文件 | 版本 | CSS 视口 / PNG 尺寸 | DPR | sha256 |
| --- | --- | --- | --- | --- |
| `before-report-page-1440x1000.png` | Before | 1440×1000 / 1440×1000 | 1 | `f518bec31fb3f698a6a9724ee90bc0fbe8c43b6ee46e4f6f524edc7fe3a6ae4d` |
| `after-report-page-1440x1000.png` | After | 1440×1000 / 1440×1000 | 1 | `60c8d476f42fb820faf1aaf81b58972f4d37250c9fa75144ac1501cee4eab547` |
| `before-report-page-320x640.png` | Before | 320×640 / 320×640 | 1 | `c4f824155ee17e29d54f638ce286ed185d34cbee2f8ded0ad4474b50a4c4798c` |
| `after-report-page-320x640.png` | After | 320×640 / 320×640 | 1 | `5bdf9083a179adcb8347f52ae75e2d83dfcba5a791e17e25a277a85016981400` |

review-fix 提交只恢复 `src/app/router.ts` 的 `reportHref` 再导出并同步预算数字，
未改报告页渲染代码。按同一脚本对 review-fix 树复采到临时目录（不覆盖仓库 PNG），
stdout JSON 见 [`recapture-review-fix.json`](recapture-review-fix.json)：四张 sha256
与上表完全一致，因此沿用 PR #653 的 PNG、不改写文件。该复采是一次本机实测，
不构成跨环境逐字节承诺（见「局限」）。

桌面 1440×1000：

![Before 1440x1000](before-report-page-1440x1000.png)

![After 1440x1000](after-report-page-1440x1000.png)

窄屏 320×640：

![Before 320x640](before-report-page-320x640.png)

![After 320x640](after-report-page-320x640.png)

## 采集断言

采集脚本对每张图先把 PNG 写到 `<最终名>.tmp`，只有以下条件全部满足后才 rename
为最终名；断言失败时不会覆盖仓库里已有的证据。

- Before 恰好一个 `h1`，文本为「没有找到这个页面」，且不存在 `.report-page` 与
  `canvas`；After 恰好一个 `h1`，文本为游戏标题「贪食蛇」。
- After 的 `canvas` backing store 为 1080×1440；`getImageData` 抽样中与左上角
  像素不同的样本数 > 500、颜色数 ≥ 8（实测 15,648 / 637）。
- After 的 canvas 文本替代同时包含主数字 120、附加数字 4、132 与时间
  `2026-12-03 21:25`。
- After 的「再玩一局」`href="#/games/snake"`、「返回大厅」`href="#/"`，二者都是
  可获得焦点的真实 `<a>`（键盘可操作）；焦点探针使用 `preventScroll`，截图时
  `scrollY == 0`。
- After 在 1440×1000 与 320×640 下 `scrollWidth == clientWidth`，不横向滚动。
- 两版 `matchMedia('(prefers-reduced-motion: reduce)')` 为 true，且 After 没有仍在
  运行的动画（`document.getAnimations()` 中 `running` 数量为 0）。
- PNG 尺寸必须等于视口尺寸；页面不得抛 `pageerror`。

实测：After 1440×1000 与 320×640 的 `scrollWidth == clientWidth`（1440/320）；
Before 因为通用错误页把完整的深链原文显示为一行不可断行的长字符串，在 1440
宽下 `scrollWidth = 1477`、320 宽下 `scrollWidth = 1465`，是本任务要替换掉的
基线行为，不是 After 的回归。

## 复现

两棵树各自构建并由静态服务器提供 `dist/`（hash 路由，无需 SPA 回退）：

```sh
# Before：当前 main worktree
git worktree add /path/to/baseline 9db41b39
cd /path/to/baseline && npm run ci:container -- --steps build
python3 -m http.server 4191 --bind 127.0.0.1 -d dist

# After：本分支
npm run ci:container -- --steps build
python3 -m http.server 4190 --bind 127.0.0.1 -d dist

# 采集（在本分支仓库根目录执行；<code> 见上一节）
node evidence/plan-633-report-page/capture-report-page.mjs \
  --before http://127.0.0.1:4191 \
  --after http://127.0.0.1:4190 \
  --game snake --code '<code>' \
  --out evidence/plan-633-report-page
```

脚本把尺寸、sha256、canvas 像素统计与 scroll 宽度以 JSON 打印到 stdout；脚本自身
断言上述条件，全部通过后才发布 PNG。

## 局限

- 本目录证据与既有 `evidence/plan-*` 目录一致，由宿主 Chromium headless 采集，
  不是 `docs/screenshots/` 的固定容器清单，因此只用于这一子任务的人工对比。
- PNG 的 sha256 是本次提交字节的记录；脚本保证场景/状态/几何一致，不承诺跨次
  逐字节相同（字体与 `backdrop-filter` 合成存在宿主负载相关的细微差异）；
  review-fix 复采一致仅为本机单次实测。
- 五款游戏保存入口的 Before/After 与跨浏览器/手机矩阵由 #632 收口，本目录只
  覆盖报告页本身。
