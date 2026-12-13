# #1141 t2 `#/about` Before / After 视觉证据

本目录是 Issue #1141 第 0 条子任务 t2（`#/about` 页面内容，原 PR #1172）的
Before / After 视觉证据。PR #1172 已先以 squash 合入 `main`（`98ef0a43`）；评审
要求的 Before / After 截图此后随评审跟进提交补上，应用树未再变化。8 张 PNG 全部
来自固定 Playwright 容器内真实 Chromium headless 对生产 `dist` 的捕获，
**不是 mockup**；Before 与 After 使用同一组上下文参数、同一视口、同一主题与同一
等待条件，唯一差别是产品构建。

## 两个固定提交

| 车道 | 产品提交 | 说明 |
| --- | --- | --- |
| Before | `95110869ddb63266dfbc99bae658b16263716492`（`95110869`） | `#/about` 的 t1 空壳基线：只渲染一个空的 `data-testid="about-page"` section，没有 h1、feature 卡、三步、占位卡和「返回大厅」链接。 |
| After | `4e82f5969e9b3a3fcf887ae5d46d2eecb11f9bde`（`4e82f596`） | 评审跟进分支的产品提交（基于 `main` `7e339863`）：`#/about` 渲染完整页面——6 张 feature 卡、三步跑起来 + code card、下一款占位卡、页脚「返回大厅」。应用树与 #1172 合入的 `98ef0a43` 相同，这里只多了一条用例标题修复。 |

两棵树都由 `git archive` 展开成固定产品树后独立构建；采集脚本**不构建当前
checkout 作为 After**，也不读取 `git rev-parse HEAD` 冒充 After 标签。`--after-commit`
是必填参数，且必须等于固定的 After 提交。

## 采集上下文

| 项目 | Before（`95110869`） | After（`4e82f596`） |
| --- | --- | --- |
| 页面 | `#/about` | 同左 |
| 视口 / DPR | 1440×1000、320×640，DPR 1 | 同左 |
| 主题 / 动效 / 语言 | `colorScheme: dark`、`reducedMotion: reduce`、`zh-CN`、`UTC`、固定时钟 | 同左 |
| 引擎 | Chromium `156.0.8078.80`（固定 Playwright 容器 `sha256:2f05…8768f`） | 同左 |
| 等待条件 | `#app[data-route=about]`、`about-page` 已挂载、`aria-busy` 已移除、字体就绪、300ms 落定 | 同左 |
| 截图 | 每档 2 张：视口截图（1440×1000 / 320×640）+ 同宽整页截图 | 同左 |

Before 的整页截图与视口截图逐字节相同（空壳页没有可滚动内容）；After 的整页截图
`1440×2432`、`320×3318`，可一次看到页脚折行与占位卡。

## 采集断言

采集脚本先把每张 PNG 写成 `<最终名>.tmp`；只有全部 8 张图的断言都通过后才发布，
失败会清理临时文件、不覆盖已提交的证据。断言：

- 8 张共同：无 `pageerror`、路由为 `about` 且 hash 为 `#/about`、文档标题为
  「这个街机厅是怎么造的 · Playground Arcade」、`prefers-reduced-motion` /
  `prefers-color-scheme: dark` 生效、`zh-CN`、DPR 1、`scrollY === 0`。
- 无横向滚动（验收条件）：两档视口的 `document.documentElement.scrollWidth === clientWidth`
  都成立，320×640 下为 `320 === 320`。
- PNG 尺寸：视口截图精确等于视口；整页截图宽度等于视口宽、高度不小于视口高。
- Before：`about-page` 子节点数为 0、h1 数为 0、无 feature 卡 / 步骤 / code card /
  占位卡 / 「返回大厅」链接。
- After：唯一 h1 为「这个街机厅是怎么造的」、5 个直接子节点、3 个 section、6 张
  feature 卡、3 个步骤、1 个 code card、1 个占位卡；占位卡网格计算值只有 1 条轨道，
  桌面宽度 ≤360px、320 下不越过视口；320 下页脚 `flex-direction: column`，桌面保持
  `row`；「返回大厅」为 `href="#/"` 的链接且高度 ≥44px。

## Before / After

### 1440×1000

Before（`95110869`，t1 空壳）：

![before 1440x1000](before-about-1440x1000.png)

After（`4e82f596`，完整页面）：

![after 1440x1000](after-about-1440x1000.png)

整页（After `1440×2432`）：

![after 1440x1000 full](after-about-1440x1000-full.png)

### 320×640

Before（`95110869`，t1 空壳）：

![before 320x640](before-about-320x640.png)

After（`4e82f596`，完整页面）：

![after 320x640](after-about-320x640.png)

整页（After `320×3318`，页脚折行与单列占位卡可见）：

![after 320x640 full](after-about-320x640-full.png)

## 完整清单

| 文件 | 阶段 | 视口 | PNG | sha256 |
| --- | --- | --- | --- | --- |
| `before-about-1440x1000.png` | before | 1440x1000 | 1440×1000 | `e652f2a14f17f102b3ccb82dabf318749b901c71f1157b9c386563d20ceb9605` |
| `before-about-1440x1000-full.png` | before | 1440x1000 | 1440×1000 | `e652f2a14f17f102b3ccb82dabf318749b901c71f1157b9c386563d20ceb9605` |
| `before-about-320x640.png` | before | 320x640 | 320×640 | `2dc923f9894a87af334b37259e0911fb1fdce2302ac4bf8548a2b211a5bd12ba` |
| `before-about-320x640-full.png` | before | 320x640 | 320×640 | `2dc923f9894a87af334b37259e0911fb1fdce2302ac4bf8548a2b211a5bd12ba` |
| `after-about-1440x1000.png` | after | 1440x1000 | 1440×1000 | `d18283b8e19cadd28b9b944746c625afa80feda669387fc590d98185aeb84851` |
| `after-about-1440x1000-full.png` | after | 1440x1000 | 1440×2432 | `bf3e952e02ccd13428d1a311e8e6bfb5fa5fb98ab34133d03d2feaf2d694cbad` |
| `after-about-320x640.png` | after | 320x640 | 320×640 | `e97e88505ca5ea41fee2d4dd740d59571c89c048ed88975ab6cebc9a1b0a4b47` |
| `after-about-320x640-full.png` | after | 320x640 | 320×3318 | `1b8c54dfa950a887b77fcd978114c10c2c7c224b3a13580e2431565b4bd9420a` |

`capture-report.json` 记录采集命令、镜像 digest、浏览器版本、每张 PNG 的尺寸与
sha256、以及完整的页面状态（标题、h1、子节点数、占位卡 / 页脚几何、`scrollWidth` /
`clientWidth` 与上下文偏好）。

## 复现

两棵产品树都用 `git archive` 展开，不要拿当前 checkout 当 After；依赖复用共享缓存：

```sh
mkdir -p .plan/plan-1141-fix-0-before .plan/plan-1141-fix-0-after
git archive 95110869ddb63266dfbc99bae658b16263716492 | tar -x -C .plan/plan-1141-fix-0-before
git archive 4e82f5969e9b3a3fcf887ae5d46d2eecb11f9bde | tar -x -C .plan/plan-1141-fix-0-after
npm run deps:worktree
npm run screenshots:container -- evidence/plan-1141-fix-0/capture.mjs \
  --after-commit 4e82f5969e9b3a3fcf887ae5d46d2eecb11f9bde
```

脚本默认在 After `4313`、Before `4314` 端口启动 `vite preview`，可用 `PREVIEW_PORT`
覆盖 After 端口；`BEFORE_ROOT` / `AFTER_ROOT` 可覆盖两棵产品树的位置。
