import { describe, expect, it } from 'vitest';
import { importsFrom, runtimeImportsFrom } from './import-helpers';

describe('importsFrom', () => {
  it('collects named bindings across statements, keeping inline type names and dropping aliases', () => {
    const source = [
      "import { first, second as renamed } from './helper';",
      "import { type InlineType, third } from './helper';",
      "import type { TypeOnly } from './helper';",
      "import { other } from './elsewhere';",
    ].join('\n');

    expect(importsFrom(source, './helper')).toEqual([
      'first',
      'second',
      'InlineType',
      'third',
    ]);
    expect(importsFrom(source, './elsewhere')).toEqual(['other']);
    expect(importsFrom(source, './missing')).toEqual([]);
  });

  it('skips import type declarations and escapes the specifier literally', () => {
    const source = [
      "import type { Skipped } from './a+b[1]';",
      "import { punct } from './a+b[1]';",
      'import {',
      '  multiline,',
      "} from './a+b[1]';",
    ].join('\n');

    expect(importsFrom(source, './a+b[1]')).toEqual(['punct', 'multiline']);
  });

  it('reads multiline named import lists and ignores empty trailing entries', () => {
    const source = [
      'import {',
      '  alpha as renamed,',
      '  beta,',
      "} from './helper';",
    ].join('\n');

    expect(importsFrom(source, './helper')).toEqual(['alpha', 'beta']);
  });
});

describe('runtimeImportsFrom', () => {
  it('resolves runtime named bindings, strips aliases and excludes type-only imports', () => {
    const source = [
      "import { alpha, beta as b } from './page-shared';",
      "import defaultExport, { gamma } from './page-shared.ts';",
      "import { type Delta, epsilon } from './page-shared';",
      'import type { Zeta } from "./page-shared";',
      "import type DefaultType from './page-shared';",
      "import * as namespace from './page-shared';",
      "import { other } from './other';",
    ].join('\n');

    expect(runtimeImportsFrom(source, './page-shared')).toEqual([
      'alpha',
      'beta',
      'gamma',
      'epsilon',
    ]);
  });

  it('handles multiline import lists and inline type aliases', () => {
    const source = [
      'import {',
      '  alpha as renamed,',
      '  type Beta,',
      '  type Gamma as g,',
      '  delta,',
      "} from './page-shared.ts';",
    ].join('\n');

    expect(runtimeImportsFrom(source, './page-shared')).toEqual([
      'alpha',
      'delta',
    ]);
  });

  it('ignores pseudo imports in comments, strings, templates, regexes and dynamic imports', () => {
    const source = [
      "import { real } from './page-shared';",
      `import { quotedRuntime } from "./page-shared";`,
      "// import { lineComment } from './page-shared';",
      "/* import { blockComment } from './page-shared'; */",
      `const singleQuoted = 'import { singleString } from "./page-shared"';`,
      `const doubleQuoted = "import { doubleString } from './page-shared'";`,
      "const template = `import { templateLiteral } from './page-shared'`;",
      "const nestedTemplate = `outer ${`import { nestedTemplate } from './page-shared'`} tail`;",
      "const dynamic = import('./page-shared');",
      "const dynamicTemplate = import(`./page-shared`);",
      "const regex = /import { regexLiteral } from '.\\/page-shared'/;",
      'const trickyRegex = /\\/\\/ not a comment \\/\\* still a regex \\*\\//;',
      'const division = 100 / 2;',
      "import { afterDivision } from './page-shared';",
      'const ratio = total / count;',
      "const regexAfterDivision = /import { divisionRegex } from '.\\/page-shared'/;",
    ].join('\n');

    expect(runtimeImportsFrom(source, './page-shared')).toEqual([
      'real',
      'quotedRuntime',
      'afterDivision',
    ]);
  });

  it('distinguishes regex literals from division in every expression position', () => {
    const source = [
      "if (ok) /import { controlFlowRegex } from '.\\/page-shared'/;",
      "while (still) /import { whileRegex } from '.\\/page-shared'/;",
      "for (const item of items) /import { forRegex } from '.\\/page-shared'/;",
      "export default /import { defaultRegex } from '.\\/page-shared'/;",
      "const arrow = () => /import { arrowRegex } from '.\\/page-shared'/;",
      "const braceRegex = `${/\\{/.test(text)}`;",
      "import { afterInterpolationRegex } from './page-shared';",
      "const objectRatio = { value: 1 } / 2; import { afterObjectDivision } from './page-shared';",
      "const callRatio = compute() / 2; import { afterCallDivision } from './page-shared';",
      "const indexRatio = list[0] / 2; import { afterIndexDivision } from './page-shared';",
      "let counter = 0; counter++ / 2; import { afterPostfixDivision } from './page-shared';",
    ].join('\n');

    expect(runtimeImportsFrom(source, './page-shared')).toEqual([
      'afterInterpolationRegex',
      'afterObjectDivision',
      'afterCallDivision',
      'afterIndexDivision',
      'afterPostfixDivision',
    ]);
  });

  it('matches a string specifier with its extension variants and accepts a RegExp filter', () => {
    const source = [
      "import { exact } from './page-shared';",
      "import { ts } from './page-shared.ts';",
      "import { mts } from './page-shared.mts';",
      "import { js } from './page-shared.js';",
      "import { jsx } from './page-shared.jsx';",
      "import { mjs } from './page-shared.mjs';",
      "import { cjs } from './page-shared.cjs';",
      "import { cts } from './page-shared.cts';",
      "import { tsx } from './page-shared.tsx';",
      "import { other } from './page-shared-extra';",
      "import { nested } from './page-shared/extra';",
      "import { pathVariant } from '../app/page-shared.ts';",
      "import { unrelated } from './other';",
    ].join('\n');

    const byExtension = [
      'exact',
      'ts',
      'mts',
      'js',
      'jsx',
      'mjs',
      'cjs',
      'cts',
      'tsx',
    ];
    expect(runtimeImportsFrom(source, './page-shared')).toEqual(byExtension);
    expect(runtimeImportsFrom(source, 'page-shared')).toEqual([
      ...byExtension,
      'pathVariant',
    ]);

    const suffixPattern = /(?:^|\/)page-shared(?:\.[cm]?[jt]sx?)?$/;
    expect(runtimeImportsFrom(source, suffixPattern)).toEqual([
      ...byExtension,
      'pathVariant',
    ]);
    // A global RegExp must not leak lastIndex between calls.
    const globalPattern = /page-shared/g;
    expect(runtimeImportsFrom(source, globalPattern)).toEqual([
      ...byExtension,
      'other',
      'nested',
      'pathVariant',
    ]);
    expect(runtimeImportsFrom(source, globalPattern)).toEqual([
      ...byExtension,
      'other',
      'nested',
      'pathVariant',
    ]);

    expect(runtimeImportsFrom(source)).toEqual([
      ...byExtension,
      'other',
      'nested',
      'pathVariant',
      'unrelated',
    ]);
  });

  it('keeps only named bindings from static imports', () => {
    const source = [
      "import * as namespace from './page-shared';",
      "import './page-shared';",
      `import "./page-shared";`,
      "import DefaultOnly from './page-shared';",
      "import defaultValue, { named } from './page-shared';",
      "const dynamic = import('./page-shared');",
      "export { reexported } from './page-shared';",
      "export * from './page-shared';",
    ].join('\n');

    expect(runtimeImportsFrom(source, './page-shared')).toEqual(['named']);
  });

  it('does not report type-only declarations or inline type bindings as runtime values', () => {
    const source = [
      "import type { TypeNamed } from './page-shared';",
      "import type DefaultType from './page-shared';",
      "import type * as TypeNamespace from './page-shared';",
      "import { type InlineType, type AliasedType as renamed, runtime } from './page-shared';",
    ].join('\n');

    expect(runtimeImportsFrom(source)).toEqual(['runtime']);
  });
});
