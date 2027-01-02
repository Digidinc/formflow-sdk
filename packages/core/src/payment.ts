/**
 * Payments of a Stripe payment field (plugin 1.11.0+), on Stripe Checkout:
 * the plugin computes the amount on the server, stores the submission and
 * answers with a Checkout Session URL; the store sends the visitor there and
 * shows the result when Stripe sends them back. Card details never touch the
 * form or the site. The amount shown before submit is a live preview of the
 * same formula; the server's amount is the one charged.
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
  // Float noise from a formula (0.1 + 0.2 - 0.3) rounds to zero: nothing to pay.
  if (minor === 0) return { problem: 'none' };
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
 * Stripe Checkout return
 * ------------------------------------------------------------------ */

/** A return from Stripe Checkout to the page with the form. */
export interface CheckoutReturn {
  /** The Checkout Session id (the success page); absent on the cancel page. */
  session?: string;
  /** The visitor left Checkout without paying. */
  canceled: boolean;
}

/**
 * Read the return parameters the plugin puts on the form's success and
 * cancel URLs (`formflow_form=<slug>`, then `formflow_session=cs_…` or
 * `formflow_canceled=1`). Null when `search` is not a return for this form.
 */
export function readCheckoutReturn(slug: string, search: string): CheckoutReturn | null {
  const params = new URLSearchParams(search);
  if (params.get('formflow_form') !== slug) return null;
  const session = params.get('formflow_session');
  const canceled = params.get('formflow_canceled') === '1';
  const valid = !!session && /^cs_[A-Za-z0-9_]{1,200}$/.test(session);
  if (!valid && !canceled) return null;
  return { ...(valid ? { session: session! } : {}), canceled };
}

/** A random idempotency key for one payment attempt. */
export function newPaymentKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `pk${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}
