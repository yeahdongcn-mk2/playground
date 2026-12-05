# #665 t0 战报深链 loading / 切换 / 重试 / canvas 降级 Before / After

本目录记录战报深链页 `#/report/snake/<code>` 在「懒加载占位、chunk 失败重试恢复、canvas 不可用文字降级」这一子任务前后的真实 Chromium 截图。Before 是任务基线 `origin/main` 的真实构建，不是手工拼接的替代图；After 是本分支产品提交的构建。两组使用同一条深链、同一组 Playwright 上下文、同一视口、深色主题与 reduced-motion。

## 对比口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `f84a56ee`（任务开始时 `origin/main`，含懒加载战报页但无 loading / 重载重试 / canvas 降级） | `b9f33931fc5e49d463d47fb234bf19a8ce4eb9f7`（本分支产品提交；之后的提交只改 `evidence/` 与测试，不改变产品代码与 `dist/`） |
| 场景 | `#/report/snake/<code>`，code 见下 | 同左 |
| 视口 | 1440×1000（DPR 1）；320×640（DPR 2，PNG 640×1280） | 同左 |
| 主题 / 动效 | `dark` / `reducedMotion: reduce` | 同左 |
| 浏览器 / 渲染 | 固定 Playwright 容器内 headless Chromium，生产 `dist` 预览 | 同左 |
| 采集入口 | `npm run screenshots:container -- evidence/plan-665-report-states/capture.mjs` | 同左 |

深链使用共享编解码器对一条完整战报卡编码：

```text
#/report/snake/eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJzbmFrZSIsImdhbWVUaXRsZSI6Iui0qumjn-ibhyIsInJlc3VsdCI6IndvbiIsInByaW1hcnlOdW1iZXIiOjEyMCwic2Vjb25kYXJ5TnVtYmVycyI6WzQsMTMyXSwidGltZUxhYmVsIjoiMjAyNi0xMi0wMyAyMToyNSIsImFjY2VudCI6IiNhM2U2MzUifQ
```

## 四组状态

| 状态组 | 场景 | Before | After |
| --- | --- | --- | --- |
| `cold-loading`（冷启动 loading） | `#/report/snake/<code>` | `#view` 为空，没有任何占位、h1 或战报卡 | `#view` 清空后显示中文 `role="status"` loading（`.route-loading`） |
| `game-switch`（游戏 → 报告切换） | `#/games/blank` 加载后切换到同一战报深链 | 旧的空白画布 DOM 仍可见，没有 loading | 旧游戏 DOM 在懒加载窗口内被清空，显示同一 loading |
| `chunk-retry`（chunk 失败 → 重试恢复） | 同一战报深链，首次 `report-page` chunk 被中止 | 重试后仍停在中文错误页；document 请求数保持 1 | 重试触发整页重载，chunk 可用后恢复为战报卡；document 请求数 2 |
| `canvas-fallback`（canvas 不可用降级） | 同一战报深链，`getContext('2d')` 返回 null | 落到中文网络错误页「战报页面加载失败」 | 标题、结果与两个 CTA 保留，显示主数字 / 附加数字 / 时间的文字摘要，不显示网络错误 |

`after-cold-loading-*.png` 与 `after-game-switch-*.png` 的像素完全相同，因为二者都截在同一个 loading 视觉状态；区别在于后者的页面先渲染过 `#/games/blank`，脚本断言旧游戏 DOM 在懒加载窗口内已被清空。

## 截图

所有 PNG 都是容器入口实拍的实际页面截图；320×640 的 PNG 是 640×1280，因为手机上下文固定 DPR 2。

### 桌面 1440×1000

| 文件 | PNG | sha256 |
| --- | --- | --- |
| `before-cold-loading-1440x1000.png` | 1440×1000 | `e652f2a14f17f102b3ccb82dabf318749b901c71f1157b9c386563d20ceb9605` |
| `after-cold-loading-1440x1000.png` | 1440×1000 | `d5b2b389f02f84241814c55a50b0392b82472920d394402832607e5d6755a1eb` |
| `before-game-switch-1440x1000.png` | 1440×1000 | `84cb6163dd1322cd3c032dc07a1d7555a2404e677de883045c27be6d592b2090` |
| `after-game-switch-1440x1000.png` | 1440×1000 | `d5b2b389f02f84241814c55a50b0392b82472920d394402832607e5d6755a1eb` |
| `before-chunk-retry-1440x1000.png` | 1440×1000 | `76f21e921068268b8a0d29d487bf026bffe65bfb466fa44300e620d638cd4b57` |
| `after-chunk-retry-1440x1000.png` | 1440×1000 | `fe28bb7340f946cf9027260d861098fc3c9ed69aca1d8a058fa5424b176ccdc4` |
| `before-canvas-fallback-1440x1000.png` | 1440×1000 | `117dc731e008b036c9f099af56f0cbdc81a7097068afea18ed9fe97da6b872d3` |
| `after-canvas-fallback-1440x1000.png` | 1440×1000 | `f9d094b1b118d60d9b625d87def27a358913de1a57b3081420c8d001eb29988d` |

**冷启动 loading**

Before：

![Before 冷启动 loading 1440x1000](before-cold-loading-1440x1000.png)

After：

![After 冷启动 loading 1440x1000](after-cold-loading-1440x1000.png)

**游戏 → 报告切换**

Before：

![Before 游戏 → 报告切换 1440x1000](before-game-switch-1440x1000.png)

After：

![After 游戏 → 报告切换 1440x1000](after-game-switch-1440x1000.png)

**chunk 失败 → 重试恢复**

Before：

![Before chunk 失败 → 重试恢复 1440x1000](before-chunk-retry-1440x1000.png)

After：

![After chunk 失败 → 重试恢复 1440x1000](after-chunk-retry-1440x1000.png)

**canvas 不可用降级**

Before：

![Before canvas 不可用降级 1440x1000](before-canvas-fallback-1440x1000.png)

After：

![After canvas 不可用降级 1440x1000](after-canvas-fallback-1440x1000.png)

### 窄屏 320×640

| 文件 | PNG | sha256 |
| --- | --- | --- |
| `before-cold-loading-320x640.png` | 640×1280 | `89d166fe07845b5f1bf83adc6f127edcd77567a6dab838033f8a7ee7872f9c44` |
| `after-cold-loading-320x640.png` | 640×1280 | `dd6b97040ba7bffa89e93ce1262016dac43f50913744326cc2b2599425d8be8a` |
| `before-game-switch-320x640.png` | 640×1280 | `26ff55609993c47b1398db8692e07e7f85054f57f48ea424aa53337eeee322cc` |
| `after-game-switch-320x640.png` | 640×1280 | `dd6b97040ba7bffa89e93ce1262016dac43f50913744326cc2b2599425d8be8a` |
| `before-chunk-retry-320x640.png` | 640×1280 | `409db4e137eaeadb36917b364b30e701f3c95edfdc92d70da8c1d245a31f16a1` |
| `after-chunk-retry-320x640.png` | 640×1280 | `6ee75af09120977a8e876ba8533dc30cd290f2884f39cb51129781842fbe7ab5` |
| `before-canvas-fallback-320x640.png` | 640×1280 | `b6fd0c31631026690a92b4be05d96cf61896d9d27f5389a4d65c742456d9ea00` |
| `after-canvas-fallback-320x640.png` | 640×1280 | `982693f9d628ac39bf4f4f56b819152a7c6ac278ce9d903f9fc78e3cfa9cba63` |

**冷启动 loading**

Before：

![Before 冷启动 loading 320x640](before-cold-loading-320x640.png)

After：

![After 冷启动 loading 320x640](after-cold-loading-320x640.png)

**游戏 → 报告切换**

Before：

![Before 游戏 → 报告切换 320x640](before-game-switch-320x640.png)

After：

![After 游戏 → 报告切换 320x640](after-game-switch-320x640.png)

**chunk 失败 → 重试恢复**

Before：

![Before chunk 失败 → 重试恢复 320x640](before-chunk-retry-320x640.png)

After：

![After chunk 失败 → 重试恢复 320x640](after-chunk-retry-320x640.png)

**canvas 不可用降级**

Before：

![Before canvas 不可用降级 320x640](before-canvas-fallback-320x640.png)

After：

![After canvas 不可用降级 320x640](after-canvas-fallback-320x640.png)

## 采集断言

脚本在截图前从真实页面读取 DOM、请求计数与视口信息，任一断言失败就不发布该状态，并删除本次已写出的 PNG 与 `capture-report.json`。

- 通用：页面无 `pageerror`；每个上下文 `matchMedia('(prefers-reduced-motion: reduce)')` 为 true；`scrollY == 0`；`scrollWidth == clientWidth`（无横向溢出）；PNG 尺寸等于视口 × DPR。
- `cold-loading`：Before 恰好 0 个 `.route-loading`、0 个 h1、`#view` 无子元素；After 恰好 1 个 `.route-loading`、`role="status"`、文案含「正在加载战报」，且战报卡尚未出现。
- `game-switch`：先真实加载 `#/games/blank`；Before 在切换后仍保留 `[data-testid="blank-game"]`（1 个）且无 loading；After 的旧游戏 DOM 为 0 个，同时显示同一个 loading 占位。
- `chunk-retry`：首次 `report-page` chunk 请求被中止后，两版都显示中文「战报页面加载失败」错误页与「重试」。Before 点击重试后仍停在同一错误页，document 请求数保持 1；After 点击后发生整页重载，document 请求数变为 2，chunk 可用并恢复为 h1「贪食蛇」+ 1080×1440 canvas 的战报卡。
- `canvas-fallback`：`HTMLCanvasElement.prototype.getContext('2d')` 返回 null。Before 显示中文网络错误页；After 保留 h1「贪食蛇」、结果与两个 CTA，恰好 1 个 `[data-testid="report-text-summary"]`，文字含「主数字 120」「附加数字 4、132」「时间 2026-12-03 21:25」，不含「请检查网络后重试」，且没有 `.route-error`。

## 复现

Before 必须是从任务基线提交导出的 `.plan/` 基线树，After 是当前分支构建：

```bash
rm -rf .plan/plan-665-before
mkdir -p .plan/plan-665-before
git archive f84a56ee | tar -x -C .plan/plan-665-before
git rev-parse HEAD > .plan/plan-665-after-commit
npm run deps:worktree
npm run screenshots:container -- evidence/plan-665-report-states/capture.mjs
```

`git rev-parse HEAD` 把本次采集所用的 HEAD 写入 `.plan/plan-665-after-commit`，`capture-report.json` 的 `afterCommit` 与该值一致；在其它 HEAD 重采时该值会随之变化。上表「对比口径」中的 After 产品提交 `b9f33931fc5e49d463d47fb234bf19a8ce4eb9f7` 仍是固定的产品代码标识，`capture-report.json` 中的 DOM 断言也不随重采改变——之后的提交只改 `evidence/` 与测试，不改变产品代码与 `dist/`。

脚本自行构建基线树与当前树、各自启动 preview、录制 16 张 PNG，并写出 `capture-report.json`（含每次采集的 DOM 指标、document 请求数与 sha256）。容器固定镜像、Chromium 与字体；本目录记录的 `imageDigest` 是本次容器采集所用的固定镜像 pin，宿主直接运行会记为 `host`，与容器采集记录不一致。

## 局限

- PNG 字节受 Chromium、字体与宿主/容器环境影响，本目录记录的是本次容器采集的 sha256；场景、视口与断言保持一致。
- `before-cold-loading` 与 `before-game-switch` 分别对应冷启动空视图和旧游戏 DOM 残留两个缺失行为，二者不是同一个页面状态。
- 本目录只覆盖 #665 t0 的这四组状态；更完整的跨浏览器 / 手机端 e2e 契约由后续子任务负责。
