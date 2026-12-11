# #1051 社交预览图证据（1200×630）

## 结论

`public/social-preview.png` 是从生产构建的大厅路由 `/` 真实截取的 1200×630
首屏，作为 `index.html` 的 `og:image` / `twitter:image` 来源（元数据接线由
本计划的 t1 负责）。它是实际页面捕获，不是示意图，也不是 mockup：没有手绘、
拼贴或单独合成的画面，每个像素都来自仓库实际运行的大厅页面。

![1200×630 大厅社交预览图（真实捕获，非 mockup）](../../public/social-preview.png)

## 捕获场景

| 项 | 值 |
| --- | --- |
| 页面 | `/`（生产构建 `dist/`，由 `vite preview` 提供） |
| 浏览器 | 固定 Playwright 捕获容器内的 Chromium（只支持 Chromium，拒绝 WebKit 标志） |
| 视口 | 1200×630，DPR 1 |
| 主题 / 动效 | 深色主题；`prefers-reduced-motion: reduce` |
| 截图范围 | 视口截图（`fullPage: false`），只取大厅首屏 |
| 稳定化 | 等待字体、共享页眉 `.site-header` 合成与大厅 hero 动画状态稳定，再用两帧一致门截取 |
| 输出 | `public/social-preview.png` |

捕获环境（容器日志中的指纹）：

- Playwright 镜像：`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`
- Playwright 1.64.1 / Chromium 156.0.8078.80 / Node v26.13.0
- `capture-env: source=container target=desktop dpr=1 platform=linux/amd64`
  （完整字体与 EGL 指纹见容器捕获日志 `test-results/capture-container/`）

脚本路径：`evidence/plan-1051/capture-social-preview.mjs`。它通过
`--print-capture-targets` 声明 `desktop` 目标和自带的默认预览端口 4360，
容器入口据此注入 `CAPTURE_TARGET` / `PREVIEW_PORT`。

脚本只捕获 Chromium，并拒绝 `--webkit`、`--webkit-narrow`、
`--webkit-narrow-before` 等 WebKit 标志（直接非零退出）；其他未知参数同样
拒绝。这样不会再出现「声明为 desktop、实际却用 WebKit 渲染」的指纹错配。

## 重拍命令

```bash
npm run build && npm run screenshots:container -- evidence/plan-1051/capture-social-preview.mjs
```

只有这条容器命令产生的字节才是提交的证据；直接跑宿主 `node` 只适合调试。

## 文件与校验

| 文件 | 尺寸 | 说明 |
| --- | --- | --- |
| `public/social-preview.png` | 1200×630 | 真实大厅首屏捕获 |
| `evidence/plan-1051/capture-social-preview.mjs` | — | 捕获脚本 |

`tests/unit/social-preview-image.test.ts` 直接读取 PNG 的 IHDR，断言尺寸恰为
1200×630，并把提交字节的 SHA-256 / 大小与本 README 的记录对齐；它同时固定
捕获配置（视口、DPR 1、深色主题、reduced motion、视口截图、两帧稳定门、
等待大厅 hero 渲染），
并通过 `--print-capture-targets` 校验脚本声明（`desktop`、
`social-preview.png` 输出文件名和自带默认端口），以及 WebKit 标志会被拒绝。

PNG SHA-256：`d02dcaa104db29dc6e5e2b5cb8c1af04c08e2fd0f1d1845befee0249147d0072`
（276189 字节）。同一固定容器内连续重拍两次，字节完全一致。

## 变更前证据

本任务新增社交预览图。仓库此前没有 `public/social-preview.png`，也没有任何
社交预览图，因此没有可截取的变更前图像。这不是遗漏的 Before，而是该资源此前
不存在；本任务的视觉证据只能记录为「无旧图」，不能伪造一张旧截图充数。

## 为什么不是 mockup

- 像素来源：脚本在固定 Playwright 容器内打开生产构建的 `/`，截取真实 DOM
  的视口首屏；没有使用设计稿、画布绘制或图片拼接。
- 可重拍：上面的容器命令可以重新生成同一场景的 PNG，脚本还声明了容器所需的
  capture target 与预览端口。
- 可校验：测试直接解析提交 PNG 的 IHDR，而不是检查一份手写的元数据。
