import { describe, expect, it, vi } from 'vitest';
import {
  evaluateConditional,
  parseRatingNumber,
  partitionFieldsByVisibility,
  ratingScale,
  validateFields,
  validateFieldType,
  validateFiles,
  validateForm,
  validateSubset,
} from './index';
import { buildSubmitData } from './serialize';
import { createFormStore } from './store';
import type { FormFlowClient } from './client';
import { field, npsForm } from './__fixtures__/forms';
import type { FormField } from './types';

const NPS_RULES = [
  { type: 'min', value: 0 },
  { type: 'max', value: 10 },
];
const rating = (extra: Partial<FormField> = {}) =>
  field({ type: 'rating', name: 'score', label: 'Score', ...extra });
const errorsFor = (f: FormField, value: unknown) =>
  validateFields([f], { score: value }).errors.score ?? [];

describe('rating scale', () => {
  it('defaults to 1–10; an NPS min rule of 0 opens 0–10; min/max narrow within 0–10', () => {
    expect(ratingScale(undefined)).toEqual({ min: 1, max: 10 });
    expect(ratingScale(NPS_RULES)).toEqual({ min: 0, max: 10 });
    expect(ratingScale([{ type: 'min', value: '0' }])).toEqual({ min: 0, max: 10 });
    expect(ratingScale([{ type: 'min', value: '' }])).toEqual({ min: 1, max: 10 });
    expect(ratingScale([{ type: 'min', value: -5 }, { type: 'max', value: 20 }])).toEqual({
      min: 0,
      max: 10,
    });
    expect(ratingScale([{ type: 'max', value: '5' }])).toEqual({ min: 1, max: 5 });
  });

  it('generic rating fields still reject 0; NPS accepts 0 and its aliases', () => {
    expect(errorsFor(rating(), 0)).toEqual(['Rating must be a whole number between 1 and 10']);
    for (const value of [0, '0', ' 0 ', '00', 5, 10]) {
      expect(errorsFor(rating({ validation: NPS_RULES }), value)).toEqual([]);
    }
  });

  it('rejects out-of-range and decimal values with one scale message', () => {
    const stars = rating({
      validation: [
        { type: 'min', value: 1 },
        { type: 'max', value: 5 },
      ],
    });
    expect(errorsFor(stars, 6)).toEqual(['Rating must be a whole number between 1 and 5']);
    for (const value of [-1, 11, 2.5, '2.5', 'abc', '0x0', '1e1']) {
      expect(errorsFor(rating({ validation: NPS_RULES }), value)).toEqual([
        'Rating must be a whole number between 0 and 10',
      ]);
    }
  });
});

describe('rating parsing — booleans, arrays and blanks are never 0', () => {
  it('parses only finite whole numbers and integer strings', () => {
    expect(parseRatingNumber(false)).toBeNull();
    expect(parseRatingNumber(true)).toBeNull();
    expect(parseRatingNumber([null])).toBeNull();
    expect(parseRatingNumber([0])).toBeNull();
    expect(parseRatingNumber('')).toBeNull();
    expect(parseRatingNumber(Infinity)).toBeNull();
    expect(Object.is(parseRatingNumber('-0'), 0)).toBe(true);
    expect(parseRatingNumber(' 7 ')).toBe(7);
  });

  it('rejects false, true, [null], [0] and objects on an NPS field', () => {
    for (const value of [false, true, [null], [0], ['5'], {}]) {
      expect(validateFieldType('rating', value, NPS_RULES)).toBe(
        'Rating must be a whole number between 0 and 10'
      );
    }
  });

  it('ignores boolean/array bounds', () => {
    expect(ratingScale([{ type: 'min', value: false }])).toEqual({ min: 1, max: 10 });
    expect(ratingScale([{ type: 'max', value: [3] }])).toEqual({ min: 1, max: 10 });
  });
});

describe('required rating', () => {
  it('treats 0 as an answer and missing/blank/[] as missing', () => {
    const f = rating({ required: true, validation: NPS_RULES });
    expect(errorsFor(f, 0)).toEqual([]);
    expect(errorsFor(f, '0')).toEqual([]);
    for (const missing of [undefined, null, '', []]) {
      expect(errorsFor(f, missing)).toEqual(['Score is required']);
    }
  });
});

describe('validation: null and legacy null rule entries', () => {
  it('does not crash and uses the default scale', () => {
    expect(errorsFor(rating({ validation: null as never }), 5)).toEqual([]);
    expect(errorsFor(rating({ validation: null as never }), 0)).toHaveLength(1);
    expect(
      errorsFor(rating({ validation: [null, { type: 'min', value: 0 }] as never }), 0)
    ).toEqual([]);
    expect(ratingScale(null)).toEqual({ min: 1, max: 10 });
    expect(ratingScale([null, undefined, 'x'])).toEqual({ min: 1, max: 10 });
    expect(validateFieldType('rating', 5, null)).toBeNull();
    expect(
      validateFields([field({ type: 'text', name: 'a', label: 'A', validation: [null] as never })], {
        a: 'x',
      }).valid
    ).toBe(true);
  });
});

describe('conditional follow-ups on a rating of 0', () => {
  const followUp = field({
    type: 'textarea',
    name: 'why',
    label: 'Why?',
    conditional: { field: 'score', operator: 'equals', value: '0' },
  });
  const notZero = field({
    type: 'textarea',
    name: 'thanks',
    label: 'Thanks',
    conditional: { field: 'score', operator: 'not_equals', value: '0' },
  });
  const nps = rating({ validation: NPS_RULES });

  it('shows the 0 follow-up for every zero alias', () => {
    for (const alias of [0, '0', ' 0', '00', '+0', '-0']) {
      const { visible } = partitionFieldsByVisibility([nps, followUp, notZero], { score: alias });
      expect(visible.map((f) => f.name)).toEqual(['score', 'why']);
    }
    const ruleOnNumber = { ...followUp, conditional: { ...followUp.conditional!, value: 0 } };
    expect(partitionFieldsByVisibility([nps, ruleOnNumber], { score: '00' }).visible).toHaveLength(2);
  });

  it('does not treat false or blank as 0, and keeps string equality for other sources', () => {
    expect(partitionFieldsByVisibility([nps, followUp], { score: false }).visible).toHaveLength(1);
    expect(partitionFieldsByVisibility([nps, followUp], { score: '' }).visible).toHaveLength(1);
    const text = field({ type: 'text', name: 'score', label: 'Code' });
    expect(partitionFieldsByVisibility([text, followUp], { score: '00' }).visible).toHaveLength(1);
  });
});

describe('untouched ratings stay missing through save and resume', () => {
  it('resumes a server-saved null as missing, and required still fails', async () => {
    const savePartial = vi.fn().mockResolvedValue({ resumeToken: 't', expiresAt: '' });
    const loadPartial = vi
      .fn()
      .mockResolvedValue({ data: { score: null }, metadata: { resumeToken: 't' } });
    const client = {
      getForm: vi.fn(),
      submit: vi.fn(),
      validateStep: vi.fn(),
      savePartial,
      loadPartial,
    } as unknown as FormFlowClient;
    const store = createFormStore(npsForm, { client });
    expect(store.getState().values.score).toBe('');
    // Blank means unanswered; the plugin stores it as null.
    await store.savePartial();
    expect(savePartial.mock.calls[0][1].score).toBe('');

    await store.loadPartial('t');
    expect(store.getState().values.score).toBeNull();
    expect(store.validateForm().errors.score).toEqual(['Score is required']);

    store.setFieldValue('score', 0);
    expect(store.validateForm().valid).toBe(true);
  });
});

/* ===== Final review round ===== */

const requiredWhy = field({
  type: 'textarea',
  name: 'why',
  label: 'Why?',
  id: 'f_why',
  required: true,
  conditional: { field: 'score', operator: 'equals', value: '0' },
});
const requiredProof = field({
  type: 'file',
  name: 'proof',
  label: 'Proof',
  required: true,
  conditional: { field: 'score', operator: 'equals', value: '0' },
});
const npsScore = rating({ id: 'f_score', validation: NPS_RULES });
const withFollowUps = [npsScore, requiredWhy, requiredProof];

describe('visibility and validation use the same parsed value', () => {
  it("enforces a visible required follow-up for '00' and other zero aliases", () => {
    for (const alias of ['00', ' 0', '+0', 0]) {
      const data = { score: alias };
      const { visible } = partitionFieldsByVisibility(withFollowUps, data);
      expect(visible.map((f) => f.name)).toEqual(['score', 'why', 'proof']);
      expect(validateForm(withFollowUps, data).errors).toMatchObject({
        why: ['Why? is required'],
        proof: ['Proof is required'],
      });
      expect(validateFields(visible, data, withFollowUps).errors.why).toEqual([
        'Why? is required',
      ]);
      expect(validateFields(withFollowUps, data).errors.why).toEqual(['Why? is required']);
      expect(validateFiles(withFollowUps, data).errors.proof).toEqual(['Proof is required']);
      expect(validateSubset(withFollowUps, ['f_why'], data).errors.why).toEqual([
        'Why? is required',
      ]);
    }
  });

  it('never validates a hidden follow-up', () => {
    for (const data of [{ score: '5' }, { score: '' }, { score: false }]) {
      expect(validateForm(withFollowUps, data).errors.why).toBeUndefined();
      expect(validateFields(withFollowUps, data).errors.why).toBeUndefined();
      expect(validateFiles(withFollowUps, data).errors.proof).toBeUndefined();
    }
  });

  it('store field-level validation agrees with the visible set', () => {
    const client = { trackStart: vi.fn() } as unknown as FormFlowClient;
    const store = createFormStore(
      { ...npsForm, fields: [npsScore, requiredWhy] },
      { client, validateOn: 'change' }
    );
    store.setFieldValue('score', '00');
    expect(store.getState().visibleFieldNames).toContain('why');
    store.setFieldTouched('why');
    expect(store.validateField('why')).toEqual(['Why? is required']);
  });
});

describe('every min/max rule applies; decimals never widen', () => {
  it('uses the strictest of several max or min rules', () => {
    const twoMax = rating({
      validation: [
        { type: 'max', value: 10 },
        { type: 'max', value: 5 },
      ],
    });
    expect(errorsFor(twoMax, 6)).toEqual(['Rating must be a whole number between 1 and 5']);
    expect(errorsFor(twoMax, 5)).toEqual([]);
    const twoMin = rating({
      validation: [
        { type: 'min', value: 0 },
        { type: 'min', value: 3 },
      ],
    });
    expect(errorsFor(twoMin, 2)).toEqual(['Rating must be a whole number between 3 and 10']);
  });

  it('rounds legacy decimal bounds inwards', () => {
    const decimalMax = rating({ validation: [{ type: 'max', value: 5.5 }] });
    expect(errorsFor(decimalMax, 6)).toEqual(['Rating must be a whole number between 1 and 5']);
    expect(errorsFor(decimalMax, 5)).toEqual([]);
    expect(ratingScale([{ type: 'max', value: '5.5' }])).toEqual({ min: 1, max: 5 });
    const decimalMin = rating({ validation: [{ type: 'min', value: 1.5 }] });
    expect(errorsFor(decimalMin, 1)).toEqual(['Rating must be a whole number between 2 and 10']);
    expect(errorsFor(decimalMin, 2)).toEqual([]);
  });
});

describe('custom min/max messages', () => {
  const custom = rating({
    validation: [
      { type: 'min', value: 0, message: '' },
      { type: 'max', value: 5, message: 'Pick 5 or less' },
      { type: 'min', value: 2, message: 'Pick at least 2' },
    ],
  });

  it('returns the message of the rule the answer breaks', () => {
    expect(errorsFor(custom, 7)).toEqual(['Pick 5 or less']);
    expect(errorsFor(custom, 1)).toEqual(['Pick at least 2']);
    expect(errorsFor(custom, 3)).toEqual([]);
  });

  it('falls back to the scale message for non-numbers and the 0–10 limits', () => {
    expect(errorsFor(custom, 'abc')).toEqual(['Rating must be a whole number between 2 and 5']);
    expect(
      errorsFor(rating({ validation: [{ type: 'max', value: 20, message: 'Too high' }] }), 11)
    ).toEqual(['Rating must be a whole number between 1 and 10']);
  });
});

describe('payloads keep the values visibility was computed on', () => {
  it('keeps a completed contains follow-up and sends the rating as entered', () => {
    const contains = field({
      type: 'textarea',
      name: 'detail',
      label: 'Detail',
      conditional: { field: 'score', operator: 'contains', value: '0' },
    });
    const schema = { ...npsForm, fields: [npsScore, contains] };
    const { json } = buildSubmitData(schema, { score: '10', detail: 'Great' });
    expect(json).toMatchObject({ score: '10', detail: 'Great' });
    const { formData } = buildSubmitData(
      { ...schema, fields: [...schema.fields, field({ type: 'file', name: 'f', label: 'F' })] },
      { score: '10', detail: 'Great', f: new File(['x'], 'x.txt') }
    );
    expect(formData?.get('score')).toBe('10');
    expect(formData?.get('detail')).toBe('Great');
    // Untouched stays blank (the plugin stores blank as null).
    expect(buildSubmitData(npsForm, { score: '' }).json?.score).toBe('');
  });
});

/* ===== Merge-readiness round ===== */

describe('legacy numeric-string bounds', () => {
  it("still enforces bounds such as '5e0', strictest first", () => {
    expect(ratingScale([{ type: 'max', value: '5e0' }])).toEqual({ min: 1, max: 5 });
    expect(
      ratingScale([
        { type: 'max', value: '5e0' },
        { type: 'max', value: 8 },
        { type: 'min', value: '2e0' },
      ])
    ).toEqual({ min: 2, max: 5 });
    expect(errorsFor(rating({ validation: [{ type: 'max', value: '5e0' }] }), 6)).toEqual([
      'Rating must be a whole number between 1 and 5',
    ]);
    expect(ratingScale([{ type: 'max', value: 'abc' }])).toEqual({ min: 1, max: 10 });
  });
});

describe('copied field objects', () => {
  it('match by id or name, so copies never skip required text or file checks', () => {
    for (const alias of ['00', 0]) {
      const data = { score: alias };
      const visibleCopies = partitionFieldsByVisibility(withFollowUps, data).visible.map((f) => ({
        ...f,
      }));
      expect(validateFields(visibleCopies, data, withFollowUps).errors.why).toEqual([
        'Why? is required',
      ]);
      expect(validateFiles(visibleCopies, data, withFollowUps).errors.proof).toEqual([
        'Proof is required',
      ]);
      const noIds = withFollowUps.map(({ id: _id, ...rest }) => rest as FormField);
      expect(
        validateFields(
          noIds.map((f) => ({ ...f })),
          data,
          noIds
        ).errors.why
      ).toEqual(['Why? is required']);
    }
    const hiddenCopies = withFollowUps.map((f) => ({ ...f }));
    expect(validateFields(hiddenCopies, { score: '5' }, withFollowUps).errors.why).toBeUndefined();
  });
});

describe('contains keeps its released semantics', () => {
  // The SDK and plugin publish independently, so `contains` must not change
  // here: mixed versions would disagree on which follow-ups are visible.
  const containsZero = field({
    type: 'textarea',
    name: 'detail',
    label: 'Detail',
    required: true,
    conditional: { field: 'score', operator: 'contains', value: '0' },
  });

  it('never matches a number target, and substring-matches a string', () => {
    const rule = { field: 'score', operator: 'contains' as const, value: '0' };
    expect(evaluateConditional(rule, { score: 10 })).toBe(false);
    expect(evaluateConditional(rule, { score: '10' })).toBe(true);
    expect(validateForm([npsScore, containsZero], { score: 10 }).errors.detail).toBeUndefined();
    expect(validateForm([npsScore, containsZero], { score: '10' }).errors.detail).toEqual([
      'Detail is required',
    ]);
  });

  it('payloads keep the values visibility was computed on', () => {
    const schema = { ...npsForm, fields: [npsScore, containsZero] };
    // Number answer: follow-up hidden, so it is not sent.
    expect(buildSubmitData(schema, { score: 10, detail: 'x' }).json).toEqual({ score: 10 });
    // String answer: follow-up visible and sent.
    expect(buildSubmitData(schema, { score: '10', detail: 'Great' }).json).toMatchObject({
      score: '10',
      detail: 'Great',
    });
  });
});
