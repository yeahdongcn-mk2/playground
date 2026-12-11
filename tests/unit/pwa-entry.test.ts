/**
 * Contract tests for the shell PWA registration seam (Issue #871).
 *
 * The decision is a pure function, so every boolean combination is checked
 * directly. `registerPwa()` is then driven through stubbed globals: production
 * and browser support are faked, `import.meta.env.PROD` is controlled with
 * `vi.stubEnv`, and `navigator` / `window` are removed to exercise the
 * missing-global guards. The silent paths assert that `console.warn` was not
 * called, so swallowing an unexpected error cannot make a gate look covered. A
 * source assertion keeps `main.ts` wiring in place — one unawaited call after
 * `app.start()` — because that ordering is what keeps a slow registration off
 * the first screen.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerPwa, shouldRegisterPwa } from '../../src/app/pwa';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Minimal service-worker seam the module calls. */
interface RegisterStub {
  (url: string): Promise<unknown>;
}

/**
 * Fake the browser probes `registerPwa()` reads. Production is on unless a
 * caller disables it, the service worker resolves unless a test overrides
 * `register`, and a global under test can be omitted one at a time.
 */
function stubBrowser(options: {
  readonly prod?: boolean;
  readonly secureContext?: boolean;
  readonly register?: RegisterStub;
  readonly omitNavigator?: boolean;
  readonly omitWindow?: boolean;
  readonly withoutServiceWorkerApi?: boolean;
} = {}): RegisterStub {
  const register = options.register ?? vi.fn().mockResolvedValue({});
  vi.stubEnv('PROD', options.prod !== false);
  vi.stubGlobal(
    'window',
    options.omitWindow ? undefined : { isSecureContext: options.secureContext !== false },
  );
  vi.stubGlobal(
    'navigator',
    options.omitNavigator
      ? undefined
      : options.withoutServiceWorkerApi
        ? {}
        : { serviceWorker: { register } },
  );
  return register;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('shouldRegisterPwa', () => {
  const cases: ReadonlyArray<readonly [boolean, boolean, boolean, boolean]> = [
    // isProd, hasServiceWorker, isSecureContext, expected
    [true, true, true, true],
    [true, false, true, false],
    [true, true, false, false],
    [true, false, false, false],
    [false, true, true, false],
    [false, false, true, false],
    [false, true, false, false],
    [false, false, false, false],
  ];

  it.each(cases)(
    'isProd=%s hasServiceWorker=%s isSecureContext=%s -> %s',
    (isProd, hasServiceWorker, isSecureContext, expected) => {
      expect(shouldRegisterPwa({ isProd, hasServiceWorker, isSecureContext })).toBe(expected);
    },
  );
});

describe('registerPwa', () => {
  it('registers ./sw.js exactly once in a production secure context', async () => {
    const register = stubBrowser();

    await registerPwa();

    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith('./sw.js');
  });

  it('resolves without throwing when registration rejects', async () => {
    const register = stubBrowser({
      register: vi.fn().mockRejectedValue(new Error('registration denied')),
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(registerPwa()).resolves.toBeUndefined();

    expect(register).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('resolves without throwing when register throws synchronously', async () => {
    const register = stubBrowser({
      register: vi.fn(() => {
        throw new Error('blocked');
      }) as unknown as RegisterStub,
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(registerPwa()).resolves.toBeUndefined();

    expect(register).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('never registers in a development build', async () => {
    const register = stubBrowser({ prod: false });

    await registerPwa();

    expect(register).not.toHaveBeenCalled();
  });

  it('never registers outside a secure context', async () => {
    const register = stubBrowser({ secureContext: false });

    await registerPwa();

    expect(register).not.toHaveBeenCalled();
  });

  it('never registers when the browser has no service worker API', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Drop the SW seam: a working probe returns before the API is read, while a
    // probe that wrongly reports support throws into the catch and warns.
    stubBrowser({ withoutServiceWorkerApi: true });

    await expect(registerPwa()).resolves.toBeUndefined();

    expect(warn).not.toHaveBeenCalled();
  });

  it('never registers when navigator is missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubBrowser({ omitNavigator: true });

    await expect(registerPwa()).resolves.toBeUndefined();

    expect(warn).not.toHaveBeenCalled();
  });

  it('never registers when window is missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const register = stubBrowser({ omitWindow: true });

    await expect(registerPwa()).resolves.toBeUndefined();

    expect(register).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('main.ts wiring', () => {
  const mainSource = readFileSync(join(REPO_ROOT, 'src', 'main.ts'), 'utf8');

  it('calls registerPwa exactly once, after app.start()', () => {
    const calls = [...mainSource.matchAll(/\bregisterPwa\(\)/g)];
    expect(calls).toHaveLength(1);

    const startIndex = mainSource.indexOf('app.start()');
    expect(startIndex).toBeGreaterThan(-1);
    expect(calls[0]?.index).toBeGreaterThan(startIndex);
  });

  it('does not await registerPwa, so startup stays non-blocking', () => {
    expect(mainSource).not.toMatch(/await\s+registerPwa\b/);
  });
});
