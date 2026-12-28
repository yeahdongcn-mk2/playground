/**
 * Contract tests for the shell PWA registration seam (Issue #871).
 *
 * The decision is a pure function, so every boolean combination is checked
 * directly. `registerPwa()` is then driven through stubbed globals: production
 * and browser support are faked, `import.meta.env.PROD` is controlled with
 * `vi.stubEnv`, and `navigator` / `window` are removed to exercise the
 * missing-global guards. The silent paths assert that `console.warn` was not
 * called, so swallowing an unexpected error cannot make a gate look covered.
 * Successful registration resolves to the update controller wired to the
 * returned registration (#2110). A source assertion keeps the documented
 * update-prompt contract aligned with user-confirmed apply and page-session
 * dismiss; another keeps `main.ts` wiring in place — one unawaited call after
 * `app.start()` — because that ordering keeps a slow registration off the
 * first screen.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  readPwaUpdatePromptEnvironment,
  registerPwa,
  shouldRegisterPwa,
} from '../../src/app/pwa';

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
  readonly registration?: unknown;
  readonly container?: Record<string, unknown>;
  readonly reload?: () => void;
  readonly omitNavigator?: boolean;
  readonly omitWindow?: boolean;
  readonly withoutServiceWorkerApi?: boolean;
} = {}): RegisterStub {
  const register =
    options.register ?? vi.fn().mockResolvedValue(options.registration ?? {});
  vi.stubEnv('PROD', options.prod !== false);
  vi.stubGlobal(
    'window',
    options.omitWindow
      ? undefined
      : {
          isSecureContext: options.secureContext !== false,
          location: { reload: options.reload ?? vi.fn() },
        },
  );
  vi.stubGlobal(
    'navigator',
    options.omitNavigator
      ? undefined
      : options.withoutServiceWorkerApi
        ? {}
        : {
            serviceWorker: {
              register,
              controller: null,
              addEventListener: vi.fn(),
              ...options.container,
            },
          },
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

describe('readPwaUpdatePromptEnvironment', () => {
  it('reports production and secure-context facts for the prompt gate', () => {
    stubBrowser({ prod: true, secureContext: true });
    expect(readPwaUpdatePromptEnvironment()).toEqual({
      isProd: true,
      isSecureContext: true,
    });

    stubBrowser({ prod: false, secureContext: true });
    expect(readPwaUpdatePromptEnvironment()).toEqual({
      isProd: false,
      isSecureContext: true,
    });

    stubBrowser({ prod: true, secureContext: false });
    expect(readPwaUpdatePromptEnvironment()).toEqual({
      isProd: true,
      isSecureContext: false,
    });
  });

  it('reads a missing window as an insecure context', () => {
    stubBrowser({ omitWindow: true });
    expect(readPwaUpdatePromptEnvironment().isSecureContext).toBe(false);
  });
});

describe('registerPwa', () => {
  it('registers ./sw.js exactly once in a production secure context', async () => {
    const register = stubBrowser();

    const update = await registerPwa();

    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith('./sw.js');
    expect(update).not.toBeNull();
    expect(update?.updateReady).toBe(false);
  });

  it('wires the returned registration into the update controller and reload', async () => {
    const listeners: Array<() => void> = [];
    const worker = {
      state: 'installed',
      postMessage: vi.fn(),
      addEventListener: vi.fn(),
    };
    const registration = {
      waiting: worker,
      installing: null,
      addEventListener: vi.fn(),
    };
    const reload = vi.fn();
    stubBrowser({
      registration,
      reload,
      container: {
        controller: {},
        addEventListener: vi.fn((type: string, listener: () => void) => {
          if (type === 'controllerchange') listeners.push(listener);
        }),
      },
    });

    const update = await registerPwa();

    expect(update?.updateReady).toBe(true);
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    update?.apply();
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'PWA_SKIP_WAITING' });
    expect(reload).not.toHaveBeenCalled();

    for (const listener of listeners) listener();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('resolves without throwing when registration rejects', async () => {
    const register = stubBrowser({
      register: vi.fn().mockRejectedValue(new Error('registration denied')),
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(registerPwa()).resolves.toBeNull();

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

    await expect(registerPwa()).resolves.toBeNull();

    expect(register).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('never registers in a development build', async () => {
    const register = stubBrowser({ prod: false });

    await expect(registerPwa()).resolves.toBeNull();

    expect(register).not.toHaveBeenCalled();
  });

  it('never registers outside a secure context', async () => {
    const register = stubBrowser({ secureContext: false });

    await expect(registerPwa()).resolves.toBeNull();

    expect(register).not.toHaveBeenCalled();
  });

  it('never registers when the browser has no service worker API', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Drop the SW seam: a working probe returns before the API is read, while a
    // probe that wrongly reports support throws into the catch and warns.
    stubBrowser({ withoutServiceWorkerApi: true });

    await expect(registerPwa()).resolves.toBeNull();

    expect(warn).not.toHaveBeenCalled();
  });

  it('never registers when navigator is missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubBrowser({ omitNavigator: true });

    await expect(registerPwa()).resolves.toBeNull();

    expect(warn).not.toHaveBeenCalled();
  });

  it('never registers when window is missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const register = stubBrowser({ omitWindow: true });

    await expect(registerPwa()).resolves.toBeNull();

    expect(register).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('src/app/pwa.ts update prompt contract', () => {
  const pwaSource = readFileSync(join(REPO_ROOT, 'src', 'app', 'pwa.ts'), 'utf8');

  it('documents the user-confirmed prompt, page-session dismiss and other tabs not reloading', () => {
    for (const term of [
      '新版本已就绪',
      '「刷新升级」',
      'PWA_SKIP_WAITING',
      '`skipWaiting()`',
      'reloads only the',
      'current tab once',
      '「稍后」',
      'for this page',
      'session only',
      'another tab',
      'does not reload',
      '`cacheName`',
      'version signal',
      'six games',
      'resumable saves',
      'offline cold start',
      'no storage key or page request',
    ]) {
      expect(pwaSource, `src/app/pwa.ts 注释应包含 ${term}`).toContain(term);
    }
  });

  it('does not bring back stale update wording', () => {
    expect(pwaSource).not.toMatch(
      /不调用\s*`?skipWaiting`?|页面(?:从不|不|不会)(?:主动)?提示|页面(?:从不|不|不会)(?:自动)?刷新|不自动刷新|关闭(?:所有|全部)旧页面|never calls?\s+`?skipWaiting`?/u,
    );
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

  it('hands the resolved update controller to the shell prompt gate', () => {
    expect([...mainSource.matchAll(/\battachPwaUpdatePrompt\(/g)]).toHaveLength(1);
    expect(mainSource).toContain('readPwaUpdatePromptEnvironment()');
    const registerIndex = mainSource.indexOf('registerPwa()');
    const attachIndex = mainSource.indexOf('attachPwaUpdatePrompt(');
    expect(attachIndex).toBeGreaterThan(registerIndex);
  });
});
