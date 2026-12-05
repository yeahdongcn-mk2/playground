import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config, {
  PHASER_ALIAS,
  PHASER_ARCADE_PHYSICS_BUILD,
} from '../../vite.config';

describe('phaser production build', () => {
  it('resolves the package-local arcade-physics build', () => {
    expect(PHASER_ARCADE_PHYSICS_BUILD.endsWith('phaser-arcade-physics.js')).toBe(
      true,
    );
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
        typeof entry === 'object' &&
        entry.find instanceof RegExp &&
        entry.find.source === '^phaser$',
    );
    expect(phaserAlias).toBeDefined();
    if (phaserAlias === undefined) {
      throw new Error('vite resolve.alias must contain the phaser alias');
    }

    expect(phaserAlias.replacement).toBe(PHASER_ARCADE_PHYSICS_BUILD);
    expect(phaserAlias.find.test('phaser')).toBe(true);
    expect(phaserAlias.find.test('phaser/src/phaser')).toBe(false);
    expect(phaserAlias.find.test('@phaser')).toBe(false);
    expect(phaserAlias).toEqual(PHASER_ALIAS);
  });
});
