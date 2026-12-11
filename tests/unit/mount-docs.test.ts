import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * `GameModule.mount` gained an optional `start` parameter in
 * `src/core/game.ts`, but the contract is restated in `docs/framework.md` and
 * `docs/tech-stack-decision.md`. These cases derive the expected signature and
 * `GameStart` fields from the source so either document fails when it drifts
 * back to the pre-challenge three-argument mount.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

const GAME_SOURCE = read('src/core/game.ts');
const FRAMEWORK = read('docs/framework.md');
const TECH_STACK = read('docs/tech-stack-decision.md');
const README = read('README.md');

const MOUNT_SIGNATURE =
  'mount(root: HTMLElement, services: GameServices, signal: AbortSignal, start?: GameStart)';
const MOUNT_RETURN = 'Promise<GameHandle>';

interface Parameter {
  readonly name: string;
  readonly type: string;
  readonly optional: boolean;
}

interface Field {
  readonly name: string;
  readonly type: string;
  readonly optional: boolean;
}

interface MountContract {
  readonly parameters: Parameter[];
  readonly returns: string;
}

function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** The matching `)` for the `(` at `open`. */
function matchingParen(source: string, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  throw new Error('unbalanced parentheses while reading the mount signature');
}

/** Split a parameter list on top-level commas only. */
function splitParameters(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let startIndex = 0;
  for (let index = 0; index < list.length; index += 1) {
    const char = list[index];
    if (char === '<' || char === '(' || char === '[' || char === '{') depth += 1;
    else if (char === '>' || char === ')' || char === ']' || char === '}') depth -= 1;
    else if (char === ',' && depth === 0) {
      parts.push(list.slice(startIndex, index));
      startIndex = index + 1;
    }
  }
  const tail = list.slice(startIndex);
  if (tail.trim() !== '') parts.push(tail);
  return parts.map(normalize).filter((part) => part !== '');
}

function parseParameters(list: string): Parameter[] {
  return splitParameters(list).map((raw) => {
    const match = /^(\w+)(\?)?:\s*(.+)$/.exec(raw);
    if (match?.[1] === undefined || match[3] === undefined) {
      throw new Error(`cannot parse mount parameter "${raw}"`);
    }
    return { name: match[1], optional: match[2] === '?', type: normalize(match[3]) };
  });
}

/** The parameters and return type of the first `mount(` in `source`. */
function parseMount(source: string, label: string): MountContract {
  const mountIndex = source.indexOf('mount(');
  if (mountIndex < 0) throw new Error(`${label} is missing a mount signature`);
  const open = mountIndex + 'mount'.length;
  const close = matchingParen(source, open);
  const after = source.slice(close + 1);
  const returnMatch = /^\s*:\s*([^;{]+)/.exec(after);
  return {
    parameters: parseParameters(source.slice(open + 1, close)),
    returns: returnMatch?.[1] === undefined ? '' : normalize(returnMatch[1]),
  };
}

/** Spell a parameter the way the documents write the signature. */
function formatParameter(parameter: Parameter): string {
  return `${parameter.name}${parameter.optional ? '?' : ''}: ${parameter.type}`;
}

/** The ` ```ts ` fence that follows `heading` in `source`. */
function codeFence(source: string, heading: string): string {
  const headingIndex = source.indexOf(heading);
  if (headingIndex < 0) throw new Error(`missing heading ${heading}`);
  const fenceStart = source.indexOf('```ts\n', headingIndex);
  if (fenceStart < 0) throw new Error(`missing ts fence after ${heading}`);
  const bodyStart = fenceStart + '```ts\n'.length;
  const fenceEnd = source.indexOf('```', bodyStart);
  if (fenceEnd < 0) throw new Error(`unterminated ts fence after ${heading}`);
  return source.slice(bodyStart, fenceEnd);
}

/** The body of one exported interface in `source`. */
function interfaceBody(source: string, name: string, label: string): string {
  const pattern = new RegExp(`export interface ${name} \\{([\\s\\S]*?)\\n\\}`);
  const match = pattern.exec(source);
  if (match?.[1] === undefined) {
    throw new Error(`${label} is missing the ${name} interface`);
  }
  return match[1];
}

/**
 * Field names, types and optionality of one interface, ignoring a `readonly`
 * modifier. The `(\?)?` group keeps `challenge?: GameStartChallenge` visible
 * instead of silently skipping it, so an optional contract field still has to
 * match the source and the documents.
 */
function interfaceFields(source: string, name: string, label: string): Field[] {
  return Array.from(
    interfaceBody(source, name, label).matchAll(
      /^(?:\s*)(?:readonly\s+)?(\w+)(\?)?:\s*([^;]+);/gm,
    ),
    (match) => ({
      name: match[1] ?? '',
      type: normalize(match[3] ?? ''),
      optional: match[2] === '?',
    }),
  );
}

/** The only line of `source` containing `marker`. */
function lineContaining(source: string, marker: string): string {
  const line = source.split(/\r?\n/).find((candidate) => candidate.includes(marker));
  if (line === undefined) throw new Error(`missing line containing "${marker}"`);
  return line;
}

const SOURCE_MOUNT = parseMount(GAME_SOURCE, 'src/core/game.ts');
const SOURCE_START = interfaceFields(GAME_SOURCE, 'GameStart', 'src/core/game.ts');
const FRAMEWORK_CONTRACT = codeFence(FRAMEWORK, '## 4. 游戏契约');
const FRAMEWORK_MOUNT = parseMount(FRAMEWORK_CONTRACT, 'docs/framework.md section 4');
const FRAMEWORK_START = interfaceFields(
  FRAMEWORK_CONTRACT,
  'GameStart',
  'docs/framework.md section 4',
);
const TECH_STACK_MOUNT_LINE = lineContaining(TECH_STACK, 'GameModule.mount(');
const TECH_STACK_MOUNT = parseMount(
  TECH_STACK_MOUNT_LINE,
  'docs/tech-stack-decision.md',
);

/** Every Markdown document that restates the mount contract. */
const DOC_SOURCES = [
  { path: 'README.md', text: README },
  ...readdirSync(join(ROOT, 'docs'))
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => ({ path: `docs/${name}`, text: read(`docs/${name}`) })),
];

/** Any `mount(root...)` spelling: a three-parameter call/signature is missing `start`. */
const MOUNT_CALL = /mount\(\s*root\b[^)]*\)/g;

describe('GameModule.mount source contract', () => {
  it('takes the optional fourth GameStart parameter and returns a GameHandle', () => {
    expect(SOURCE_MOUNT.parameters.map(formatParameter)).toEqual([
      'root: HTMLElement',
      'services: GameServices',
      'signal: AbortSignal',
      'start?: GameStart',
    ]);
    expect(SOURCE_MOUNT.returns).toBe(MOUNT_RETURN);
    expect(SOURCE_START).toEqual([
      { name: 'seed', type: 'number', optional: false },
      { name: 'config', type: 'ChallengeStartConfig', optional: false },
      { name: 'challenge', type: 'GameStartChallenge', optional: true },
      { name: 'daily', type: 'string', optional: true },
      { name: 'ghost', type: 'GhostRun', optional: true },
    ]);
  });

  it('records an optional inline fixture field instead of skipping it', () => {
    const fixture = [
      'export interface Sample {',
      '  readonly required: number;',
      '  field?: Type;',
      '}',
    ].join('\n');
    expect(interfaceFields(fixture, 'Sample', 'inline fixture')).toEqual([
      { name: 'required', type: 'number', optional: false },
      { name: 'field', type: 'Type', optional: true },
    ]);
  });
});

describe('docs/framework.md mount contract', () => {
  it('documents the same four-parameter signature as the source', () => {
    expect(FRAMEWORK_MOUNT.parameters).toEqual(SOURCE_MOUNT.parameters);
    expect(FRAMEWORK_MOUNT.returns).toBe(SOURCE_MOUNT.returns);
    expect(FRAMEWORK_CONTRACT).toMatch(
      /mount\(\s*root: HTMLElement,\s*services: GameServices,\s*signal: AbortSignal,\s*start\?: GameStart,\s*\): Promise<GameHandle>/,
    );
  });

  it('defines GameStart with the same seed/config/challenge/daily/ghost fields as the source', () => {
    expect(FRAMEWORK_CONTRACT).toContain('export interface GameStart {');
    expect(FRAMEWORK_START).toEqual(SOURCE_START);
    expect(normalize(FRAMEWORK_CONTRACT)).toContain(
      'config: ChallengeStartConfig;',
    );
    expect(normalize(FRAMEWORK_CONTRACT)).toContain(
      'challenge?: GameStartChallenge;',
    );
    expect(normalize(FRAMEWORK_CONTRACT)).toContain('daily?: string;');
    expect(normalize(FRAMEWORK_CONTRACT)).toContain('ghost?: GhostRun;');
    expect(FRAMEWORK).toMatch(/ChallengeStartConfig[^。\n]*import type/);
    expect(FRAMEWORK).toMatch(/`ghost`[^。\n]*并行回放/);
  });

  it('states the default random opening and the deterministic start semantics', () => {
    expect(FRAMEWORK).toMatch(/不传[^。\n]*随机开局/);
    expect(FRAMEWORK).toMatch(/传入[^。\n]*确定性开局/);
  });

  it('documents the daily date key without changing the opening semantics', () => {
    expect(FRAMEWORK).toMatch(/`daily`[^。\n]*\?daily=/);
    expect(FRAMEWORK).toMatch(/`daily`[^。\n]*YYYY-MM-DD/);
    expect(FRAMEWORK).toMatch(/`daily`[^。\n]*不改变 `seed` 与 `config`/);
  });
});

describe('docs/tech-stack-decision.md mount contract', () => {
  it('documents the same four-parameter signature as the source', () => {
    expect(TECH_STACK_MOUNT.parameters).toEqual(SOURCE_MOUNT.parameters);
    expect(TECH_STACK_MOUNT_LINE).toContain('返回 `Promise<GameHandle>`');
    expect(TECH_STACK).toContain(`GameModule.${MOUNT_SIGNATURE}`);
  });

  it('lists the optional GameStart daily, challenge and ghost contract lines', () => {
    expect(TECH_STACK).toContain('`GameStart{seed,config}`');
    expect(TECH_STACK).toContain('`daily?: string`');
    expect(TECH_STACK).toContain('`?daily=`');
    expect(TECH_STACK).toContain('`challenge?: GameStartChallenge`');
    expect(TECH_STACK).toContain('`GameStartChallenge{card: ReportCard}`');
    expect(TECH_STACK).toContain('`ghost?: GhostRun`');
    expect(TECH_STACK).toMatch(/缺省[^。\n]*随机开局/);
    expect(TECH_STACK).toMatch(/传入[^。\n]*确定性开局/);
  });
});

describe('mount signature drift guard', () => {
  it('never shows a mount(root, services, signal) call without start', () => {
    for (const { path, text } of DOC_SOURCES) {
      for (const match of text.matchAll(MOUNT_CALL)) {
        expect(match[0], `${path} still has a three-parameter mount`).toContain(
          'start',
        );
      }
    }
  });

  it('drops both pre-challenge three-parameter signatures', () => {
    const stale = [
      'mount(root, services, signal)',
      'mount(root: HTMLElement, services: GameServices, signal: AbortSignal)',
    ];
    for (const { path, text } of DOC_SOURCES) {
      for (const signature of stale) {
        expect(text, `${path} still contains ${signature}`).not.toContain(
          signature,
        );
      }
    }
  });
});
