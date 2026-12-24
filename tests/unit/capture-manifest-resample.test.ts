import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import {
  MANIFEST_CAPTURE_ATTEMPTS,
  captureManifestedScreenshot,
  expectedCaptureSha256,
} from '../../scripts/lib/capture-runtime.mjs';
import type { ScreenshotSha256Manifest } from '../../scripts/lib/screenshot-sha256.mjs';

const NAME = 'after-2048-gameover-webkit.png';
const EXPECTED = sha256('canonical png bytes');

function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function bytesFor(label: string): Buffer {
  return Buffer.from(label);
}

function manifestWith(sha: string): ScreenshotSha256Manifest {
  return {
    environment: {
      source: 'container',
      target: 'webkit',
      dpr: 2,
      platform: 'docker',
      image: {
        repository: 'mcr.microsoft.com/playwright',
        tag: 'v1.64.1-noble',
        digest: 'sha256:' + 'a'.repeat(64),
      },
      egl: { EGL_PLATFORM: 'surfaceless' },
      fonts: [],
    },
    captures: [
      {
        file: NAME,
        sha256: sha,
        command: 'npm run screenshots:container -- screenshots:2048:webkit',
        provenance: {
          container: 'mcr.microsoft.com/playwright:v1.64.1-noble@sha256:' + 'a'.repeat(64),
          captureCommit: 'b'.repeat(40),
        },
      },
    ],
  } as ScreenshotSha256Manifest;
}

interface SamplePage {
  page: Page;
  close: ReturnType<typeof vi.fn>;
}

/** A page double the helper only closes; the capture seams are injected. */
function samplePage(): SamplePage {
  const close = vi.fn(async () => {});
  return { page: { close } as unknown as Page, close };
}

/** Collect the pages a resample run opens, in order. */
function pageFactory(): { openPage: () => Promise<Page>; pages: SamplePage[] } {
  const pages: SamplePage[] = [];
  return {
    pages,
    openPage: async () => {
      const created = samplePage();
      pages.push(created);
      return created.page;
    },
  };
}

describe('expectedCaptureSha256', () => {
  it('returns the sha256 recorded for the file', () => {
    expect(expectedCaptureSha256(NAME, { manifest: manifestWith(EXPECTED) })).toBe(
      EXPECTED,
    );
  });

  it('returns null for an unrecorded file and a missing manifest', () => {
    expect(
      expectedCaptureSha256('after-hub-webkit.png', {
        manifest: manifestWith(EXPECTED),
      }),
    ).toBeNull();
    expect(expectedCaptureSha256(NAME, { manifest: null })).toBeNull();
  });
});

describe('captureManifestedScreenshot', () => {
  it('writes the first sample that matches the recorded sha256', async () => {
    const page = pageFactory();
    const prepare = vi.fn(async () => {});
    const write = vi.fn(async () => {});
    const captureBytes = vi
      .fn()
      .mockResolvedValueOnce(bytesFor('wrong header variant'))
      .mockResolvedValueOnce(bytesFor('wrong overlay variant'))
      .mockResolvedValueOnce(bytesFor('canonical png bytes'));
    const log = { warn: vi.fn() };

    await captureManifestedScreenshot({
      name: NAME,
      engine: 'webkit',
      openPage: page.openPage,
      prepare,
      captureBytes,
      write,
      expectedSha256: EXPECTED,
      log,
    });

    // Two wrong variants were discarded, one fresh page each, and only the
    // matched bytes reached the writer.
    expect(prepare).toHaveBeenCalledTimes(3);
    expect(captureBytes).toHaveBeenCalledTimes(3);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(
      page.pages[2]?.page,
      bytesFor('canonical png bytes'),
    );
    expect(log.warn).toHaveBeenCalledTimes(2);
    // Every sampled page is closed, including the matching one after writing.
    for (const created of page.pages) {
      expect(created.close).toHaveBeenCalledTimes(1);
    }
  });

  it('returns the matched sample from prepare and writes the canonical bytes once', async () => {
    const page = pageFactory();
    const samples = [
      { probe: { status: 'wrong' }, errors: ['transient'] },
      { probe: { status: 'canonical' }, errors: [] },
    ];
    let prepared = 0;
    const prepare = vi.fn(() => samples[prepared++] ?? samples[0]);
    const captureBytes = vi
      .fn()
      .mockResolvedValueOnce(bytesFor('wrong header variant'))
      .mockResolvedValueOnce(bytesFor('canonical png bytes'));
    const write = vi.fn(async () => {});
    const log = { warn: vi.fn() };

    const sample = await captureManifestedScreenshot({
      name: NAME,
      engine: 'webkit',
      openPage: page.openPage,
      prepare,
      captureBytes,
      write,
      expectedSha256: EXPECTED,
      log,
    });

    expect(sample).toEqual({ probe: { status: 'canonical' }, errors: [] });
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(prepare).toHaveBeenNthCalledWith(2, page.pages[1]?.page);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(
      page.pages[1]?.page,
      bytesFor('canonical png bytes'),
    );
    expect(log.warn).toHaveBeenCalledTimes(1);
    for (const created of page.pages) {
      expect(created.close).toHaveBeenCalledTimes(1);
    }
  });

  it('returns the equivalent-raster sample without writing the committed evidence', async () => {
    const page = pageFactory();
    const equivalentBytes = bytesFor('byte-stable equivalent raster');
    const equivalentSha256 = sha256(equivalentBytes);
    const prepared = { probe: { gameStatus: 'running' }, errors: [] };
    const prepare = vi.fn(async () => prepared);
    const write = vi.fn(async () => {});
    const log = { warn: vi.fn(), log: vi.fn() };

    const sample = await captureManifestedScreenshot({
      name: NAME,
      engine: 'webkit',
      openPage: page.openPage,
      prepare,
      captureBytes: async () => equivalentBytes,
      equivalentSha256s: [equivalentSha256],
      write,
      expectedSha256: EXPECTED,
      log,
    });

    expect(sample).toBe(prepared);
    expect(page.pages).toHaveLength(1);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.log).toHaveBeenCalledTimes(1);
    expect(log.log).toHaveBeenCalledWith(
      expect.stringContaining(
        `accepted byte-stable equivalent raster ${equivalentSha256}`,
      ),
    );
    for (const created of page.pages) {
      expect(created.close).toHaveBeenCalledTimes(1);
    }
  });

  it('fails after the default 20 fresh pages without writing', async () => {
    const page = pageFactory();
    const prepare = vi.fn(async () => ({ probe: { status: 'miss' }, errors: [] }));
    const write = vi.fn(async () => {});
    const log = { warn: vi.fn() };

    await expect(
      captureManifestedScreenshot({
        name: NAME,
        engine: 'webkit',
        openPage: page.openPage,
        prepare,
        captureBytes: async () => bytesFor('wrong but stable raster'),
        write,
        expectedSha256: EXPECTED,
        log,
      }),
    ).rejects.toThrow(
      new RegExp(
        `did not reproduce the recorded ${NAME} sha256 ${EXPECTED} in ` +
          `${MANIFEST_CAPTURE_ATTEMPTS} fresh pages`,
      ),
    );

    expect(page.pages).toHaveLength(MANIFEST_CAPTURE_ATTEMPTS);
    expect(prepare).toHaveBeenCalledTimes(MANIFEST_CAPTURE_ATTEMPTS);
    expect(write).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(MANIFEST_CAPTURE_ATTEMPTS);
    for (const created of page.pages) {
      expect(created.close).toHaveBeenCalledTimes(1);
    }
  });

  it('names accepted equivalents in the budget-exhausted error', async () => {
    const page = pageFactory();
    const equivalentSha256 = sha256('accepted equivalent');
    const write = vi.fn(async () => {});

    await expect(
      captureManifestedScreenshot({
        name: NAME,
        engine: 'webkit',
        openPage: page.openPage,
        prepare: async () => ({}),
        captureBytes: async () => bytesFor('wrong but stable raster'),
        equivalentSha256s: [equivalentSha256],
        write,
        attempts: 2,
        expectedSha256: EXPECTED,
        log: { warn: vi.fn() },
      }),
    ).rejects.toThrow(
      `sha256 ${EXPECTED} or accepted equivalent ${equivalentSha256} in 2 fresh pages`,
    );

    expect(write).not.toHaveBeenCalled();
    for (const created of page.pages) {
      expect(created.close).toHaveBeenCalledTimes(1);
    }
  });

  it('closes every fresh scores-style context and writes only the matched sample', async () => {
    // The minesweeper scores path passes a per-sample context through
    // `closePage` (Issue #376 t0): a wrong raster is a compositor state that can
    // persist for the context, so each retry gets a fresh context and every one
    // must be closed, including the matching sample after its write.
    const contexts: Array<{ close: ReturnType<typeof vi.fn> }> = [];
    const events: string[] = [];
    const openPage = async () => {
      const close = vi.fn(async () => {
        events.push('close');
      });
      const context = { close };
      contexts.push(context);
      return { context: () => context } as unknown as Page;
    };
    const captureBytes = vi
      .fn()
      .mockResolvedValueOnce(bytesFor('wrong board raster'))
      .mockResolvedValueOnce(bytesFor('canonical png bytes'));
    const prepare = vi.fn(async () => {
      events.push('prepare');
    });
    const checkEnvironment = vi.fn(async () => {
      events.push('check');
    });
    const write = vi.fn(async () => {
      events.push('write');
    });

    await captureManifestedScreenshot({
      name: NAME,
      engine: 'webkit',
      openPage,
      prepare,
      captureBytes,
      checkEnvironment,
      closePage: (page) => page.context().close(),
      write,
      expectedSha256: EXPECTED,
      log: { warn: vi.fn() },
    });

    expect(contexts).toHaveLength(2);
    expect(checkEnvironment).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenCalledTimes(1);
    // The first attempt only preflights and prepares; the second writes, and
    // only after the successful write does the matching context close.
    expect(events).toEqual([
      'check',
      'prepare',
      'close',
      'prepare',
      'write',
      'close',
    ]);
    for (const context of contexts) {
      expect(context.close).toHaveBeenCalledTimes(1);
    }
  });

  it('returns without opening another page when the first sample matches', async () => {
    const page = pageFactory();
    const write = vi.fn(async () => {});

    await captureManifestedScreenshot({
      name: NAME,
      engine: 'webkit',
      openPage: page.openPage,
      prepare: async () => {},
      captureBytes: async () => bytesFor('canonical png bytes'),
      write,
      expectedSha256: EXPECTED,
    });

    expect(page.pages).toHaveLength(1);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('fails after the budget with the observed hashes and writes nothing', async () => {
    const page = pageFactory();
    const write = vi.fn(async () => {});
    const captureBytes = vi.fn(async () => bytesFor('wrong but stable raster'));

    let message = '';
    try {
      await captureManifestedScreenshot({
        name: NAME,
        engine: 'webkit',
        openPage: page.openPage,
        prepare: async () => {},
        captureBytes,
        write,
        attempts: 3,
        expectedSha256: EXPECTED,
        log: { warn: vi.fn() },
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    // The default tail keeps the advice for callers that support
    // --allow-new-bytes and update their manifest on an intentional change.
    expect(message).toMatch(
      new RegExp(
        `did not reproduce the recorded ${NAME} sha256 ${EXPECTED} in 3 fresh pages \\(observed: ` +
          `${sha256('wrong but stable raster')}, `,
      ),
    );
    expect(message).toContain('Nothing was written.');
    expect(message).toContain(
      'Re-run when the host load drops; if the page changed intentionally, ' +
        're-run with --allow-new-bytes and update the manifest.',
    );
    expect(captureBytes).toHaveBeenCalledTimes(3);
    expect(page.pages).toHaveLength(3);
    expect(write).not.toHaveBeenCalled();
    for (const created of page.pages) {
      expect(created.close).toHaveBeenCalledTimes(1);
    }
  });

  it('replaces only the tail advice with a caller missHint and still writes nothing', async () => {
    const page = pageFactory();
    const write = vi.fn(async () => {});
    const captureBytes = vi.fn(async () => bytesFor('wrong but stable raster'));
    const missHint =
      'Update DUEL_PROGRESS_SHA256 / DUEL_RESULT_SHA256 and the committed PNG evidence, then re-run.';

    let message = '';
    try {
      await captureManifestedScreenshot({
        name: NAME,
        engine: 'webkit',
        openPage: page.openPage,
        prepare: async () => {},
        captureBytes,
        write,
        attempts: 3,
        expectedSha256: EXPECTED,
        missHint,
        log: { warn: vi.fn() },
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    // The miss error still identifies the file, recorded sha256, sample count
    // and observations, and keeps the no-write prefix; only the default tail
    // advice is replaced by the caller's next step.
    expect(message).toContain(
      `did not reproduce the recorded ${NAME} sha256 ${EXPECTED} in 3 fresh pages`,
    );
    expect(message).toContain(
      `observed: ${sha256('wrong but stable raster')}, ` +
        `${sha256('wrong but stable raster')}, ${sha256('wrong but stable raster')}`,
    );
    expect(message).toContain(`Nothing was written. ${missHint}`);
    expect(message).not.toContain('--allow-new-bytes');
    expect(message).not.toContain('update the manifest');
    expect(message).not.toContain('Re-run when the host load drops');
    expect(captureBytes).toHaveBeenCalledTimes(3);
    expect(page.pages).toHaveLength(3);
    expect(write).not.toHaveBeenCalled();
    for (const created of page.pages) {
      expect(created.close).toHaveBeenCalledTimes(1);
    }
  });

  it('samples once and writes unconditionally with allowNewBytes', async () => {
    const page = pageFactory();
    const write = vi.fn(async () => {});

    await captureManifestedScreenshot({
      name: NAME,
      engine: 'webkit',
      openPage: page.openPage,
      prepare: async () => {},
      captureBytes: async () => bytesFor('intentional new UI'),
      write,
      allowNewBytes: true,
      expectedSha256: EXPECTED,
    });

    expect(page.pages).toHaveLength(1);
    expect(write).toHaveBeenCalledWith(page.pages[0]?.page, bytesFor('intentional new UI'));
  });

  it('defaults to a fullPage screenshot with animations disabled', async () => {
    const screenshot = vi.fn(async () => bytesFor('canonical png bytes'));
    const close = vi.fn(async () => {});
    const page = { close, screenshot } as unknown as Page;
    const write = vi.fn(async () => {});

    await captureManifestedScreenshot({
      name: NAME,
      engine: 'webkit',
      fullPage: true,
      openPage: async () => page,
      prepare: async () => {},
      write,
      expectedSha256: EXPECTED,
    });

    // The capture scripts omit captureBytes, so this default is the production
    // screenshot path for every resampled 2048 / minesweeper state.
    expect(screenshot).toHaveBeenCalledTimes(1);
    expect(screenshot).toHaveBeenCalledWith({
      fullPage: true,
      animations: 'disabled',
    });
    expect(write).toHaveBeenCalledWith(page, bytesFor('canonical png bytes'));
  });

  it('samples once for an unrecorded file', async () => {
    const page = pageFactory();
    const write = vi.fn(async () => {});

    await captureManifestedScreenshot({
      name: NAME,
      engine: 'webkit',
      openPage: page.openPage,
      prepare: async () => {},
      captureBytes: async () => bytesFor('new evidence'),
      write,
      expectedSha256: null,
    });

    expect(page.pages).toHaveLength(1);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('spends another sample when a page never produces a stable frame', async () => {
    const page = pageFactory();
    const write = vi.fn(async () => {});
    const samples = [
      { probe: { attempt: 1 }, errors: ['unstable frame'] },
      { probe: { attempt: 2 }, errors: [] },
    ];
    let prepared = 0;
    const prepare = vi.fn(() => samples[prepared++] ?? samples[0]);
    const captureBytes = vi
      .fn()
      .mockRejectedValueOnce(new Error('screenshot did not produce 2 identical frames'))
      .mockResolvedValueOnce(bytesFor('canonical png bytes'));
    const log = { warn: vi.fn() };

    const sample = await captureManifestedScreenshot({
      name: NAME,
      engine: 'webkit',
      openPage: page.openPage,
      prepare,
      captureBytes,
      write,
      expectedSha256: EXPECTED,
      log,
    });

    expect(sample).toEqual({ probe: { attempt: 2 }, errors: [] });
    expect(page.pages).toHaveLength(2);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('did not produce a stable frame'),
    );
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(
      page.pages[1]?.page,
      bytesFor('canonical png bytes'),
    );
    for (const created of page.pages) {
      expect(created.close).toHaveBeenCalledTimes(1);
    }
  });

  it('rethrows the last unstable-frame error instead of writing', async () => {
    const page = pageFactory();
    const write = vi.fn(async () => {});

    await expect(
      captureManifestedScreenshot({
        name: NAME,
        engine: 'webkit',
        openPage: page.openPage,
        prepare: async () => {},
        captureBytes: async () => {
          throw new Error('screenshot did not produce 2 identical frames');
        },
        write,
        attempts: 2,
        expectedSha256: EXPECTED,
        log: { warn: vi.fn() },
      }),
    ).rejects.toThrow('did not produce 2 identical frames');

    expect(page.pages).toHaveLength(2);
    expect(write).not.toHaveBeenCalled();
    for (const created of page.pages) {
      expect(created.close).toHaveBeenCalledTimes(1);
    }
  });

  it('runs the environment preflight only on the first sample', async () => {
    const page = pageFactory();
    const calls: string[] = [];
    const checkEnvironment = vi.fn(async () => {
      calls.push('check');
    });
    const prepare = vi.fn(async () => {
      calls.push('prepare');
    });

    await captureManifestedScreenshot({
      name: NAME,
      engine: 'webkit',
      openPage: page.openPage,
      prepare,
      captureBytes: async () =>
        page.pages.length === 1 ? bytesFor('wrong') : bytesFor('canonical png bytes'),
      write: async () => {},
      checkEnvironment,
      expectedSha256: EXPECTED,
      log: { warn: vi.fn() },
    });

    expect(checkEnvironment).toHaveBeenCalledTimes(1);
    expect(page.pages).toHaveLength(2);
    // The preflight runs before the first state setup, then a retry prepares
    // another page without repeating the environment check.
    expect(calls).toEqual(['check', 'prepare', 'prepare']);
    expect(checkEnvironment).toHaveBeenCalledWith(page.pages[0]?.page);
  });

  it('propagates a preflight failure without preparing a page or writing', async () => {
    const page = pageFactory();
    const prepare = vi.fn(async () => {});

    await expect(
      captureManifestedScreenshot({
        name: NAME,
        engine: 'webkit',
        openPage: page.openPage,
        prepare,
        captureBytes: async () => bytesFor('canonical png bytes'),
        write: async () => {},
        checkEnvironment: async () => {
          throw new Error('host environment mismatch');
        },
        expectedSha256: EXPECTED,
      }),
    ).rejects.toThrow('host environment mismatch');

    expect(prepare).not.toHaveBeenCalled();
    expect(page.pages[0]?.close).toHaveBeenCalledTimes(1);
  });

  it('rejects a non-positive attempt budget', async () => {
    await expect(
      captureManifestedScreenshot({
        name: NAME,
        engine: 'webkit',
        openPage: pageFactory().openPage,
        prepare: async () => {},
        write: async () => {},
        attempts: 0,
        expectedSha256: EXPECTED,
      }),
    ).rejects.toThrow(/positive integer attempts/);
  });

  it('defaults the sample budget to the documented constant', () => {
    expect(MANIFEST_CAPTURE_ATTEMPTS).toBe(20);
  });
});
