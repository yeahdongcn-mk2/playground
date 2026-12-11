import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  base64UrlToBytes,
  bytesToBase64Url,
} from '../../src/share/base64url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'share', 'base64url.ts');
const SOURCE = readFileSync(SOURCE_PATH, 'utf8');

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
    // The same mask applies to a final quantum after a full one.
    expect(decodedBytes('Zm9vAA')).toEqual([0x66, 0x6f, 0x6f, 0]);
    expect(base64UrlToBytes('Zm9vZh')).toBeNull();
  });

  it('accepts only canonical unused bits in a three-character final quantum', () => {
    expect(decodedBytes('Zm8')).toEqual([0x66, 0x6f]);
    expect(base64UrlToBytes('Zm9')).toBeNull();
    expect(decodedBytes('AAA')).toEqual([0, 0]);
    expect(base64UrlToBytes('AAB')).toBeNull();
    // The same mask applies to a final quantum after a full one.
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
