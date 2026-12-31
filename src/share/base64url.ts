/**
 * Shared unpadded base64url codec for the three share-link wire formats.
 *
 * `challenge-link.ts`, `report-link.ts` and `ghost-link.ts` each grew a
 * hand-written copy of this codec. This module is the single implementation
 * those three codecs are meant to share, so every link type keeps the same
 * alphabet, the same final-quantum bits and the same rejection rules.
 *
 * Encoding never pads: the alphabet is `A-Za-z0-9-_`, three bytes become one
 * quantum, and a trailing one- or two-byte quantum becomes two or three
 * characters. Decoding accepts exactly the one canonical spelling of a byte
 * sequence: `=` padding, the standard-base64 characters `+` and `/`,
 * whitespace and every other character are rejected, and the unused bits of a
 * two- or three-character final quantum must be zero. That canonicality rule
 * means a code has one spelling only, without letting hostile text smuggle in
 * padding or a different alphabet.
 *
 * This module imports nothing and uses no platform base64 helper. It is pure:
 * it touches no DOM, clock, randomness, storage or network, and decoding never
 * throws — every undecodable input, including a `length % 4 === 1` code, comes
 * back as `null`.
 */

const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';


/**
 * Encode bytes as unpadded base64url without a platform base64 helper.
 *
 * Every three input bytes produce four characters; a trailing one- or two-byte
 * quantum produces two or three characters. There is no padding.
 */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const hasSecond = index + 1 < bytes.length;
    const second = hasSecond ? (bytes[index + 1] ?? 0) : 0;
    const hasThird = index + 2 < bytes.length;
    const third = hasThird ? (bytes[index + 2] ?? 0) : 0;
    const quantum = (first << 16) | (second << 8) | third;

    out += BASE64URL_ALPHABET[(quantum >> 18) & 0x3f]!;
    out += BASE64URL_ALPHABET[(quantum >> 12) & 0x3f]!;
    if (hasSecond) {
      out += BASE64URL_ALPHABET[(quantum >> 6) & 0x3f]!;
    }
    if (hasThird) {
      out += BASE64URL_ALPHABET[quantum & 0x3f]!;
    }
  }
  return out;
}

/**
 * Decode unpadded base64url, or return `null` for anything else.
 *
 * Unused low bits in a trailing quantum must be zero, so an accepted code has
 * exactly one canonical spelling and the source text cannot smuggle in padding
 * or standard-base64 characters. A `length % 4 === 1` code cannot come from
 * any byte sequence and is rejected up front, before any character is read.
 * The empty code is the empty byte sequence, not a failure.
 */
export function base64UrlToBytes(code: string): Uint8Array | null {
  if (code.length % 4 === 1) {
    return null;
  }

  const bytes: number[] = [];
  let value = 0;
  let bits = 0;
  for (const char of code) {
    const digit = BASE64URL_ALPHABET.indexOf(char);
    if (digit < 0) {
      return null;
    }
    value = (value << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) {
    return null;
  }
  return Uint8Array.from(bytes);
}
