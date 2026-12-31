/**
 * Small pure validation helpers shared by the app shell, the share contracts
 * and the game rules.
 *
 * Keeping one copy here lets lazy chunks import the helpers from the entry
 * chunk instead of each carrying its own copy of the same guard. The module
 * touches no DOM, storage, clock or randomness.
 */

/** True for a non-null, non-array object, including class instances. */
export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * True for an object whose prototype is `Object.prototype` or `null`.
 * A revoked proxy is rejected instead of throwing from the prototype lookup.
 */
export function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  try {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

/** True for a finite number, including zero and negative values. */
export function isUsableTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** True for a finite number that is zero or greater. */
export function isNonNegativeFinite(value: unknown): value is number {
  return isUsableTime(value) && value >= 0;
}

/** True for a whole safe integer at or above `minimum`. */
export function isCount(value: unknown, minimum = 0): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minimum
  );
}

/**
 * True for a whole integer at or above `minimum`.
 *
 * Unlike {@link isCount} this accepts integers outside the safe range, which
 * the historical achievement progress decoder accepted with
 * `Number.isInteger`; keep that lenient read contract unchanged.
 */
export function isIntegerAtLeast(
  value: unknown,
  minimum = 0,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= minimum
  );
}

/**
 * True when every index of a number array is a real element.
 *
 * `JSON.stringify` turns holes in sparse arrays into `null`, so stored
 * supporting-number lists are rejected instead of silently changing shape.
 */
export function hasDenseNumbers(values: readonly number[]): boolean {
  for (let index = 0; index < values.length; index += 1) {
    if (!Object.hasOwn(values, index)) {
      return false;
    }
  }
  return true;
}

/**
 * Format one card number exactly as the shared renderer paints it.
 *
 * Fractions round to at most three decimals; non-finite or non-numeric values
 * degrade to `'0'` instead of painting `NaN`.
 */
export function formatNumber(value: unknown): string {
  if (!isUsableTime(value)) {
    return '0';
  }
  return `${Number.isInteger(value) ? value : Math.round(value * 1000) / 1000}`;
}
