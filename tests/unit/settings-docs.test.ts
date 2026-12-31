import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the settings documentation contract (Issue #2032 t1,
 * extended by the clear-local-data close-out in Issue #2138 / subtask t0).
 *
 * The three-source contract is intentionally split by location: README.md
 * must keep the user-facing settings entry, keys, defaults, invalid-value
 * fallback, network/account limits, save round trip, clear-local-data facts
 * and Before/After evidence index; docs/framework.md must keep the
 * GameServices/audio/motion/route/clear-local-data details; src/core/game.ts
 * must keep the mount-time reduceMotion comment.
 *
 * `collectProblems()` is the single checker. The mutation cases at the bottom
 * delete or alter each required fact and prove the checker fails, so a
 * rewritten document cannot silently drop one of the guarantees. The
 * forbidden-fact cases below additionally reject stale statements that are
 * contradicted by the merged implementation.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

const README = read('README.md');
const FRAMEWORK = read('docs/framework.md');
const GAME_SOURCE = read('src/core/game.ts');

type TargetId =
  | 'readmeOverview'
  | 'readmeSave'
  | 'readmeVerification'
  | 'readmeLimits'
  | 'frameworkContract'
  | 'frameworkRoutes'
  | 'frameworkSettings'
  | 'frameworkAudio'
  | 'frameworkMotion'
  | 'frameworkTextScale'
  | 'frameworkCoverage'
  | 'gameServices';

type DocKey = 'readme' | 'framework' | 'gameSource';

interface Docs {
  readonly readme: string;
  readonly framework: string;
  readonly gameSource: string;
}

interface TargetSpec {
  readonly id: TargetId;
  readonly label: string;
  readonly doc: DocKey;
  readonly start: string;
  readonly end: string;
}

const TARGET_SPECS: readonly TargetSpec[] = [
  {
    id: 'readmeOverview',
    label: 'README「游戏与框架总览」',
    doc: 'readme',
    start: '## 游戏与框架总览',
    end: '\n## ',
  },
  {
    id: 'readmeSave',
    label: 'README「存档导出与导入」',
    doc: 'readme',
    start: '## 存档导出与导入',
    end: '\n## ',
  },
  {
    id: 'readmeVerification',
    label: 'README「验证」',
    doc: 'readme',
    start: '## 验证',
    end: '\n## ',
  },
  {
    id: 'readmeLimits',
    label: 'README「已知限制」',
    doc: 'readme',
    start: '## 已知限制',
    end: '\n## ',
  },
  {
    id: 'frameworkContract',
    label: 'docs/framework.md 第 4 节',
    doc: 'framework',
    start: '## 4. 游戏契约',
    end: '\n## ',
  },
  {
    id: 'frameworkRoutes',
    label: 'docs/framework.md 第 5 节',
    doc: 'framework',
    start: '## 5. 生命周期与路由',
    end: '\n## ',
  },
  {
    id: 'frameworkSettings',
    label: 'docs/framework.md 5.2 设置页',
    doc: 'framework',
    start: '### 5.2 设置页（`#/settings`）',
    end: '\n## ',
  },
  {
    id: 'frameworkAudio',
    label: 'docs/framework.md「音效（core/audio.ts）」',
    doc: 'framework',
    start: '### 音效（`core/audio.ts`）',
    end: '\n### ',
  },
  {
    id: 'frameworkMotion',
    label: 'docs/framework.md「动画偏好与根属性」',
    doc: 'framework',
    start: '### 动画偏好与根属性（`settings.motion` / `src/app/app.ts`）',
    end: '\n### ',
  },
  {
    id: 'frameworkTextScale',
    label: 'docs/framework.md「正文大小与根属性」',
    doc: 'framework',
    start: '### 正文大小与根属性（`settings.textScale` / `src/app/app.ts`）',
    end: '\n### ',
  },
  {
    id: 'frameworkCoverage',
    label: 'docs/framework.md 12.1 节',
    doc: 'framework',
    start: '### 12.1 浏览器覆盖与真实 iOS 限制',
    end: '\n## ',
  },
  {
    id: 'gameServices',
    label: 'src/core/game.ts GameServices',
    doc: 'gameSource',
    start: 'export interface GameServices {',
    end: '\n}',
  },
];

const TARGET_SPEC_BY_ID = new Map(
  TARGET_SPECS.map((spec) => [spec.id, spec] as const),
);

const README_OVERVIEW_FACTS = [
  '顶栏「设置」入口',
  '`data-testid="enter-settings"`',
  '进入 `#/settings` 设置页',
  '四项设置',
  '音量 0–100',
  '动画「跟随系统」/「始终减弱」',
  '（默认跟随系统，既有行为不变）',
  '与音效开关',
  '正文大小「标准」/「大」/「特大」（默认标准）',
  '`playground:v1:settings.volume`（默认 `100`）',
  '`playground:v1:settings.motion`（默认 `system`）',
  '`playground:v1:settings.sound`（默认 `on`）',
  '`playground:v1:settings.textScale`（默认 `normal`）',
  '缺失或非法值回退默认且不写回脏值',
  '改动即时生效并在刷新后保持',
  '全程无网络、无账号',
  '存档导出 / 导入往返后设置同样立即生效',
  '设置页另有「本机数据」卡',
  '`data-testid="settings-reset"` 按钮「清空本机数据」',
  '可一键清空本机数据',
  '只清本机 `localStorage` 的 `playground:v1:` 前缀且不清 Service Worker 缓存',
  '以 `aria-expanded` 标记 `data-testid="settings-reset-confirm"` 二次确认区',
  '说明会删除本机最高分、战绩册、每日打卡、成就、幽灵、未完成续玩与设置且不碰其他应用数据',
  '`settings-reset-confirm-yes`「确认清空」',
  '`SettingsPageOptions.clearLocalData` 注入回调',
  '`src/share/local-data-reset.ts` 共享契约',
  '调用一次并立即禁用',
  '成功由 `role="status"` 的 `settings-reset-status` 播报已清空条数',
  '立即恢复默认值（音效 on / 音量 100 / 动画 system / 正文大小 标准）且同步外壳（顶栏喇叭按钮、`html[data-motion]` 与 `html[data-text-scale]`）',
  '失败由 `role="alert"` 的 `settings-reset-alert` 播报失败',
  '`settings-reset-cancel`「取消」或 Escape 只收起确认区并把焦点归还 `settings-reset`',
  '取消 / Escape 不删任何键',
  '确认前不调用清空或删除任何键',
  '全程不刷新、不导航、不发网络请求',
  '不新增存储键或网络请求',
  '主题 / 键位自定义仍不做',
] as const;

const README_SAVE_FACTS = [
  '导入成功后设置页的动画偏好、音效开关、音量与正文大小',
  '`playground:v1:settings.motion` / `settings.sound` / `settings.volume` / `settings.textScale`',
  '立即生效，无需刷新',
] as const;

const README_VERIFICATION_FACTS = [
  '`#/settings` 闭环',
  '默认音效 on / 音量 100 / 动画 system',
  '`playground:v1:settings.volume` / `settings.motion` / `settings.sound`',
  '顶栏 `sound-toggle` 的 `aria-pressed` 与 `settings-sound` 双向同步',
  'Before/After 真实截图证据索引',
  '[docs/screenshots/README.md](docs/screenshots/README.md)',
  '「设置页与顶栏设置入口 Before/After 来源（Issue #2030 / 子任务 t0）」',
  '「设置页默认态与调整后状态 Before/After 来源（Issue #2031 / 子任务 t2）」',
  '「设置页「清空本机数据」Before/After 来源（Issue #2135 / 子任务 t0）」',
  '[evidence/plan-2029/README.md](evidence/plan-2029/README.md)',
  '[evidence/plan-2030/README.md](evidence/plan-2030/README.md)',
  '[evidence/plan-2031/README.md](evidence/plan-2031/README.md)',
  '[evidence/plan-2051/README.md](evidence/plan-2051/README.md)',
  '[evidence/plan-2135/README.md](evidence/plan-2135/README.md)（设置页清空本机数据）',
  '`tests/unit/settings-docs.test.ts`',
  '`GameServices.reduceMotion` 注释',
  '取消 / Escape 不删任何键',
  '正文大小档位（`html[data-text-scale]` 与 16 / 20 / 24 px 根字号）由 `src/app/app.test.ts` 与 `tests/unit/settings-page.test.ts` 单测断言',
  '立即恢复设置页默认值（音效 on / 音量 100 / 动画 system / 正文大小 标准）与顶栏 `sound-toggle` 同步',
  '`html[data-motion]` 清空后立即回到 `system` 与 `html[data-text-scale]` 清空后立即回到 `normal` 仅由 `src/app/app.test.ts` 单测断言（e2e 未覆盖这两个属性）',
  '不新增存储键或网络请求',
  '清空本机数据只清本机 `localStorage` 的 `playground:v1:` 前缀且不清 Service Worker 缓存',
  '确认前等待 Service Worker 就绪并预置一个带已知内容的标记 Cache Storage 缓存，记录 `caches.keys()` 与标记缓存内容，断言取消 / Escape、确认后与刷新后缓存清单和标记缓存内容保持不变',
  '默认值音效开 / 音量 100 / 动画跟随系统 / 正文大小标准并即时同步外壳',
  '主题 / 键位自定义仍不做',
] as const;

const README_LIMITS_FACTS = [
  '设置（音量 0–100、动画跟随系统 / 始终减弱、音效开关、正文大小标准 / 大 / 特大）',
  '`playground:v1:settings.volume` / `settings.motion` / `settings.sound` / `settings.textScale`',
  '默认值依次为 `100` / `system` / `on` / `normal`',
  '缺失或非法值回退默认且不写回',
  '默认跟随系统的既有行为不变',
  '系统 `prefers-reduced-motion: reduce` 命中时才减弱动画',
  '没有账号、云同步或跨设备自动同步',
  '「导出存档 / 导入存档」往返并在导入后立即生效',
  '全程无网络请求',
  '清空本机数据只清本机 `localStorage` 的 `playground:v1:` 前缀且不清 Service Worker 缓存',
  '不触碰其他应用数据',
  '需二次确认、不提供撤销',
  '确认前不删键，取消 / Escape 不删任何键并只收起确认区、把焦点归还入口',
  '确认后立即恢复默认值音效开 / 音量 100 / 动画跟随系统 / 正文大小标准并同步外壳',
  '不新增存储键或网络请求',
  '主题 / 键位自定义仍不做',
] as const;

const FRAMEWORK_CONTRACT_FACTS = [
  '`playground:v1:settings.volume`：音量 0–100 的十进制整数',
  '默认 `100`；缺失、空串、前导零、空白、正负号、小数、指数、越界或非整数等非法值回退 `100`，只读回退、不写回。',
  '`playground:v1:settings.motion`：`system` 或 `reduce`，默认 `system`（跟随系统）；缺失或其它非法值回退 `system`。',
  '`playground:v1:settings.textScale`：`normal`、`large` 或 `xlarge`，默认 `normal`（标准），三档分别对应根字号 16 / 20 / 24 px',
  '缺失、空串或其它非法值回退 `normal`，只读回退、不写回，且不删除键',
  '`playground:v1:settings.sound`：`on` 或 `off`，默认 `on`；缺失或其它非法值回退 `on`。',
  '`GameServices.reduceMotion` 是每次进入游戏挂载时按当前 `settings.motion` 与 `matchMedia(\'(prefers-reduced-motion: reduce)\')` 重新计算的生效减弱动画值',
  '`settings.motion === \'reduce\'`，或 `settings.motion === \'system\'` 且媒体查询命中时为 `true`，否则为 `false`',
  "每次挂载按当前 settings.motion 与 matchMedia('(prefers-reduced-motion: reduce)') 重新计算的生效减弱动画值",
  '`GameServices.audio` 的发声增益按当前有效音量缩放到 `gain × volume / 100`',
  '`volume` 为 `0` 时 0 静音',
] as const;

const FRAMEWORK_ROUTE_FACTS = [
  '- `#/settings`：设置页；顶栏「设置」入口进入，也接受 `#settings`、尾部斜杠或查询串，入口与契约见 5.2。',
  '### 5.2 设置页（`#/settings`）',
] as const;

const FRAMEWORK_SETTINGS_FACTS = [
  '顶栏 `.site-nav` 的 `data-testid="enter-settings"`「设置」链接经 `settingsHref()` 指向 `#/settings`',
  '`#/setting`、`#/settings/extra` 等相似路径仍显示可恢复的未知路由错误页',
  '设置页由外壳懒加载 `src/app/settings-page.ts`（配套 `settings-page.css`），不进入首屏入口块',
  '**默认值与即时生效**',
  '四项设置默认值依次为音量 `100`（`playground:v1:settings.volume`，0–100）、动画 `system`「跟随系统」（`settings.motion`，`system` / `reduce`）、音效 `on`（`settings.sound`，`on` / `off`）与正文大小 `normal`「标准」（`settings.textScale`，`normal` / `large` / `xlarge`，对应根字号 16 / 20 / 24 px）',
  '缺失或非法值按第 4 节设置契约回退默认且不写回脏值',
  '设置页当前提供音量、动画与音效控件，只经共享 `SettingsService` 与 `AudioService` 读写',
  '音量滑杆（`settings-volume`）在 `input` / `change` 时调用 `SettingsService.setVolume` 与 `AudioService.setVolume`',
  '下一次发声即按 `gain × volume / 100` 生效，`0` 静音',
  '音效开关（`settings-sound`）写入 `settings.sound` 并同步 `AudioService`',
  '动画单选（`settings-motion-system` / `settings-motion-reduce`）调用 `SettingsService.setMotion`',
  'App 订阅后立即刷新 `html[data-motion]` 与 7 处 `html[data-motion="reduce"]` CSS 覆盖',
  '四项改动当场生效并在刷新后保持',
  '设置页当前尚未提供正文大小控件，档位由共享设置契约、`html[data-text-scale]` 与 16 / 20 / 24 px 根字号生效',
  '**顶栏与设置页双向同步**',
  '顶栏 `sound-toggle` 与设置页 `settings-sound` 共用同一个 `SettingsService`',
  '点顶栏切换会调用 `SettingsService.setSound`',
  '订阅同时更新顶栏 `aria-pressed` / `aria-label` / `title`、`AudioService` 启用状态与设置页开关',
  '在设置页切换也会经同一订阅回写顶栏按钮',
  '**存档导入后即时同步**',
  'App 调用 `SettingsService.refresh()` 只读重读当前有效设置并通知订阅者',
  '立即更新 `html[data-motion]`、`html[data-text-scale]`、顶栏 `sound-toggle` 与 `AudioService.syncEnabled`',
  '音量在下一次发声按新值生效',
  '刷新路径不写回省略或非法的 `settings.sound` / `settings.motion` / `settings.volume` / `settings.textScale`',
  '**本机数据清空**',
  '设置页提供「本机数据」卡',
  '`data-testid="settings-reset"`「清空本机数据」按钮可一键清空本机数据，用 `aria-expanded` 标记 `data-testid="settings-reset-confirm"` 二次确认区',
  '说明会删除本机最高分、战绩册、每日打卡、成就、幽灵、未完成续玩与设置且不碰其他应用数据',
  '`settings-reset-confirm-yes`「确认清空」经可选的 `SettingsPageOptions.clearLocalData` 回调',
  '`src/share/local-data-reset.ts` 的共享 `resetLocalData` 契约',
  '禁止自行枚举 / 删除 `localStorage` 或复制前缀规则',
  '调用一次并立即禁用',
  '成功由 `role="status"` 的 `settings-reset-status` 播报已清空条数',
  '立即恢复默认值（音效 on / 音量 100 / 动画 system / 正文大小 标准）且同步外壳（`html[data-motion]`、`html[data-text-scale]`、顶栏 `sound-toggle` 与 `AudioService`）',
  '失败由 `role="alert"` 的 `settings-reset-alert` 播报失败',
  '取消按钮 `settings-reset-cancel`「取消」或 Escape 只收起确认区并把焦点归还 `settings-reset`',
  '取消 / Escape 不删任何键',
  '确认前不调用清空或删除任何键，全程不刷新页面、不导航、不发网络请求',
  '不新增存储键或网络请求',
  '清空只删本机 `localStorage` 的 `playground:v1:` 前缀且不清 Service Worker 缓存',
  '外壳接线已由 #2136 合入',
  '`SettingsPageOptions.clearLocalData` 经 `src/app/app.ts` 调用共享 `resetLocalData`，成功后只读 `SettingsService.refresh()` 同步默认值与外壳（不写回默认键，也不刷新、不导航）',
  '触发 / 确认 / 取消按钮命中区均 ≥44×44 CSS px',
  '320×640 无横向滚动，确认区不遮挡现有控件且焦点顺序自然',
  'dispose 后移除 `keydown` 监听、退订 `SettingsService` 并忽略后续事件',
  '**无网络 / 无账号**',
  '全程零 `fetch` / XHR / WebSocket，不需要账号',
  '只读写本机 `localStorage` 的 `playground:v1:settings.*` 键',
  '清空本机数据另经共享 `local-data-reset` 契约处理 `playground:v1:` 命名空间',
  '主题 / 键位自定义仍不做',
  '`tests/unit/settings-page.test.ts`、`tests/unit/local-data-reset.test.ts`、`src/share/settings.test.ts`、`src/core/settings.test.ts`、`src/core/audio.test.ts` 与 `src/app/app.test.ts`',
  '`tests/unit/settings-docs.test.ts` 守卫本小节、第 4 / 9 节与 `README.md` 的设置文档事实',
] as const;

const FRAMEWORK_AUDIO_FACTS = [
  '四个用户设置键的完整名称是 `playground:v1:settings.sound`（默认 `on`，只接受 `on` / `off`，缺失或其它非法值回退 `on`）、`playground:v1:settings.volume`（默认 `100`，0–100 整数，缺失或非法值回退 `100`）、`playground:v1:settings.motion`（默认 `system`，只接受 `system` / `reduce`，缺失或其它非法值回退 `system`）与 `playground:v1:settings.textScale`（默认 `normal`，只接受 `normal` / `large` / `xlarge`，缺失或其它非法值回退 `normal`）',
  '解析器只读、不写回脏值，写入经 `SettingsService` 规范化为 `on` / `off`、0–100 整数或 `normal` / `large` / `xlarge`',
  '音量每次 `play()` 都从存储读取当前有效值',
  '实际增益按 `gain × volume / 100` 缩放（`gain` 为 tone 的基准增益）',
  '`volume = 50` 时增益减半',
  '`volume = 0` 时 0 静音：直接静音且不创建振荡器',
  '`setVolume(value)` 规范化并写入 `settings.volume`，下一次发声立即生效',
] as const;

const FRAMEWORK_MOTION_FACTS = [
  '生效动画值的唯一口径是 `resolveReduceMotion({ motion: settings.motion, systemPrefersReducedMotion: matchMedia(\'(prefers-reduced-motion: reduce)\').matches })`',
  '`settings.motion === \'reduce\'`，或 `settings.motion === \'system\'` 且系统媒体查询命中时为减弱',
  '缺省与非法存储值按 `system` 回退，默认行为与改造前一致',
  '根容器选定为 `<html>`（`document.documentElement`），根属性 `html[data-motion]` 在生效值为减弱时写 `"reduce"`（`html[data-motion="reduce"]`）、非减弱时写 `"system"`（`html[data-motion="system"]`）；该属性与 `html[data-text-scale]` 是外壳仅有的两个根属性，不新增其它属性或存储键',
  '设置页与 `#/settings` 的路由契约（默认值、即时生效、顶栏 `sound-toggle` 与 `settings-sound` 双向同步、存档导入后即时同步）见 5.2',
  "设置页调用共享 `SettingsService.setMotion('system' | 'reduce')` 经 App 订阅即时刷新根属性，选择「始终减弱」时即使系统未开启减弱也命中 `html[data-motion=\"reduce\"]` 的 7 处 CSS 覆盖",
  '`GameServices.reduceMotion` 在每次进入游戏挂载时从当前设置与 `matchMedia` 重新计算',
  'CSS 侧保留系统 `@media (prefers-reduced-motion: reduce)` 作为基线，并在全部 7 个现有媒体块后追加等价的 `html[data-motion="reduce"]` 覆盖',
  '`src/styles/app.css`',
  '`src/app/about-page.css`',
  '`src/app/achievements-page.css`',
  '`src/app/ghosts-page.css`',
  '`src/games/minesweeper/minesweeper.css`',
  '`src/games/minesweeper/online/client/board.css`',
  '`src/games/zhen-sha/zhen-sha.css`',
] as const;

const FRAMEWORK_TEXT_SCALE_FACTS = [
  '生效正文大小由 `parseTextScaleSetting(settings.textScale)` 归一化',
  '合法值仅 `normal` / `large` / `xlarge`，默认 `normal`',
  '缺失、空串或非法值回退 `normal`，只读回退、不写回、不删键',
  '`TEXT_SCALE_ROOT_FONT_PX` 把三档集中映射为 `16` / `20` / `24` CSS px',
  '`html[data-text-scale="normal" | "large" | "xlarge"]`',
  '`normal` 与当前 16px 行为逐项一致',
  '在启动、设置变化、`refresh()` 与清空本机数据后把生效档位写到 `html[data-text-scale]`（默认也写 `normal`）',
  '设置页当前尚未提供正文大小控件',
  '`src/styles/app.css`',
] as const;

const FRAMEWORK_COVERAGE_FACTS = [
  '确认前等待 Service Worker 就绪并预置一个带已知内容的标记 Cache Storage 缓存，记录 `caches.keys()` 与标记缓存内容，断言取消 / Escape、确认后与刷新后缓存清单和标记缓存内容保持不变',
] as const;

const GAME_SERVICES_FACTS = [
  '每次挂载按当前 settings.motion 与 matchMedia(\'(prefers-reduced-motion: reduce)\') 重新计算的生效减弱动画值。',
  'readonly reduceMotion: boolean;',
] as const;

interface RequiredFact {
  readonly target: TargetId;
  readonly text: string;
}

function factsFor(target: TargetId, facts: readonly string[]): RequiredFact[] {
  return facts.map((text) => ({ target, text }));
}

const REQUIRED_FACTS: readonly RequiredFact[] = [
  ...factsFor('readmeOverview', README_OVERVIEW_FACTS),
  ...factsFor('readmeSave', README_SAVE_FACTS),
  ...factsFor('readmeVerification', README_VERIFICATION_FACTS),
  ...factsFor('readmeLimits', README_LIMITS_FACTS),
  ...factsFor('frameworkContract', FRAMEWORK_CONTRACT_FACTS),
  ...factsFor('frameworkRoutes', FRAMEWORK_ROUTE_FACTS),
  ...factsFor('frameworkSettings', FRAMEWORK_SETTINGS_FACTS),
  ...factsFor('frameworkAudio', FRAMEWORK_AUDIO_FACTS),
  ...factsFor('frameworkMotion', FRAMEWORK_MOTION_FACTS),
  ...factsFor('frameworkTextScale', FRAMEWORK_TEXT_SCALE_FACTS),
  ...factsFor('frameworkCoverage', FRAMEWORK_COVERAGE_FACTS),
  ...factsFor('gameServices', GAME_SERVICES_FACTS),
];

/**
 * Stale statements that the merged implementation contradicts. The guard
 * fails when any of them reappears in its target section.
 */
const FORBIDDEN_FACTS: readonly RequiredFact[] = [
  { target: 'frameworkSettings', text: '本任务不改' },
  { target: 'frameworkSettings', text: '供 #2136 接线外壳刷新' },
  { target: 'frameworkSettings', text: '设置页新增「本机数据」卡' },
  { target: 'frameworkSettings', text: 'src/share/local-data-reset.test.ts' },
  {
    target: 'readmeVerification',
    text: '同步外壳（顶栏 `sound-toggle` 与 `html[data-motion]`）',
  },
];

const ORIGINAL_DOCS: Docs = {
  readme: README,
  framework: FRAMEWORK,
  gameSource: GAME_SOURCE,
};

function docText(docs: Docs, doc: DocKey): string {
  if (doc === 'readme') return docs.readme;
  if (doc === 'framework') return docs.framework;
  return docs.gameSource;
}

function withDocText(docs: Docs, doc: DocKey, text: string): Docs {
  return {
    readme: doc === 'readme' ? text : docs.readme,
    framework: doc === 'framework' ? text : docs.framework,
    gameSource: doc === 'gameSource' ? text : docs.gameSource,
  };
}

/** `target` body, or `null` when its start or end marker is missing. */
function targetBody(docs: Docs, spec: TargetSpec): string | null {
  const source = docText(docs, spec.doc);
  const start = source.indexOf(spec.start);
  if (start < 0) return null;
  const end = source.indexOf(spec.end, start + spec.start.length);
  if (end < 0) return null;
  return source.slice(start, end);
}

/**
 * Every documented settings fact that is missing, plus missing/moved section
 * markers. Returns an empty list only for a complete, consistent document set.
 */
function collectProblems(docs: Docs): string[] {
  const problems: string[] = [];
  const bodies = new Map<TargetId, string>();
  for (const spec of TARGET_SPECS) {
    const body = targetBody(docs, spec);
    if (body === null) {
      problems.push(
        `${spec.label} 缺少小节标记「${spec.start}」或结束标记「${spec.end}」`,
      );
      bodies.set(spec.id, '');
      continue;
    }
    bodies.set(spec.id, body);
  }
  for (const fact of REQUIRED_FACTS) {
    const spec = TARGET_SPEC_BY_ID.get(fact.target);
    const label = spec?.label ?? fact.target;
    const body = bodies.get(fact.target) ?? '';
    if (!body.includes(fact.text)) {
      problems.push(`${label} 缺少必需事实：${fact.text}`);
    }
  }
  for (const fact of FORBIDDEN_FACTS) {
    const spec = TARGET_SPEC_BY_ID.get(fact.target);
    const label = spec?.label ?? fact.target;
    const body = bodies.get(fact.target) ?? '';
    if (body.includes(fact.text)) {
      problems.push(`${label} 仍包含过期表述：${fact.text}`);
    }
  }
  return problems;
}

/** Remove every occurrence of one fact from the document that owns it. */
function removeFact(docs: Docs, fact: RequiredFact): Docs {
  const spec = TARGET_SPEC_BY_ID.get(fact.target);
  if (spec === undefined) {
    throw new Error(`unknown target: ${fact.target}`);
  }
  const source = docText(docs, spec.doc);
  const next = source.replaceAll(fact.text, '');
  if (next === source) {
    throw new Error(`${spec.label} 没有找到要删除的事实：${fact.text}`);
  }
  return withDocText(docs, spec.doc, next);
}

/** Replace one documented string in the document that owns the target. */
function replaceFact(
  docs: Docs,
  target: TargetId,
  search: string,
  replacement: string,
): Docs {
  const spec = TARGET_SPEC_BY_ID.get(target);
  if (spec === undefined) {
    throw new Error(`unknown target: ${target}`);
  }
  const source = docText(docs, spec.doc);
  const next = source.replaceAll(search, replacement);
  if (next === source) {
    throw new Error(`${spec.label} 没有找到要修改的文字：${search}`);
  }
  return withDocText(docs, spec.doc, next);
}

describe('设置文档守卫：当前文档', () => {
  it('keeps every required README, framework and GameServices fact', () => {
    expect(collectProblems(ORIGINAL_DOCS)).toEqual([]);
  });

  it('keeps exactly one 5.2 settings-page subsection in framework section 5', () => {
    const lines = FRAMEWORK.split(/\r?\n/u);
    const count = lines.filter(
      (line) => line.trim() === '### 5.2 设置页（`#/settings`）',
    ).length;
    expect(count).toBe(1);
  });

  it('keeps all seven CSS override paths inside the motion subsection', () => {
    const spec = TARGET_SPEC_BY_ID.get('frameworkMotion');
    if (spec === undefined) {
      throw new Error('missing frameworkMotion spec');
    }
    const body = targetBody(ORIGINAL_DOCS, spec);
    expect(body).not.toBeNull();
    for (const path of [
      'src/styles/app.css',
      'src/app/about-page.css',
      'src/app/achievements-page.css',
      'src/app/ghosts-page.css',
      'src/games/minesweeper/minesweeper.css',
      'src/games/minesweeper/online/client/board.css',
      'src/games/zhen-sha/zhen-sha.css',
    ]) {
      expect(body, `motion 小节应列出 ${path}`).toContain(`\`${path}\``);
    }
  });
});

describe('设置文档守卫：逐项删除必需事实时失败', () => {
  for (const fact of REQUIRED_FACTS) {
    it(`删除 ${fact.target} 必需事实「${fact.text.slice(0, 28)}」时守卫失败`, () => {
      const mutated = removeFact(ORIGINAL_DOCS, fact);
      const problems = collectProblems(mutated);
      expect(
        problems.some((problem) => problem.includes(fact.text)),
        `删除「${fact.text}」后守卫不应通过`,
      ).toBe(true);
    });
  }
});

describe('设置文档守卫：改值或改路径时失败', () => {
  it('改动 README 默认音量时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'readmeOverview',
      '（默认 `100`）',
      '（默认 `99`）',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('改动 framework 音量非法值回退时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'frameworkContract',
      '非法值回退 `100`',
      '非法值回退 `0`',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('改动音量缩放公式时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'frameworkAudio',
      'gain × volume / 100',
      'gain × volume / 50',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('改动 #/settings 路由条目时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'frameworkRoutes',
      '- `#/settings`：设置页',
      '- `#/setting`：设置页',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('改动存档导入后的设置刷新入口时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'frameworkSettings',
      '`SettingsService.refresh()`',
      '`SettingsService.reload()`',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('改动 README 证据索引链接时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'readmeVerification',
      '[evidence/plan-2030/README.md](evidence/plan-2030/README.md)',
      '[evidence/plan-2030/README.md](evidence/plan-2030/other.md)',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('改动 GameServices.reduceMotion 注释的挂载口径时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'gameServices',
      '每次挂载',
      '仅首次挂载',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('把清空本机数据改成清空整个 localStorage 时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'readmeOverview',
      '只清本机 `localStorage` 的 `playground:v1:` 前缀且不清 Service Worker 缓存',
      '清空整个 `localStorage` 且清空 Service Worker 缓存',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('改成清空 Service Worker 缓存时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'frameworkSettings',
      '不清 Service Worker 缓存',
      '同时清空 Service Worker 缓存',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('把取消 / Escape 改成会删除键值时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'readmeLimits',
      '取消 / Escape 不删任何键',
      '取消 / Escape 会删除部分键',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('改动清空后默认值（音效 on / 音量 100 / 动画 system / 正文大小 标准）时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'readmeOverview',
      '（音效 on / 音量 100 / 动画 system / 正文大小 标准）',
      '（音效 off / 音量 50 / 动画 reduce / 正文大小 大）',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('改动默认值音效开 / 音量 100 / 动画跟随系统 / 正文大小标准的中文表述时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'readmeLimits',
      '默认值音效开 / 音量 100 / 动画跟随系统 / 正文大小标准',
      '默认值音效开 / 音量 50 / 动画跟随系统 / 正文大小标准',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('把主题 / 键位自定义改成已支持时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'frameworkSettings',
      '主题 / 键位自定义仍不做',
      '主题 / 键位自定义已支持',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('把一键清空本机数据改成两步清空时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'frameworkSettings',
      '一键清空本机数据',
      '两步清空本机数据',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('把不新增存储键或网络请求改成新增时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'readmeOverview',
      '不新增存储键或网络请求',
      '新增存储键与网络请求',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('把 local-data-reset 测试写回不存在的 src/share 路径时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'frameworkSettings',
      'tests/unit/local-data-reset.test.ts',
      'src/share/local-data-reset.test.ts',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('把 e2e 写成断言 html[data-motion] 同步时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'readmeVerification',
      '`html[data-motion]` 清空后立即回到 `system` 与 `html[data-text-scale]` 清空后立即回到 `normal` 仅由 `src/app/app.test.ts` 单测断言（e2e 未覆盖这两个属性）',
      '同步外壳（顶栏 `sound-toggle` 与 `html[data-motion]`）',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('把正文大小默认值改成 large 时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'frameworkContract',
      '默认 `normal`（标准）',
      '默认 `large`（标准）',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('把正文大小根字号映射改成 16 / 18 / 20 px 时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'frameworkTextScale',
      '`16` / `20` / `24` CSS px',
      '`16` / `18` / `20` CSS px',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('把根属性写成 data-font-size 时失败', () => {
    const mutated = replaceFact(
      ORIGINAL_DOCS,
      'frameworkTextScale',
      'html[data-text-scale]',
      'html[data-font-size]',
    );
    expect(collectProblems(mutated).length).toBeGreaterThan(0);
  });

  it('把外壳接线写成 #2136 尚未合入或本任务不改时失败', () => {
    const pending = replaceFact(
      ORIGINAL_DOCS,
      'frameworkSettings',
      '外壳接线已由 #2136 合入',
      '外壳接线待 #2136 完成',
    );
    expect(collectProblems(pending).length).toBeGreaterThan(0);

    const stale = replaceFact(
      ORIGINAL_DOCS,
      'frameworkSettings',
      '**本机数据清空**',
      '**本机数据清空**（`src/app/app.ts` 本任务不改）',
    );
    expect(
      collectProblems(stale).some((problem) => problem.includes('本任务不改')),
    ).toBe(true);
  });
});
