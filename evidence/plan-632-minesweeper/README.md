# #632 t1 扫雷结算「保存战报」Before / After 证据

本目录记录 `src/games/minesweeper/view.ts` 在结算遮罩接入共享「保存战报」前后的真实浏览器截图。Before 只有结算主按钮；After 在同一位置、同一状态多出且只多出一个共享保存按钮，并且该按钮能导出 1080×1440 PNG。

## 对比口径

| 项目 | Before | After |
| --- | --- | --- |
| 被构建的产品提交 | `d8a0e6c4`（本单基线 `main`） | `048cf47e`（本单代码提交） |
| 游戏 / 状态 | 扫雷 · `lost`（「踩到地雷」） | 同左 |
| 场景 URL | `#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=1&safeFirst=0&mines=0,0` | 同左 |
| 视口 | 1440×1000（DPR 1）；320×640（DPR 2，PNG 640×1280） | 同左 |
| 主题 / 动效 | `dark` / `reducedMotion: reduce` | 同左 |
| 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览 | 同左 |
| 状态断言 | 遮罩可见、主按钮聚焦、无横向溢出；保存按钮 0 个 | 遮罩可见、主按钮聚焦、无横向溢出；保存按钮恰好 1 个、位于 stage 与首屏内、可键盘聚焦 |

场景不依赖随机数或计时：单击唯一的雷格 (0,0)，立即进入「踩到地雷」结算遮罩；无需计时或随机输入。

## 截图

所有 PNG 都是容器入口在同一构建、同一场景下的实际页面截图；320×640 的 PNG 是 640×1280，因为手机上下文固定 DPR 2。

| 文件 | 阶段 | 视口 | PNG | DPR | 字节 | sha256 |
| --- | --- | --- | --- | --- | ---: | --- |
| `before-minesweeper-lost-1440x1000.png` | before | 1440x1000 | 1440×1000 | 1 | 364758 | `7a291d7c004ae6d1cd1dd562a1561c0771c387846c98edf0c68540a01d293156` |
| `before-minesweeper-lost-320x640.png` | before | 320x640 | 640×1280 | 2 | 412032 | `dc550c1484f81ce65220b440d6e7bc1a089cbfb6938382c035b721b35dbc19c4` |
| `after-minesweeper-lost-1440x1000.png` | after | 1440x1000 | 1440×1000 | 1 | 361456 | `4f766f409f58efb310f197343efffd6bd956daccc32ffa46cd21f441b1a3e1eb` |
| `after-minesweeper-lost-320x640.png` | after | 320x640 | 640×1280 | 2 | 400743 | `5cfd727ef77ddbbdc017d553916a90f12c9f3d76dec774d32c69ecc884c7947e` |
| `after-minesweeper-save-report-1080x1440.png` | after（下载） | 1440x1000 | 1080×1440 | 1 | 118450 | `eba1e62d0251a380754cc9c3556b026db8d904499752aa5da8784bf49c57410b` |

### Before / After 对照

**1440x1000**

Before：

![Before 扫雷 1440x1000](before-minesweeper-lost-1440x1000.png)

After：

![After 扫雷 1440x1000](after-minesweeper-lost-1440x1000.png)

**320x640**

Before：

![Before 扫雷 320x640](before-minesweeper-lost-320x640.png)

After：

![After 扫雷 320x640](after-minesweeper-lost-320x640.png)

下载得到的实际战报卡（1080×1440）：

![扫雷 战报卡](after-minesweeper-save-report-1080x1440.png)

## 几何与交互断言

| 视口 | 主按钮（宽×高） | 保存按钮（宽×高） | 保存按钮在 stage 内 | 保存按钮在首屏内 | 主按钮聚焦 |
| --- | --- | --- | --- | --- | --- |
| 1440x1000 | 274.00×45.55 | 274.00×45.55 | True | True | True |
| 320x640 | 252.00×45.55 | 252.00×45.55 | True | True | True |

- 保存按钮是共享 `createReportSaveAction` 创建的真实按钮，`tabIndex === 0`，可通过键盘聚焦；实测高度均为 45.55px，满足共享样式的 ≥44px 触控目标。
- After 的保存按钮追加在原有主按钮之后，桌面与 320px 窄屏都保持主按钮在上、保存按钮在下的单列布局；主按钮文本、焦点与重开/下一关行为不变。
- `before-*.png` 与 `after-*.png` 使用同一 URL、同一视口、同一主题与同一结算状态；After 只多出保存按钮一个控件。

## 导出证明

在 After 的 1440×1000 桌面页面上点击保存按钮，Chromium 收到下载 `report-card-minesweeper-1796382116137.png`，落盘为 `after-minesweeper-save-report-1080x1440.png`，IHDR 实测 **1080×1440**，非空且 sha256 见上表；页面 announcer 同时出现「战报已保存」。这证明接入的是真实共享导出链路，不是截图里的假按钮。

## 复现

```bash
mkdir -p .plan/plan-632-minesweeper-before
git archive d8a0e6c4 | tar -x -C .plan/plan-632-minesweeper-before
# 临时在 package.json scripts 中加入：
#   "screenshots:plan-632-minesweeper": "node evidence/plan-632-minesweeper/capture.mjs"
npm run screenshots:container -- screenshots:plan-632-minesweeper
# 采集后删除临时 target
```

脚本会构建 Before 基线树与当前树、各自启动 preview、打开上面的确定性场景，写出 PNG、下载的战报卡与 `capture-report.json`。容器会固定镜像、Chromium 与字体；宿主直接运行时 `imageDigest` 记为 `host`。

## 局限

- 截图哈希是本次容器采集的字节哈希；不同 Chromium/字体/宿主可能产生不同 PNG 字节，但场景、视口与断言一致。
- 遮罩使用 `backdrop-filter`，其后的游戏 canvas 最后一帧可能因采集时 rAF 有极微小差异；结算遮罩、卡片与控件本身由上面的几何/状态断言约束，对比重点是新增的保存按钮。
- 320×640 下 stage 为 320×320，新增的保存按钮完整位于 stage 与首屏内；主按钮与保存按钮都完整可见。
- 本目录只覆盖 #632 t1 的结算遮罩接线；跨桌面/手机/WebKit e2e 与证据索引属于同计划后续任务。
