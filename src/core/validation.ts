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
