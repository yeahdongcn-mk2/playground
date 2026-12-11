import { describe, expect, it } from 'vitest';
import {
  isPlaygroundStorageWrite,
  PLAYGROUND_KEY_PREFIX,
} from '../../scripts/lib/storage-writes.mjs';

/**
 * Contract for the storage-write probe predicate shared by the evidence
 * capture scripts.
 *
 * The in-page probe records `set` / `remove` with the written key and `clear()`
 * with a `null` key. `clear()` removes the seeded `playground:v1:` state just
 * like a matching set / remove, so it must count as a matching write; the
 * predicate must not throw on its `null` key.
 */
describe('isPlaygroundStorageWrite', () => {
  it('matches set and remove writes on playground:v1 keys', () => {
    expect(
      isPlaygroundStorageWrite({ op: 'set', key: `${PLAYGROUND_KEY_PREFIX}x` }),
    ).toBe(true);
    expect(
      isPlaygroundStorageWrite({
        op: 'remove',
        key: `${PLAYGROUND_KEY_PREFIX}achievement.progress`,
      }),
    ).toBe(true);
  });

  it('ignores writes to unrelated keys', () => {
    expect(isPlaygroundStorageWrite({ op: 'set', key: 'theme' })).toBe(false);
    expect(
      isPlaygroundStorageWrite({ op: 'remove', key: 'playground:v2:x' }),
    ).toBe(false);
    expect(isPlaygroundStorageWrite({ op: 'set', key: '' })).toBe(false);
  });

  it('treats clear() as a matching write instead of throwing on its null key', () => {
    expect(() =>
      isPlaygroundStorageWrite({ op: 'clear', key: null }),
    ).not.toThrow();
    expect(isPlaygroundStorageWrite({ op: 'clear', key: null })).toBe(true);
  });
});
