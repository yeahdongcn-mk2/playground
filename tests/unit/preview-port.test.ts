import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertPortAvailable,
  DEFAULT_PREVIEW_PORT,
  parsePreviewPort,
  parsePreviewPortPair,
} from '../../scripts/lib/preview-port.mjs';

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => close(server)));
});

function listen(port = 0): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    servers.push(server);
    server.once('error', reject);
    server.listen({ port, host: '127.0.0.1' }, () => resolve(server));
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function portOf(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Expected the probe server to have an IP socket address');
  }
  return address.port;
}

async function occupy(port: number): Promise<void> {
  try {
    await listen(port);
  } catch (error) {
    // Another process already owns the boundary port, which is enough here.
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') {
      throw error;
    }
  }
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : '';
}

function suggestedPorts(message: string): number[] {
  return [...message.matchAll(/PREVIEW_PORT=(\d+)/g)].map((match) =>
    Number(match[1]),
  );
}

describe('parsePreviewPort', () => {
  it('defaults to the screenshot script port when unset', () => {
    expect(DEFAULT_PREVIEW_PORT).toBe(4192);
    expect(parsePreviewPort(undefined)).toBe(DEFAULT_PREVIEW_PORT);
    expect(parsePreviewPort('')).toBe(DEFAULT_PREVIEW_PORT);
  });

  it('accepts an environment override', () => {
    expect(parsePreviewPort('4193')).toBe(4193);
    expect(parsePreviewPort(' 5000 ')).toBe(5000);
  });

  it('uses a caller-provided fallback for unset and empty values', () => {
    // The minesweeper screenshot script keeps 4186 as its own default.
    expect(parsePreviewPort(undefined, 4186)).toBe(4186);
    expect(parsePreviewPort('', 4186)).toBe(4186);
    // The scores scripts keep the shared 4192 default.
    expect(parsePreviewPort(undefined)).toBe(DEFAULT_PREVIEW_PORT);
    expect(parsePreviewPort('')).toBe(DEFAULT_PREVIEW_PORT);
  });

  it.each(['abc', '0', '-1', '1.5', '65536'])(
    'rejects the invalid value %s',
    (value) => {
      expect(() => parsePreviewPort(value)).toThrow(/PREVIEW_PORT/);
      expect(() => parsePreviewPort(value, 4186)).toThrow(/PREVIEW_PORT/);
    },
  );
});

describe('parsePreviewPortPair', () => {
  it('pairs the shared default port when unset', () => {
    expect(parsePreviewPortPair()).toEqual({
      port: DEFAULT_PREVIEW_PORT,
      pairedPort: DEFAULT_PREVIEW_PORT + 1,
    });
    expect(parsePreviewPortPair(undefined)).toEqual({
      port: DEFAULT_PREVIEW_PORT,
      pairedPort: DEFAULT_PREVIEW_PORT + 1,
    });
    expect(parsePreviewPortPair('')).toEqual({
      port: DEFAULT_PREVIEW_PORT,
      pairedPort: DEFAULT_PREVIEW_PORT + 1,
    });
  });

  it('accepts an explicit port and pairs the next one', () => {
    expect(parsePreviewPortPair('5000')).toEqual({
      port: 5000,
      pairedPort: 5001,
    });
    expect(parsePreviewPortPair(' 4321 ')).toEqual({
      port: 4321,
      pairedPort: 4322,
    });
  });

  it('uses a caller-provided fallback for the pair', () => {
    expect(parsePreviewPortPair(undefined, 4186)).toEqual({
      port: 4186,
      pairedPort: 4187,
    });
    expect(parsePreviewPortPair('', 4186)).toEqual({
      port: 4186,
      pairedPort: 4187,
    });
  });

  it('accepts the highest non-overflowing pair', () => {
    expect(parsePreviewPortPair('65534')).toEqual({
      port: 65534,
      pairedPort: 65535,
    });
    expect(parsePreviewPortPair('', 65534)).toEqual({
      port: 65534,
      pairedPort: 65535,
    });
  });

  it('rejects base port 65535 before the paired port overflows', () => {
    let message = '';
    try {
      parsePreviewPortPair('65535');
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }

    expect(message).toContain('PREVIEW_PORT');
    expect(message).toContain('paired port 65536');
    expect(message).toContain('1..65535');
  });

  it('rejects an overflowing fallback pair', () => {
    expect(() => parsePreviewPortPair(undefined, 65535)).toThrow(
      /PREVIEW_PORT/,
    );
    expect(() => parsePreviewPortPair(undefined, 65535)).toThrow(/65536/);
    expect(() => parsePreviewPortPair(undefined, 65535)).toThrow(/1\.\.65535/);
  });

  it.each([0, 1.5, Number.NaN])(
    'rejects an invalid fallback base port %s before pairing',
    (fallback) => {
      let message = '';
      try {
        parsePreviewPortPair(undefined, fallback);
      } catch (error) {
        message = error instanceof Error ? error.message : '';
      }

      expect(message).toContain('PREVIEW_PORT');
      expect(message).toContain('base port');
      expect(message).toContain('1..65535');
    },
  );

  it('rejects a fallback base port above the valid range and names it', () => {
    let message = '';
    try {
      parsePreviewPortPair(undefined, 65536);
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }

    expect(message).toContain('PREVIEW_PORT');
    expect(message).toMatch(
      /base port 65536 is outside the valid range 1\.\.65535/,
    );
  });

  it.each(['abc', '0', '-1', '1.5', '65536'])(
    'keeps rejecting the invalid value %s',
    (value) => {
      expect(() => parsePreviewPortPair(value)).toThrow(/PREVIEW_PORT/);
      expect(() => parsePreviewPortPair(value, 4186)).toThrow(/PREVIEW_PORT/);
    },
  );
});

describe('assertPortAvailable', () => {
  it('resolves when the port can be bound', async () => {
    const probe = await listen();
    const port = portOf(probe);
    await close(probe);

    await expect(assertPortAvailable(port)).resolves.toBeUndefined();
  });

  it('rejects a taken port with the override in the message', async () => {
    const owner = await listen();
    const port = portOf(owner);

    await expect(assertPortAvailable(port)).rejects.toThrow(/already in use/);
    await expect(assertPortAvailable(port)).rejects.toThrow(/PREVIEW_PORT/);
    // The default label keeps the historic preview wording for every caller.
    await expect(assertPortAvailable(port)).rejects.toThrow(
      new RegExp(`Cannot start the preview server on 127\\.0\\.0\\.1:${port}`),
    );
  });

  it('suggests a usable PREVIEW_PORT example for a regular taken port', async () => {
    await occupy(4192);

    const message = await assertPortAvailable(4192).then(
      () => '',
      (reason: unknown) => errorMessageOf(reason),
    );

    expect(message).toContain('PREVIEW_PORT=4193');
    const examples = suggestedPorts(message);
    expect(examples).not.toHaveLength(0);
    expect(
      examples.every((candidate) => candidate >= 1 && candidate <= 65535),
    ).toBe(true);
  });

  it('does not suggest an out-of-range example when 65535 is taken', async () => {
    await occupy(65535);

    const message = await assertPortAvailable(65535).then(
      () => '',
      (reason: unknown) => errorMessageOf(reason),
    );

    expect(message).toContain(
      'Cannot start the preview server on 127.0.0.1:65535',
    );
    expect(message).toContain('the port is already in use');
    expect(message).toContain('Set PREVIEW_PORT');
    expect(message).toContain('1..65535');
    expect(message).not.toContain('PREVIEW_PORT=65536');
    const examples = suggestedPorts(message);
    expect(
      examples.every((candidate) => candidate >= 1 && candidate <= 65535),
      `error message suggested an out-of-range port: ${message}`,
    ).toBe(true);
  });

  it('labels the caller server instead of preview when asked', async () => {
    const owner = await listen();
    const port = portOf(owner);

    const message = await assertPortAvailable(port, '127.0.0.1', {
      serverName: 'dev',
    }).then(
      () => '',
      (reason: Error) => reason.message,
    );

    expect(message).toContain(
      `Cannot start the dev server on 127.0.0.1:${port}`,
    );
    expect(message).toContain('the port is already in use');
    expect(message).toContain('Set PREVIEW_PORT');
    expect(message).not.toContain('preview server');
  });
});
