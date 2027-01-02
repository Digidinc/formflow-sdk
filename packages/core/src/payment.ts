/**
 * Card payments of a Stripe payment field (plugin 1.11.0+), with Stripe's
 * Payment Element, which the app supplies like Leaflet for the map: pass a
 * loader such as `() => import('@stripe/stripe-js')`, so only apps that take
 * payments depend on it and Stripe.js loads only when the element mounts.
 *
 * Card details go from the browser straight to Stripe; FormFlow never sees
 * them. The plugin computes the amount on the server and creates the
 * PaymentIntent when the form is submitted; the store then confirms it here
 * (3-D Secure opens in Stripe's own modal). The amount shown before submit is
 * a live preview of the same formula; the server's amount is the one charged.
 */

import type { FormField, FormValues } from './types';

/** Body control key carrying the idempotency key of the payment attempt. */
export const PAYMENT_KEY_FIELD = '__formflow.payment';

/** `field.attributes` of a charging payment field. */
export interface PaymentFieldConfig {
  /** ISO 4217, lowercase. */
  currency: string;
  /** Fixed amount in major units. */
  amount?: number;
  /** Calculated field whose value is the amount, in major units. */
  amountField?: string;
  description?: string;
}

const set = (value: unknown) => value !== undefined && value !== null && value !== '';

/**
 * A payment field the plugin charges for (it has an amount and currency). A
 * payment field without them is the older capture-only kind: the app sends a
 * `pi_…` id it created itself, and nothing here applies.
 */
export function isChargingPaymentField(field: FormField | undefined): boolean {
  const a = field?.attributes;
  return field?.type === 'payment' && !!a && (set(a.amount) || set(a.amountField) || set(a.currency));
}

/** The config of a charging payment field, or null. */
export function paymentFieldConfig(field: FormField | undefined): PaymentFieldConfig | null {
  if (!field || !isChargingPaymentField(field)) return null;
  const a = field.attributes ?? {};
  return {
    currency: String(a.currency ?? '').toLowerCase(),
    ...(set(a.amountField) ? { amountField: String(a.amountField) } : { amount: Number(a.amount) }),
    ...(typeof a.description === 'string' && a.description ? { description: a.description } : {}),
  };
}

// https://docs.stripe.com/currencies — the same rules and test vectors
// (__fixtures__/payment-amount-vectors.json) as the plugin, which charges
// what it computes; this copy only previews the amount.
const ZERO_DECIMAL = new Set(
  'bif clp djf gnf jpy kmf krw mga pyg rwf vnd vuv xaf xof xpf'.split(' ')
);
const THREE_DECIMAL = new Set('bhd jod kwd omr tnd'.split(' '));
/** Zero-decimal for people, but Stripe takes them as two-decimal values ending in 00. */
const WHOLE_IN_CENTS = new Set(['isk', 'ugx']);
const MAX_MINOR = 99999999;

function currencyRule(currency: string): { exponent: number; step: number; digits: number } {
  if (ZERO_DECIMAL.has(currency)) return { exponent: 0, step: 1, digits: 0 };
  if (THREE_DECIMAL.has(currency)) return { exponent: 3, step: 10, digits: 3 };
  if (WHOLE_IN_CENTS.has(currency)) return { exponent: 2, step: 100, digits: 0 };
  return { exponent: 2, step: 1, digits: 2 };
}

/**
 * An amount in major units checked against Stripe's rules for the currency:
 * `{ minor }` in Stripe's minor units (5000 UGX → 500000), or why it cannot be
 * charged. `none` means nothing to pay; extra precision is refused, not rounded.
 */
export type AmountCheck =
  | { minor: number }
  | { problem: 'none' | 'invalid' | 'negative' | 'precision' | 'range' };

export function checkAmount(amount: unknown, currency: string): AmountCheck {
  if (amount === undefined || amount === null || amount === '' || amount === 0) {
    return { problem: 'none' };
  }
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return { problem: 'invalid' };
  if (amount < 0) return { problem: 'negative' };
  const { exponent, step } = currencyRule(currency);
  const scaled = amount * 10 ** exponent;
  const minor = Math.round(scaled);
  if (Math.abs(scaled - minor) > 1e-6 || minor % step !== 0) return { problem: 'precision' };
  if (minor > MAX_MINOR) return { problem: 'range' };
  return { minor };
}

/** Major units to Stripe's minor units (`25, 'usd'` → `2500`), or null when not payable. */
export function toMinorUnits(amount: unknown, currency: string): number | null {
  const check = checkAmount(amount, currency);
  return 'minor' in check ? check.minor : null;
}

/** `2500, 'usd'` → `'25.00 USD'`; `500000, 'ugx'` → `'5000 UGX'`. */
export function formatMinorAmount(minor: number, currency: string): string {
  const { exponent, digits } = currencyRule(currency);
  return `${(minor / 10 ** exponent).toFixed(digits)} ${currency.toUpperCase()}`;
}

/**
 * The amount to pay now, in minor units, from the fixed amount or the live
 * value of the calculated field; null when there is nothing to pay.
 */
export function paymentAmount(field: FormField | undefined, values: FormValues): number | null {
  const config = paymentFieldConfig(field);
  if (!config) return null;
  return toMinorUnits(
    config.amountField ? values[config.amountField] : config.amount,
    config.currency
  );
}

/* ------------------------------------------------------------------ *
 * Payment Element
 * ------------------------------------------------------------------ */

/** Loads Stripe.js: `() => import('@stripe/stripe-js')` (must export `loadStripe`). */
export type StripeLoader = () => Promise<unknown>;

/** Result of confirming a payment. */
export type PaymentConfirmResult = { status: 'succeeded' | 'processing' } | { error: string };

/** What the store needs from a mounted payment element. */
export interface PaymentController {
  /** Check the card details (Stripe shows its own messages); an error text or null. */
  prepare(): Promise<string | null>;
  /** Confirm the submission's PaymentIntent, running 3-D Secure when the bank asks. */
  confirm(clientSecret: string): Promise<PaymentConfirmResult>;
}

export interface PaymentElementHandle extends PaymentController {
  /** Keep the amount shown by Stripe (e.g. in wallets) in sync; `null` keeps the last one. */
  setAmount(amount: number | null): void;
  destroy(): void;
}

export interface MountPaymentElementOptions {
  stripe: StripeLoader;
  /** The form's `settings.payment.publishableKey`. */
  publishableKey: string;
  currency: string;
  /**
   * Minor units, positive: the preview amount (the server computes the real
   * one). Stripe refuses to load below its minimum, so mount only once the
   * form has an amount (`paymentAmount(...) !== null`); the adapters do.
   */
  amount: number;
  /** Stripe's Elements `appearance` object (see Stripe's docs). */
  appearance?: Record<string, unknown>;
  /** Stripe's Elements `locale`, e.g. `'auto'` or `'fr'`. */
  locale?: string;
  /** Only used if a bank needs a full-page redirect. Default: the current page. */
  returnUrl?: string;
  /** The element's `change` event (e.g. to enable the submit button when `complete`). */
  onChange?(event: { complete: boolean; empty: boolean }): void;
}

interface StripeModule {
  loadStripe?: (key: string) => Promise<StripeLike | null>;
  default?: { loadStripe?: (key: string) => Promise<StripeLike | null> };
}
// The subset of Stripe.js used here (typed loosely so tests can mock it).
interface StripeLike {
  elements(options: Record<string, unknown>): ElementsLike;
  confirmPayment(options: Record<string, unknown>): Promise<{
    error?: { message?: string };
    paymentIntent?: { status: string };
  }>;
}
interface ElementsLike {
  create(
    type: 'payment',
    options?: Record<string, unknown>
  ): {
    mount(el: HTMLElement): void;
    on(event: 'change' | 'loaderror', handler: (event: any) => void): void;
    destroy(): void;
  };
  update(options: Record<string, unknown>): void;
  submit(): Promise<{ error?: { message?: string } }>;
}

/** Mount Stripe's Payment Element (cards only) into `el`. Resolves once Stripe.js loaded. */
export async function mountPaymentElement(
  el: HTMLElement,
  options: MountPaymentElementOptions
): Promise<PaymentElementHandle> {
  const mod = (await options.stripe()) as StripeModule;
  const loadStripe = mod.loadStripe ?? mod.default?.loadStripe;
  if (!loadStripe) throw new Error('[FormFlow] The stripe loader must resolve to @stripe/stripe-js.');
  const stripe = await loadStripe(options.publishableKey);
  if (!stripe) throw new Error('[FormFlow] Stripe.js could not be loaded.');

  const elements = stripe.elements({
    mode: 'payment',
    amount: options.amount,
    currency: options.currency,
    // Must match the PaymentIntent the plugin creates (cards and card wallets).
    paymentMethodTypes: ['card'],
    ...(options.appearance ? { appearance: options.appearance } : {}),
    ...(options.locale ? { locale: options.locale } : {}),
  });
  const element = elements.create('payment');
  element.mount(el);
  if (options.onChange) element.on('change', options.onChange);
  element.on('loaderror', (event: { error?: { message?: string } }) =>
    console.error('[FormFlow] The Stripe Payment Element could not load:', event.error?.message)
  );

  return {
    setAmount: (amount) => {
      if (amount) elements.update({ amount });
    },
    async prepare() {
      const { error } = await elements.submit();
      return error ? error.message || 'Check your card details.' : null;
    },
    async confirm(clientSecret) {
      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        clientSecret,
        confirmParams: {
          return_url:
            options.returnUrl ?? (typeof window === 'undefined' ? '' : window.location.href),
        },
        redirect: 'if_required',
      });
      if (error) return { error: error.message || 'The payment failed.' };
      if (paymentIntent?.status === 'succeeded' || paymentIntent?.status === 'processing') {
        return { status: paymentIntent.status };
      }
      return { error: 'The payment was not completed.' };
    },
    destroy: () => element.destroy(),
  };
}

/** A random idempotency key for one payment attempt. */
export function newPaymentKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `pk${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}
