/**
 * About page (`#/about`).
 *
 * This module starts as the page's public shell: {@link renderAboutPage}
 * returns one detached section plus the document title the shell should use.
 * The framework explanation, quick-start steps and next-game placeholder move
 * here in a later task, so the skeleton deliberately renders no content yet.
 *
 * The page must stay free of storage, clock and network access, and the shell
 * reaches it only through `import('./about-page')` so it never enters the
 * entry chunk.
 */

/** Page heading; the shell appends its own `· Playground Arcade` suffix. */
export const ABOUT_PAGE_TITLE = '这个街机厅是怎么造的';

/** The created page and the document title it asks the shell to display. */
export interface RenderedAboutPage {
  /** Page content; the later content task grows this empty section. */
  readonly element: HTMLElement;
  /** Title without the `· Playground Arcade` suffix. */
  readonly title: string;
}

/**
 * Render the about page into a detached element.
 *
 * The skeleton renders one empty `data-testid="about-page"` section so the
 * shell's lazy dispatch, loading, failure and route-switch contracts are
 * settled before any content lands; it reads and writes nothing.
 */
export function renderAboutPage(): RenderedAboutPage {
  if (typeof document === 'undefined') {
    throw new Error('关于页需要在浏览器文档中渲染');
  }
  const section = document.createElement('section');
  section.className = 'about-page';
  section.setAttribute('data-testid', 'about-page');
  return { element: section, title: ABOUT_PAGE_TITLE };
}
