// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFormStore } from './store';
import { buildSubmitData } from './serialize';
import { FormFlowError } from './errors';
import { validateForm } from './validation';
import type { FormFlowClient } from './client';
import type { FormSchema, SubmitSuccess } from './types';
import vectors from './__fixtures__/payment-amount-vectors.json';
import {
  checkAmount,
  formatMinorAmount,
  isChargingPaymentField,
  paymentAmount,
  PAYMENT_KEY_FIELD,
  readCheckoutReturn,
  toMinorUnits,
} from './payment';

// A payable form keeps its attempt in sessionStorage; start clean.
beforeEach(() => sessionStorage.clear());

const paymentForm: FormSchema = {
  title: 'Donate',
  slug: 'donate',
  fields: [
    { id: 'q', type: 'number', name: 'qty', label: 'Qty', required: true, order: 0, validation: [] },
    {
      id: 't',
      type: 'calculated',
      name: 'total',
      label: 'Total',
      required: false,
      order: 1,
      validation: [],
      attributes: { formula: 'qty * 12.5' },
    },
    {
      id: 'p',
      type: 'payment',
      name: 'pay',
      label: 'Pay',
      required: true,
      order: 2,
      validation: [],
      attributes: { currency: 'usd', amountField: 'total', description: 'Donation' },
    },
  ],
  settings: {
    submitButtonText: 'Pay',
    showResetButton: false,
    resetButtonText: 'Reset',
    layout: 'single',
    payment: { provider: 'stripe', checkout: true },
    spam: { honeypot: false },
  },
};

const success = (status = 'pending'): SubmitSuccess =>
  ({
    success: true,
    message: 'Thanks',
    redirectUrl: null,
    payment: {
      provider: 'stripe',
      url: 'https://checkout.stripe.com/c/pay/cs_test_1',
      session: 'cs_test_1',
      amount: 2500,
      currency: 'usd',
      status,
    },
  }) as SubmitSuccess;

function mockClient(
  submit: FormFlowClient['submit'],
  checkPayment: FormFlowClient['checkPayment'] = async (_slug, input) => ({
    // From the cancel page (or a resubmit) the plugin expires an open session.
    status: input.cancel ? 'canceled' : 'pending',
    amount: 2500,
    currency: 'usd',
  })
): FormFlowClient {
  return {
    getForm: vi.fn(),
    submit: vi.fn(submit),
    checkPayment: vi.fn(checkPayment),
    validateStep: vi.fn(),
    savePartial: vi.fn(),
    loadPartial: vi.fn(),
  } as unknown as FormFlowClient;
}

const submitCalls = (client: FormFlowClient) =>
  (client.submit as unknown as ReturnType<typeof vi.fn>).mock.calls;

describe('payment helpers (parity with the plugin)', () => {
  it('tells charging fields from the legacy capture-only field', () => {
    expect(isChargingPaymentField(paymentForm.fields[2])).toBe(true);
    expect(isChargingPaymentField({ ...paymentForm.fields[2], attributes: undefined })).toBe(false);
    expect(
      isChargingPaymentField({ ...paymentForm.fields[2], attributes: { amount: '' as never } })
    ).toBe(false);
  });

  it('follows the same Stripe amount vectors as the plugin (UGX, ISK, precision)', () => {
    for (const [amount, currency, expected] of vectors.amounts as Array<[unknown, string, unknown]>) {
      expect(checkAmount(amount, currency), `${JSON.stringify(amount)} ${currency}`).toEqual(
        typeof expected === 'number' ? { minor: expected } : { problem: expected }
      );
    }
    for (const [minor, currency, text] of vectors.format as Array<[number, string, string]>) {
      expect(formatMinorAmount(minor, currency)).toBe(text);
    }
  });

  it('converts to minor units like the server', () => {
    expect(toMinorUnits(25, 'usd')).toBe(2500);
    expect(toMinorUnits(0.1 + 0.2, 'usd')).toBe(30);
    expect(toMinorUnits(1500, 'jpy')).toBe(1500);
    expect(toMinorUnits(1.23, 'kwd')).toBe(1230);
    expect(toMinorUnits(1.2345, 'kwd')).toBeNull();
    expect(toMinorUnits(5000, 'ugx')).toBe(500000);
    expect(toMinorUnits(0, 'usd')).toBeNull();
    expect(toMinorUnits('25', 'usd')).toBeNull();
    expect(formatMinorAmount(2500, 'usd')).toBe('25.00 USD');
  });

  it('previews the amount from the live formula value', () => {
    const store = createFormStore(paymentForm, { client: mockClient(async () => success()) });
    const field = store.getField('pay');
    expect(paymentAmount(field, store.getState().values)).toBeNull();
    store.setFieldValue('qty', 2);
    expect(paymentAmount(field, store.getState().values)).toBe(2500);
  });

  it('needs no visitor value, and sends the key but never a payment value', () => {
    expect(validateForm(paymentForm.fields, { qty: 2, total: 25 }).valid).toBe(true);
    const data = buildSubmitData(
      paymentForm,
      { qty: 2, total: 25, pay: 'pi_forged' },
      { paymentKey: 'k' }
    );
    expect(data.json).toEqual({ qty: 2, total: 25, [PAYMENT_KEY_FIELD]: 'k' });
  });
});

describe('readCheckoutReturn', () => {
  it('reads only this form\'s return parameters', () => {
    expect(readCheckoutReturn('donate', '?formflow_form=donate&formflow_session=cs_test_1')).toEqual({
      session: 'cs_test_1',
      canceled: false,
    });
    expect(readCheckoutReturn('donate', '?formflow_form=donate&formflow_canceled=1')).toEqual({
      canceled: true,
    });
    expect(readCheckoutReturn('donate', '?formflow_form=other&formflow_session=cs_test_1')).toBeNull();
    expect(readCheckoutReturn('donate', '?formflow_form=donate&formflow_session=<x>')).toBeNull();
    expect(readCheckoutReturn('donate', '?q=1')).toBeNull();
  });
});

describe('store.submit with Stripe Checkout', () => {
  const redirect = vi.fn();
  beforeEach(() => redirect.mockReset());
  const payingStore = (submit: FormFlowClient['submit'] = async () => success(), check?: FormFlowClient['checkPayment']) => {
    const client = mockClient(submit, check);
    const store = createFormStore(paymentForm, { client, redirectToCheckout: redirect, handlePaymentReturn: false });
    store.setFieldValue('qty', 2);
    return { client, store };
  };
  const stored = () => JSON.parse(sessionStorage.getItem('formflow:payment:donate') ?? 'null');

  it('submits with a key, keeps the attempt, and sends the visitor to Checkout', async () => {
    const onSubmitSuccess = vi.fn();
    const client = mockClient(async () => success());
    const store = createFormStore(paymentForm, { client, redirectToCheckout: redirect, onSubmitSuccess, handlePaymentReturn: false });
    store.setFieldValue('qty', 2);
    const outcome = await store.submit();
    expect(outcome.ok).toBe(true);
    const sent = submitCalls(client)[0][1];
    expect(sent.paymentKey).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(redirect).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1');
    expect(stored()).toEqual({ key: sent.paymentKey, values: expect.any(String), session: 'cs_test_1' });
    expect(JSON.stringify(stored())).not.toMatch(/qty|total|2500/);
    expect(store.getState()).toMatchObject({ isSubmitting: true, payment: { status: 'redirecting', amount: 2500 } });
    expect(onSubmitSuccess).not.toHaveBeenCalled(); // only once the payment is known
  });

  it('does nothing more once on the way to Checkout (double click)', async () => {
    const { client, store } = payingStore();
    await Promise.all([store.submit(), store.submit()]);
    await store.submit();
    expect(client.submit).toHaveBeenCalledTimes(1);
    expect(client.checkPayment).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  it('stores the key before the request, so a reload during it resubmits the same attempt', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const { client, store } = payingStore(async () => {
      await gate;
      return success();
    });
    const running = store.submit();
    try {
      await vi.waitFor(() => expect(client.submit).toHaveBeenCalledTimes(1));
      expect(stored()).toEqual({ key: submitCalls(client)[0][1].paymentKey, values: expect.any(String) });
    } finally {
      open();
    }
    await running;
    // A new page (the reload) with the same values sends the same key.
    const again = payingStore();
    await again.store.submit();
    expect(submitCalls(again.client)[0][1].paymentKey).toBe(submitCalls(client)[0][1].paymentKey);
  });

  it('shows the paid result on the success page, read from the plugin', async () => {
    const onSubmitSuccess = vi.fn();
    const client = mockClient(async () => success(), async () => ({ status: 'paid', amount: 2500, currency: 'usd' }));
    sessionStorage.setItem('formflow:payment:donate', JSON.stringify({ key: 'k'.repeat(20), values: 'x', session: 'cs_test_1' }));
    const store = createFormStore(paymentForm, { client, onSubmitSuccess, handlePaymentReturn: false });
    const outcome = await store.checkPaymentReturn('?formflow_form=donate&formflow_session=cs_test_1');
    expect(client.checkPayment).toHaveBeenCalledWith('donate', { session: 'cs_test_1', cancel: false });
    expect(outcome?.ok).toBe(true);
    expect(store.getState()).toMatchObject({
      status: 'success',
      payment: { status: 'succeeded', amount: 2500, currency: 'usd' },
      result: { payment: { status: 'paid', session: 'cs_test_1' } },
    });
    expect(onSubmitSuccess).toHaveBeenCalledTimes(1);
    expect(stored()).toBeNull();
  });

  it('reports processing (delayed methods) as not yet paid', async () => {
    const client = mockClient(async () => success(), async () => ({ status: 'processing', amount: 2500, currency: 'usd' }));
    const store = createFormStore(paymentForm, { client, handlePaymentReturn: false });
    await store.checkPaymentReturn('?formflow_form=donate&formflow_session=cs_test_1');
    expect(store.getState().payment?.status).toBe('processing');
    expect(store.getState().result?.payment?.status).toBe('processing');
  });

  it('checks the return by itself when the store is created on the return page', async () => {
    history.replaceState(null, '', '/thanks?formflow_form=donate&formflow_session=cs_test_9');
    try {
      const client = mockClient(async () => success(), async () => ({ status: 'paid', amount: 2500, currency: 'usd' }));
      const store = createFormStore(paymentForm, { client });
      await vi.waitFor(() => expect(store.getState().status).toBe('success'));
      expect(client.checkPayment).toHaveBeenCalledWith('donate', { session: 'cs_test_9', cancel: false });
    } finally {
      history.replaceState(null, '', '/');
    }
  });

  it('on the cancel page, releases the session and keeps the attempt for one new session', async () => {
    const { client, store } = payingStore();
    await store.submit(); // redirected with cs_test_1
    const key = submitCalls(client)[0][1].paymentKey;
    // Back from Checkout on the cancel page: a new page load.
    const back = payingStore();
    const outcome = await back.store.checkPaymentReturn('?formflow_form=donate&formflow_canceled=1');
    expect(back.client.checkPayment).toHaveBeenCalledWith('donate', { session: 'cs_test_1', cancel: true });
    expect(outcome?.ok).toBe(false);
    expect(back.store.getState()).toMatchObject({ status: 'error', payment: { status: 'canceled' } });
    expect(back.store.getState().errors.pay?.[0]).toMatch(/not completed/);
    // Same values again: the same attempt (the server opens exactly one new session).
    await back.store.submit();
    expect(submitCalls(back.client)[0][1].paymentKey).toBe(key);
  });

  it('after the back button (no return), releases the old session before submitting again', async () => {
    const first = payingStore();
    await first.store.submit();
    const back = payingStore();
    back.store.setFieldValue('qty', 3); // changed values: a new attempt
    await back.store.submit();
    expect(back.client.checkPayment).toHaveBeenCalledWith('donate', { session: 'cs_test_1', cancel: true });
    const order = [
      (back.client.checkPayment as any).mock.invocationCallOrder[0],
      (back.client.submit as any).mock.invocationCallOrder[0],
    ];
    expect(order[0]).toBeLessThan(order[1]);
    expect(submitCalls(back.client)[0][1].paymentKey).not.toBe(submitCalls(first.client)[0][1].paymentKey);
  });

  it('never pays twice: an earlier session that went through is the result', async () => {
    const first = payingStore();
    await first.store.submit();
    const back = payingStore(async () => success(), async () => ({ status: 'paid', amount: 2500, currency: 'usd' }));
    const outcome = await back.store.submit();
    expect(outcome.ok).toBe(true);
    expect(back.client.submit).not.toHaveBeenCalled();
    expect(back.store.getState().payment?.status).toBe('succeeded');
  });

  it('goes on when the plugin no longer knows the old session, and stops when it cannot check', async () => {
    const first = payingStore();
    await first.store.submit();
    const gone = payingStore(async () => success(), async () => {
      throw new FormFlowError('not found', { code: 'not_found', status: 404 });
    });
    expect((await gone.store.submit()).ok).toBe(true);
    expect(gone.client.submit).toHaveBeenCalledTimes(1);
    const down = payingStore(async () => success(), async () => {
      throw new FormFlowError('down', { code: 'server', status: 503 });
    });
    sessionStorage.setItem('formflow:payment:donate', JSON.stringify({ key: 'k'.repeat(20), values: 'x', session: 'cs_test_1' }));
    const outcome = await down.store.submit();
    expect(outcome.ok).toBe(false);
    expect(outcome.error?.code).toBe('payment_failed');
    expect(down.client.submit).not.toHaveBeenCalled();
  });

  it('shows a paid attempt without going to Checkout again', async () => {
    const { store } = payingStore(async () => ({
      ...success(),
      payment: { provider: 'stripe', amount: 2500, currency: 'usd', status: 'paid' },
    }) as SubmitSuccess);
    expect((await store.submit()).ok).toBe(true);
    expect(redirect).not.toHaveBeenCalled();
    expect(store.getState().payment?.status).toBe('succeeded');
  });

  it('fails clearly when a payable form gets no payment back (mixed rollout)', async () => {
    const { store } = payingStore(async () => ({ success: true, message: 'ok', redirectUrl: null }));
    const outcome = await store.submit();
    expect(outcome.ok).toBe(false);
    expect(store.getState().errors.pay?.[0]).toMatch(/no payment was started/);
  });

  it('refuses when the plugin has no Stripe connection', async () => {
    const client = mockClient(async () => success());
    const store = createFormStore(
      { ...paymentForm, settings: { ...paymentForm.settings, payment: undefined } },
      { client, handlePaymentReturn: false }
    );
    store.setFieldValue('qty', 2);
    expect((await store.submit()).ok).toBe(false);
    expect(client.submit).not.toHaveBeenCalled();
  });

  it('keeps the legacy capture-only field working with an older plugin', async () => {
    const legacy: FormSchema = {
      ...paymentForm,
      fields: [
        { id: 'p', type: 'payment', name: 'pay', label: 'Pay', required: true, order: 0, validation: [] },
      ],
      settings: { ...paymentForm.settings, payment: undefined },
    };
    const client = mockClient(async () => ({ success: true, message: 'ok', redirectUrl: null }));
    const store = createFormStore(legacy, { client });
    expect((await store.submit()).ok).toBe(false);
    expect(store.getState().errors.pay?.[0]).toMatch(/required/);
    store.setFieldValue('pay', 'pi_123');
    expect((await store.submit()).ok).toBe(true);
    const payload = submitCalls(client)[0][1];
    expect(payload.paymentKey).toBeUndefined();
    expect(payload.values.pay).toBe('pi_123');
  });
});
