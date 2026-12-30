/**
 * About page (`#/about`).
 *
 * The page is the single home of the developer-facing material: what the
 * shared framework provides, the three-step quick start, and the "your game"
 * placeholder card. The lobby only links here, so this page owns the data it
 * renders instead of importing the lobby module: an about-page data change
 * must not pull the hub (or its stored-progress wiring) into the lazy chunk.
 *
 * The page is a pure projection: a static template built into one detached
 * section. It takes no options, reads no storage, clock or network, and
 * installs no globals, so the same call always renders the same markup.
 *
 * The shell reaches this module only through `import('./about-page')`; the
 * page-level stylesheet imported below therefore rides with the lazy chunk and
 * never enters the entry bundle. The block internals reuse the shared classes
 * from `src/styles/app.css` (`.section`, `.section-heading`, `.feature-grid`,
 * `.feature-card`, `.steps`, `.code-card`, `.game-card--placeholder` and
 * `.button`); the local stylesheet only carries page-level layout.
 */

import { escapeHtml } from '../core/dom';
import {
  buttonMarkup,
  cardMarkup,
  requireDocument,
} from './page-shared';
import './about-page.css';

/** Page heading; the shell appends its own `· Playground Arcade` suffix. */
export const ABOUT_PAGE_TITLE = '这个街机厅是怎么造的';

/** Public repository the framework guide and the code live in. */
const GITHUB_URL = 'https://github.com/yeahdongcn-mk2/playground';

/** Authoritative framework guide linked from the quick start. */
const FRAMEWORK_DOC_URL = `${GITHUB_URL}/blob/main/docs/framework.md`;

/**
 * The six things the shared framework provides.
 *
 * The list is local rather than imported from `hub.ts`: the lobby no longer
 * carries a copy, and this page is the only home of the explanation. The list
 * stays local so the lazy chunk does not depend on the shell's lobby module.
 */
const FRAMEWORK_FEATURES = [
  {
    index: '01',
    title: '主循环与场景',
    body: '自研 Canvas 2D 运行时统一接管 update 循环与场景生命周期，随游戏按需加载；页面隐藏时主循环休眠。',
  },
  {
    index: '02',
    title: '资源加载',
    body: '资源放在 public/games/<id>/，由场景 preload 统一加载；失败时保留可玩的回退画面。',
  },
  {
    index: '03',
    title: '输入统一',
    body: '方向键 / WASD、鼠标、触屏共用一套方向判定与边界钳制，游戏只实现自己的手势。',
  },
  {
    index: '04',
    title: '渲染适配',
    body: '容器尺寸驱动的 RESIZE 缩放 + ResizeObserver，桌面、平板、手机共用一块自适应画布。',
  },
  {
    index: '05',
    title: '页面壳',
    body: 'Hash 路由、加载 / 错误态、音效开关、存储服务与可访问性约定都由共享外壳提供。',
  },
  {
    index: '06',
    title: '2D / 3D 扩展',
    body: '契约与引擎无关：2D 使用自研 Canvas 2D 运行时或原生 DOM，3D 预留给 Three.js；新游戏只需要一个 mount()。',
  },
] as const;

/** The three quick-start steps, mirroring README's command section. */
const QUICK_START_STEPS = [
  { title: '安装', body: '需要 Node.js 22.12+、24+ 或 26+。' },
  { title: '启动', body: 'Vite 开发服务器默认在 5173 端口。' },
  { title: '构建', body: '先跑类型检查，再产出静态 dist/。' },
] as const;

/** The created page and the document title it asks the shell to display. */
export interface RenderedAboutPage {
  /** Page content, already containing exactly one `h1`. */
  readonly element: HTMLElement;
  /** Title without the `· Playground Arcade` suffix. */
  readonly title: string;
}

/** One feature card; every field comes from the static list above. */
function featureCardMarkup(feature: (typeof FRAMEWORK_FEATURES)[number]): string {
  return cardMarkup({
    tag: 'article',
    className: 'feature-card',
    content: `
          <span class="feature-index" aria-hidden="true">${escapeHtml(feature.index)}</span>
          <h3>${escapeHtml(feature.title)}</h3>
          <p>${escapeHtml(feature.body)}</p>
        `,
  });
}

/** The three numbered steps and their one-line descriptions. */
function quickStartStepsMarkup(): string {
  return QUICK_START_STEPS.map(
    (step) =>
      `<li><strong>${escapeHtml(step.title)}</strong><span>${escapeHtml(step.body)}</span></li>`,
  ).join('');
}

/**
 * The "next game" placeholder card, reusing the shared `.game-card` classes
 * from `src/styles/app.css` so it keeps the game-grid card vocabulary.
 */
function nextGamePlaceholderMarkup(): string {
  return cardMarkup({
    tag: 'article',
    className: 'game-card game-card--placeholder',
    testId: 'about-next-game',
    attributes: { 'aria-label': '更多游戏即将加入' },
    content: `
          <div class="game-card-art game-card-art--placeholder" aria-hidden="true">
            <span class="placeholder-grid"></span>
            <span class="placeholder-plus">+</span>
          </div>
          <div class="game-card-body">
            <p class="game-card-genre">下一款</p>
            <h3>你的游戏 <span>Your Game</span></h3>
            <p>实现 GameModule、注册元数据，然后让想法直接跑起来。2D 与 3D 共用同一套外壳。</p>
            <p class="game-card-cta game-card-cta--muted">等待接入</p>
          </div>
        `,
  });
}

/**
 * Render the about page into a detached element.
 *
 * The caller mounts `element` and uses `title` for the document title. The
 * renderer touches nothing but the document it creates: no storage, clock,
 * network or global game state, so two calls are deep-equal projections of the
 * same static content.
 */
export function renderAboutPage(): RenderedAboutPage {
  const doc = requireDocument(undefined, '关于页');
  const section = doc.createElement('section');
  section.className = 'about-page';
  section.setAttribute('data-testid', 'about-page');
  section.setAttribute('aria-labelledby', 'about-title');
  section.innerHTML = `
    <header class="about-page__header">
      <p class="panel-kicker">ABOUT · 关于</p>
      <h1 id="about-title">${escapeHtml(ABOUT_PAGE_TITLE)}</h1>
      <p class="about-page__lede">
        六款游戏共用同一套路由、加载态、存储与音效外壳，引擎只在进入对应游戏时按需加载；
        这里说明外壳替游戏做了什么，以及怎样把下一款游戏接进来。
      </p>
    </header>

    <section class="section" id="about-features" data-testid="about-features"
      aria-labelledby="about-features-title">
      <div class="section-heading">
        <div>
          <p class="panel-kicker">FRAMEWORK</p>
          <h2 id="about-features-title">共享框架做了什么</h2>
        </div>
        <p>引擎无关的外壳 + 按需加载的引擎适配层。新增游戏不需要改核心层。</p>
      </div>
      <div class="feature-grid">
        ${FRAMEWORK_FEATURES.map(featureCardMarkup).join('')}
      </div>
    </section>

    <section class="section section--split" id="about-start" data-testid="about-quick-start"
      aria-labelledby="about-start-title">
      <div>
        <p class="panel-kicker">QUICK START</p>
        <h2 id="about-start-title">三步跑起来</h2>
        <ol class="steps">
          ${quickStartStepsMarkup()}
        </ol>
        <p class="section-note">
          接入新游戏的契约、目录约定与 3D 扩展路径见
          <a href="${FRAMEWORK_DOC_URL}" target="_blank" rel="noreferrer">框架使用说明</a>。
        </p>
      </div>
      <div class="code-card">
        <div class="code-card-bar" aria-hidden="true"><span></span><span></span><span></span></div>
        <pre><code><span class="code-comment"># 安装依赖</span>
npm install

<span class="code-comment"># 本地开发</span>
npm run dev

<span class="code-comment"># 类型检查 + 生产构建</span>
npm run build</code></pre>
      </div>
    </section>

    <section class="section about-page__next" id="about-next" data-testid="about-next"
      aria-labelledby="about-next-title">
      <div class="section-heading">
        <div>
          <p class="panel-kicker">NEXT</p>
          <h2 id="about-next-title">下一款 你的游戏</h2>
        </div>
        <p>实现 GameModule、注册元数据，然后让想法直接跑起来。2D 与 3D 共用同一套外壳。</p>
      </div>
      <div class="game-grid">
        ${nextGamePlaceholderMarkup()}
      </div>
    </section>

    <footer class="about-page__footer">
      ${buttonMarkup({
        content: '返回大厅',
        className: 'about-page__home',
        href: '#/',
        testId: 'about-home',
      })}
    </footer>
  `;

  return { element: section, title: ABOUT_PAGE_TITLE };
}
