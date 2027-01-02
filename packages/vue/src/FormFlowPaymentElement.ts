/**
 * `<FormFlowPaymentElement name="pay" :stripe="() => import('@stripe/stripe-js')" />`
 * — Stripe's Payment Element for a charging payment field
 * (`isChargingPaymentField`, plugin 1.11.0+). Render it where the field goes;
 * the store's `submit()` then checks the card, submits the form and confirms
 * the payment (3-D Secure runs in Stripe's modal). Card details go from the
 * browser to Stripe only. Must be used inside `<FormFlow>`.
 *
 * The SDK never imports Stripe.js itself, so apps without payments never need
 * it; it loads when this component mounts. Renders nothing for a legacy
 * payment field or when the plugin has no Stripe connection.
 * `state.payment` and `state.errors[name]` carry the payment outcome.
 */

import { defineComponent, h, inject, onBeforeUnmount, onMounted, ref, watch, type PropType } from 'vue';
import {
  mountPaymentElement,
  paymentAmount,
  paymentFieldConfig,
  type PaymentElementHandle,
  type StripeLoader,
} from '@formflowjs/core';
import { FORM_FLOW_KEY } from './context';

export const FormFlowPaymentElement = defineComponent({
  name: 'FormFlowPaymentElement',
  props: {
    /** The payment field's `name`. */
    name: { type: String, required: true },
    /** Loads Stripe.js: `() => import('@stripe/stripe-js')`. */
    stripe: { type: Function as PropType<StripeLoader>, required: true },
    /** Stripe's Elements `appearance` object. */
    appearance: { type: Object as PropType<Record<string, unknown>>, default: undefined },
    /** Stripe's Elements `locale`, e.g. `'auto'`. */
    locale: { type: String, default: undefined },
    returnUrl: { type: String, default: undefined },
  },
  emits: ['change'],
  setup(props, { emit }) {
    const ctx = inject(FORM_FLOW_KEY, null);
    if (!ctx) {
      throw new Error('[formflow] <FormFlowPaymentElement> must be used within a <FormFlow> provider.');
    }
    const { store, state } = ctx;
    const config = paymentFieldConfig(store.getField(props.name));
    const publishableKey = store.schema.settings.payment?.publishableKey;
    const amount = () => paymentAmount(store.getField(props.name), state.value.values);
    const container = ref<HTMLElement | null>(null);
    let handle: PaymentElementHandle | null = null;
    let disposed = false;

    // Stripe loads only once there is an amount to pay (it refuses tiny ones).
    let mounting = false;
    const mount = async () => {
      const start = amount();
      if (mounting || !container.value || !config || !publishableKey || start === null) return;
      mounting = true;
      let mounted: PaymentElementHandle;
      try {
        mounted = await mountPaymentElement(container.value, {
          stripe: props.stripe,
          publishableKey,
          currency: config.currency,
          amount: start,
          appearance: props.appearance,
          locale: props.locale,
          returnUrl: props.returnUrl,
          onChange: (event) => emit('change', event),
        });
      } catch (error) {
        console.error('[FormFlow] Could not load Stripe:', error);
        return;
      }
      if (disposed) return mounted.destroy();
      handle = mounted;
      handle.setAmount(amount());
      store.attachPayment(props.name, handle);
    };
    onMounted(mount);

    watch(amount, (next) => {
      if (handle) handle.setAmount(next);
      else void mount();
    });
    onBeforeUnmount(() => {
      disposed = true;
      store.attachPayment(props.name, null);
      handle?.destroy();
    });

    return () =>
      config && publishableKey
        ? h('div', { ref: container, 'data-formflow-payment': props.name })
        : null;
  },
});

export default FormFlowPaymentElement;
