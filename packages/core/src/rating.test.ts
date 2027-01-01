import { describe, expect, it, vi } from 'vitest';
import {
  parseRatingNumber,
  partitionFieldsByVisibility,
  ratingScale,
  validateFields,
  validateFieldType,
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

describe('untouched ratings stay missing through submit, save and resume', () => {
  it('sends null for an untouched rating and the number for a chosen one', () => {
    expect(buildSubmitData(npsForm, { score: '' }).json?.score).toBeNull();
    expect(buildSubmitData(npsForm, { score: '00' }).json?.score).toBe(0);
    expect(buildSubmitData(npsForm, { score: 0, why: 'meh' }).json).toMatchObject({
      score: 0,
      why: 'meh',
    });
  });

  it('saves null, resumes as missing, and required still fails', async () => {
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

    await store.savePartial();
    expect(savePartial.mock.calls[0][1].score).toBeNull();

    await store.loadPartial('t');
    expect(store.getState().values.score).toBeNull();
    expect(store.validateForm().errors.score).toEqual(['Score is required']);

    store.setFieldValue('score', 0);
    expect(store.validateForm().valid).toBe(true);
    await store.savePartial();
    expect(savePartial.mock.calls[1][1].score).toBe(0);
  });
});
