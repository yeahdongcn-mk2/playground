import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import config, { PHASER_ARCADE_PHYSICS_BUILD } from '../../vite.config';

const PHASER_DIST_DIR = dirname(createRequire(import.meta.url).resolve('phaser'));
const REDUCED_BUILD = 'phaser-arcade-physics.js';

interface AliasEntry {
  readonly find: string | RegExp;
  readonly replacement: string;
}

function isAliasEntry(entry: unknown): entry is AliasEntry {
  return (
    typeof entry === 'object' &&
    entry !== null &&
    'find' in entry &&
    'replacement' in entry
  );
}

describe('phaser production build', () => {
  it('resolves the package-local arcade-physics build', () => {
    expect(PHASER_ARCADE_PHYSICS_BUILD).toBe(join(PHASER_DIST_DIR, REDUCED_BUILD));
    expect(existsSync(PHASER_ARCADE_PHYSICS_BUILD)).toBe(true);
  });

  it('aliases the bare phaser specifier to the reduced build', () => {
    const alias = config.resolve?.alias;
    expect(Array.isArray(alias)).toBe(true);
    if (!Array.isArray(alias)) {
      throw new Error('vite resolve.alias must be an array of alias entries');
    }

    const phaserAlias = alias.find(
      (entry) =>
        isAliasEntry(entry) && entry.replacement === PHASER_ARCADE_PHYSICS_BUILD,
    );
    expect(phaserAlias).toBeDefined();
    if (!isAliasEntry(phaserAlias)) {
      throw new Error('vite resolve.alias must contain the phaser alias');
    }

    const { find } = phaserAlias;
    expect(find).toBeInstanceOf(RegExp);
    if (!(find instanceof RegExp)) {
      throw new Error('the phaser alias must be a regular expression');
    }
    expect(find.source).toBe('^phaser$');
    expect(find.flags).toBe('');
    expect(find.test('phaser')).toBe(true);
    expect(find.test('phaser/src/phaser')).toBe(false);
    expect(find.test('@phaser')).toBe(false);
  });
});
