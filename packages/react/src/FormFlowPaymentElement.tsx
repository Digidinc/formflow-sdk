'use client';

/**
 * {@link FormFlowPaymentElement} — Stripe's Payment Element for a charging
 * payment field (`isChargingPaymentField`, plugin 1.11.0+). Render it where the
 * field goes; the store's `submit()` then checks the card, submits the form
 * and confirms the payment (3-D Secure runs in Stripe's modal). Card details
 * go from the browser to Stripe only.
 *
 * Pass `stripe={() => import('@stripe/stripe-js')}`: the SDK never imports
 * Stripe.js itself, so apps without payments never need it, and it loads when
 * this component mounts. Renders nothing for a legacy payment field or when
 * the plugin has no Stripe connection (`settings.payment` is absent).
 * `state.payment` and `state.errors[name]` carry the payment outcome.
 */

import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import {
  mountPaymentElement,
  paymentAmount,
  paymentFieldConfig,
  type MountPaymentElementOptions,
  type PaymentElementHandle,
  type StripeLoader,
} from '@formflowjs/core';
import { useFormFlowStoreContext, useStoreState } from './useFormFlowStore';

export interface FormFlowPaymentElementProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'onChange'> {
  /** The payment field's `name`. */
  name: string;
  /** Loads Stripe.js: `() => import('@stripe/stripe-js')`. */
  stripe: StripeLoader;
  appearance?: MountPaymentElementOptions['appearance'];
  locale?: MountPaymentElementOptions['locale'];
  returnUrl?: string;
  onChange?: MountPaymentElementOptions['onChange'];
}

export function FormFlowPaymentElement({
  name,
  stripe,
  appearance,
  locale,
  returnUrl,
  onChange,
  ...rest
}: FormFlowPaymentElementProps): ReactNode {
  const store = useFormFlowStoreContext();
  const state = useStoreState(store);
  const field = store.getField(name);
  const config = paymentFieldConfig(field);
  const publishableKey = store.schema.settings.payment?.publishableKey;
  const amount = paymentAmount(field, state.values);
  const container = useRef<HTMLDivElement>(null);
  const handle = useRef<PaymentElementHandle | null>(null);
  const amountRef = useRef(amount);
  amountRef.current = amount;

  // Stripe loads only once there is an amount to pay (it refuses tiny ones).
  const [hasAmount, setHasAmount] = useState(false);
  if (amount !== null && !hasAmount) setHasAmount(true);
  useEffect(() => {
    if (!container.current || !config || !publishableKey || amountRef.current === null) return;
    let cancelled = false;
    void mountPaymentElement(container.current, {
      stripe,
      publishableKey,
      currency: config.currency,
      amount: amountRef.current,
      appearance,
      locale,
      returnUrl,
      onChange,
    }).then(
      (mounted) => {
        if (cancelled) return mounted.destroy();
        handle.current = mounted;
        mounted.setAmount(amountRef.current);
        store.attachPayment(name, mounted);
      },
      (error: unknown) => console.error('[FormFlow] Could not load Stripe:', error)
    );
    return () => {
      cancelled = true;
      store.attachPayment(name, null);
      handle.current?.destroy();
      handle.current = null;
    };
    // Mounted once per field and key; amount changes go through setAmount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, name, publishableKey, config?.currency, hasAmount]);

  useEffect(() => {
    handle.current?.setAmount(amount);
  }, [amount]);

  if (!config || !publishableKey) return null;
  return <div ref={container} data-formflow-payment={name} {...rest} />;
}
