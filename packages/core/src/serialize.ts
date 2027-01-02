/**
 * Build the request payload for `POST /forms/:slug/submit` (and the per-step /
 * partial variants), matching the plugin's FLAT body contract exactly.
 *
 * Key rules (see audit-06):
 *   - Values are flat at the top level — NO `{ data: ... }` wrapper.
 *   - Only currently-VISIBLE, non-layout fields are included (conditional logic
 *     decides visibility, identically to the server).
 *   - Any visible `file` field carrying a `File`/`File[]` forces multipart.
 *   - Honeypot, captcha tokens and the `_step`/`_resumeToken` control fields are
 *     appended alongside the values.
 */

import type { CaptchaProvider, CaptchaTokens, FormField, FormSchema, FormValues } from './types';
import {
  CAPTCHA_TOKEN_FIELD,
  DEFAULT_HONEYPOT_FIELD,
  RESUME_TOKEN_FIELD,
  STEP_INDICATOR_FIELD,
  ADDRESS_PINS_FIELD,
} from './constants';
import { hasAddressMap, hasAddressPin } from './address';
import { partitionFieldsByVisibility } from './conditional';
import { isLayoutField } from './constants';
import { isFile } from './file-rules';
import { fieldFormula } from './formula';
import { isChargingPaymentField, PAYMENT_KEY_FIELD } from './payment';

/** Extra fields the caller can fold into the submit payload. */
export interface BuildSubmitDataExtras {
  /** Value to send for the honeypot field (default `''` when spam.honeypot). */
  honeypotValue?: string;
  /** Collected captcha tokens, keyed by provider. */
  captchaTokens?: CaptchaTokens;
  /** Step id/index → switches the endpoint to per-step validate-only mode. */
  stepIndicator?: string | number;
  /** Resume token → updates an existing save-and-resume draft. */
  resumeToken?: string;
  /** Idempotency key of a card payment attempt (charging payment field). */
  paymentKey?: string;
}

/** The serialized payload, ready to hand to the client. */
export interface SubmitData {
  /** True when the body must be sent as `multipart/form-data`. */
  isMultipart: boolean;
  /** Present when `!isMultipart` — the flat JSON body. */
  json?: Record<string, unknown>;
  /** Present when `isMultipart` — the populated `FormData`. */
  formData?: FormData;
}

/**
 * Stringify a scalar value for a multipart text part. Arrays are handled by the
 * caller (repeated keys); booleans/numbers become their `String()` form.
 */
function toPart(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (value === null || value === undefined) return '';
  return String(value);
}

/**
 * Whether submits of this form are multipart. Decided once from the schema:
 * a form with any file field (visible or not, with or without a File) always
 * sends multipart, so the format never depends on visibility or on computed
 * totals that change while the user types.
 */
export function sendsMultipart(schema: FormSchema): boolean {
  return schema.fields.some((field) => field.type === 'file');
}

/**
 * How a pinned address goes out in a multipart body. `'marked'`: JSON listed
 * in ADDRESS_PINS_FIELD, which the plugin decodes back into the object (a map
 * field, on a form where no real field or honeypot uses the key). `'text'`: JSON
 * the plugin keeps as text. `null`: not a pinned address.
 */
function pinnedAddressForm(schema: FormSchema, field: FormField, value: unknown): 'marked' | 'text' | null {
  if (field.type !== 'address' || !hasAddressPin(value)) return null;
  // The key is free unless a real field or the configured honeypot uses it (older forms).
  const keyIsFree =
    !schema.fields.some((f) => f.name === ADDRESS_PINS_FIELD) &&
    schema.settings.spam?.honeypotFieldName !== ADDRESS_PINS_FIELD;
  return hasAddressMap(field) && keyIsFree ? 'marked' : 'text';
}

/**
 * The values as the plugin will read them. Multipart sends every scalar as
 * text, so conditional rules and validation must see that text too: `12` typed
 * into a number field arrives as `'12'`, and `contains` treats the two
 * differently. Formula fields keep their computed values because the server
 * computes them itself. For a JSON form `values` is returned unchanged.
 */
export function valuesAsSent(schema: FormSchema, values: FormValues): FormValues {
  if (!sendsMultipart(schema)) return values;
  const text: FormValues = { ...values };
  for (const field of schema.fields) {
    if (field.type === 'file' || isLayoutField(field.type) || fieldFormula(field)) continue;
    const value = values[field.name];
    if (value === undefined) continue;
    // A marked pinned address is read back as the object; an unmarked one as its JSON text.
    const pinned = pinnedAddressForm(schema, field, value);
    if (pinned === 'marked') continue;
    if (pinned === 'text') {
      text[field.name] = JSON.stringify(value);
      continue;
    }
    text[field.name] = Array.isArray(value) ? value.map(toPart) : toPart(value);
  }
  return text;
}

/** What step validation sends for a provided file: present, never the bytes. */
const filePlaceholder = (value: unknown): unknown => {
  const meta = (file: File) => ({ name: file.name, size: file.size, type: file.type });
  if (Array.isArray(value)) {
    const files = value.filter((f) => isFile(f)) as File[];
    return files.length > 0 ? files.map(meta) : undefined;
  }
  return isFile(value) ? meta(value as File) : undefined;
};

/**
 * The JSON body for server step validation (`_step`). It holds exactly the
 * fields and values the final submit sends, as the server will read them: the
 * same visible fields (hidden ones are left out), text for a multipart form.
 * It stays JSON so a checkbox keeps its array shape (a released plugin only
 * restores multipart arrays on the full submit). A provided file is sent as
 * `{ name, size, type }`, so "is empty" rules see it as present while no file
 * is ever uploaded on a step.
 */
export function buildStepValidationBody(
  schema: FormSchema,
  values: FormValues,
  stepIndicator: string | number
): Record<string, unknown> {
  const sent = valuesAsSent(schema, values);
  const { visible } = partitionFieldsByVisibility(schema.fields, sent);
  const json: Record<string, unknown> = {};
  for (const field of visible) {
    if (isLayoutField(field.type)) continue;
    const value = field.type === 'file' ? filePlaceholder(sent[field.name]) : sent[field.name];
    if (value !== undefined) json[field.name] = value;
  }
  json[STEP_INDICATOR_FIELD] = stepIndicator;
  return json;
}

/**
 * Build the submit payload for a form.
 *
 * @param schema - The form schema (drives field visibility + honeypot/spam config)
 * @param values - Current form values keyed by field name (file values are File|File[])
 * @param extras - Honeypot/captcha/step/resume control fields
 */
export function buildSubmitData(
  schema: FormSchema,
  values: FormValues,
  extras: BuildSubmitDataExtras = {}
): SubmitData {
  const { honeypotValue, captchaTokens, stepIndicator, resumeToken, paymentKey } = extras;

  // The set of fields whose values are eligible for the payload: visible,
  // non-layout, evaluated on the values as the server will read them. The
  // format is fixed by the schema (see `sendsMultipart`).
  const isMultipart = sendsMultipart(schema);
  const { visible } = partitionFieldsByVisibility(schema.fields, valuesAsSent(schema, values));
  // A charging payment field has no value to send (the plugin sets it).
  const includedFields = visible.filter(
    (field) => !isLayoutField(field.type) && !isChargingPaymentField(field)
  );

  // Control fields (honeypot/captcha/step/resume) appended after values.
  const honeypotEntry = resolveHoneypot(schema, honeypotValue);
  const captchaEntries = resolveCaptchaEntries(captchaTokens);

  if (!isMultipart) {
    const json: Record<string, unknown> = {};
    for (const field of includedFields) {
      const value = values[field.name];
      if (value === undefined) continue;
      // JSON keeps arrays as arrays; values pass through as-is, so the server
      // evaluates conditional logic on the same values the form did.
      json[field.name] = value;
    }
    if (honeypotEntry) json[honeypotEntry.name] = honeypotEntry.value;
    for (const [key, token] of captchaEntries) json[key] = token;
    if (stepIndicator !== undefined) json[STEP_INDICATOR_FIELD] = stepIndicator;
    if (resumeToken !== undefined) json[RESUME_TOKEN_FIELD] = resumeToken;
    if (paymentKey !== undefined) json[PAYMENT_KEY_FIELD] = paymentKey;
    return { isMultipart: false, json };
  }

  const formData = new FormData();
  for (const field of includedFields) {
    const value = values[field.name];
    if (value === undefined) continue;

    if (field.type === 'file') {
      // Append File(s) under the field name; non-File entries are ignored.
      if (Array.isArray(value)) {
        for (const file of value) {
          if (isFile(file)) formData.append(field.name, file);
        }
      } else if (isFile(value)) {
        formData.append(field.name, value);
      }
      continue;
    }

    // Multipart is text-only: send a pinned address (text + map pin) as JSON and,
    // when allowed, list it in ADDRESS_PINS_FIELD so the plugin parses exactly
    // that back. Unpinned values keep the legacy text released plugins read.
    const pinned = pinnedAddressForm(schema, field, value);
    if (pinned) {
      formData.append(field.name, JSON.stringify(value));
      if (pinned === 'marked') formData.append(ADDRESS_PINS_FIELD, field.name);
      continue;
    }

    // Non-file values: arrays → repeated keys; scalars → String().
    if (Array.isArray(value)) {
      for (const item of value) formData.append(field.name, toPart(item));
    } else {
      formData.append(field.name, toPart(value));
    }
  }

  if (honeypotEntry) formData.append(honeypotEntry.name, honeypotEntry.value);
  for (const [key, token] of captchaEntries) formData.append(key, token);
  if (stepIndicator !== undefined) formData.append(STEP_INDICATOR_FIELD, String(stepIndicator));
  if (resumeToken !== undefined) formData.append(RESUME_TOKEN_FIELD, resumeToken);
  if (paymentKey !== undefined) formData.append(PAYMENT_KEY_FIELD, paymentKey);

  return { isMultipart: true, formData };
}

/**
 * Resolve the honeypot field name + value, or `null` when the honeypot is off.
 * Defaults the value to `''` (an empty honeypot is what a real user submits).
 */
function resolveHoneypot(
  schema: FormSchema,
  honeypotValue: string | undefined
): { name: string; value: string } | null {
  if (!schema.settings?.spam?.honeypot) return null;
  const name = schema.settings.spam.honeypotFieldName || DEFAULT_HONEYPOT_FIELD;
  return { name, value: honeypotValue ?? '' };
}

/**
 * Map collected captcha tokens to their request body field names. A provider is
 * only appended when a non-empty token is present.
 */
function resolveCaptchaEntries(tokens: CaptchaTokens | undefined): Array<[string, string]> {
  if (!tokens) return [];
  const entries: Array<[string, string]> = [];
  for (const provider of Object.keys(tokens) as CaptchaProvider[]) {
    const token = tokens[provider];
    if (typeof token === 'string' && token.length > 0) {
      entries.push([CAPTCHA_TOKEN_FIELD[provider], token]);
    }
  }
  return entries;
}
