import { describe, expect, it } from 'vitest';
import {
  isPlaygroundStorageWrite,
  PLAYGROUND_KEY_PREFIX,
} from '../../scripts/lib/storage-writes.mjs';

/**
 * Contract for the storage-write probe predicate used by the achievements
 * evidence capture script.
 *
 * The in-page probe records `set` / `remove` with the written key and `clear()`
 * with a `null` key. `clear()` may remove the seeded `playground:v1:` state, so
 * it must be treated as a matching write (the probe records no Storage area, so
 * this is deliberately conservative); the predicate must not throw on its
 * `null` key.
 */
describe('isPlaygroundStorageWrite', () => {
  it('matches set and remove writes on playground:v1 keys', () => {
    expect(PLAYGROUND_KEY_PREFIX).toBe('playground:v1:');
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
    // A clear() carries no key; the probe records it as null.
    expect(isPlaygroundStorageWrite({ op: 'clear', key: null })).toBe(true);
  });
});
