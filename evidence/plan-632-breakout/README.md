# #632 t1 打砖块结算「保存战报」Before / After 证据

本目录记录 `src/games/breakout/view.ts` 在结算遮罩接入共享「保存战报」前后的真实浏览器截图。Before 只有结算主按钮；After 在同一位置、同一状态多出且只多出一个共享保存按钮，并且该按钮能导出 1080×1440 PNG。

## 对比口径

| 项目 | Before | After |
| --- | --- | --- |
| 被构建的产品提交 | `d8a0e6c4`（本单基线 `main`） | `048cf47e`（本单代码提交） |
| 游戏 / 状态 | 打砖块 · `gameover`（「生命用完了」） | 同左 |
| 场景 URL | `#/games/breakout?debug=1&lives=1&ball=240,700,0,600` | 同左 |
| 视口 | 1440×1000（DPR 1）；320×640（DPR 2，PNG 640×1280） | 同左 |
| 主题 / 动效 | `dark` / `reducedMotion: reduce` | 同左 |
| 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览 | 同左 |
| 状态断言 | 遮罩可见、主按钮聚焦、无横向溢出；保存按钮 0 个 | 遮罩可见、主按钮聚焦、无横向溢出；保存按钮恰好 1 个、位于 stage 与首屏内、可键盘聚焦 |

场景不依赖随机数或计时：球从挡板下方掉落，最后一条命耗尽；无需输入，稳定进入「生命用完了」结算遮罩。

## 截图

所有 PNG 都是容器入口在同一构建、同一场景下的实际页面截图；320×640 的 PNG 是 640×1280，因为手机上下文固定 DPR 2。

| 文件 | 阶段 | 视口 | PNG | DPR | 字节 | sha256 |
| --- | --- | --- | --- | --- | ---: | --- |
| `before-breakout-gameover-1440x1000.png` | before | 1440x1000 | 1440×1000 | 1 | 389922 | `faa0baf3d736522d180ec5c13ff6158563a3256c8c8342c1e5433e28fdde9279` |
| `before-breakout-gameover-320x640.png` | before | 320x640 | 640×1280 | 2 | 379896 | `685875b261ccdd28c88aefa80cfc69359de9e1e5d83579322e502440d30f24f9` |
| `after-breakout-gameover-1440x1000.png` | after | 1440x1000 | 1440×1000 | 1 | 393126 | `06625495ec73f446ff7155714d61d2a99952260890e260f3afb688f4268e6f72` |
| `after-breakout-gameover-320x640.png` | after | 320x640 | 640×1280 | 2 | 378443 | `540c0e5f8dee996cc5fe77a161952509c3b954e128060d399f7a650788f673a1` |
| `after-breakout-save-report-1080x1440.png` | after（下载） | 1440x1000 | 1080×1440 | 1 | 117301 | `7ed672f1fea92e996a4403e7e415a013865656ac4ad83f2589a72599a39ddc73` |

### Before / After 对照

**1440x1000**

Before：

![Before 打砖块 1440x1000](before-breakout-gameover-1440x1000.png)

After：

![After 打砖块 1440x1000](after-breakout-gameover-1440x1000.png)

**320x640**

Before：

![Before 打砖块 320x640](before-breakout-gameover-320x640.png)

After：

![After 打砖块 320x640](after-breakout-gameover-320x640.png)

下载得到的实际战报卡（1080×1440）：

![打砖块 战报卡](after-breakout-save-report-1080x1440.png)

## 几何与交互断言

| 视口 | 主按钮（宽×高） | 保存按钮（宽×高） | 保存按钮在 stage 内 | 保存按钮在首屏内 | 主按钮聚焦 |
| --- | --- | --- | --- | --- | --- |
| 1440x1000 | 274.00×45.55 | 274.00×45.55 | True | True | True |
| 320x640 | 226.39×45.55 | 226.39×45.55 | True | True | True |

- 保存按钮是共享 `createReportSaveAction` 创建的真实按钮，`tabIndex === 0`，可通过键盘聚焦；实测高度均为 45.55px，满足共享样式的 ≥44px 触控目标。
- After 的保存按钮追加在原有主按钮之后，桌面与 320px 窄屏都保持主按钮在上、保存按钮在下的单列布局；主按钮文本、焦点与重开/下一关行为不变。
- `before-*.png` 与 `after-*.png` 使用同一 URL、同一视口、同一主题与同一结算状态；After 只多出保存按钮一个控件。

## 导出证明

在 After 的 1440×1000 桌面页面上点击保存按钮，Chromium 收到下载 `report-card-breakout-1796382048594.png`，落盘为 `after-breakout-save-report-1080x1440.png`，IHDR 实测 **1080×1440**，非空且 sha256 见上表；页面 announcer 同时出现「战报已保存」。这证明接入的是真实共享导出链路，不是截图里的假按钮。

## 复现

```bash
mkdir -p .plan/plan-632-breakout-before
git archive d8a0e6c4 | tar -x -C .plan/plan-632-breakout-before
# 临时在 package.json scripts 中加入：
#   "screenshots:plan-632-breakout": "node evidence/plan-632-breakout/capture.mjs"
npm run screenshots:container -- screenshots:plan-632-breakout
# 采集后删除临时 target
```

脚本会构建 Before 基线树与当前树、各自启动 preview、打开上面的确定性场景，写出 PNG、下载的战报卡与 `capture-report.json`。容器会固定镜像、Chromium 与字体；宿主直接运行时 `imageDigest` 记为 `host`。

## 局限

- 截图哈希是本次容器采集的字节哈希；不同 Chromium/字体/宿主可能产生不同 PNG 字节，但场景、视口与断言一致。
- 遮罩使用 `backdrop-filter`，其后的游戏 canvas 最后一帧可能因采集时 rAF 有极微小差异；结算遮罩、卡片与控件本身由上面的几何/状态断言约束，对比重点是新增的保存按钮。
- 320×640 下打砖块 stage 本身仍按既有 `46dvh` 规则延伸到首屏下方，这是本单未改动的既有布局；新增的保存按钮已断言在首屏内，且主按钮与保存按钮都完整可见。
- 本目录只覆盖 #632 t1 的结算遮罩接线；跨桌面/手机/WebKit e2e 与证据索引属于同计划后续任务。
