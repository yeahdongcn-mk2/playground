# #1716 子任务 t2：双人视图响应式样式与 CSS 守卫 Before / After 证据

本目录记录 Issue #1716 子任务 t2 的证据。该子任务只向
`src/games/snake/snake.css` 新增双人视图样式并新增 `duel-view-css.test.ts`
守卫；双人 DOM 接线属于后续子任务 t3，`snake-view.ts` 在本任务前后都没有
引用 `DUEL_CLASS_NAMES` / `DUEL_TEST_IDS`，因此所有页面的用户可见结果没有变化。

## 对比口径

| 项 | Before（baseline） | After（changed revision） |
| --- | --- | --- |
| 产品提交 | `6586a9bcfbc6b2866da544942f120e2d15c808ef`（`main`） | `d3019d5f86e1576e6abf456fb50fd7428bfa4336`（本子任务产品提交） |
| 样式文件 | [snake.css @ 6586a9bc](https://github.com/yeahdongcn-mk2/playground/blob/6586a9bcfbc6b2866da544942f120e2d15c808ef/src/games/snake/snake.css) | [snake.css @ d3019d5f](https://github.com/yeahdongcn-mk2/playground/blob/d3019d5f86e1576e6abf456fb50fd7428bfa4336/src/games/snake/snake.css) |
| 双人 DOM 接线 | [snake-view.ts @ 6586a9bc](https://github.com/yeahdongcn-mk2/playground/blob/6586a9bcfbc6b2866da544942f120e2d15c808ef/src/games/snake/snake-view.ts) 无 `snake-duel` 引用 | 同左（t3 才接线） |
| 场景 | `#/games/snake` 普通开局入口、单人局与结算遮罩 | 同左 |
| 视口 / 主题 | 1440×1000 与 320×640，深色主题 | 同左 |

Before 与 After 在相同场景、视口和主题下的渲染结果逐像素一致：新增的
`.snake-duel-*` 选择器在两版均未匹配任何 DOM 元素，因此没有可拍摄的
“After 新画面”，也不伪造 Before/After 截图。用户可见变化：无。

## 守卫与验证

`src/games/snake/duel-view-css.test.ts` 读取 `snake.css` 并用可证伪断言钉住：

- 双人入口在 1440×1000 可见，在 320×640、Pixel 7（412×915）、iPhone SE
  （375×667）及宽屏粗指针下隐藏（`display: none`）；
- `DUEL_CLASS_NAMES` 的 16 个类名与 `DUEL_TEST_IDS` 的 15 个 testid 均有样式定义；
- 入口、结算「再来一局 / 返回大厅」与暂停 / 重开按钮 `min-height ≥ 44px`；
- HUD 标签与分数可见、可收缩且使用等宽数字；
- 320px 下所有双人层 `min-width: 0`、HUD/结算动作栅格为
  `minmax(0, 1fr)`、结算卡片宽度 `min(360px, 100%)`，且没有固定宽度超过 320px；
- 结算层沿用单人终局遮罩的 `position: fixed` 可滚动约定；
- 复用现有断点 `@media (max-width: 560px)`、
  `@media (hover: none) and (pointer: coarse)` 与现有 CSS 变量。

本分支在固定 Playwright 容器内通过：

- `npm run typecheck`、`npm run lint`
- `npm run test:unit`（365 files / 7595 passed / 2 skipped，含新增 10 条 CSS 守卫）
- `npm run build`、`npm run check:budget`（CSS 27.44 KB gzip，预算内）
- `npm run check:budget-docs`、`npm run check:score-baseline`

由于 `snake.css` 内容变化会改变构建产物文件名哈希并影响入口 / 全部 JS 体积数字，
本任务同时把 `README.md`、`docs/framework.md` 第 14 节与
`docs/score-baseline.json` 的实测数字同步到当前构建；单测计数行按仓库约定留给
CI 生成，未在本分支修改。
