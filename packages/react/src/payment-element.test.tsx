import { describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { createFormStore, type FormFlowClient, type FormSchema } from '@formflowjs/core';
import { FormFlowPaymentElement, FormFlowProvider } from './index';
import { field } from './__fixtures__/forms';

function mockStripe(confirm: Array<Record<string, unknown>> = []) {
  const element = { mount: vi.fn(), on: vi.fn(), destroy: vi.fn() };
  const elements = { create: vi.fn(() => element), update: vi.fn(), submit: vi.fn(async () => ({})) };
  const stripe = {
    elements: vi.fn(() => elements),
    confirmPayment: vi.fn(async () => confirm.shift() ?? { paymentIntent: { status: 'succeeded' } }),
  };
  const loader = vi.fn(async () => ({ loadStripe: vi.fn(async () => stripe) }));
  return { loader, stripe, elements, element };
}

const schema = (payment = true): FormSchema => ({
  title: 'Pay',
  slug: 'pay',
  fields: [
    field({ type: 'number', name: 'qty', label: 'Qty' }),
    field({ type: 'calculated', name: 'total', label: 'Total', attributes: { formula: 'qty * 5' } }),
    field({ type: 'payment', name: 'pay', label: 'Pay', required: true, attributes: { currency: 'eur', amountField: 'total' } }),
  ],
  settings: {
    submitButtonText: 'Pay',
    showResetButton: false,
    resetButtonText: 'Reset',
    layout: 'single',
    spam: { honeypot: false },
    ...(payment ? { payment: { provider: 'stripe' as const, publishableKey: 'pk_test_r' } } : {}),
  },
});

const client = (submit = vi.fn(async () => ({
  success: true as const,
  message: 'ok',
  redirectUrl: null,
  payment: { provider: 'stripe' as const, clientSecret: 'pi_9_secret', paymentIntent: 'pi_9', amount: 1000, currency: 'eur', status: 'pending' as const },
}))) => ({ getForm: vi.fn(), submit, validateStep: vi.fn(), savePartial: vi.fn(), loadPartial: vi.fn() }) as unknown as FormFlowClient;

describe('<FormFlowPaymentElement>', () => {
  it('mounts Stripe lazily, follows the live amount and pays on submit', async () => {
    const stripe = mockStripe();
    const store = createFormStore(schema(), { client: client() });
    const view = render(
      <FormFlowProvider form={schema()} store={store}>
        <FormFlowPaymentElement name="pay" stripe={stripe.loader} className="card" />
      </FormFlowProvider>
    );
    const el = view.container.querySelector('[data-formflow-payment="pay"]');
    expect(el?.className).toBe('card');
    // Nothing to pay yet: Stripe.js is not loaded (it refuses tiny amounts).
    await new Promise((r) => setTimeout(r, 20));
    expect(stripe.loader).not.toHaveBeenCalled();

    act(() => store.setFieldValue('qty', 1));
    await waitFor(() => expect(stripe.element.mount).toHaveBeenCalledWith(el));
    expect(stripe.stripe.elements).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'payment', amount: 500, currency: 'eur', paymentMethodTypes: ['card'] })
    );
    act(() => store.setFieldValue('qty', 2));
    await waitFor(() => expect(stripe.elements.update).toHaveBeenLastCalledWith({ amount: 1000 }));

    let result: Awaited<ReturnType<typeof store.submit>> | undefined;
    await act(async () => {
      result = await store.submit();
    });
    expect(result?.ok).toBe(true);
    expect(stripe.stripe.confirmPayment).toHaveBeenCalledWith(
      expect.objectContaining({ clientSecret: 'pi_9_secret' })
    );

    view.unmount();
    expect(stripe.element.destroy).toHaveBeenCalled();
  });

  it('shows a decline on the field and renders nothing without a Stripe connection', async () => {
    const stripe = mockStripe([{ error: { message: 'Your card has insufficient funds.' } }]);
    const store = createFormStore(schema(), { client: client() });
    render(
      <FormFlowProvider form={schema()} store={store}>
        <FormFlowPaymentElement name="pay" stripe={stripe.loader} />
      </FormFlowProvider>
    );
    act(() => store.setFieldValue('qty', 1));
    await waitFor(() => expect(stripe.element.mount).toHaveBeenCalled());
    await act(async () => {
      await store.submit();
    });
    expect(store.getState().errors.pay).toEqual(['Your card has insufficient funds.']);
    expect(store.getState().payment?.status).toBe('failed');

    const off = mockStripe();
    const view = render(
      <FormFlowProvider form={schema(false)} options={{ client: client() }}>
        <FormFlowPaymentElement name="pay" stripe={off.loader} />
      </FormFlowProvider>
    );
    expect(view.container.querySelector('[data-formflow-payment]')).toBeNull();
    expect(off.loader).not.toHaveBeenCalled();
  });
});
