import { describe, expect, it } from 'vitest';
import { validateFieldType } from './validation';

// The pattern @formflowjs/core used up to 1.2.0 (and the FormFlow plugin up to
// 1.7.0). Kept only as the reference the new check must agree with; never run
// it on untrusted input. The same tables live in the plugin's
// server/src/utils/__tests__/email.test.ts so both stay identical.
const LEGACY = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const accepts = (value: string) => validateFieldType('email', value) === null;

const VALID = [
  'a@b.co',
  'user@example.com',
  'first.last@example.com',
  'first.last+tag@sub.example.co.uk',
  'USER_123@EXAMPLE.ORG',
  "o'brien@example.ie",
  'x@y.z',
  'a@.b.c', // a domain starting with a dot was always accepted
  'a@..b',
  'a@b..c',
  'a@b.c.',
  'a.@b.c',
  '.a@b.c',
  'a"b@c.d',
  '"quoted"@example.com',
  'a@[127.0.0.1]',
  'пользователь@пример.рф',
  '用户@例子.广告',
  `${'a'.repeat(64)}@${'b'.repeat(63)}.com`,
];

const INVALID = [
  '',
  'plain',
  '@example.com',
  'user@',
  'user@example',
  'user@.com', // the only dot is the domain's first character
  'user@com.', // the only dot is the domain's last character
  'user@.',
  'user@..',
  'a@b@c.d',
  'a@@b.c',
  'user @example.com',
  'user@exa mple.com',
  ' user@example.com',
  'user@example.com ',
  'user@example.com\n',
  '\nuser@example.com',
  'user@example.com\t',
  'user\u00a0@example.com', // a non-breaking space counts as whitespace
  'user@example.com\u2028',
  'user@example.com\ufeff',
];

const N = 100_000;
const ADVERSARIAL = [
  `a@${'.'.repeat(N)} `,
  `a@${'.'.repeat(N)}`,
  `a@a${'.'.repeat(N)}\n`,
  `a@${'a.'.repeat(N / 2)} `,
  `a@${'a'.repeat(N)}`,
  `a@${'a'.repeat(N)}@`,
  'a'.repeat(N),
  `${'a'.repeat(N)} @b.c`,
  '@'.repeat(N),
  'a@'.repeat(N / 2),
];

describe('email validation', () => {
  it.each(VALID)('accepts %j', (email) => {
    expect(LEGACY.test(email)).toBe(true);
    expect(accepts(email)).toBe(true);
  });

  it.each(INVALID)('rejects %j', (email) => {
    expect(LEGACY.test(email)).toBe(false);
    expect(validateFieldType('email', email)).toBe('Invalid email address');
  });

  it('agrees with the legacy pattern on every string up to length 7', () => {
    const alphabet = ['a', '.', '@', ' ', '\u00a0', '\n', 'é'];
    let checked = 0;
    const mismatches: string[] = [];
    const sweep = (prefix: string, depth: number) => {
      if (accepts(prefix) !== LEGACY.test(prefix)) mismatches.push(prefix);
      checked += 1;
      if (depth === 0) return;
      for (const ch of alphabet) sweep(prefix + ch, depth - 1);
    };
    sweep('', 7);
    expect(mismatches).toEqual([]);
    expect(checked).toBeGreaterThan(900_000);
  });

  // The legacy pattern needs seconds on the first inputs (quadratic); the new
  // one must stay linear. 100k characters, 50 ms per call.
  it.each(ADVERSARIAL.map((input, i) => [i, input] as const))(
    'stays fast on adversarial input #%i',
    (_i, input) => {
      const started = performance.now();
      validateFieldType('email', input);
      expect(performance.now() - started).toBeLessThan(50);
    }
  );
});
