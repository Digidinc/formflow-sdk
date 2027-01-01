/**
 * Rating / NPS helpers shared by validation, conditional logic and payload
 * building. PARITY-CRITICAL: mirrors `parseRatingNumber`, `ratingScale`,
 * `validationRuleList` and `conditionalComparable` in the plugin's
 * `server/src/utils/validation-rules.ts`.
 */

/** Hard bounds of any rating scale; NPS uses the full 0–10 range. */
export const RATING_SCALE_LIMITS = { min: 0, max: 10 } as const;

/** Default scale of a rating field with no min/max rule (the original 1–10). */
export const DEFAULT_RATING_SCALE = { min: 1, max: 10 } as const;

/**
 * Parse a rating value or a rating min/max bound. Only a finite whole number or
 * a string holding one (e.g. `'0'`, `' 7 '`) is accepted. Booleans, arrays,
 * objects, blank strings, decimals and anything else return `null`, so `false`,
 * `[null]` or `''` can never turn into a 0 score.
 */
export function parseRatingNumber(value: unknown): number | null {
  let parsed: number;
  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string' && /^[+-]?\d+$/.test(value.trim())) {
    parsed = Number(value.trim());
  } else {
    return null;
  }
  // `+ 0` turns -0 into 0.
  return Number.isSafeInteger(parsed) ? parsed + 0 : null;
}

const isRuleRecord = (rule: unknown): rule is { type?: unknown; value?: unknown } =>
  typeof rule === 'object' && rule !== null && !Array.isArray(rule);

/**
 * A field's validation rules as a clean list. Tolerates legacy data where
 * `validation` is `null`/missing or contains `null` entries.
 */
export function validationRuleList<T>(rules: unknown): T[] {
  return (Array.isArray(rules) ? rules.filter(isRuleRecord) : []) as T[];
}

function ratingBound(rules: unknown, type: 'min' | 'max'): unknown {
  return validationRuleList<{ type?: unknown; value?: unknown }>(rules).find(
    (rule) => rule.type === type
  )?.value;
}

/**
 * Effective scale of a rating field, e.g. to render the right number of
 * options. Without rules it is 1–10; a `min` rule of 0 (or lower) opens it to 0
 * (NPS); min/max rules narrow it, always clamped to 0–10. Unparseable bounds
 * are ignored.
 */
export function ratingScale(rules: unknown): { min: number; max: number } {
  const min = parseRatingNumber(ratingBound(rules, 'min'));
  const max = parseRatingNumber(ratingBound(rules, 'max'));
  return {
    min: min === null ? DEFAULT_RATING_SCALE.min : Math.max(RATING_SCALE_LIMITS.min, min),
    max: max === null ? DEFAULT_RATING_SCALE.max : Math.min(RATING_SCALE_LIMITS.max, max),
  };
}

/**
 * Normalize a value for an equals/not_equals conditional comparison. Values of
 * a rating source (and the rule's own value) that parse as a whole number are
 * compared by number, so `'0'`, `' 0'`, `'00'` and `0` all match a rule on 0.
 * Everything else keeps the original string comparison.
 */
export function conditionalComparable(value: unknown, sourceType?: string): string {
  if (sourceType === 'rating') {
    const parsed = parseRatingNumber(value);
    if (parsed !== null) return String(parsed);
  }
  return String(value ?? '');
}

/**
 * Payload form of a rating value: a whole-number answer is sent as that number
 * and an unanswered (blank) rating as `null`, so it stays missing through save
 * and resume instead of being stored as 0. Other values pass through for the
 * server to reject.
 */
export function ratingPayloadValue(value: unknown): unknown {
  const parsed = parseRatingNumber(value);
  if (parsed !== null) return parsed;
  return typeof value === 'string' && value.trim() === '' ? null : value;
}
