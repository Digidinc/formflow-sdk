import { describe, expect, it, vi } from 'vitest';
import {
  FORMULA_MAX_DEPTH,
  FORMULA_MAX_LENGTH,
  computeFormulaValues,
  parseFormula,
  type FormulaField,
} from './formula';
import { createFormStore } from './store';
import { buildSubmitData } from './serialize';
import type { FormFlowClient } from './client';
import type { FormSchema } from './types';
import { field } from './__fixtures__/forms';

const calc = (name: string, formula: unknown): FormulaField => ({
  type: 'calculated',
  name,
  attributes: { formula },
});
const num = (name: string): FormulaField => ({ type: 'number', name });
const run = (formula: string, values: Record<string, unknown> = {}) =>
  computeFormulaValues([num('a'), num('b'), calc('out', formula)], values).get('out');

describe('formula evaluator (same vectors as the plugin server)', () => {
  it.each([
    ['1 + 2 * 3', {}, 7],
    ['(1 + 2) * 3', {}, 9],
    ['10 - 4 - 3', {}, 3],
    ['-a + +b', { a: 2, b: 5 }, 3],
    ['0.1 + 0.2', {}, 0.3],
    ['a * b', { a: '3', b: ' 2.5 ' }, 7.5],
    ['min(a, b, 7)', { a: 4, b: 9 }, 4],
    ['MAX(a, b)', { a: 4, b: 9 }, 9],
    ['round(-2.5)', {}, -3],
    ['round(1.005, 2)', {}, 1.01],
    ['round(1, 11)', {}, null],
    ['if(a > 10, a * 0.9, a)', { a: 20 }, 18],
    ['(a >= 1) + (a == 1) + (a != 1) + (a < 1) + (a <= 1)', { a: 1 }, 3],
    ['a + b', { a: 4 }, 4],
    ['a + b', { a: 4, b: '' }, 4],
    ['a + b', { a: 4, b: 'abc' }, null],
    ['a + b', { a: 4, b: true }, null],
    ['a / b', { a: 4, b: 0 }, null],
    ['if(b == 0, 0, a / b)', { a: 4, b: 0 }, 0],
    ['a * 10', { a: 1e308 }, null],
  ] as const)('%s with %j = %s', (formula, values, expected) => {
    expect(run(formula, values)).toBe(expected);
  });

  it('rejects unsafe or malformed input with a message, never by running it', () => {
    for (const bad of ['a +', 'a = 1', 'a < b < c', 'alert(1)', 'process.exit()', 'a ^ 2']) {
      expect(parseFormula(bad).ok).toBe(false);
    }
    expect(parseFormula('x'.repeat(FORMULA_MAX_LENGTH + 1))).toMatchObject({ ok: false });
    const deep = FORMULA_MAX_DEPTH + 1;
    expect(parseFormula(`${'('.repeat(deep)}1${')'.repeat(deep)}`)).toEqual({
      ok: false,
      error: 'Formula is nested too deeply.',
    });
  });
});

const client = () =>
  ({ getForm: vi.fn(), submit: vi.fn(), validateStep: vi.fn() }) as unknown as FormFlowClient;

const orderForm: FormSchema = {
  title: 'Order',
  slug: 'order',
  fields: [
    field({ type: 'number', name: 'qty', label: 'Qty', order: 0 }),
    field({ type: 'number', name: 'price', label: 'Price', order: 1, defaultValue: '2.5' }),
    field({ type: 'radio', name: 'express', label: 'Express', order: 2 }),
    field({
      type: 'number',
      name: 'fee',
      label: 'Fee',
      order: 3,
      conditional: { field: 'express', operator: 'equals', value: 'yes' },
    }),
    field({
      type: 'calculated',
      name: 'total',
      label: 'Total',
      order: 4,
      attributes: { formula: 'qty * price + fee' },
    }),
    field({
      type: 'calculated',
      name: 'per_item',
      label: 'Per item',
      order: 5,
      attributes: { formula: 'round(total / qty, 2)' },
    }),
    field({ type: 'calculated', name: 'legacy', label: 'Legacy', order: 6 }),
  ],
  settings: {
    submitButtonText: 'Send',
    showResetButton: false,
    resetButtonText: 'Reset',
    layout: 'single',
    spam: { honeypot: false },
  },
};

describe('store: calculated fields', () => {
  it('computes formulas from defaults and keeps them live', () => {
    const store = createFormStore(orderForm, { client: client() });
    expect(store.getState().values.total).toBe(0);
    expect(store.getState().values.per_item).toBe('');

    store.setFieldValue('qty', '3');
    expect(store.getState().values.total).toBe(7.5);
    expect(store.getState().values.per_item).toBe(2.5);

    store.setValues({ express: 'yes', fee: '1' });
    expect(store.getState().values.total).toBe(8.5);
    // Hiding the fee drops it from the total even though its value is kept.
    store.setFieldValue('express', 'no');
    expect(store.getState().values.total).toBe(7.5);
    expect(store.getState().values.fee).toBe('1');

    store.setFieldValue('qty', 'abc');
    expect(store.getState().values.total).toBe('');
  });

  it('keeps formula fields read-only and leaves formula-less ones to the app', () => {
    const store = createFormStore(orderForm, {
      client: client(),
      initialValues: { qty: 2, total: 999, legacy: 'seed' },
    });
    expect(store.getState().values.total).toBe(5);
    store.setFieldValue('total', 1);
    expect(store.getState().values.total).toBe(5);
    store.setFieldValue('legacy', 'app value');
    expect(store.getState().values.legacy).toBe('app value');
    store.reset();
    expect(store.getState().values.total).toBe(5);
  });

  it('recomputes after loading a draft and sends the live value on submit', async () => {
    const c = client();
    (c as unknown as { loadPartial: unknown }).loadPartial = vi
      .fn()
      .mockResolvedValue({ data: { qty: 4, total: 1 }, resumeToken: 't' });
    const store = createFormStore(orderForm, { client: c });
    await store.loadPartial('t');
    expect(store.getState().values.total).toBe(10);
    const body = buildSubmitData(orderForm, store.getState().values);
    expect(body.json).toMatchObject({ total: 10, per_item: 2.5 });
  });

  it('changes nothing for schemas without formulas (older plugins)', () => {
    const legacy = {
      ...orderForm,
      fields: orderForm.fields.map((f) => ({ ...f, attributes: undefined })),
    };
    const store = createFormStore(legacy, { client: client(), initialValues: { total: 42 } });
    store.setFieldValue('qty', '3');
    expect(store.getState().values.total).toBe(42);
  });
});
