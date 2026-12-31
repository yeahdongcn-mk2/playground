// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REPORT_CARD_HEIGHT,
  REPORT_CARD_WIDTH,
  type ReportCard,
} from '../../src/share/report-card';
import { formatReportTimeLabel as sharedFormatReportTimeLabel } from '../../src/share/report-time';
import {
  createReportSaveAction,
  formatReportTimeLabel,
  type ReportSaveAction,
  type ReportSaveActionDependencies,
} from '../../src/games/report-save-action';

const CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'report-save-action.css'),
  'utf8',
);

/** CSS with comments removed, so prose cannot satisfy a declaration check. */
const CSS_RULES = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

const TIMESTAMP = 1700000000000;
const EXPECTED_FILENAME = `report-card-snake-${TIMESTAMP}.png`;

const CARD: ReportCard = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 12,
  secondaryNumbers: [3, 140],
  timeLabel: '2026-12-04 08:05',
  accent: '#a3e635',
};

/** Capture the error a call throws, failing the test when it does not throw. */
function captureThrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('Expected the call to throw');
}

let fetchSpy: ReturnType<typeof vi.fn>;
let xhrOpenSpy: ReturnType<typeof vi.spyOn>;
let webSocketSpy: ReturnType<typeof vi.fn>;
/** Anchors whose `click()` the action invoked during the current test. */
let clickedAnchors: Array<{
  readonly anchor: HTMLAnchorElement;
  readonly connected: boolean;
  readonly display: string;
  readonly mountedToBody: boolean;
}>;

beforeEach(() => {
  document.body.replaceChildren();
  clickedAnchors = [];

  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
  webSocketSpy = vi.fn();
  vi.stubGlobal('WebSocket', webSocketSpy);

  // jsdom does not own `click` on HTMLAnchorElement; the inherited
  // HTMLElement implementation is the one the anchor invokes.
  vi.spyOn(HTMLElement.prototype, 'click').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this instanceof HTMLAnchorElement) {
      clickedAnchors.push({
        anchor: this,
        connected: this.isConnected,
        display: this.style.display,
        mountedToBody: this.parentElement === document.body,
      });
    }
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

interface FakeCanvasContext {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  globalAlpha: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  beginPath(): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
}

/** Minimal 2D context stub that records every primitive the renderer uses. */
function createFakeContext(calls: string[]): CanvasRenderingContext2D {
  const context: FakeCanvasContext = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save() {
      calls.push('save');
    },
    restore() {
      calls.push('restore');
    },
    scale(x, y) {
      calls.push(`scale:${x},${y}`);
    },
    clearRect(x, y, width, height) {
      calls.push(`clearRect:${x},${y},${width},${height}`);
    },
    fillRect(x, y, width, height) {
      calls.push(`fillRect:${this.fillStyle}:${x},${y},${width},${height}`);
    },
    beginPath() {
      calls.push('beginPath');
    },
    arc(x, y, radius, start, end) {
      calls.push(`arc:${x},${y},${radius},${start},${end}`);
    },
    moveTo(x, y) {
      calls.push(`moveTo:${x},${y}`);
    },
    lineTo(x, y) {
      calls.push(`lineTo:${x},${y}`);
    },
    stroke() {
      calls.push(`stroke:${this.strokeStyle}:${this.lineWidth}`);
    },
    fillText(text, x, y) {
      calls.push(`fillText:${x},${y}:${text}`);
    },
  };
  return context as unknown as CanvasRenderingContext2D;
}

interface FakeCanvas {
  readonly canvas: HTMLCanvasElement;
  readonly requestedSizes: Array<readonly [number, number]>;
  readonly calls: string[];
  /** Complete the pending `toBlob` callback of a manual matrix canvas. */
  release(blob: Blob | null): void;
}

interface FakeCanvasOptions {
  /** Hold `toBlob` until {@link FakeCanvas.release} is called. */
  readonly manual?: boolean;
}

/**
 * Fake offscreen canvas whose `toBlob` encodes the recorded drawing calls. Two
 * exports are byte-identical only when they issued exactly the same primitive
 * calls, and a manual canvas lets a test keep one export in flight.
 */
function createFakeCanvas(options: FakeCanvasOptions = {}): FakeCanvas {
  const calls: string[] = [];
  const context = createFakeContext(calls);
  const requestedSizes: Array<readonly [number, number]> = [];
  let pending: BlobCallback | null = null;

  const canvas = {
    width: 0,
    height: 0,
    getContext(): CanvasRenderingContext2D {
      return context;
    },
    toBlob(callback: BlobCallback, type?: string): void {
      if (options.manual === true) {
        pending = callback;
        return;
      }
      callback(new Blob([calls.join('\n')], { type: type ?? 'image/png' }));
    },
    toDataURL(): string {
      return `data:image/png;base64,${Buffer.from(calls.join('\n')).toString(
        'base64',
      )}`;
    },
  } as unknown as HTMLCanvasElement;

  return {
    canvas,
    requestedSizes,
    calls,
    release(blob) {
      const callback = pending;
      pending = null;
      if (callback === null) {
        throw new Error('the fake canvas has no pending toBlob callback');
      }
      callback(blob);
    },
  };
}

/** Inject one fake canvas while recording every requested export size. */
function useFakeCanvas(
  fixture: FakeCanvas,
): (width: number, height: number) => HTMLCanvasElement {
  return (width, height) => {
    fixture.requestedSizes.push([width, height]);
    return fixture.canvas;
  };
}

function appendAnnouncer(): HTMLElement {
  const announcer = document.createElement('p');
  announcer.setAttribute('aria-live', 'polite');
  document.body.append(announcer);
  return announcer;
}

function mountSaveAction(
  fixture: FakeCanvas,
  overrides: ReportSaveActionDependencies = {},
): {
  readonly action: ReportSaveAction;
  readonly announcer: HTMLElement;
  readonly createObjectURL: ReturnType<typeof vi.fn>;
  readonly revokeObjectURL: ReturnType<typeof vi.fn>;
  readonly blobs: Blob[];
} {
  const announcer = appendAnnouncer();
  const blobs: Blob[] = [];
  const createObjectURL = vi.fn((blob: Blob): string => {
    blobs.push(blob);
    return 'blob:report-save';
  });
  const revokeObjectURL = vi.fn();

  const action = createReportSaveAction(CARD, {
    document,
    announcer,
    now: () => TIMESTAMP,
    createCanvas: useFakeCanvas(fixture),
    createObjectURL,
    revokeObjectURL,
    ...overrides,
  });
  document.body.append(action.element);

  return { action, announcer, createObjectURL, revokeObjectURL, blobs };
}

function expectNoNetwork(): void {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(xhrOpenSpy).not.toHaveBeenCalled();
  expect(webSocketSpy).not.toHaveBeenCalled();
}

/** Let the deferred `setTimeout(revokeObjectURL, 0)` macrotask run. */
function flushMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('formatReportTimeLabel', () => {
  it('re-exports the shared report-time formatter', () => {
    expect(formatReportTimeLabel).toBe(sharedFormatReportTimeLabel);
  });

  it('formats a fixed Date as local YYYY-MM-DD HH:mm, dropping seconds', () => {
    const date = new Date(2026, 11, 4, 8, 5, 59, 999);

    expect(formatReportTimeLabel(date)).toBe('2026-12-04 08:05');
    expect(formatReportTimeLabel(date)).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
    );
  });

  it('pads single-digit months, days, hours and minutes', () => {
    expect(formatReportTimeLabel(new Date(2026, 0, 2, 3, 4))).toBe(
      '2026-01-02 03:04',
    );
  });

  it('is stable across calls and keeps every year at four digits', () => {
    const date = new Date(2026, 5, 30, 23, 59, 30);

    expect(formatReportTimeLabel(date)).toBe('2026-06-30 23:59');
    expect(formatReportTimeLabel(date)).toBe(formatReportTimeLabel(date));
    expect(formatReportTimeLabel(new Date(999, 0, 1, 0, 0))).toBe(
      '0999-01-01 00:00',
    );
  });

  it('falls back to the shared unknown-time label for an invalid Date', () => {
    expect(formatReportTimeLabel(new Date(Number.NaN))).toBe('时间未知');
  });
});

describe('createReportSaveAction contract', () => {
  it('creates a keyboard-focusable button with the save copy and PNG label', () => {
    const { action } = mountSaveAction(createFakeCanvas());

    expect(action.element.className).toContain('report-save-action');
    expect(action.element.dataset.testid).toBe('report-save-action');
    expect(action.button.tagName).toBe('BUTTON');
    expect(action.button.type).toBe('button');
    expect(action.button.textContent).toBe('保存战报');
    expect(action.button.tabIndex).toBe(0);
    expect(action.button.hasAttribute('aria-disabled')).toBe(false);
    expect(action.button.classList.contains('button')).toBe(true);

    const label = action.button.getAttribute('aria-label') ?? '';
    // WCAG 2.5.3: the accessible name must contain the visible label so voice
    // control can activate the button by the text the user sees.
    expect(label).toContain('保存战报');
    expect(label).toContain('下载');
    expect(label).toContain(`${REPORT_CARD_WIDTH}×${REPORT_CARD_HEIGHT}`);
    expect(label).toContain('PNG');
  });

  it('honours an injected document and throws the shared missing-document Error', () => {
    const customDocument = document.implementation.createHTMLDocument('custom');
    const action = createReportSaveAction(CARD, {
      document: customDocument,
    });

    expect(action.element.ownerDocument).toBe(customDocument);
    expect(action.button.ownerDocument).toBe(customDocument);

    vi.stubGlobal('document', undefined);
    const error = captureThrown(() => createReportSaveAction(CARD));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).constructor).toBe(Error);
    expect((error as Error).message).toBe('保存战报需要在浏览器文档中创建');
  });

  it('rejects a non-Document injected document with the shared TypeError', () => {
    const error = captureThrown(() =>
      createReportSaveAction(CARD, {
        document: {} as unknown as Document,
      }),
    );
    expect(error).toBeInstanceOf(TypeError);
    expect((error as TypeError).constructor).toBe(TypeError);
    expect((error as TypeError).message).toBe('Expected a Document.');
  });

  it('keeps a 44px touch target and adds no animation dependency', () => {
    // The global `.button` transition is inherited from the app stylesheet and
    // is not required by this action; this check covers the CSS this module
    // contributes, i.e. that saving does not depend on motion or a media query.
    expect(CSS_RULES).toMatch(
      /\.report-save-action__button\s*\{[^}]*min-width:\s*44px/,
    );
    expect(CSS_RULES).toMatch(
      /\.report-save-action__button\s*\{[^}]*min-height:\s*44px/,
    );
    expect(CSS_RULES).toContain('touch-action: manipulation');
    expect(CSS_RULES).not.toMatch(
      /@keyframes|animation\s*:|transition\s*:|prefers-reduced-motion/,
    );
  });

  it('creates its own polite live region when the caller has no announcer', async () => {
    const fixture = createFakeCanvas();
    const createObjectURL = vi.fn(() => 'blob:own-status');
    const revokeObjectURL = vi.fn();
    const action = createReportSaveAction(CARD, {
      document,
      now: () => TIMESTAMP,
      createCanvas: useFakeCanvas(fixture),
      createObjectURL,
      revokeObjectURL,
    });
    document.body.append(action.element);

    const status = action.element.querySelector<HTMLElement>(
      '[data-testid="report-save-status"]',
    );
    expect(status).not.toBeNull();
    expect(status?.getAttribute('role')).toBe('status');
    expect(status?.getAttribute('aria-live')).toBe('polite');
    expect(status?.getAttribute('aria-atomic')).toBe('true');

    await action.save();

    expect(status?.textContent).toBe('战报已保存');
    await vi.waitFor(() =>
      expect(revokeObjectURL).toHaveBeenCalledTimes(1),
    );
    expectNoNetwork();
  });
});

describe('createReportSaveAction export', () => {
  it('exports a 1080x1440 blob and downloads it under the card file name', async () => {
    const fixture = createFakeCanvas();
    const harness = mountSaveAction(fixture);

    await harness.action.save();

    expect(fixture.requestedSizes).toEqual([
      [REPORT_CARD_WIDTH, REPORT_CARD_HEIGHT],
    ]);
    expect(fixture.canvas.width).toBe(REPORT_CARD_WIDTH);
    expect(fixture.canvas.height).toBe(REPORT_CARD_HEIGHT);
    // The blob bytes are the recorded drawing calls, so a non-empty blob
    // proves the shared renderer actually painted the card.
    expect(fixture.calls.length).toBeGreaterThan(0);

    expect(harness.blobs).toHaveLength(1);
    const blob = harness.blobs[0];
    if (blob === undefined) {
      throw new Error('the action should create exactly one blob');
    }
    expect(blob.size).toBeGreaterThan(0);
    expect(blob.type).toBe('image/png');

    expect(harness.createObjectURL).toHaveBeenCalledTimes(1);
    expect(harness.createObjectURL).toHaveBeenCalledWith(blob);

    expect(clickedAnchors).toHaveLength(1);
    const clicked = clickedAnchors[0];
    if (clicked === undefined) {
      throw new Error('the action should click one download anchor');
    }
    // Unified download contract: the anchor is mounted hidden when clicked and
    // removed afterwards. These expectations also held for the pre-migration
    // inline download, so they pin the shared contract rather than prove that
    // this call site routes through `downloadBlob`; the wiring itself is
    // covered by the separate download-wiring guard.
    expect(clicked.connected).toBe(true);
    expect(clicked.mountedToBody).toBe(true);
    expect(clicked.display).toBe('none');
    expect(clicked.anchor.download).toBe(EXPECTED_FILENAME);
    expect(clicked.anchor.download).toContain(CARD.gameId);
    expect(clicked.anchor.getAttribute('href')).toBe('blob:report-save');
    expect(clicked.anchor.isConnected).toBe(false);

    // The caller's existing announcer receives the success copy; no second
    // live region is created inside the action.
    expect(harness.announcer.textContent).toBe('战报已保存');
    expect(
      harness.action.element.querySelector('[data-testid="report-save-status"]'),
    ).toBeNull();
    expect(harness.action.button.hasAttribute('aria-disabled')).toBe(false);
    expect(harness.action.button.hasAttribute('aria-busy')).toBe(false);
    expectNoNetwork();

    // The release is deferred to the next macrotask so WebKit/Firefox can
    // still read the blob; a synchronous revoke would break the download.
    expect(harness.revokeObjectURL).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1),
    );
    expect(harness.revokeObjectURL).toHaveBeenCalledWith('blob:report-save');
    // Nothing schedules a second release once the first one ran.
    await flushMacrotask();
    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1);
    expectNoNetwork();
  });

  it('exports only once when the button is clicked twice in flight', async () => {
    const fixture = createFakeCanvas({ manual: true });
    const harness = mountSaveAction(fixture);
    const click = (): boolean =>
      harness.action.button.dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      );

    click();
    click();

    expect(fixture.requestedSizes).toHaveLength(1);
    expect(harness.createObjectURL).not.toHaveBeenCalled();
    // The native `disabled` attribute is not used, so a focused button keeps
    // focus during the export; aria-disabled + the guard block the second run.
    expect(harness.action.button.disabled).toBe(false);
    expect(harness.action.button.getAttribute('aria-disabled')).toBe('true');
    expect(harness.action.button.getAttribute('aria-busy')).toBe('true');
    expectNoNetwork();

    fixture.release(new Blob(['png'], { type: 'image/png' }));

    await vi.waitFor(() =>
      expect(harness.announcer.textContent).toBe('战报已保存'),
    );
    expect(fixture.requestedSizes).toHaveLength(1);
    expect(harness.createObjectURL).toHaveBeenCalledTimes(1);
    expect(harness.action.button.hasAttribute('aria-disabled')).toBe(false);
    expect(harness.action.button.hasAttribute('aria-busy')).toBe(false);
    await vi.waitFor(() =>
      expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1),
    );
    expectNoNetwork();
  });

  it('announces a failure and restores the button when the export fails', async () => {
    const announcer = appendAnnouncer();
    const createCanvas = vi.fn(
      () =>
        ({
          width: 0,
          height: 0,
          getContext: () => null,
        }) as unknown as HTMLCanvasElement,
    );
    const createObjectURL = vi.fn(() => 'blob:never');
    const revokeObjectURL = vi.fn();
    const action = createReportSaveAction(CARD, {
      document,
      announcer,
      now: () => TIMESTAMP,
      createCanvas,
      createObjectURL,
      revokeObjectURL,
    });
    document.body.append(action.element);

    await expect(action.save()).resolves.toBeUndefined();

    expect(createCanvas).toHaveBeenCalledTimes(1);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clickedAnchors).toHaveLength(0);
    // Flush the macrotask queue so a wrongly scheduled release cannot hide.
    await flushMacrotask();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(announcer.textContent).toBe('战报保存失败，请重试');
    expect(action.button.hasAttribute('aria-disabled')).toBe(false);
    expect(action.button.hasAttribute('aria-busy')).toBe(false);
    expectNoNetwork();
  });

  it('announces a failure when the object URL cannot be created', async () => {
    const fixture = createFakeCanvas();
    const harness = mountSaveAction(fixture, {
      createObjectURL: vi.fn(() => {
        throw new Error('object URLs unavailable');
      }),
    });

    await expect(harness.action.save()).resolves.toBeUndefined();

    // The blob was exported, but no anchor is clicked and nothing is leaked.
    expect(fixture.requestedSizes).toHaveLength(1);
    expect(clickedAnchors).toHaveLength(0);
    await flushMacrotask();
    expect(harness.revokeObjectURL).not.toHaveBeenCalled();
    expect(harness.announcer.textContent).toBe('战报保存失败，请重试');
    expect(harness.action.button.hasAttribute('aria-disabled')).toBe(false);
    expect(harness.action.button.hasAttribute('aria-busy')).toBe(false);
    expectNoNetwork();
  });

  it('announces a failure through its own live region', async () => {
    const action = createReportSaveAction(CARD, {
      document,
      now: () => TIMESTAMP,
      createCanvas: useFakeCanvas(createFakeCanvas()),
      createObjectURL: () => {
        throw new Error('object URLs unavailable');
      },
      revokeObjectURL: vi.fn(),
    });
    document.body.append(action.element);

    await action.save();

    const status = action.element.querySelector<HTMLElement>(
      '[data-testid="report-save-status"]',
    );
    expect(status?.textContent).toBe('战报保存失败，请重试');
    expect(action.button.hasAttribute('aria-disabled')).toBe(false);
    expectNoNetwork();
  });

  it('revokes the object URL and announces a failure when the click throws', async () => {
    const fixture = createFakeCanvas();
    const harness = mountSaveAction(fixture);
    vi.mocked(HTMLElement.prototype.click).mockImplementation(() => {
      throw new Error('download blocked');
    });

    await expect(harness.action.save()).resolves.toBeUndefined();

    expect(harness.createObjectURL).toHaveBeenCalledTimes(1);
    // The click failed, but the anchor is detached and the URL is still
    // released exactly once, after the macrotask.
    expect(document.querySelectorAll('a')).toHaveLength(0);
    await vi.waitFor(() =>
      expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1),
    );
    expect(harness.revokeObjectURL).toHaveBeenCalledWith('blob:report-save');
    expect(harness.announcer.textContent).toBe('战报保存失败，请重试');
    expect(harness.action.button.hasAttribute('aria-disabled')).toBe(false);
    expect(harness.action.button.hasAttribute('aria-busy')).toBe(false);
    expectNoNetwork();
  });

  it('recovers from a failed export so a retry can succeed', async () => {
    const fixture = createFakeCanvas();
    const brokenCanvas = {
      width: 0,
      height: 0,
      getContext: () => null,
    } as unknown as HTMLCanvasElement;
    let attempt = 0;
    const createCanvas = vi.fn((width: number, height: number) => {
      attempt += 1;
      if (attempt === 1) {
        return brokenCanvas;
      }
      fixture.requestedSizes.push([width, height]);
      return fixture.canvas;
    });
    const harness = mountSaveAction(fixture, { createCanvas });

    await harness.action.save();
    expect(harness.announcer.textContent).toBe('战报保存失败，请重试');
    expect(harness.action.button.hasAttribute('aria-disabled')).toBe(false);
    expect(harness.createObjectURL).not.toHaveBeenCalled();

    await harness.action.save();
    expect(harness.announcer.textContent).toBe('战报已保存');
    expect(harness.createObjectURL).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1),
    );
    expectNoNetwork();
  });
});
