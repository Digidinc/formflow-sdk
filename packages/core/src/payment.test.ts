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
  mountPaymentElement,
  paymentAmount,
  PAYMENT_KEY_FIELD,
  toMinorUnits,
  type PaymentElementHandle,
} from './payment';

/** A scripted Stripe.js: `confirm` results are returned in order. */
function mockStripe(script: {
  submitError?: string;
  confirm?: Array<{ error?: { message: string }; paymentIntent?: { status: string } }>;
} = {}) {
  const element = { mount: vi.fn(), on: vi.fn(), destroy: vi.fn() };
  const elements = {
    create: vi.fn(() => element),
    update: vi.fn(),
    submit: vi.fn(async () => (script.submitError ? { error: { message: script.submitError } } : {})),
  };
  const stripe = {
    elements: vi.fn(() => elements),
    confirmPayment: vi.fn(
      async () => script.confirm?.shift() ?? { paymentIntent: { status: 'succeeded' } }
    ),
  };
  const loadStripe = vi.fn(async () => stripe);
  const loader = vi.fn(async () => ({ loadStripe }));
  return { loader, loadStripe, stripe, elements, element };
}

// Each store keeps unresolved payment attempts in sessionStorage; start clean.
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
    payment: { provider: 'stripe', publishableKey: 'pk_test_sdk' },
    spam: { honeypot: false },
  },
};

const success = (status = 'pending'): SubmitSuccess =>
  ({
    success: true,
    message: 'Thanks',
    redirectUrl: null,
    payment: { provider: 'stripe', clientSecret: 'pi_1_secret_x', paymentIntent: 'pi_1', amount: 2500, currency: 'usd', status },
  }) as SubmitSuccess;

function mockClient(
  submit: FormFlowClient['submit'],
  checkPayment: FormFlowClient['checkPayment'] = async (_slug, input) => ({
    // The plugin cancels an earlier attempt that can still be canceled.
    status: input.cancel ? 'canceled' : 'failed',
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

async function payingStore(
  script: Parameters<typeof mockStripe>[0] = {},
  submit: FormFlowClient['submit'] = async () => success()
) {
  const stripe = mockStripe(script);
  const client = mockClient(submit);
  const store = createFormStore(paymentForm, { client });
  const handle = await mountPaymentElement(document.createElement('div'), {
    stripe: stripe.loader,
    publishableKey: 'pk_test_sdk',
    currency: 'usd',
    amount: 2500,
  });
  store.attachPayment('pay', handle);
  store.setFieldValue('qty', 2);
  return { store, client, stripe, handle };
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

describe('mountPaymentElement', () => {
  it('loads Stripe.js lazily and mounts a card Payment Element in deferred mode', async () => {
    const stripe = mockStripe();
    const el = document.createElement('div');
    expect(stripe.loader).not.toHaveBeenCalled();
    const handle = await mountPaymentElement(el, {
      stripe: stripe.loader,
      publishableKey: 'pk_test_sdk',
      currency: 'usd',
      amount: 2500,
    });
    expect(stripe.loadStripe).toHaveBeenCalledWith('pk_test_sdk');
    expect(stripe.stripe.elements).toHaveBeenCalledWith({
      mode: 'payment',
      amount: 2500,
      currency: 'usd',
      paymentMethodTypes: ['card'],
    });
    expect(stripe.elements.create).toHaveBeenCalledWith('payment');
    expect(stripe.element.mount).toHaveBeenCalledWith(el);
    handle.setAmount(3750);
    expect(stripe.elements.update).toHaveBeenCalledWith({ amount: 3750 });
    handle.setAmount(null);
    expect(stripe.elements.update).toHaveBeenCalledTimes(1);
    handle.destroy();
    expect(stripe.element.destroy).toHaveBeenCalled();
  });

  it('accepts a CommonJS-style module and reports a wrong loader', async () => {
    const stripe = mockStripe();
    await mountPaymentElement(document.createElement('div'), {
      stripe: async () => ({ default: { loadStripe: stripe.loadStripe } }),
      publishableKey: 'pk',
      currency: 'usd',
      amount: 1,
    });
    await expect(
      mountPaymentElement(document.createElement('div'), {
        stripe: async () => ({}),
        publishableKey: 'pk',
        currency: 'usd',
        amount: 1,
      })
    ).rejects.toThrow(/@stripe\/stripe-js/);
  });
});

describe('store.submit with a card payment', () => {
  it('checks the card, submits with a key, then confirms the PaymentIntent', async () => {
    const { store, client, stripe } = await payingStore();
    const result = await store.submit();
    expect(result.ok).toBe(true);
    expect(stripe.elements.submit).toHaveBeenCalledTimes(1);
    expect(submitCalls(client)[0][1].paymentKey).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(stripe.stripe.confirmPayment).toHaveBeenCalledWith(
      expect.objectContaining({ clientSecret: 'pi_1_secret_x', redirect: 'if_required' })
    );
    expect(store.getState().status).toBe('success');
    expect(store.getState().payment).toEqual({
      status: 'succeeded',
      error: null,
      amount: 2500,
      currency: 'usd',
    });
  });

  it('keeps the client secret inside the store', async () => {
    const onSubmitSuccess = vi.fn();
    const stripe = mockStripe();
    const client = mockClient(async () => success());
    const store = createFormStore(paymentForm, { client, onSubmitSuccess });
    store.attachPayment(
      'pay',
      await mountPaymentElement(document.createElement('div'), {
        stripe: stripe.loader,
        publishableKey: 'pk',
        currency: 'usd',
        amount: 2500,
      })
    );
    store.setFieldValue('qty', 2);
    const { result } = await store.submit();
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(store.getState())).not.toContain('secret');
    expect(result?.payment).toEqual({ provider: 'stripe', paymentIntent: 'pi_1', amount: 2500, currency: 'usd', status: 'paid' });
    expect(JSON.stringify(onSubmitSuccess.mock.calls)).not.toContain('secret');
  });

  it('runs one submit and one confirmation when submit is called again meanwhile', async () => {
    const { store, client, stripe } = await payingStore();
    const [a, b, c] = await Promise.all([store.submit(), store.submit(), store.submit()]);
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(client.submit).toHaveBeenCalledTimes(1);
    expect(stripe.stripe.confirmPayment).toHaveBeenCalledTimes(1);
  });

  it('starts a new attempt at the fresh server amount when values change after a decline', async () => {
    let n = 0;
    const onSubmitSuccess = vi.fn();
    const stripe = mockStripe({ confirm: [{ error: { message: 'Your card was declined.' } }] });
    const client = mockClient(async (_slug, payload) => {
      n += 1;
      const amount = Math.round(Number(payload.values.total) * 100);
      return {
        success: true,
        message: 'ok',
        redirectUrl: null,
        payment: { provider: 'stripe', clientSecret: `pi_${n}_secret`, paymentIntent: `pi_${n}`, amount, currency: 'usd', status: 'pending' },
      } as SubmitSuccess;
    });
    const store = createFormStore(paymentForm, { client, onSubmitSuccess });
    store.attachPayment(
      'pay',
      await mountPaymentElement(document.createElement('div'), {
        stripe: stripe.loader,
        publishableKey: 'pk',
        currency: 'usd',
        amount: 2500,
      })
    );
    store.setFieldValue('qty', 2);
    expect((await store.submit()).ok).toBe(false);
    expect(store.getState().payment).toMatchObject({ status: 'failed', amount: 2500 });

    store.setFieldValue('qty', 4); // 50.00 now
    expect((await store.submit()).ok).toBe(true);
    expect(client.submit).toHaveBeenCalledTimes(2);
    const keys = submitCalls(client).map((c) => c[1].paymentKey);
    expect(keys[0]).not.toBe(keys[1]);
    expect(stripe.stripe.confirmPayment).toHaveBeenLastCalledWith(
      expect.objectContaining({ clientSecret: 'pi_2_secret' })
    );
    expect(store.getState().payment).toMatchObject({ status: 'succeeded', amount: 5000 });
    expect(onSubmitSuccess.mock.calls[0][1].qty).toBe(4);
    expect(onSubmitSuccess.mock.calls[0][0].payment.amount).toBe(5000);
  });

  it('reports processing as not yet paid', async () => {
    const { store } = await payingStore({ confirm: [{ paymentIntent: { status: 'processing' } }] });
    const { result } = await store.submit();
    expect(result?.payment?.status).toBe('processing');
    expect(store.getState().payment?.status).toBe('processing');
  });

  it('fails clearly when a payable form gets no payment back (mixed rollout)', async () => {
    const { store } = await payingStore({}, async () => ({
      success: true,
      message: 'ok',
      redirectUrl: null,
    }));
    const result = await store.submit();
    expect(result.error?.code).toBe('payment_failed');
    expect(result.error?.message).toMatch(/no payment was started/);
  });

  it('completes after 3-D Secure (confirmPayment resolves once the bank approves)', async () => {
    const { store } = await payingStore({ confirm: [{ paymentIntent: { status: 'succeeded' } }] });
    expect((await store.submit()).ok).toBe(true);
  });

  it('keeps the stored submission after a decline and retries only the payment', async () => {
    const { store, client, stripe } = await payingStore({
      confirm: [{ error: { message: 'Your card was declined.' } }],
    });
    const first = await store.submit();
    expect(first.ok).toBe(false);
    expect(first.error).toBeInstanceOf(FormFlowError);
    expect(first.error?.code).toBe('payment_failed');
    expect(store.getState().errors.pay).toEqual(['Your card was declined.']);
    expect(store.getState().payment).toEqual({
      status: 'failed',
      error: 'Your card was declined.',
      amount: 2500,
      currency: 'usd',
    });

    const second = await store.submit();
    expect(second.ok).toBe(true);
    expect(client.submit).toHaveBeenCalledTimes(1);
    expect(stripe.elements.submit).toHaveBeenCalledTimes(2);
    expect(stripe.stripe.confirmPayment).toHaveBeenCalledTimes(2);
    expect(store.getState().errors.pay).toBeUndefined();
  });

  it('reports a failed 3-D Secure check as a payment failure', async () => {
    const { store } = await payingStore({
      confirm: [{ error: { message: 'We are unable to authenticate your payment method.' } }],
    });
    const result = await store.submit();
    expect(result.error?.code).toBe('payment_failed');
    expect(result.error?.message).toMatch(/authenticate/);
  });

  it('stops before the network when the card details are incomplete', async () => {
    const { store, client } = await payingStore({ submitError: 'Your card number is incomplete.' });
    const result = await store.submit();
    expect(result.ok).toBe(false);
    expect(client.submit).not.toHaveBeenCalled();
    expect(store.getState().errors.pay).toEqual(['Your card number is incomplete.']);
  });

  it('reuses the key when a submit is retried after a lost response', async () => {
    let calls = 0;
    const { store, client } = await payingStore({}, async () => {
      calls += 1;
      if (calls === 1) throw new FormFlowError('offline', { code: 'network', status: 0 });
      return success();
    });
    expect((await store.submit()).ok).toBe(false);
    expect((await store.submit()).ok).toBe(true);
    const keys = submitCalls(client).map((c) => c[1].paymentKey);
    expect(keys[0]).toBe(keys[1]);
    store.reset();
    store.setFieldValue('qty', 2);
    await store.submit();
    expect(submitCalls(client)[2][1].paymentKey).not.toBe(keys[0]);
  });

  it('does not confirm again when the server says the attempt is already paid', async () => {
    const { store, stripe } = await payingStore({}, async () => success('paid'));
    expect((await store.submit()).ok).toBe(true);
    expect(stripe.stripe.confirmPayment).not.toHaveBeenCalled();
  });

  it('refuses to submit without a mounted Payment Element', async () => {
    const client = mockClient(async () => success());
    const store = createFormStore(paymentForm, { client });
    store.setFieldValue('qty', 2);
    const result = await store.submit();
    expect(result.error?.message).toMatch(/not ready/);
    expect(client.submit).not.toHaveBeenCalled();
  });

  it('refuses when the plugin has no Stripe connection (no publishable key)', async () => {
    const schema = { ...paymentForm, settings: { ...paymentForm.settings, payment: undefined } };
    const client = mockClient(async () => success());
    const store = createFormStore(schema, { client });
    store.attachPayment('pay', {
      prepare: vi.fn(),
      confirm: vi.fn(),
    } as unknown as PaymentElementHandle);
    store.setFieldValue('qty', 2);
    const result = await store.submit();
    expect(result.error?.message).toMatch(/not available/);
    expect(client.submit).not.toHaveBeenCalled();
  });

  describe('after a confirmation whose answer was lost', () => {
    const lostThenEdit = async (check: FormFlowClient['checkPayment']) => {
      let n = 0;
      const stripe = mockStripe({ confirm: [{ error: { message: 'Network error.' } }] });
      const client = mockClient(async (_slug, payload) => {
        n += 1;
        const amount = Math.round(Number(payload.values.total) * 100);
        return {
          success: true,
          message: 'ok',
          redirectUrl: null,
          payment: { provider: 'stripe', clientSecret: `pi_${n}_secret_x`, paymentIntent: `pi_${n}`, amount, currency: 'usd', status: 'pending' },
        } as SubmitSuccess;
      }, check);
      const store = createFormStore(paymentForm, { client });
      store.attachPayment(
        'pay',
        await mountPaymentElement(document.createElement('div'), {
          stripe: stripe.loader,
          publishableKey: 'pk',
          currency: 'usd',
          amount: 2500,
        })
      );
      store.setFieldValue('qty', 4); // 50.00
      expect((await store.submit()).ok).toBe(false); // the answer never came back
      store.setFieldValue('qty', 8); // edited to 100.00
      const second = await store.submit();
      return { store, client, stripe, second };
    };

    it('does not charge again when the earlier payment had gone through', async () => {
      const { store, client, stripe, second } = await lostThenEdit(async () => ({
        status: 'paid',
        amount: 5000,
        currency: 'usd',
      }));
      expect(client.checkPayment).toHaveBeenCalledWith('donate', {
        paymentIntent: 'pi_1',
        paymentKey: expect.stringMatching(/^[A-Za-z0-9_-]{16,}$/),
        cancel: true,
      });
      expect(client.submit).toHaveBeenCalledTimes(1);
      expect(stripe.stripe.confirmPayment).toHaveBeenCalledTimes(1);
      expect(second.ok).toBe(true);
      expect(second.result?.payment).toEqual({ provider: 'stripe', paymentIntent: 'pi_1', amount: 5000, currency: 'usd', status: 'paid' });
      expect(store.getState().payment).toMatchObject({ status: 'succeeded', amount: 5000 });
    });

    it('reports an earlier payment that is still processing, without a new one', async () => {
      const { client, second } = await lostThenEdit(async () => ({
        status: 'processing',
        amount: 5000,
        currency: 'usd',
      }));
      expect(client.submit).toHaveBeenCalledTimes(1);
      expect(second.result?.payment?.status).toBe('processing');
    });

    it('starts a new attempt only after the earlier intent was canceled', async () => {
      const { client, stripe, second } = await lostThenEdit(async () => ({
        status: 'canceled',
        amount: 5000,
        currency: 'usd',
      }));
      expect(client.submit).toHaveBeenCalledTimes(2);
      expect(stripe.stripe.confirmPayment).toHaveBeenLastCalledWith(
        expect.objectContaining({ clientSecret: 'pi_2_secret_x' })
      );
      expect(second.result?.payment?.amount).toBe(10000);
    });

    it('refuses a new attempt when the earlier one could not be released or checked', async () => {
      const notReleased = await lostThenEdit(async () => ({ status: 'pending', amount: 5000, currency: 'usd' }));
      expect(notReleased.second.error?.message).toMatch(/could not be released/);
      expect(notReleased.client.submit).toHaveBeenCalledTimes(1);
      sessionStorage.clear(); // a separate visitor
      const offline = await lostThenEdit(async () => {
        throw new FormFlowError('offline', { code: 'network', status: 0 });
      });
      expect(offline.second.error?.message).toMatch(/could not check your earlier payment/);
      expect(offline.client.submit).toHaveBeenCalledTimes(1);
      expect(offline.stripe.stripe.confirmPayment).toHaveBeenCalledTimes(1);
    });

    it('re-confirms the same intent when nothing changed and it is still payable', async () => {
      const stripe = mockStripe({ confirm: [{ error: { message: 'Network error.' } }] });
      const client = mockClient(async () => success());
      const store = createFormStore(paymentForm, { client });
      store.attachPayment(
        'pay',
        await mountPaymentElement(document.createElement('div'), {
          stripe: stripe.loader,
          publishableKey: 'pk',
          currency: 'usd',
          amount: 2500,
        })
      );
      store.setFieldValue('qty', 2);
      await store.submit();
      expect((await store.submit()).ok).toBe(true);
      expect(client.checkPayment).toHaveBeenCalledWith('donate', expect.objectContaining({ cancel: false }));
      expect(client.submit).toHaveBeenCalledTimes(1);
      expect(stripe.stripe.confirmPayment).toHaveBeenCalledTimes(2);
    });
  });

  describe('unresolved attempts survive reset() and reloads', () => {
    const lostAnswer = async (
      check: FormFlowClient['checkPayment'],
      confirm: Array<Record<string, unknown>> = [{ error: { message: 'Network error.' } }]
    ) => {
      let n = 0;
      const stripe = mockStripe({ confirm: confirm as never });
      const client = mockClient(async (_slug, payload) => {
        n += 1;
        const amount = Math.round(Number(payload.values.total) * 100);
        return {
          success: true,
          message: 'ok',
          redirectUrl: null,
          payment: { provider: 'stripe', clientSecret: `pi_${n}_secret_x`, paymentIntent: `pi_${n}`, amount, currency: 'usd', status: 'pending' },
        } as SubmitSuccess;
      }, check);
      const mount = async (store: ReturnType<typeof createFormStore>) =>
        store.attachPayment(
          'pay',
          await mountPaymentElement(document.createElement('div'), {
            stripe: stripe.loader,
            publishableKey: 'pk',
            currency: 'usd',
            amount: 2500,
          })
        );
      const store = createFormStore(paymentForm, { client });
      await mount(store);
      store.setFieldValue('qty', 4); // 50.00
      expect((await store.submit()).ok).toBe(false); // the answer never came back
      return { store, client, stripe, mount };
    };

    it('keeps the attempt (intent and key, never the client secret) in session storage', async () => {
      await lostAnswer(async () => ({ status: 'paid', amount: 5000, currency: 'usd' }));
      const kept = sessionStorage.getItem('formflow:payment:donate') ?? '';
      expect(JSON.parse(kept)).toMatchObject({ intent: 'pi_1', field: 'pay', amount: 5000, currency: 'usd' });
      expect(kept).not.toContain('secret');
    });

    it('resolves it before the next checkout after reset(): paid means no second charge', async () => {
      const { store, client, stripe } = await lostAnswer(async () => ({
        status: 'paid',
        amount: 5000,
        currency: 'usd',
      }));
      store.reset();
      store.setFieldValue('qty', 4);
      const result = await store.submit();
      expect(client.checkPayment).toHaveBeenCalledWith('donate', {
        paymentIntent: 'pi_1',
        paymentKey: expect.stringMatching(/^[A-Za-z0-9_-]{16,}$/),
        cancel: true,
      });
      expect(client.submit).toHaveBeenCalledTimes(1);
      expect(stripe.stripe.confirmPayment).toHaveBeenCalledTimes(1);
      expect(result.result?.payment).toMatchObject({ amount: 5000, status: 'paid' });
      expect(sessionStorage.getItem('formflow:payment:donate')).toBeNull();
    });

    it('after reset(), starts exactly one new attempt once the old one is canceled', async () => {
      const { store, client, stripe } = await lostAnswer(
        async (_slug, input) => ({ status: input.cancel ? 'canceled' : 'pending', amount: 5000, currency: 'usd' }),
        [{ error: { message: 'Network error.' } }, { paymentIntent: { status: 'succeeded' } }]
      );
      store.reset();
      store.setFieldValue('qty', 8);
      expect((await store.submit()).ok).toBe(true);
      expect(client.submit).toHaveBeenCalledTimes(2);
      const keys = submitCalls(client).map((c) => c[1].paymentKey);
      expect(keys[0]).not.toBe(keys[1]);
      expect(stripe.stripe.confirmPayment).toHaveBeenLastCalledWith(
        expect.objectContaining({ clientSecret: 'pi_2_secret_x' })
      );
      expect(sessionStorage.getItem('formflow:payment:donate')).toBeNull();
    });

    it('resolves it in a new store after a reload', async () => {
      const first = await lostAnswer(async () => ({ status: 'paid', amount: 5000, currency: 'usd' }));
      const reloaded = createFormStore(paymentForm, { client: first.client });
      await first.mount(reloaded);
      reloaded.setFieldValue('qty', 1);
      const result = await reloaded.submit();
      expect(first.client.checkPayment).toHaveBeenLastCalledWith('donate', expect.objectContaining({ paymentIntent: 'pi_1', cancel: true }));
      expect(first.client.submit).toHaveBeenCalledTimes(1);
      expect(result.result?.payment).toMatchObject({ amount: 5000, status: 'paid' });
    });

    it('does not loop on an intent found canceled during an unchanged retry', async () => {
      const { store, client, stripe } = await lostAnswer(
        async () => ({ status: 'canceled', amount: 5000, currency: 'usd' }),
        [{ error: { message: 'Your card was declined.' } }, { paymentIntent: { status: 'succeeded' } }]
      );
      expect((await store.submit()).ok).toBe(true); // same values
      expect((await store.submit()).ok).toBe(true); // a later submit is a normal one
      expect(client.checkPayment).toHaveBeenCalledTimes(1);
      const keys = submitCalls(client).map((c) => c[1].paymentKey);
      expect(keys).toHaveLength(3);
      expect(new Set(keys).size).toBe(3);
      expect(stripe.stripe.confirmPayment).toHaveBeenCalledTimes(3);
    });

    it('never confirms a canceled intent the plugin replays, and drops its key', async () => {
      let n = 0;
      const stripe = mockStripe();
      const client = mockClient(async () => {
        n += 1;
        return {
          success: true,
          message: 'ok',
          redirectUrl: null,
          payment: { provider: 'stripe', clientSecret: `pi_${n}_secret_x`, paymentIntent: `pi_${n}`, amount: 2500, currency: 'usd', status: n === 1 ? 'canceled' : 'pending' },
        } as SubmitSuccess;
      });
      const store = createFormStore(paymentForm, { client });
      store.attachPayment(
        'pay',
        await mountPaymentElement(document.createElement('div'), {
          stripe: stripe.loader,
          publishableKey: 'pk',
          currency: 'usd',
          amount: 2500,
        })
      );
      store.setFieldValue('qty', 2);
      const first = await store.submit();
      expect(first.error?.message).toMatch(/canceled/);
      expect(stripe.stripe.confirmPayment).not.toHaveBeenCalled();
      expect((await store.submit()).ok).toBe(true);
      const keys = submitCalls(client).map((c) => c[1].paymentKey);
      expect(keys[0]).not.toBe(keys[1]);
    });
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

describe('stores of the same form share one attempt', () => {
  /** A fake plugin: each new key is a new PaymentIntent; a known key returns its intent. */
  const fakePlugin = (check: FormFlowClient['checkPayment'], gate?: Promise<void>) => {
    const byKey = new Map<string, number>();
    let n = 0;
    return mockClient(async (_slug, payload) => {
      await gate;
      const key = String(payload.paymentKey);
      if (!byKey.has(key)) byKey.set(key, ++n);
      const id = byKey.get(key)!;
      const amount = Math.round(Number(payload.values.total) * 100);
      return {
        success: true,
        message: 'ok',
        redirectUrl: null,
        payment: { provider: 'stripe', clientSecret: `pi_${id}_secret_x`, paymentIntent: `pi_${id}`, amount, currency: 'usd', status: 'pending' },
      } as SubmitSuccess;
    }, check);
  };
  const mounted = async (client: FormFlowClient, stripe: ReturnType<typeof mockStripe>) => {
    const store = createFormStore(paymentForm, { client });
    store.attachPayment(
      'pay',
      await mountPaymentElement(document.createElement('div'), {
        stripe: stripe.loader,
        publishableKey: 'pk',
        currency: 'usd',
        amount: 2500,
      })
    );
    store.setFieldValue('qty', 4); // 50.00
    return store;
  };
  const paid = async () => ({ status: 'paid', amount: 5000, currency: 'usd' });

  it('a store created before another one charged still resolves that attempt first', async () => {
    const stripe = mockStripe({ confirm: [{ error: { message: 'Network error.' } }] });
    const client = fakePlugin(paid);
    const first = await mounted(client, stripe);
    const second = await mounted(client, stripe); // already mounted before the first one charged
    expect((await first.submit()).ok).toBe(false); // charged, answer lost
    const outcome = await second.submit();
    expect(outcome.ok).toBe(true);
    expect(outcome.result?.payment).toMatchObject({ paymentIntent: 'pi_1', status: 'paid', amount: 5000 });
    expect(client.checkPayment).toHaveBeenCalledWith('donate', expect.objectContaining({ paymentIntent: 'pi_1' }));
    expect(client.submit).toHaveBeenCalledTimes(1);
    expect(stripe.stripe.confirmPayment).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('formflow:payment:donate')).toBeNull();
  });

  it('two stores submitting at once start one payment, and both show it', async () => {
    const stripe = mockStripe();
    const client = fakePlugin(paid);
    const a = await mounted(client, stripe);
    const b = await mounted(client, stripe);
    const [ra, rb] = await Promise.all([a.submit(), b.submit()]);
    expect(ra.ok && rb.ok).toBe(true);
    expect(client.submit).toHaveBeenCalledTimes(1);
    expect(stripe.stripe.confirmPayment).toHaveBeenCalledTimes(1);
    expect(rb.result).toEqual(ra.result);
    expect(b.getState()).toMatchObject({ status: 'success', payment: { status: 'succeeded', amount: 5000 } });
  });

  it('a second store after a failed first one resolves what it left, then starts once', async () => {
    const stripe = mockStripe({ confirm: [{ error: { message: 'Your card was declined.' } }] });
    const client = fakePlugin(async (_slug, input) => ({
      status: input.cancel ? 'canceled' : 'failed',
      amount: 5000,
      currency: 'usd',
    }));
    const a = await mounted(client, stripe);
    const b = await mounted(client, stripe);
    const [ra, rb] = await Promise.all([a.submit(), b.submit()]);
    expect(ra.ok).toBe(false);
    expect(rb.ok).toBe(true);
    // b cancelled a's declined intent before starting its own: never two live.
    expect(client.checkPayment).toHaveBeenCalledWith('donate', expect.objectContaining({ paymentIntent: 'pi_1', cancel: true }));
    expect(client.submit).toHaveBeenCalledTimes(2);
    expect(stripe.stripe.confirmPayment).toHaveBeenCalledTimes(2);
  });

  it('writes the key before the request, and reset() during it keeps the proof', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const stripe = mockStripe({ confirm: [{ error: { message: 'Network error.' } }] });
    const client = fakePlugin(paid, gate);
    const store = await mounted(client, stripe);
    const running = store.submit();
    let sentKey = '';
    try {
      await vi.waitFor(() => expect(client.submit).toHaveBeenCalledTimes(1));
      sentKey = submitCalls(client)[0][1].paymentKey as string;
      const before = JSON.parse(sessionStorage.getItem('formflow:payment:donate') ?? 'null');
      // Key, field and a fingerprint of the values: no intent yet, no form values.
      expect(Object.keys(before).sort()).toEqual(['field', 'key', 'values']);
      expect(before).toMatchObject({ key: sentKey, field: 'pay' });
      expect(before.values).not.toMatch(/qty|total/);
      store.reset(); // while the request runs
    } finally {
      open(); // never leave the submit hanging for the next test
    }
    expect((await running).ok).toBe(false); // charged, answer lost
    expect(JSON.parse(sessionStorage.getItem('formflow:payment:donate')!)).toMatchObject({ key: sentKey, intent: 'pi_1' });
    store.setFieldValue('qty', 4);
    expect((await store.submit()).ok).toBe(true);
    expect(client.checkPayment).toHaveBeenLastCalledWith('donate', expect.objectContaining({ paymentIntent: 'pi_1', paymentKey: sentKey }));
    expect(stripe.stripe.confirmPayment).toHaveBeenCalledTimes(1);
  });

  it('a submit whose answer never came is sent again with the same key (same values only)', async () => {
    let calls = 0;
    const client = mockClient(async () => {
      calls += 1;
      throw new FormFlowError('Network error', { code: 'network', status: 0 });
    });
    const store = await mounted(client, mockStripe());
    await store.submit();
    await store.submit();
    store.setFieldValue('qty', 5);
    await store.submit();
    const keys = submitCalls(client).map((c) => c[1].paymentKey);
    expect(calls).toBe(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('never confirms a payment it could not check later (no PaymentIntent id)', async () => {
    const stripe = mockStripe();
    const client = mockClient(async () => success());
    (client.submit as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...success(),
      payment: { provider: 'stripe', clientSecret: 'pi_9_secret_x', amount: 5000, currency: 'usd', status: 'pending' },
    });
    const store = await mounted(client, stripe);
    const outcome = await store.submit();
    expect(outcome.ok).toBe(false);
    expect(stripe.stripe.confirmPayment).not.toHaveBeenCalled();
  });
});
