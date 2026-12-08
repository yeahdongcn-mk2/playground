// @vitest-environment jsdom
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import { downloadBlob } from '../../src/share/download-blob';

const OBJECT_URL = 'blob:download-blob';
const FILENAME = 'report-card-snake-1700000000000.png';

interface ClickedAnchor {
  readonly anchor: HTMLAnchorElement;
  readonly connected: boolean;
  readonly href: string | null;
  readonly download: string;
  readonly display: string;
}

interface DownloadHarness {
  readonly createObjectURL: Mock<(blob: Blob) => string>;
  readonly revokeObjectURL: Mock<(url: string) => void>;
  readonly clicked: ClickedAnchor[];
}

/**
 * Seam harness: a real jsdom document, inert object-URL seams and a click spy.
 *
 * The spy stands in for the real click, so jsdom never tries to navigate to
 * the synthetic `blob:` URL, and it records the anchor exactly as it looked at
 * click time (mounted or not, href, download and hidden state).
 */
function installDownloadHarness(
  objectUrl = OBJECT_URL,
  onClick: (anchor: HTMLAnchorElement) => void = () => {},
): DownloadHarness {
  const clicked: ClickedAnchor[] = [];
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => objectUrl);
  const revokeObjectURL = vi.fn<(url: string) => void>();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push({
      anchor: this,
      connected: this.isConnected,
      href: this.getAttribute('href'),
      download: this.download,
      display: this.style.display,
    });
    onClick(this);
  });
  return { createObjectURL, revokeObjectURL, clicked };
}

beforeEach(() => {
  document.body.replaceChildren();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('downloadBlob', () => {
  it('creates one object URL, clicks a mounted hidden anchor and releases it on the next task', () => {
    const harness = installDownloadHarness();
    const blob = new Blob(['pixels'], { type: 'image/png' });

    downloadBlob(blob, FILENAME, {
      document,
      createObjectURL: harness.createObjectURL,
      revokeObjectURL: harness.revokeObjectURL,
    });

    expect(harness.createObjectURL).toHaveBeenCalledTimes(1);
    expect(harness.createObjectURL.mock.calls[0]?.[0]).toBe(blob);
    expect(harness.clicked).toHaveLength(1);

    const clicked = harness.clicked[0];
    if (clicked === undefined) {
      throw new Error('downloadBlob did not click an anchor');
    }
    expect(clicked.connected).toBe(true);
    expect(clicked.href).toBe(OBJECT_URL);
    expect(clicked.download).toBe(FILENAME);
    expect(clicked.display).toBe('none');

    // The anchor is gone once the helper returns; the URL is not.
    expect(clicked.anchor.isConnected).toBe(false);
    expect(document.body.querySelector('a')).toBeNull();
    expect(harness.revokeObjectURL).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);

    vi.runAllTimers();

    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(harness.revokeObjectURL).toHaveBeenCalledWith(OBJECT_URL);
  });

  it('removes the anchor and still releases the URL exactly once when click throws', () => {
    const clickFailure = new Error('click failed');
    const harness = installDownloadHarness(OBJECT_URL, () => {
      throw clickFailure;
    });

    expect(() =>
      downloadBlob(new Blob(['pixels']), FILENAME, {
        document,
        createObjectURL: harness.createObjectURL,
        revokeObjectURL: harness.revokeObjectURL,
      }),
    ).toThrow(clickFailure);

    const clicked = harness.clicked[0];
    expect(clicked?.connected).toBe(true);
    expect(clicked?.anchor.isConnected).toBe(false);
    expect(document.body.querySelector('a')).toBeNull();
    expect(harness.revokeObjectURL).not.toHaveBeenCalled();

    vi.runAllTimers();

    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(harness.revokeObjectURL).toHaveBeenCalledWith(OBJECT_URL);
  });

  it('swallows a throwing revoke on the deferred release', () => {
    const harness = installDownloadHarness();
    harness.revokeObjectURL.mockImplementation(() => {
      throw new Error('revoke failed');
    });

    expect(() =>
      downloadBlob(new Blob(['pixels']), FILENAME, {
        document,
        createObjectURL: harness.createObjectURL,
        revokeObjectURL: harness.revokeObjectURL,
      }),
    ).not.toThrow();
    expect(harness.revokeObjectURL).not.toHaveBeenCalled();

    expect(() => vi.runAllTimers()).not.toThrow();
    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it('throws and creates no anchor when the document seam is null', () => {
    const harness = installDownloadHarness();

    expect(() =>
      downloadBlob(new Blob(['pixels']), FILENAME, {
        document: null,
        createObjectURL: harness.createObjectURL,
        revokeObjectURL: harness.revokeObjectURL,
      }),
    ).toThrow(/document/);

    expect(harness.createObjectURL).not.toHaveBeenCalled();
    expect(harness.clicked).toHaveLength(0);
    expect(document.body.querySelector('a')).toBeNull();
  });

  it('throws and creates no anchor when the createObjectURL seam is null', () => {
    const harness = installDownloadHarness();

    expect(() =>
      downloadBlob(new Blob(['pixels']), FILENAME, {
        document,
        createObjectURL: null,
        revokeObjectURL: harness.revokeObjectURL,
      }),
    ).toThrow(/createObjectURL/);

    expect(harness.clicked).toHaveLength(0);
    expect(harness.revokeObjectURL).not.toHaveBeenCalled();
    expect(document.body.querySelector('a')).toBeNull();
  });

  it('throws and creates no anchor when the revokeObjectURL seam is null', () => {
    const harness = installDownloadHarness();

    expect(() =>
      downloadBlob(new Blob(['pixels']), FILENAME, {
        document,
        createObjectURL: harness.createObjectURL,
        revokeObjectURL: null,
      }),
    ).toThrow(/revokeObjectURL/);

    // All seams are checked before anything is created, so no URL can leak.
    expect(harness.createObjectURL).not.toHaveBeenCalled();
    expect(harness.clicked).toHaveLength(0);
    expect(document.body.querySelector('a')).toBeNull();
  });

  it('throws and creates no anchor when the document global is missing', () => {
    const harness = installDownloadHarness();
    vi.stubGlobal('document', undefined);

    expect(() =>
      downloadBlob(new Blob(['pixels']), FILENAME, {
        createObjectURL: harness.createObjectURL,
        revokeObjectURL: harness.revokeObjectURL,
      }),
    ).toThrow(/document/);

    expect(harness.createObjectURL).not.toHaveBeenCalled();
    expect(harness.clicked).toHaveLength(0);
  });

  it('throws and creates no anchor when the URL global lacks object-URL methods', () => {
    const harness = installDownloadHarness();
    vi.stubGlobal('URL', {});

    expect(() => downloadBlob(new Blob(['pixels']), FILENAME)).toThrow(
      /createObjectURL/,
    );

    expect(harness.clicked).toHaveLength(0);
  });

  it('falls back to the browser globals when the seams are omitted', () => {
    const harness = installDownloadHarness();
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:global');
    const revokeObjectURL = vi.fn<(url: string) => void>();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    downloadBlob(new Blob(['pixels']), FILENAME);

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const clicked = harness.clicked[0];
    expect(clicked?.connected).toBe(true);
    expect(clicked?.href).toBe('blob:global');
    expect(clicked?.download).toBe(FILENAME);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.runAllTimers();

    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:global');
  });
});
