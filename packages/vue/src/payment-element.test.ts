import { h } from 'vue';
import { render, waitFor } from '@testing-library/vue';
import { describe, expect, it, vi } from 'vitest';
import type { FormFlowClient, FormSchema } from '@formflowjs/core';
import { FormFlow, FormFlowPaymentElement } from './index';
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
    ...(payment ? { payment: { provider: 'stripe' as const, publishableKey: 'pk_test_v' } } : {}),
  },
});

const client = () =>
  ({
    getForm: vi.fn(),
    submit: vi.fn(async () => ({
      success: true,
      message: 'ok',
      redirectUrl: null,
      payment: { provider: 'stripe', clientSecret: 'pi_8_secret', paymentIntent: 'pi_8', amount: 1000, currency: 'eur', status: 'pending' },
    })),
    validateStep: vi.fn(),
    savePartial: vi.fn(),
    loadPartial: vi.fn(),
  }) as unknown as FormFlowClient;

function mount(form: FormSchema, stripe: ReturnType<typeof mockStripe>) {
  let api: any;
  const view = render({
    setup: () => () =>
      h(FormFlow, { form, options: { client: client() } }, {
        default: (slot: any) => {
          api = slot;
          return h(FormFlowPaymentElement, { name: 'pay', stripe: stripe.loader });
        },
      }),
  });
  return { view, api: () => api };
}

describe('<FormFlowPaymentElement> (vue)', () => {
  it('mounts Stripe lazily, follows the live amount and pays on submit', async () => {
    const stripe = mockStripe();
    const { view, api } = mount(schema(), stripe);
    expect(view.container.querySelector('[data-formflow-payment="pay"]')).not.toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(stripe.loader).not.toHaveBeenCalled();
    api().store.setFieldValue('qty', 1);
    await waitFor(() => expect(stripe.element.mount).toHaveBeenCalled());
    api().store.setFieldValue('qty', 2);
    await waitFor(() => expect(stripe.elements.update).toHaveBeenLastCalledWith({ amount: 1000 }));
    const result = await api().store.submit();
    expect(result.ok).toBe(true);
    expect(stripe.stripe.confirmPayment).toHaveBeenCalledWith(
      expect.objectContaining({ clientSecret: 'pi_8_secret', redirect: 'if_required' })
    );
    view.unmount();
    expect(stripe.element.destroy).toHaveBeenCalled();
  });

  it('shows a decline on the field and renders nothing without a Stripe connection', async () => {
    const stripe = mockStripe([{ error: { message: 'Your card was declined.' } }]);
    const { api } = mount(schema(), stripe);
    api().store.setFieldValue('qty', 1);
    await waitFor(() => expect(stripe.element.mount).toHaveBeenCalled());
    await api().store.submit();
    expect(api().store.getState().errors.pay).toEqual(['Your card was declined.']);

    const off = mockStripe();
    const { view } = mount(schema(false), off);
    expect(view.container.querySelector('[data-formflow-payment]')).toBeNull();
    expect(off.loader).not.toHaveBeenCalled();
  });
});
