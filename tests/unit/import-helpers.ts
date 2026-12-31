/**
 * Shared static-import assertions for unit tests.
 *
 * `importsFrom` keeps the lightweight single-quote contract that lived in
 * `shared-helper-reuse.test.ts`: it skips `import type { ... }` declarations,
 * keeps inline `type` binding names, strips `as` aliases and escapes the
 * specifier literally. `runtimeImportsFrom` tokenizes enough of a module to
 * resolve only runtime value bindings, so comments, strings, template
 * literals, regex literals and dynamic imports cannot fake a static import.
 */

const REGEX_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'default',
  'delete',
  'do',
  'else',
  'extends',
  'in',
  'instanceof',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

/** Keywords whose parenthesized condition may be followed by a regex statement. */
const CONTROL_FLOW_PAREN_KEYWORDS = new Set(['for', 'if', 'while', 'with']);

/** Punctuation after which `{` opens an object literal rather than a block. */
const OBJECT_PREFIX_PUNCTUATION = new Set([
  '=',
  '(',
  '[',
  ',',
  ':',
  '?',
  '!',
  '+',
  '-',
  '*',
  '/',
  '%',
  '&',
  '|',
  '^',
  '~',
  '<',
  '>',
]);

/** Keywords after which `{` opens an object literal rather than a block. */
const OBJECT_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'default',
  'delete',
  'in',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

interface SourceToken {
  readonly kind: 'identifier' | 'string' | 'number' | 'punctuation';
  readonly value: string;
  readonly allowsRegexAfter?: boolean;
}

function endsExpression(token: SourceToken | undefined): boolean {
  if (token === undefined) {
    return false;
  }
  if (token.kind === 'identifier') {
    return !REGEX_PREFIX_KEYWORDS.has(token.value);
  }
  if (token.kind === 'number' || token.kind === 'string') {
    return true;
  }
  return token.value === ')' || token.value === ']' || token.value === '}';
}

/** Whether the token before `(` marks a control-flow condition. */
function startsControlFlowParen(tokens: readonly SourceToken[]): boolean {
  const previous = tokens[tokens.length - 1];
  if (previous?.kind !== 'identifier') {
    return false;
  }
  if (CONTROL_FLOW_PAREN_KEYWORDS.has(previous.value)) {
    return true;
  }
  return (
    previous.value === 'await' &&
    tokens[tokens.length - 2]?.kind === 'identifier' &&
    tokens[tokens.length - 2]?.value === 'for'
  );
}

/** Whether `{` opens a block (regex allowed after its `}`) or an object. */
function braceStartsBlock(tokens: readonly SourceToken[]): boolean {
  const previous = tokens[tokens.length - 1];
  if (previous === undefined) {
    return true;
  }
  if (previous.kind === 'punctuation') {
    const beforePrevious = tokens[tokens.length - 2];
    if (
      previous.value === '>' &&
      beforePrevious?.kind === 'punctuation' &&
      beforePrevious.value === '='
    ) {
      return true;
    }
    if (
      previous.value === ')' ||
      previous.value === ']' ||
      previous.value === '}'
    ) {
      return true;
    }
    if (OBJECT_PREFIX_PUNCTUATION.has(previous.value)) {
      return false;
    }
    return true;
  }
  if (previous.kind === 'identifier') {
    return !OBJECT_PREFIX_KEYWORDS.has(previous.value);
  }
  return true;
}

/** Whether a `/` after these tokens opens a regex instead of division. */
function canStartRegexLiteral(tokens: readonly SourceToken[]): boolean {
  const previous = tokens[tokens.length - 1];
  if (previous === undefined) {
    return true;
  }
  if (previous.kind === 'identifier') {
    return REGEX_PREFIX_KEYWORDS.has(previous.value);
  }
  if (previous.kind === 'number' || previous.kind === 'string') {
    return false;
  }
  if (
    previous.value === ')' ||
    previous.value === ']' ||
    previous.value === '}'
  ) {
    return previous.allowsRegexAfter === true;
  }
  if (previous.value === '+' || previous.value === '-') {
    const beforeOperator = tokens[tokens.length - 2];
    if (
      beforeOperator?.kind === 'punctuation' &&
      beforeOperator.value === previous.value &&
      endsExpression(tokens[tokens.length - 3])
    ) {
      return false;
    }
  }
  return true;
}

/** Tokenize enough of a module to read its static import declarations. */
function sourceTokens(source: string): SourceToken[] {
  const tokens: SourceToken[] = [];
  const length = source.length;
  let index = 0;

  function skipRegex(): void {
    index += 1;
    let inCharacterClass = false;
    while (index < length) {
      const char = source[index];
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (char === '\n' || char === '\r') {
        break;
      }
      if (char === '[') {
        inCharacterClass = true;
      } else if (char === ']') {
        inCharacterClass = false;
      } else if (char === '/' && !inCharacterClass) {
        index += 1;
        break;
      }
      index += 1;
    }
    while (index < length && /[a-z]/i.test(source[index] ?? '')) {
      index += 1;
    }
  }

  function skipQuoted(quote: string): string {
    let value = '';
    index += 1;
    while (index < length) {
      const char = source[index];
      if (char === '\\') {
        value += source[index + 1] ?? '';
        index += 2;
        continue;
      }
      index += 1;
      if (char === quote) {
        break;
      }
      value += char ?? '';
    }
    return value;
  }

  function skipLineComment(): void {
    while (index < length && source[index] !== '\n') {
      index += 1;
    }
  }

  function skipBlockComment(): void {
    const end = source.indexOf('*/', index + 2);
    index = end === -1 ? length : end + 2;
  }

  function skipTemplate(): void {
    index += 1;
    while (index < length) {
      const char = source[index];
      if (char === '\\') {
        index += 2;
      } else if (char === '`') {
        index += 1;
        return;
      } else if (char === '$' && source[index + 1] === '{') {
        index += 2;
        skipBraced();
      } else {
        index += 1;
      }
    }
  }

  function skipBraced(): void {
    let depth = 1;
    let expressionState: 'value' | 'operator' = 'operator';
    while (index < length && depth > 0) {
      const char = source[index];
      if (char === undefined) {
        break;
      }
      if (/\s/.test(char)) {
        index += 1;
        continue;
      }
      if (char === '/' && source[index + 1] === '/') {
        skipLineComment();
        continue;
      }
      if (char === '/' && source[index + 1] === '*') {
        skipBlockComment();
        continue;
      }
      if (char === '/' && expressionState === 'operator') {
        skipRegex();
        expressionState = 'value';
        continue;
      }
      if (char === "'" || char === '"') {
        skipQuoted(char);
        expressionState = 'value';
        continue;
      }
      if (char === '`') {
        skipTemplate();
        expressionState = 'value';
        continue;
      }
      if (/[A-Za-z_$]/.test(char)) {
        let end = index + 1;
        while (end < length && /[\w$]/.test(source[end] ?? '')) {
          end += 1;
        }
        const word = source.slice(index, end);
        expressionState = REGEX_PREFIX_KEYWORDS.has(word)
          ? 'operator'
          : 'value';
        index = end;
        continue;
      }
      if (/[0-9]/.test(char)) {
        let end = index + 1;
        while (end < length && /[0-9A-Za-z_.]/.test(source[end] ?? '')) {
          end += 1;
        }
        expressionState = 'value';
        index = end;
        continue;
      }
      if (char === '{') {
        depth += 1;
        expressionState = 'operator';
        index += 1;
        continue;
      }
      if (char === '}') {
        depth -= 1;
        expressionState = 'value';
        index += 1;
        continue;
      }
      if (char === '/') {
        expressionState = 'operator';
        index += 1;
        continue;
      }
      expressionState =
        char === ')' || char === ']' ? 'value' : 'operator';
      index += 1;
    }
  }

  const parenStack: boolean[] = [];
  const braceStack: boolean[] = [];

  while (index < length) {
    const char = source[index];
    if (char === undefined) {
      break;
    }
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '/' && source[index + 1] === '/') {
      skipLineComment();
      continue;
    }
    if (char === '/' && source[index + 1] === '*') {
      skipBlockComment();
      continue;
    }
    if (char === '/' && canStartRegexLiteral(tokens)) {
      skipRegex();
      continue;
    }
    if (char === "'" || char === '"') {
      tokens.push({ kind: 'string', value: skipQuoted(char) });
      continue;
    }
    if (char === '`') {
      skipTemplate();
      tokens.push({ kind: 'string', value: '' });
      continue;
    }
    if (/[A-Za-z_$]/.test(char)) {
      let end = index + 1;
      while (end < length && /[\w$]/.test(source[end] ?? '')) {
        end += 1;
      }
      tokens.push({ kind: 'identifier', value: source.slice(index, end) });
      index = end;
      continue;
    }
    if (/[0-9]/.test(char)) {
      let end = index + 1;
      while (end < length && /[0-9A-Za-z_.]/.test(source[end] ?? '')) {
        end += 1;
      }
      tokens.push({ kind: 'number', value: source.slice(index, end) });
      index = end;
      continue;
    }
    if (char === '(') {
      parenStack.push(startsControlFlowParen(tokens));
      tokens.push({ kind: 'punctuation', value: char });
      index += 1;
      continue;
    }
    if (char === ')') {
      const allowsRegexAfter = parenStack.pop() ?? false;
      tokens.push({ kind: 'punctuation', value: char, allowsRegexAfter });
      index += 1;
      continue;
    }
    if (char === '{') {
      braceStack.push(braceStartsBlock(tokens));
      tokens.push({ kind: 'punctuation', value: char });
      index += 1;
      continue;
    }
    if (char === '}') {
      const allowsRegexAfter = braceStack.pop() ?? true;
      tokens.push({ kind: 'punctuation', value: char, allowsRegexAfter });
      index += 1;
      continue;
    }
    tokens.push({ kind: 'punctuation', value: char });
    index += 1;
  }
  return tokens;
}

/**
 * Named bindings imported from one module specifier, ignoring `type` and aliases.
 *
 * This is the original regex-based helper used by the shared-helper reuse
 * table; it intentionally keeps inline `type` bindings. Use
 * `runtimeImportsFrom` when type-only bindings and pseudo-imports must be
 * excluded.
 */
export function importsFrom(source: string, specifier: string): string[] {
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const names: string[] = [];
  for (const match of source.matchAll(
    new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*'${escaped}'`, 'g'),
  )) {
    for (const entry of match[1]?.split(',') ?? []) {
      const name = entry
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]
        ?.trim();
      if (name !== undefined && name.length > 0) {
        names.push(name);
      }
    }
  }
  return names;
}

function collectSpecifier(
  tokens: readonly SourceToken[],
  start: number,
  end: number,
  names: string[],
): void {
  let position = start;
  while (
    position < end &&
    tokens[position]?.kind === 'punctuation' &&
    tokens[position]?.value === ','
  ) {
    position += 1;
  }
  const first = tokens[position];
  if (position >= end || first === undefined) {
    return;
  }
  const second = position + 1 < end ? tokens[position + 1] : undefined;
  if (
    first.kind === 'identifier' &&
    first.value === 'type' &&
    second !== undefined &&
    !(second.kind === 'identifier' && second.value === 'as')
  ) {
    return;
  }
  if (first.kind === 'identifier' || first.kind === 'string') {
    names.push(first.value);
  }
}

function collectNamedImports(
  tokens: readonly SourceToken[],
  start: number,
  end: number,
  names: string[],
): void {
  let depth = 0;
  let specifierStart = -1;
  for (let scan = start; scan < end; scan += 1) {
    const token = tokens[scan];
    if (token?.kind !== 'punctuation') {
      continue;
    }
    if (token.value === '{') {
      depth += 1;
      if (depth === 1) {
        specifierStart = scan + 1;
      }
    } else if (token.value === '}') {
      if (depth === 1 && specifierStart !== -1) {
        collectSpecifier(tokens, specifierStart, scan, names);
        specifierStart = -1;
      }
      depth -= 1;
    } else if (token.value === ',' && depth === 1 && specifierStart !== -1) {
      collectSpecifier(tokens, specifierStart, scan, names);
      specifierStart = scan + 1;
    }
  }
}

function matchesExtension(value: string, base: string): boolean {
  return (
    value.startsWith(base) &&
    /^\.[cm]?[jt]sx?$/.test(value.slice(base.length))
  );
}

function matchesSpecifier(
  value: string,
  specifier: string | RegExp | undefined,
): boolean {
  if (specifier === undefined) {
    return true;
  }
  if (specifier instanceof RegExp) {
    specifier.lastIndex = 0;
    return specifier.test(value);
  }
  if (value === specifier || matchesExtension(value, specifier)) {
    return true;
  }
  if (specifier.includes('/')) {
    return false;
  }
  const slash = value.lastIndexOf('/');
  const basename = slash === -1 ? value : value.slice(slash + 1);
  return basename === specifier || matchesExtension(basename, specifier);
}

/**
 * Named runtime value bindings a module imports from matching specifiers.
 *
 * `import type` declarations and inline `type` bindings are excluded. A string
 * specifier matches itself and its explicit extension variants (for example
 * `./page-shared` also matches `./page-shared.ts` and `./page-shared.mjs`); a
 * bare name without a path prefix also matches any specifier with that
 * basename, and a RegExp filters the literal specifier directly. Omit the
 * filter to collect runtime named bindings from every static import.
 */
export function runtimeImportsFrom(
  source: string,
  specifier?: string | RegExp,
): string[] {
  const tokens = sourceTokens(source);
  const names: string[] = [];
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    index += 1;
    if (token?.kind !== 'identifier' || token.value !== 'import') {
      continue;
    }
    const first = tokens[index];
    if (
      first === undefined ||
      first.kind === 'string' ||
      (first.kind === 'punctuation' &&
        (first.value === '(' || first.value === '.'))
    ) {
      continue;
    }
    let typeOnly = false;
    if (first.kind === 'identifier' && first.value === 'type') {
      const next = tokens[index + 1];
      const isTypeOnlyPrefix =
        next !== undefined &&
        (next.value === '{' ||
          next.value === '*' ||
          (next.kind === 'identifier' && next.value !== 'from'));
      if (isTypeOnlyPrefix) {
        typeOnly = true;
        index += 1;
      }
    }
    const clauseStart = index;
    let depth = 0;
    let fromIndex = -1;
    for (let scan = clauseStart; scan < tokens.length; scan += 1) {
      const current = tokens[scan];
      if (current === undefined) {
        break;
      }
      if (current.kind === 'punctuation') {
        if (current.value === '{') {
          depth += 1;
        } else if (current.value === '}') {
          depth -= 1;
        } else if (current.value === ';' && depth === 0) {
          break;
        }
      }
      if (
        depth === 0 &&
        current.kind === 'identifier' &&
        current.value === 'from'
      ) {
        fromIndex = scan;
        break;
      }
    }
    if (fromIndex === -1) {
      continue;
    }
    const importedFrom = tokens[fromIndex + 1];
    index = fromIndex + 1;
    if (
      importedFrom?.kind !== 'string' ||
      !matchesSpecifier(importedFrom.value, specifier)
    ) {
      continue;
    }
    if (!typeOnly) {
      collectNamedImports(tokens, clauseStart, fromIndex, names);
    }
  }
  return names;
}
