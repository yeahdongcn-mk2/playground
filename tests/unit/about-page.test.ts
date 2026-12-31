// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ABOUT_PAGE_TITLE,
  renderAboutPage,
  type RenderedAboutPage,
} from '../../src/app/about-page';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');
const PAGE_SOURCE = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'about-page.ts'),
  'utf8',
);
const PAGE_CSS = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'about-page.css'),
  'utf8',
);
const FRAMEWORK_DOC_URL =
  'https://github.com/yeahdongcn-mk2/playground/blob/main/docs/framework.md';

/** The six framework feature titles, in the order the cards must render. */
const FEATURE_TITLES = [
  '主循环与场景',
  '资源加载',
  '输入统一',
  '渲染适配',
  '页面壳',
  '2D / 3D 扩展',
];

function render(): RenderedAboutPage {
  return renderAboutPage();
}

function byTestId(root: ParentNode, testId: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (element === null) {
    throw new Error(`missing [data-testid="${testId}"]`);
  }
  return element;
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('about page', () => {
  it('renders one titled page section', () => {
    const page = render();

    expect(page.element.tagName).toBe('SECTION');
    expect(page.element.className).toBe('about-page');
    expect(page.element.getAttribute('data-testid')).toBe('about-page');
    expect(page.title).toBe(ABOUT_PAGE_TITLE);

    const headings = page.element.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe(ABOUT_PAGE_TITLE);
    expect(headings[0]?.id).toBe('about-title');
    expect(page.element.getAttribute('aria-labelledby')).toBe('about-title');

    // The shared page header renders the lede as one normalized line; lock the
    // rendered copy so a template refactor cannot silently change the DOM text.
    expect(page.element.querySelector('.about-page__lede')?.textContent).toBe(
      '六款游戏共用同一套路由、加载态、存储与音效外壳，引擎只在进入对应游戏时按需加载；这里说明外壳替游戏做了什么，以及怎样把下一款游戏接进来。',
    );
  });

  it('renders the six shared-framework feature cards in order', () => {
    const page = render();
    const block = byTestId(page.element, 'about-features');

    expect(block.querySelector('h2')?.textContent).toBe('共享框架做了什么');
    expect(block.querySelector('.panel-kicker')?.textContent).toBe('FRAMEWORK');

    const cards = Array.from(block.querySelectorAll<HTMLElement>('.feature-card'));
    expect(cards).toHaveLength(6);
    expect(cards.map((card) => card.querySelector('.feature-index')?.textContent)).toEqual([
      '01',
      '02',
      '03',
      '04',
      '05',
      '06',
    ]);
    expect(cards.map((card) => card.querySelector('h3')?.textContent)).toEqual(
      FEATURE_TITLES,
    );
    for (const card of cards) {
      expect((card.querySelector('p')?.textContent ?? '').trim()).not.toBe('');
    }
  });

  it('renders the three quick-start steps, the code card and the framework guide link', () => {
    const page = render();
    const block = byTestId(page.element, 'about-quick-start');

    expect(block.querySelector('h2')?.textContent).toBe('三步跑起来');
    expect(block.querySelector('.panel-kicker')?.textContent).toBe('QUICK START');

    const steps = Array.from(block.querySelectorAll<HTMLElement>('ol.steps > li'));
    expect(steps).toHaveLength(3);
    expect(steps.map((step) => step.querySelector('strong')?.textContent)).toEqual([
      '安装',
      '启动',
      '构建',
    ]);
    expect(steps.map((step) => step.querySelector('span')?.textContent)).toEqual([
      '需要 Node.js 22.12+、24+ 或 26+。',
      'Vite 开发服务器默认在 5173 端口。',
      '先跑类型检查，再产出静态 dist/。',
    ]);

    const code = block.querySelector('.code-card pre')?.textContent ?? '';
    expect(code).toContain('npm install');
    expect(code).toContain('npm run dev');
    expect(code).toContain('npm run build');

    const guide = block.querySelector<HTMLAnchorElement>('a');
    expect(guide).not.toBeNull();
    expect(guide?.getAttribute('href')).toBe(FRAMEWORK_DOC_URL);
    expect(guide?.getAttribute('target')).toBe('_blank');
    expect(guide?.getAttribute('rel')).toBe('noreferrer');
    expect(guide?.textContent?.trim()).toBe('框架使用说明');
  });

  it('renders the next-game placeholder card', () => {
    const page = render();
    const block = byTestId(page.element, 'about-next');

    expect(block.querySelector('h2')?.textContent).toBe('下一款 你的游戏');
    // The page-level stylesheet narrows this block's `.game-grid` to one
    // card-sized column; the hook must be on the rendered section or the lone
    // placeholder card silently stretches across the whole page.
    expect(block.classList.contains('about-page__next')).toBe(true);
    expect(PAGE_CSS).toContain('.about-page__next .game-grid');

    const card = byTestId(block, 'about-next-game');
    expect(card.classList.contains('game-card')).toBe(true);
    expect(card.classList.contains('game-card--placeholder')).toBe(true);
    expect(card.getAttribute('aria-label')).toBe('更多游戏即将加入');
    expect(card.querySelector('.game-card-genre')?.textContent).toBe('下一款');
    expect(card.querySelector('h3')?.textContent).toContain('你的游戏');
    expect(card.textContent).toContain('等待接入');
  });

  it('ends with a single return-to-lobby link', () => {
    const page = render();

    const homeLinks = page.element.querySelectorAll<HTMLAnchorElement>('a[href="#/"]');
    expect(homeLinks).toHaveLength(1);
    expect(homeLinks[0]?.getAttribute('data-testid')).toBe('about-home');
    expect(homeLinks[0]?.textContent?.trim()).toBe('返回大厅');
    expect(homeLinks[0]?.classList.contains('button')).toBe(true);

    const footer = page.element.querySelector('footer.about-page__footer');
    expect(footer).not.toBeNull();
    expect(footer?.contains(homeLinks[0] ?? null)).toBe(true);
  });

  it('renders the same static projection without storage, clock or network', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');
    const now = vi.spyOn(Date, 'now');
    const fetchSpy = vi.fn();
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const xhrSend = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const socketArgs: unknown[][] = [];
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal(
      'WebSocket',
      class FakeWebSocket {
        constructor(...args: unknown[]) {
          socketArgs.push(args);
        }
      },
    );

    const first = render();
    const second = render();

    // A pure projection: the same call renders byte-identical markup.
    expect(first.element.innerHTML).toBe(second.element.innerHTML);

    expect(getItem).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
    expect(xhrSend).not.toHaveBeenCalled();
    expect(socketArgs).toEqual([]);

    // Positive controls: the spies observe real calls after the render, so the
    // empty lists above are not dead wrappers.
    window.localStorage.setItem('about-probe', '1');
    window.localStorage.removeItem('about-probe');
    expect(setItem).toHaveBeenCalledWith('about-probe', '1');
    expect(removeItem).toHaveBeenCalledWith('about-probe');
    expect(Date.now()).not.toBeNaN();
    expect(now).toHaveBeenCalled();
  });

  it('reuses the shared document, card, button and template helpers', () => {
    for (const helper of [
      'requireDocument',
      'cardMarkup',
      'homeButtonMarkup',
      'pageElement',
    ]) {
      expect(
        PAGE_SOURCE,
        `about-page should import shared ${helper}`,
      ).toMatch(
        new RegExp(
          `import\\s*\\{[^}]*\\b${helper}\\b[^}]*\\}\\s*from\\s*'\\./page-shared'`,
        ),
      );
      expect(
        PAGE_SOURCE,
        `about-page should call shared ${helper}`,
      ).toMatch(new RegExp(`\\b${helper}\\s*\\(`));
      expect(
        PAGE_SOURCE,
        `about-page should not keep a local ${helper}`,
      ).not.toMatch(
        new RegExp(`\\b(?:function|const|let|var)\\s+${helper}\\b`),
      );
    }
    // The document guard, feature/game cards and return-to-lobby link must come
    // from page-shared instead of a local duplicate template.
    expect(PAGE_SOURCE).not.toMatch(/\btypeof\s+document\b/);
    expect(PAGE_SOURCE).not.toMatch(/<article\b/);
    expect(PAGE_SOURCE).not.toMatch(/<a\s+class="button\b/);
    // Both external links reuse the shared URL constants instead of keeping
    // their own copies of the repository or framework-guide URL.
    expect(PAGE_SOURCE).toMatch(
      /import\s*\{[^}]*\bFRAMEWORK_DOC_URL\b[^}]*\}\s*from\s*'\.\/page-shared'/,
    );
    expect(PAGE_SOURCE).not.toContain('https://github.com/yeahdongcn-mk2/playground');
    expect(PAGE_SOURCE).not.toMatch(/\bconst\s+(?:GITHUB_URL|FRAMEWORK_DOC_URL)\b/);
  });

  it('fails with the page-specific error when no browser document exists', () => {
    vi.stubGlobal('document', undefined);
    expect(() => render()).toThrow('关于页需要在浏览器文档中渲染');
  });

  it('keeps the page logic free of storage, clock and network access', () => {
    // The page-level stylesheet rides with the lazy chunk; the shell's shared
    // stylesheet does not carry about-page layout.
    expect(PAGE_SOURCE).toMatch(/^import '\.\/about-page\.css';$/m);
    expect(PAGE_CSS).toContain('.view--about');
    expect(PAGE_CSS).toContain('.about-page');

    // A source-level guard complements the runtime spies: a future edit must
    // not reintroduce any of these APIs, including a `new Date()` the spy on
    // `Date.now` would miss.
    for (const forbidden of [
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bDate\b/,
      /\bperformance\.now\b/,
      /\bfetch\s*\(/,
      /\bXMLHttpRequest\b/,
      /\bWebSocket\b/,
    ]) {
      expect(PAGE_SOURCE, `about-page.ts must not reference ${forbidden}`).not.toMatch(
        forbidden,
      );
    }
  });
});
