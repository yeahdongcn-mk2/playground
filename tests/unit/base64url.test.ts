import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  base64UrlToBytes,
  bytesToBase64Url,
} from '../../src/share/base64url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHARE_DIR = join(ROOT, 'src', 'share');
const SHARED_HELPER_FILE = 'base64url.ts';
const SOURCE_PATH = join(SHARE_DIR, SHARED_HELPER_FILE);
const SOURCE = readFileSync(SOURCE_PATH, 'utf8');

/** The three share-link codecs that must route base64url through the helper. */
const CODEC_FILES = [
  'challenge-link.ts',
  'report-link.ts',
  'ghost-link.ts',
] as const;

/** Read one source file below `src/share`. */
function readShareSource(fileName: string): string {
  return readFileSync(join(SHARE_DIR, fileName), 'utf8');
}

/** The import that brings both link helpers in from the shared codec. */
const LINK_CODEC_IMPORT =
  /import\s*\{([^}]*)\}\s*from\s*['"]\.\/link-codec['"]/;
/** The import that brings both base64url helpers into the shared codec. */
const SHARED_HELPER_IMPORT =
  /import\s*\{([^}]*)\}\s*from\s*['"]\.\/base64url['"]/;

/**
 * Markers of a hand-written or legacy base64url codec. `src/share/base64url.ts`
 * owns the shared helper, so any other share module carrying one has kept a
 * private copy (or reintroduced the old pad-mask implementation) instead of
 * importing the shared helper.
 */
const PRIVATE_CODEC_MARKERS: ReadonlyArray<readonly [string, RegExp]> = [
  ['the BASE64URL_ALPHABET table', /\bBASE64URL_ALPHABET\b/],
  ['a legacy *PAD_MASK constant', /\b[A-Z0-9_]*PAD_MASK\b/],
  ['the base64UrlValue lookup', /\bbase64UrlValue\b/],
  [
    'a local bytesToBase64Url definition',
    /\b(?:function|const|let|var)\s+bytesToBase64Url\b/,
  ],
  [
    'a local base64UrlToBytes definition',
    /\b(?:function|const|let|var)\s+base64UrlToBytes\b/,
  ],
  [
    'a literal base64 alphabet',
    /ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/,
  ],
];

/** The named bindings an import clause pulls in, ignoring aliases and `type`. */
function importedNames(clause: string): string[] {
  return clause
    .split(',')
    .map(
      (entry) =>
        entry
          .trim()
          .replace(/^type\s+/, '')
          .split(/\s+as\s+/)[0]
          ?.trim() ?? '',
    )
    .filter((name) => name.length > 0);
}

/** UTF-8 bytes of one text, the same input the three share codecs feed in. */
function textBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/** Decode and fail the test when the code was rejected. */
function decodedBytes(code: string): number[] {
  const bytes = base64UrlToBytes(code);
  expect(bytes, `expected ${JSON.stringify(code)} to decode`).not.toBeNull();
  return Array.from(bytes ?? new Uint8Array());
}

/** A deterministic byte sample of `length` bytes that varies with the length. */
function sampleBytes(length: number): Uint8Array {
  return Uint8Array.from(
    Array.from({ length }, (_, index) => (index * 37 + length) & 0xff),
  );
}

describe('bytesToBase64Url', () => {
  it('encodes the empty input to the empty code', () => {
    expect(bytesToBase64Url(new Uint8Array(0))).toBe('');
  });

  it('encodes the canonical vectors without padding', () => {
    expect(bytesToBase64Url(textBytes('f'))).toBe('Zg');
    expect(bytesToBase64Url(textBytes('fo'))).toBe('Zm8');
    expect(bytesToBase64Url(textBytes('foo'))).toBe('Zm9v');
  });

  it('encodes 1..8 bytes as unpadded base64url and round-trips them', () => {
    const sample = sampleBytes(8);
    for (let length = 1; length <= 8; length += 1) {
      const bytes = sample.slice(0, length);
      const code = bytesToBase64Url(bytes);

      expect(code).toBe(Buffer.from(bytes).toString('base64url'));
      expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(code).not.toContain('=');
      expect(decodedBytes(code)).toEqual(Array.from(bytes));
    }
  });

  it('round-trips multi-quantum inputs byte for byte', () => {
    for (const length of [9, 12, 16, 24, 32, 33, 100, 255, 256]) {
      const bytes = sampleBytes(length);
      const code = bytesToBase64Url(bytes);

      expect(code).toBe(Buffer.from(bytes).toString('base64url'));
      expect(decodedBytes(code)).toEqual(Array.from(bytes));
    }
  });

  it('matches the canonical spelling for every length 0..256', () => {
    for (let length = 0; length <= 256; length += 1) {
      const bytes = sampleBytes(length);
      expect(bytesToBase64Url(bytes)).toBe(
        Buffer.from(bytes).toString('base64url'),
      );
    }
  });
});

describe('base64UrlToBytes', () => {
  it('decodes the empty code to an empty Uint8Array', () => {
    const bytes = base64UrlToBytes('');
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes).toEqual(new Uint8Array(0));
  });

  it('decodes the canonical vectors', () => {
    expect(decodedBytes('Zg')).toEqual([0x66]);
    expect(decodedBytes('Zm8')).toEqual([0x66, 0x6f]);
    expect(decodedBytes('Zm9v')).toEqual([0x66, 0x6f, 0x6f]);
  });

  it('accepts only canonical unused bits in a two-character final quantum', () => {
    expect(decodedBytes('Zg')).toEqual([0x66]);
    expect(base64UrlToBytes('Zh')).toBeNull();
    expect(decodedBytes('AA')).toEqual([0]);
    expect(base64UrlToBytes('AB')).toBeNull();
    // The same canonical unused-bit rule applies after a full quantum.
    expect(decodedBytes('Zm9vAA')).toEqual([0x66, 0x6f, 0x6f, 0]);
    expect(base64UrlToBytes('Zm9vZh')).toBeNull();
  });

  it('accepts only canonical unused bits in a three-character final quantum', () => {
    expect(decodedBytes('Zm8')).toEqual([0x66, 0x6f]);
    expect(base64UrlToBytes('Zm9')).toBeNull();
    expect(decodedBytes('AAA')).toEqual([0, 0]);
    expect(base64UrlToBytes('AAB')).toBeNull();
    // The same canonical unused-bit rule applies after a full quantum.
    expect(decodedBytes('Zm9vAAA')).toEqual([0x66, 0x6f, 0x6f, 0, 0]);
    expect(base64UrlToBytes('Zm9vZm9')).toBeNull();
  });

  it('rejects every length that no byte sequence can produce', () => {
    // A single symbol leaves 4 data bits unused and cannot be decoded.
    expect(base64UrlToBytes('A')).toBeNull();
    for (const code of ['AAAAA', 'ZgAAA', 'Zm9vZ', 'Zg===']) {
      expect(base64UrlToBytes(code), code).toBeNull();
    }
  });

  it('rejects padding, the standard base64 alphabet, whitespace and other characters', () => {
    const rejected = [
      'Zg=',
      'Zg==',
      'Zm8=',
      'Zm9v=',
      '====',
      '=',
      '+Zg',
      'Zg+',
      'Zm8/',
      'Zm+8',
      '+',
      '/',
      ' Zg',
      'Zg ',
      'Z g',
      'Z\ng',
      '\tZg',
      'Zg\r',
      'Zg\u00a0',
      'Z!',
      'Zg@',
      'Zg.',
      'Zm9v*',
      'é',
      'Zm9vé',
      'Zg😀',
    ];
    for (const code of rejected) {
      expect(base64UrlToBytes(code), JSON.stringify(code)).toBeNull();
    }
  });

  it('never throws for an undecodable code', () => {
    for (const code of ['=', 'Zh', 'Zm9', 'A', ' Zg', 'Zg😀']) {
      expect(() => base64UrlToBytes(code)).not.toThrow();
    }
  });
});

describe('shared helper source contract', () => {
  it('exports the two codec functions', () => {
    expect(SOURCE).toContain('export function bytesToBase64Url(');
    expect(SOURCE).toContain('export function base64UrlToBytes(');
  });

  it('imports or requires no other module', () => {
    expect(SOURCE).not.toMatch(/^\s*import\b/m);
    expect(SOURCE).not.toMatch(/\brequire\s*\(/);
    expect(SOURCE).not.toMatch(/\bimport\s*\(/);
  });

  it('documents the shared contract in its header comment', () => {
    expect(SOURCE).toContain('challenge-link.ts');
    expect(SOURCE).toContain('report-link.ts');
    expect(SOURCE).toContain('ghost-link.ts');
    expect(SOURCE).toMatch(/canonical/i);
    expect(SOURCE).toContain('null');
  });

  it('does not use a platform base64 helper', () => {
    expect(SOURCE).not.toMatch(/\b(?:atob|btoa)\b/);
    expect(SOURCE).not.toMatch(/\bBuffer\b/);
  });

  it('does not read the DOM, a clock, randomness, storage or the network', () => {
    expect(SOURCE).not.toMatch(
      /\b(?:document|window|navigator|localStorage|sessionStorage|indexedDB|fetch|XMLHttpRequest|WebSocket)\b/,
    );
    expect(SOURCE).not.toMatch(/\bDate\b|Math\.random|\bcrypto\b|\bperformance\b/);
  });
});

describe('shared base64url across the share codecs', () => {
  it.each(CODEC_FILES)(
    '%s routes transport through ./link-codec',
    (fileName) => {
      const source = readShareSource(fileName);
      const match = LINK_CODEC_IMPORT.exec(source);
      expect(
        match,
        `${fileName} must import from './link-codec'`,
      ).not.toBeNull();

      const names = importedNames(match?.[1] ?? '');
      expect(names, `${fileName} helper imports`).toContain(
        'encodeLinkPayload',
      );
      expect(names, `${fileName} helper imports`).toContain(
        'decodeLinkPayload',
      );
    },
  );

  it("imports both base64url helpers into './link-codec'", () => {
    const source = readShareSource('link-codec.ts');
    const match = SHARED_HELPER_IMPORT.exec(source);
    expect(match, 'link-codec.ts must import from ./base64url').not.toBeNull();

    const names = importedNames(match?.[1] ?? '');
    expect(names, 'link-codec helper imports').toContain('bytesToBase64Url');
    expect(names, 'link-codec helper imports').toContain('base64UrlToBytes');
  });

  it.each(CODEC_FILES)('%s carries no private codec copy', (fileName) => {
    const source = readShareSource(fileName);
    for (const [description, marker] of PRIVATE_CODEC_MARKERS) {
      expect(
        source,
        `${fileName} must not carry ${description}`,
      ).not.toMatch(marker);
    }
  });

  it('leaves the only hand-written codec in src/share/base64url.ts', () => {
    const otherModules = readdirSync(SHARE_DIR)
      .filter((fileName) => fileName.endsWith('.ts'))
      .filter((fileName) => !fileName.endsWith('.test.ts'))
      .filter((fileName) => fileName !== SHARED_HELPER_FILE)
      .sort();

    // A guard that silently scanned nothing would always pass.
    expect(otherModules.length).toBeGreaterThan(0);

    for (const fileName of otherModules) {
      const source = readShareSource(fileName);
      for (const [description, marker] of PRIVATE_CODEC_MARKERS) {
        expect(
          source,
          `${fileName} must not carry ${description}; import './base64url' instead`,
        ).not.toMatch(marker);
      }
    }
  });
});
