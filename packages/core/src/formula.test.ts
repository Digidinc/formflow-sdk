import { describe, expect, it, vi } from 'vitest';
import {
  FORMULA_MAX_DEPTH,
  FORMULA_MAX_LENGTH,
  evaluateFormula,
  parseFormula,
  resolveFormulas,
} from './formula';
import { partitionFieldsByVisibility } from './conditional';
import { createFormStore } from './store';
import { buildSubmitData } from './serialize';
import type { FormFlowClient } from './client';
import type { FormField, FormSchema } from './types';
import { field } from './__fixtures__/forms';
import vectors from './__fixtures__/formula-vectors.json';

const inputs = ['a', 'b', 'c'].map((name) => ({ type: 'number', name }));
const run = (formula: string, values: Record<string, unknown> = {}) =>
  resolveFormulas(
    [...inputs, { type: 'calculated', name: 'out', attributes: { formula } }],
    values,
    (all) => all
  ).get('out');

// Identical vectors are run by the FormFlow plugin's server test, so the value
// the SDK shows is the value the server stores.
describe('formula evaluator (shared vectors with the plugin server)', () => {
  it.each(vectors.evaluate as unknown as Array<[string, Record<string, unknown>, number | null]>)(
    '%s with %j = %s',
    (formula, values, expected) => {
      expect(run(formula, values)).toBe(expected);
    }
  );

  it('rejects unsafe, malformed and overflowing formulas without running them', () => {
    for (const bad of vectors.invalid) expect(parseFormula(bad).ok).toBe(false);
    expect(parseFormula('x'.repeat(FORMULA_MAX_LENGTH + 1))).toMatchObject({ ok: false });
    const deep = FORMULA_MAX_DEPTH + 1;
    expect(parseFormula(`${'('.repeat(deep)}1${')'.repeat(deep)}`)).toEqual({
      ok: false,
      error: 'Formula is nested too deeply.',
    });
  });

  const groups = vectors.resolve as unknown as Array<{
    name: string;
    fields: FormField[];
    cases: Array<[Record<string, unknown>, Record<string, unknown>, string[]?]>;
  }>;
  it.each(groups.map((group) => [group.name, group] as const))(
    'resolves formulas and visibility together: %s',
    (_name, group) => {
      for (const [values, expected, visibleNames] of group.cases) {
        const results = resolveFormulas(
          group.fields,
          values,
          (all, current) => partitionFieldsByVisibility(all, current).visible
        );
        expect(Object.fromEntries(Object.keys(expected).map((n) => [n, results.get(n)]))).toEqual(
          expected
        );
        if (visibleNames) {
          // What the store evaluates: results written into the values, "no value" as null.
          const live = { ...values, ...Object.fromEntries(results) };
          expect(
            partitionFieldsByVisibility(group.fields, live).visible.map((f) => f.name)
          ).toEqual(visibleNames);
        }
      }
    }
  );

  it('never lets a non-finite value from the read callback into a formula', () => {
    const parsed = parseFormula('min(a, 1)');
    if (!parsed.ok) throw new Error('parse');
    expect(evaluateFormula(parsed.ast, () => Infinity)).toBeNull();
    expect(evaluateFormula(parsed.ast, () => -Infinity)).toBeNull();
  });

  it('resolves long chains without recursion across fields', () => {
    const chain = [{ type: 'number', name: 'c0' }];
    for (let i = 1; i <= 3000; i += 1) {
      chain.push({ type: 'calculated', name: `c${i}`, attributes: { formula: `c${i - 1} + 1` } } as never);
    }
    expect(resolveFormulas(chain, { c0: 1 }, (all) => all).get('c3000')).toBe(3001);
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
    expect(store.getState().values.per_item).toBeNull();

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
    expect(store.getState().values.total).toBeNull();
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

  it('shows the same value the server stores when visibility depends on totals', () => {
    const chain: FormField[] = [field({ type: 'radio', name: 'switch', label: 'S' })];
    for (let i = 1; i <= 6; i += 1) {
      chain.push(
        field({
          type: 'number',
          name: `x${i}`,
          label: `x${i}`,
          conditional:
            i === 1
              ? { field: 'switch', operator: 'equals', value: 'on' }
              : { field: `c${i - 1}`, operator: 'equals', value: '1' },
        }),
        field({ type: 'calculated', name: `c${i}`, label: `c${i}`, attributes: { formula: `x${i}` } })
      );
    }
    const schema = { ...orderForm, fields: chain };
    const store = createFormStore(schema, { client: client() });
    const ones = Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => [`x${i}`, 1]));
    store.setValues({ switch: 'on', ...ones });
    expect(store.getState().values.c6).toBe(1);
    store.setFieldValue('switch', 'off');
    const values = store.getState().values;
    expect([1, 2, 3, 4, 5, 6].map((i) => values[`c${i}`])).toEqual([0, 0, 0, 0, 0, 0]);
    expect(store.getState().visibleFieldNames.filter((n) => n.startsWith('x'))).toEqual([]);
    // What is submitted recomputes to the same values on the server.
    const body = buildSubmitData(schema, values).json as Record<string, unknown>;
    const server = resolveFormulas(
      chain,
      body,
      (all, current) => partitionFieldsByVisibility(all, current).visible
    );
    expect([1, 2, 3, 4, 5, 6].map((i) => server.get(`c${i}`))).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('clears the error of a computed field once its inputs are fixed', () => {
    const schema = {
      ...orderForm,
      fields: [
        field({ type: 'number', name: 'qty', label: 'Qty' }),
        field({
          type: 'calculated',
          name: 'total',
          label: 'Total',
          required: true,
          attributes: { formula: '1 / qty' },
        }),
      ],
    };
    const store = createFormStore(schema, { client: client(), validateOn: 'change' });
    store.setFieldValue('qty', '0');
    store.validateForm();
    expect(store.getState().errors.total).toEqual(['Total is required']);
    store.setFieldValue('qty', '2');
    expect(store.getState().values.total).toBe(0.5);
    expect(store.getState().errors.total).toBeUndefined();
  });

  it('keeps a contains-empty rule hidden while a result is missing, as the server does', () => {
    const schema = {
      ...orderForm,
      fields: [
        field({ type: 'number', name: 'qty', label: 'Qty' }),
        field({ type: 'calculated', name: 'total', label: 'Total', attributes: { formula: '1 / qty' } }),
        field({
          type: 'number',
          name: 'fee',
          label: 'Fee',
          required: true,
          conditional: { field: 'total', operator: 'contains', value: '' },
        }),
      ],
    };
    const store = createFormStore(schema, { client: client(), initialValues: { qty: '0' } });
    expect(store.getState().values.total).toBeNull();
    expect(store.getState().visibleFieldNames).toEqual(['qty', 'total']);
    expect(store.validateForm().valid).toBe(true);
  });

  it('evaluates rules on the values as sent when the submit is multipart', () => {
    // A number typed into a number field is 12 in state but '12' in multipart,
    // and `contains` matches only the text (as released on the server).
    const schema = {
      ...orderForm,
      fields: [
        field({ type: 'file', name: 'doc', label: 'Doc' }),
        field({ type: 'number', name: 'x1', label: 'x1' }),
        field({ type: 'calculated', name: 'c1', label: 'c1', attributes: { formula: 'x1 * 2' } }),
        field({
          type: 'number',
          name: 'x2',
          label: 'x2',
          required: true,
          conditional: { field: 'x1', operator: 'contains', value: '1' },
        }),
        field({
          type: 'number',
          name: 'x3',
          label: 'x3',
          required: true,
          conditional: { field: 'c1', operator: 'contains', value: '2' },
        }),
      ],
    };
    const store = createFormStore(schema, { client: client(), initialValues: { x1: 12 } });
    // JSON: 12 is a number, so neither rule matches (server agrees: it gets 12).
    expect(store.getState().visibleFieldNames).toEqual(['doc', 'x1', 'c1']);
    // With a file the submit is multipart: x1 arrives as '12' and reveals x2 on
    // the server, so it is revealed (and required) here too. c1 is computed by
    // the server as the number 24, so x3 stays hidden on both sides.
    store.setFieldValue('doc', new File(['x'], 'a.txt', { type: 'text/plain' }));
    expect(store.getState().visibleFieldNames).toEqual(['doc', 'x1', 'c1', 'x2']);
    expect(store.validateForm().errors.x2).toEqual(['x2 is required']);
    const sent = buildSubmitData(schema, { ...store.getState().values, x2: 5 });
    expect(sent.isMultipart).toBe(true);
    expect(sent.formData?.get('x2')).toBe('5');
    expect(sent.formData?.get('x3')).toBeNull();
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
