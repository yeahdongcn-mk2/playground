# PR #1098 评审修复 Before / After：幽灵链接失败态按钮

本目录保存 PR #1098 评审 blocker 的 Before / After 截图：同一失败场景、同一 URL、同一视口、同一主题。

## 对照口径

| 项 | Before | After |
| --- | --- | --- |
| 产品代码 | `cfb12810`（PR #1098 原 head rebase 到 `main` 后、尚未修复的树） | 本修复分支（`src/games/ghost-link-action.ts`、`src/games/ghost-link-action.css` 与对应单测） |
| 场景 | 生产 `createGhostLinkAction` 收到非法 run（`seed: 1.5`），挂进真实 `.zhen-sha-overlay-actions` 结算动作组 | 同一场景 |
| 视口 | 1280×800，DPR 1 | 同左 |
| 主题 / 语言 / 动效 | 深色、`zh-CN`、`reducedMotion: reduce` | 同左 |
| 渲染 | 固定 Playwright 容器内 Chromium headless，真实 `src/styles/app.css` + `src/games/zhen-sha/zhen-sha.css` + 生产 action 模块 | 同左 |

Before 的失败态只设 `button.hidden`，但按钮带着 `.button { display: inline-flex }`，作者样式压过浏览器
UA 的 `[hidden] { display: none }`，所以按钮仍可见、可聚焦；After 在
`src/games/ghost-link-action.css` 增加 `.ghost-link-action__button[hidden] { display: none; }`，按钮才真正退出布局与 tab 顺序。

同一张 After 图也顺带覆盖了评审 nit：非法 run 不再显示“本局录制过长”，而是显示“本局录制无效”。

## 为什么用证据页

`createGhostLinkAction` 目前还没有被结算视图接线（后续任务负责），真实路由上无法触发失败态。
`harness.html` 因此只提供真实的 `.zhen-sha-game` / `.zhen-sha-stage` / `.zhen-sha-overlay-actions`
外壳，再由生产 action 按它文档约定的方式 append 自己；页面、样式、action 模块都来自对应提交，
Before / After 加载同一份 `harness.html` + `harness.ts`，仅产品代码不同。这不是 mockup。

## 浏览器实测

采集脚本在截图前从浏览器读取布局、焦点与失败文案，并把两张图先写到 `.tmp`；只有 Before / After
两个阶段都通过断言后才替换提交的 PNG，所以 After 失败不会留下“新 Before + 旧 After”的混合证据。实测：

| 版本 | 按钮 `display` | 按钮盒子 | 按钮可聚焦 | 状态文案 |
| --- | --- | --- | --- | --- |
| Before（`cfb12810`） | `flex` | 98×61 | 是 | 本局录制过长，无法生成链接 |
| After（本修复） | `none` | 0×0 | 否 | 本局录制无效，无法生成链接 |

两版的失败状态段落都保持可见（`display: block`，208×26）。Before 的按钮虽然 `hidden=true`，却仍然
`display:flex` 且可聚焦，正说明 jsdom 单测无法代替这条浏览器断言。

## 文件与 sha256

| 文件 | 版本 | 视口 / PNG 尺寸 | sha256 |
| --- | --- | --- | --- |
| `before-1280x800.png` | Before（`cfb12810`） | 1280×800 / 1280×800 | `a050ec5251a5d16bf5a1bcff4e54236f9d732744147bf5ea8059fe40073f1e29` |
| `after-1280x800.png` | After（本修复） | 1280×800 / 1280×800 | `4f8a589341e49bc02d8ebb28494a2a55d2a02f24665d3a09541b4c28329189bf` |

![Before：失败态按钮仍可见（display:flex，98×61）且可聚焦](before-1280x800.png)

![After：失败态按钮已隐藏（display:none，0×0），失败文案改为“本局录制无效”](after-1280x800.png)

## 复现

Before 树是该 PR 修复前的同一棵产品树，用 `git archive` 取出后补入共享证据页：

```sh
mkdir -p .plan/plan-1093-before
git archive cfb12810 | tar -x -C .plan/plan-1093-before
ln -s ../../node_modules .plan/plan-1093-before/node_modules
mkdir -p .plan/plan-1093-before/evidence/plan-1093-fix-0
cp evidence/plan-1093-fix-0/harness.html evidence/plan-1093-fix-0/harness.ts \
  .plan/plan-1093-before/evidence/plan-1093-fix-0/
```

After 树就是当前工作树。随后通过固定容器入口一次采集两张图：

```sh
npm run screenshots:container -- evidence/plan-1093-fix-0/capture-failure.mjs
```

脚本会先启动 Before 树的 Vite dev server，断言它的按钮仍可见、可聚焦、失败文案为“过长”并截图；再启动
After 树，断言按钮 `display:none`、盒子为 0×0、不可聚焦且文案为“本局录制无效”并截图。删除 After 的
`[hidden]` 规则会让脚本失败，而不是留下两张看起来一样的图。
