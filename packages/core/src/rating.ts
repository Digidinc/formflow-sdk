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

type RatingRule = { type?: unknown; value?: unknown; message?: unknown };

/**
 * Parse a stored rating min/max bound the way older versions read it
 * (`Number(value)`), so any numeric string they enforced (`'5'`, `'5.5'`,
 * `'5e0'`) is still enforced and never widened. Blank strings and non-numbers
 * (booleans, arrays, objects) are `null` and ignored.
 */
function parseRatingBound(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const bound = Number(value);
    return Number.isFinite(bound) ? bound : null;
  }
  return null;
}

function ratingBounds(rules: unknown, type: 'min' | 'max'): number[] {
  return validationRuleList<RatingRule>(rules)
    .filter((rule) => rule.type === type)
    .map((rule) => parseRatingBound(rule.value))
    .filter((bound): bound is number => bound !== null);
}

/**
 * Effective scale of a rating field, e.g. to render the right options. Without
 * rules it is 1–10; a `min` rule of 0 (or lower) opens it to 0 (NPS). Every
 * min/max rule applies and the strictest wins, clamped to 0–10. A decimal
 * bound from an older form is rounded inwards (max 5.5 allows up to 5), so it
 * is never widened.
 */
export function ratingScale(rules: unknown): { min: number; max: number } {
  const mins = ratingBounds(rules, 'min').map((bound) => Math.ceil(bound));
  const maxes = ratingBounds(rules, 'max').map((bound) => Math.floor(bound));
  return {
    min: mins.length ? Math.max(RATING_SCALE_LIMITS.min, ...mins) : DEFAULT_RATING_SCALE.min,
    max: maxes.length ? Math.min(RATING_SCALE_LIMITS.max, ...maxes) : DEFAULT_RATING_SCALE.max,
  };
}

/**
 * Error for a non-empty rating value, or `null` when it is a whole number on
 * the field's scale. An out-of-scale answer gets the custom message of the
 * first min/max rule it breaks, falling back to the scale message.
 */
export function ratingValueError(value: unknown, rules: unknown): string | null {
  const scale = ratingScale(rules);
  const n = parseRatingNumber(value);
  if (n !== null && n >= scale.min && n <= scale.max) return null;
  if (n !== null) {
    const broken = validationRuleList<RatingRule>(rules).find((rule) => {
      const bound = parseRatingBound(rule.value);
      if (bound === null || typeof rule.message !== 'string' || rule.message === '') return false;
      return (rule.type === 'min' && n < bound) || (rule.type === 'max' && n > bound);
    });
    if (broken) return broken.message as string;
  }
  return `Rating must be a whole number between ${scale.min} and ${scale.max}`;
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

