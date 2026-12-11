/**
 * Shared contract for a Zhen Sha ghost run ("幽灵同场").
 *
 * A ghost run is everything needed to replay one finished duel on another
 * device: the schema version, the seed and opening wind-up both duels must
 * share, the recorded logical inputs at absolute fixed ticks, and the recorded
 * result. The ghost is checked before it is drawn or replayed, so a truncated
 * link cannot schedule an input on a tick the engine cannot reach.
 *
 * The module is deliberately pure: it imports nothing, never reads a clock,
 * randomness, storage, the browser or the network, and validation returns a
 * stable error value instead of throwing. `validateGhostRun` also rebuilds the
 * run from its known fields, so unknown/extra properties never leak into a
 * replayed run and the accepted value is the one the caller can safely reuse.
 */

/** Schema version written to and accepted from a ghost record. */
export const GHOST_RUN_VERSION = 1;

/** The logical actions a ghost may record, in engine spelling. */
export const GHOST_ACTIONS = ['block', 'charge', 'strike'] as const;

/** One logical action a ghost may record. */
export type GhostAction = (typeof GHOST_ACTIONS)[number];

/** Terminal statuses a recorded run can carry. */
export const GHOST_RUN_STATUSES = ['won', 'lost'] as const;

/** Terminal status of a recorded run; a ghost is always a finished duel. */
export type GhostRunStatus = (typeof GHOST_RUN_STATUSES)[number];

/** Maximum number of recorded inputs one ghost may carry. */
export const GHOST_MAX_INPUTS = 2048;

/**
 * Largest absolute tick a recorded input may target (10 minutes at the
 * engine's 120 ticks per second). Longer recordings are rejected instead of
 * being accepted and silently exhausting the replay budget.
 */
export const GHOST_MAX_TICK = 72_000;

/** Largest recorded result duration in milliseconds; matches {@link GHOST_MAX_TICK}. */
export const GHOST_MAX_ELAPSED_MS = 600_000;

/**
 * Opening wind-ups a standard Zhen Sha duel may record, in fixed ticks.
 *
 * This is the product rule, kept separate from the wire format:
 * `validateGhostRun` still accepts any integer in `1..GHOST_MAX_TICK` so a
 * custom chart (the 36-tick chart the tests exercise, for example) can be
 * recorded, encoded and decoded unchanged. The Zhen Sha browser route applies
 * {@link isStandardGhostOpening} to a decoded run instead, and both values
 * mirror the game's own constants — `FIRST_TELEGRAPH_TICKS` in
 * `src/games/zhen-sha/engine.ts` and `TUTORIAL_FIRST_TELEGRAPH_TICKS` in
 * `src/games/zhen-sha/tutorial.ts` — so the share-link check can never accept
 * an opening the ordinary duel does not produce.
 */
export const GHOST_STANDARD_FIRST_TELEGRAPH_TICKS = [180, 270] as const;

/** One logical input at an absolute fixed tick, in recording order. */
export interface GhostInput {
  readonly action: GhostAction;
  /** Absolute fixed tick, counted from the opening of the recorded duel. */
  readonly tick: number;
}

/** Recorded result of the finished duel. */
export interface GhostRunResult {
  readonly status: GhostRunStatus;
  readonly elapsedMs: number;
  readonly perfects: number;
}

/**
 * One complete ghost recording.
 *
 * `firstTelegraphTicks` belongs to the recording, not to the viewer: replaying
 * with the recorded value keeps both duels on the same chart, even when the
 * original round stretched its first wind-up for the tutorial.
 */
export interface GhostRun {
  readonly version: typeof GHOST_RUN_VERSION;
  readonly seed: number;
  /** Opening wind-up in fixed ticks, recorded from the original duel. */
  readonly firstTelegraphTicks: number;
  /** Inputs in recording order; equal ticks keep their recorded order. */
  readonly inputs: readonly GhostInput[];
  readonly result: GhostRunResult;
}

/** Every stable reason validation can reject a ghost record. */
export const GHOST_VALIDATION_ERROR_CODES = [
  'not-object',
  'version',
  'seed',
  'first-telegraph',
  'inputs',
  'too-many-inputs',
  'input',
  'action',
  'tick',
  'input-order',
  'result',
  'status',
  'elapsed',
  'perfects',
  'perfects-exceed-inputs',
] as const;

/** Stable rejection code returned by {@link validateGhostRun}. */
export type GhostValidationErrorCode =
  (typeof GHOST_VALIDATION_ERROR_CODES)[number];

/** A rejected ghost record; the code is stable and the message is fixed. */
export interface GhostValidationError {
  readonly ok: false;
  readonly code: GhostValidationErrorCode;
  readonly message: string;
}

/** An accepted ghost record plus the clean copy validation rebuilt. */
export interface GhostValidationOk {
  readonly ok: true;
  readonly run: GhostRun;
}

/** Result of validating one untrusted ghost value. */
export type GhostValidation = GhostValidationOk | GhostValidationError;

function reject(
  code: GhostValidationErrorCode,
  message: string,
): GhostValidationError {
  return Object.freeze({ ok: false, code, message });
}

function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A safe integer at or above zero; the shape every tick/count field needs. */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** True when `value` is one of the ghost's logical actions. */
export function isGhostAction(value: unknown): value is GhostAction {
  return (
    typeof value === 'string' &&
    (GHOST_ACTIONS as readonly string[]).includes(value)
  );
}

/** True when `value` is a terminal status a ghost may record. */
export function isGhostRunStatus(value: unknown): value is GhostRunStatus {
  return (
    typeof value === 'string' &&
    (GHOST_RUN_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * True when `value` is an opening wind-up a standard Zhen Sha duel records.
 *
 * Read-only: this never mutates `value` and never throws. It is the product
 * rule the browser route applies after decoding; `validateGhostRun` does not
 * call it, so the wire format remains open to custom charts.
 */
export function isStandardGhostOpening(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    (GHOST_STANDARD_FIRST_TELEGRAPH_TICKS as readonly number[]).includes(value)
  );
}

/**
 * Validate an untrusted ghost value and rebuild the accepted run.
 *
 * Input order is the replay order: ticks must be non-decreasing, so two inputs
 * on the same tick keep exactly the order they were recorded in. Every limit
 * from {@link GHOST_MAX_INPUTS}, {@link GHOST_MAX_TICK} and
 * {@link GHOST_MAX_ELAPSED_MS} is enforced here rather than at replay time, so
 * the same bad payload always produces the same code and message.
 */
export function validateGhostRun(value: unknown): GhostValidation {
  if (!isPlainObject(value)) {
    return reject('not-object', '幽灵记录必须是对象');
  }
  if (value.version !== GHOST_RUN_VERSION) {
    return reject(
      'version',
      `幽灵记录版本必须是 ${GHOST_RUN_VERSION}`,
    );
  }

  const seed = value.seed;
  if (typeof seed !== 'number' || !Number.isSafeInteger(seed)) {
    return reject('seed', '幽灵记录的 seed 必须是安全整数');
  }

  const firstTelegraphTicks = value.firstTelegraphTicks;
  if (
    !isCount(firstTelegraphTicks) ||
    firstTelegraphTicks < 1 ||
    firstTelegraphTicks > GHOST_MAX_TICK
  ) {
    return reject(
      'first-telegraph',
      `幽灵记录的开局节奏必须是 1-${GHOST_MAX_TICK} 的整数`,
    );
  }

  const rawInputs = value.inputs;
  if (!Array.isArray(rawInputs)) {
    return reject('inputs', '幽灵记录的 inputs 必须是数组');
  }
  if (rawInputs.length > GHOST_MAX_INPUTS) {
    return reject(
      'too-many-inputs',
      `幽灵记录最多包含 ${GHOST_MAX_INPUTS} 个输入`,
    );
  }

  const inputs: GhostInput[] = [];
  let previousTick = 0;
  for (let index = 0; index < rawInputs.length; index += 1) {
    // A hole (for example a sparse array from a hand-built payload) is a
    // truncated recording, not an input to skip.
    if (!Object.hasOwn(rawInputs, index)) {
      return reject('inputs', '幽灵记录的 inputs 不能有空洞');
    }
    const rawInput: unknown = rawInputs[index];
    if (!isPlainObject(rawInput)) {
      return reject('input', `幽灵记录 inputs[${index}] 必须是对象`);
    }
    const action = rawInput.action;
    if (!isGhostAction(action)) {
      return reject(
        'action',
        `幽灵记录 inputs[${index}].action 必须是 ${GHOST_ACTIONS.join('、')} 之一`,
      );
    }
    const tick = rawInput.tick;
    if (!isCount(tick) || tick > GHOST_MAX_TICK) {
      return reject(
        'tick',
        `幽灵记录 inputs[${index}].tick 必须是 0-${GHOST_MAX_TICK} 的整数`,
      );
    }
    if (index > 0 && tick < previousTick) {
      return reject(
        'input-order',
        `幽灵记录 inputs[${index}].tick 不能小于前一个输入`,
      );
    }
    previousTick = tick;
    inputs.push(Object.freeze({ action, tick }));
  }

  const rawResult = value.result;
  if (!isPlainObject(rawResult)) {
    return reject('result', '幽灵记录的 result 必须是对象');
  }
  const status = rawResult.status;
  if (!isGhostRunStatus(status)) {
    return reject(
      'status',
      `幽灵记录的 result.status 必须是 ${GHOST_RUN_STATUSES.join(' 或 ')}`,
    );
  }
  const elapsedMs = rawResult.elapsedMs;
  if (
    typeof elapsedMs !== 'number' ||
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0 ||
    elapsedMs > GHOST_MAX_ELAPSED_MS
  ) {
    return reject(
      'elapsed',
      `幽灵记录的 result.elapsedMs 必须是 0-${GHOST_MAX_ELAPSED_MS} 的有限数字`,
    );
  }
  const perfects = rawResult.perfects;
  if (!isCount(perfects)) {
    return reject('perfects', '幽灵记录的 result.perfects 必须是非负整数');
  }
  // Every perfect costs one recorded block. A run whose inputs were truncated
  // while its result kept the original count is inconsistent and rejected.
  if (perfects > inputs.length) {
    return reject(
      'perfects-exceed-inputs',
      '幽灵记录的 result.perfects 不能超过输入数量',
    );
  }

  const run: GhostRun = Object.freeze({
    version: GHOST_RUN_VERSION,
    seed,
    firstTelegraphTicks,
    inputs: Object.freeze(inputs),
    result: Object.freeze({ status, elapsedMs, perfects }),
  });
  return Object.freeze({ ok: true, run });
}

/** True when `value` is a complete, in-limit ghost record. */
export function isGhostRun(value: unknown): value is GhostRun {
  return validateGhostRun(value).ok;
}
