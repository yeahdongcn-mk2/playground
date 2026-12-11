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

/** Mask left over in a two-character final quantum after removing data bits. */
const BASE64_URL_TWO_CHAR_PAD_MASK = 0x0f;

/** Mask left over in a three-character final quantum after removing data bits. */
const BASE64_URL_THREE_CHAR_PAD_MASK = 0x03;

/** Value of one base64url alphabet character, or -1 when it is not one. */
function base64UrlValue(char: string): number {
  const code = char.charCodeAt(0);
  if (code >= 65 && code <= 90) {
    return code - 65;
  }
  if (code >= 97 && code <= 122) {
    return code - 71;
  }
  if (code >= 48 && code <= 57) {
    return code + 4;
  }
  if (char === '-') {
    return 62;
  }
  if (char === '_') {
    return 63;
  }
  return -1;
}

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

    out += BASE64URL_ALPHABET[(quantum >> 18) & 0x3f] ?? '';
    out += BASE64URL_ALPHABET[(quantum >> 12) & 0x3f] ?? '';
    if (hasSecond) {
      out += BASE64URL_ALPHABET[(quantum >> 6) & 0x3f] ?? '';
    }
    if (hasThird) {
      out += BASE64URL_ALPHABET[quantum & 0x3f] ?? '';
    }
  }
  return out;
}

/**
 * Decode unpadded base64url, or return `null` for anything else.
 *
 * The final-quantum masks reject encodings with non-zero unused bits, so an
 * accepted code has exactly one canonical spelling and the source text cannot
 * smuggle in padding or standard-base64 characters. A `length % 4 === 1` code
 * cannot come from any byte sequence and is rejected up front, before any
 * character is read. The empty code is the empty byte sequence, not a failure.
 */
export function base64UrlToBytes(code: string): Uint8Array | null {
  if (code.length % 4 === 1) {
    return null;
  }

  const bytes: number[] = [];
  for (let index = 0; index < code.length; index += 4) {
    const chunk = code.slice(index, index + 4);
    const first = base64UrlValue(chunk[0] ?? '');
    const second = base64UrlValue(chunk[1] ?? '');
    if (first < 0 || second < 0) {
      return null;
    }

    bytes.push((first << 2) | (second >> 4));

    if (chunk.length === 2) {
      if ((second & BASE64_URL_TWO_CHAR_PAD_MASK) !== 0) {
        return null;
      }
      continue;
    }

    const third = base64UrlValue(chunk[2] ?? '');
    if (third < 0) {
      return null;
    }
    bytes.push(((second & 0x0f) << 4) | (third >> 2));

    if (chunk.length === 3) {
      if ((third & BASE64_URL_THREE_CHAR_PAD_MASK) !== 0) {
        return null;
      }
      continue;
    }

    const fourth = base64UrlValue(chunk[3] ?? '');
    if (fourth < 0) {
      return null;
    }
    bytes.push(((third & 0x03) << 6) | fourth);
  }
  return Uint8Array.from(bytes);
}
