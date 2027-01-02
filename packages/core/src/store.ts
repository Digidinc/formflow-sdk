/**
 * Reactive, framework-agnostic form store — the single state container both the
 * React and Vue adapters bind to.
 *
 * Design: an immutable-state observer store. Every mutation REPLACES `state`
 * with a brand-new object and notifies subscribers, so React's
 * `useSyncExternalStore` and Vue's `shallowRef` both detect changes by identity.
 * No browser globals are touched — the store is fully SSR/RSC-safe; network I/O
 * is delegated to an injectable {@link FormFlowClient}.
 */

import type {
  CaptchaProvider,
  CaptchaConfig,
  CaptchaTokens,
  FormField,
  FormSchema,
  FormStep,
  FormValues,
  FormErrors,
  GeocodeResult,
  PartialResumeResult,
  PartialSaveResult,
  SubmitSuccess,
  ValidationResult,
} from './types';
import { DEFAULT_HONEYPOT_FIELD, isLayoutField } from './constants';
import { partitionFieldsByVisibility } from './conditional';
import { fieldFormula, resolveFormulas } from './formula';
import { valuesAsSent } from './serialize';
import {
  validateFields,
  validateFiles,
  validateForm as validateFormFields,
  validateSubset,
} from './validation';
import { FormFlowError, isFormFlowError } from './errors';
import { isFile } from './file-rules';
import { isChargingPaymentField, newPaymentKey, readCheckoutReturn } from './payment';
import {
  createFormFlowClient,
  type FormFlowClient,
} from './client';

/** When client-side validation runs against a field. */
export type ValidateOn = 'change' | 'blur' | 'submit';
/** When a field with an existing error is re-validated. */
export type RevalidateOn = 'change' | 'blur';

/** The full, immutable store state snapshot. */
export interface FormFlowState {
  values: FormValues;
  errors: FormErrors;
  touched: Record<string, boolean>;
  dirty: Record<string, boolean>;
  /** Recomputed on every value change from the full conditional graph. */
  visibleFieldNames: string[];
  /** Zero-based; `0` for a single-layout form. */
  currentStep: number;
  /** `1` for a single-layout form. */
  stepCount: number;
  status: 'idle' | 'submitting' | 'success' | 'error';
  isSubmitting: boolean;
  isValidating: boolean;
  submitCount: number;
  submitError: FormFlowError | null;
  result: SubmitSuccess | null;
  /** 0..100 during a multipart upload; `null` otherwise. */
  uploadProgress: number | null;
  resumeToken: string | null;
  /**
   * The payment of a payable form (charging payment field), or null:
   * `redirecting` while the visitor goes to Stripe Checkout, then the result
   * shown on the return.
   */
  payment: PaymentState | null;
}

export interface PaymentState {
  /**
   * `processing` is not paid yet: Stripe is still settling it, and the plugin
   * marks the submission paid or failed from Stripe's webhook.
   */
  status: 'redirecting' | 'succeeded' | 'processing' | 'failed' | 'canceled';
  /** Why nothing was paid (failed or canceled). */
  error: string | null;
  /** The amount being charged, as the server computed it (minor units). */
  amount?: number;
  currency?: string;
}

/** Options for {@link createFormStore}. */
export interface FormStoreOptions {
  /** A pre-built client. If omitted, one is created from `baseUrl`/`apiPrefix`. */
  client?: FormFlowClient;
  baseUrl?: string;
  apiPrefix?: string;
  locale?: string;
  initialValues?: FormValues;
  /** When client-side validation fires. Default `'blur'`. */
  validateOn?: ValidateOn;
  /** When a field re-validates after its first error. Default `'change'`. */
  revalidateOn?: RevalidateOn;
  /** Use the server's per-step validate endpoint instead of client checks. */
  serverStepValidation?: boolean;
  captcha?: CaptchaConfig;
  onSubmitSuccess?(result: SubmitSuccess, values: FormValues): void;
  onSubmitError?(error: FormFlowError): void;
  /**
   * Where a payable form keeps its attempt (key, a fingerprint of the values,
   * the Checkout Session id; never the values) across the trip to Stripe
   * Checkout and back. Default: `sessionStorage` when available; `null` keeps
   * it in memory only.
   */
  paymentStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /**
   * Send the visitor to Stripe Checkout. Default: `window.location.assign(url)`.
   * The store stays submitting while the page leaves.
   */
  redirectToCheckout?(url: string): void;
  /**
   * Check the Stripe Checkout return (`?formflow_form=…&formflow_session=…`)
   * when the store is created and show the result. Default `true`.
   */
  handlePaymentReturn?: boolean;
}

/** Options for {@link FormFlowStore.getVisibleFields} / `getStepFields`. */
export interface FieldListOptions {
  /** Also return visible layout blocks (heading, paragraph, divider). Default `false`. */
  includeLayout?: boolean;
}

/** The store surface the adapters consume. */
export interface FormFlowStore {
  readonly schema: FormSchema;
  getState(): FormFlowState;
  subscribe(listener: () => void): () => void;
  // schema helpers
  getField(name: string): FormField | undefined;
  /**
   * Currently-visible fields, sorted by `order`. Layout blocks (heading,
   * paragraph, divider) are left out unless `includeLayout` is set; then they
   * keep their place and their own conditional rule.
   */
  getVisibleFields(options?: FieldListOptions): FormField[];
  /** A step's visible fields in step order. Same `includeLayout` option. */
  getStepFields(stepIndex?: number, options?: FieldListOptions): FormField[];
  // value mutations
  setFieldValue(name: string, value: unknown): void;
  setValues(values: FormValues): void;
  setFieldTouched(name: string, touched?: boolean): void;
  setFieldError(name: string, errors: string[] | null): void;
  reset(values?: FormValues): void;
  // captcha + honeypot
  setCaptchaToken(provider: CaptchaProvider, token: string): void;
  // validation
  validateField(name: string): string[];
  validateForm(): ValidationResult;
  validateCurrentStep(): ValidationResult;
  // navigation
  goToStep(index: number): Promise<boolean>;
  nextStep(): Promise<boolean>;
  prevStep(): void;
  // submission
  submit(): Promise<{ ok: boolean; result?: SubmitSuccess; error?: FormFlowError }>;
  savePartial(): Promise<PartialSaveResult>;
  loadPartial(resumeToken: string): Promise<PartialResumeResult>;
  /** Look up an address for this form's address map (see `client.geocode`). */
  geocode(query: string): Promise<GeocodeResult[]>;
  /**
   * Show the result of a return from Stripe Checkout (see
   * `handlePaymentReturn`, which calls this on creation). `search` defaults to
   * `location.search`; null when it is not a return for this form.
   */
  checkPaymentReturn(
    search?: string
  ): Promise<{ ok: boolean; result?: SubmitSuccess; error?: FormFlowError } | null>;
}

/* ------------------------------------------------------------------ *
 * Implementation
 * ------------------------------------------------------------------ */

/** Compute the default value for a field, used to seed initial form values. */
function defaultValueFor(field: FormField): unknown {
  if (field.defaultValue !== undefined) return field.defaultValue;
  if (field.type === 'checkbox') return [];
  if (field.type === 'boolean' || field.type === 'consent') return false;
  return '';
}

/** The default way to Stripe Checkout: leave the page. */
const redirectTo = (url: string) => {
  if (typeof window !== 'undefined') window.location.assign(url);
};

/**
 * Create a reactive form store for a schema.
 *
 * @param schema  - The public form schema (from `client.getForm`)
 * @param options - Client/baseUrl, initial values, validation timing, callbacks
 */
/** A short fingerprint of a values snapshot (FNV-1a), so stored attempts never hold form values. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function createFormStore(
  schema: FormSchema,
  options: FormStoreOptions = {}
): FormFlowStore {
  const validateOn: ValidateOn = options.validateOn ?? 'blur';
  const revalidateOn: RevalidateOn = options.revalidateOn ?? 'change';
  const serverStepValidation = options.serverStepValidation ?? false;

  // Resolve (or lazily create) the content-API client.
  const client: FormFlowClient =
    options.client ??
    createFormFlowClient({
      baseUrl: options.baseUrl ?? '',
      apiPrefix: options.apiPrefix,
    });

  // ---- step model ----
  const isMultiStep =
    schema.settings.layout === 'multi-step' && Array.isArray(schema.settings.steps);
  const steps: FormStep[] = isMultiStep ? schema.settings.steps ?? [] : [];
  const stepCount = isMultiStep ? Math.max(steps.length, 1) : 1;

  // Server-side step validation already records the first-step start event.
  // Other flows report their own start on first interaction, while submit()
  // forces a fallback for server-validated forms that skipped step navigation.
  const defersStartToServerStep = isMultiStep && serverStepValidation;
  let hasTrackedStart = false;

  function trackStartOnce(force = false): void {
    if (hasTrackedStart || (defersStartToServerStep && !force) || !client.trackStart) return;
    hasTrackedStart = true;

    try {
      void client.trackStart(schema.slug).catch(() => undefined);
    } catch {
      // Analytics is best-effort and must never interrupt form interaction.
    }
  }

  // ---- captcha tokens (kept outside `state`; folded into the submit body) ----
  const captchaTokens: CaptchaTokens = {};

  // ---- layout blocks carry no value: their names never enter values, touched,
  // dirty, errors or draft payloads (unless an input shares the name) ----
  const inputNames = new Set(
    schema.fields.filter((f) => !isLayoutField(f.type)).map((f) => f.name)
  );
  const layoutNames = new Set(
    schema.fields
      .filter((f) => isLayoutField(f.type) && !inputNames.has(f.name))
      .map((f) => f.name)
  );
  function withoutLayoutKeys(values: FormValues | undefined): FormValues {
    const clean: FormValues = {};
    for (const [key, value] of Object.entries(values ?? {})) {
      if (!layoutNames.has(key)) clean[key] = value;
    }
    return clean;
  }

  // ---- initial values: schema defaults overlaid with caller-provided values ----
  function buildInitialValues(seed?: FormValues): FormValues {
    const values: FormValues = {};
    for (const field of schema.fields) {
      if (isLayoutField(field.type)) continue;
      values[field.name] = defaultValueFor(field);
    }
    return { ...values, ...withoutLayoutKeys(seed) };
  }

  // ---- subscribers ----
  const listeners = new Set<() => void>();
  function notify(): void {
    for (const listener of listeners) listener();
  }

  // ---- state ----
  let state: FormFlowState = makeInitialState(buildInitialValues(options.initialValues));

  /**
   * Set every calculated field that has a formula to its live result (null for
   * "no value"). Formula fields are read-only: the app cannot override them.
   */
  const formulaNames = schema.fields.filter((f) => fieldFormula(f)).map((f) => f.name);

  function withFormulas(values: FormValues): FormValues {
    const results = resolveFormulas(
      schema.fields,
      values,
      (fields, current) => partitionFieldsByVisibility(fields, valuesAsSent(schema, current)).visible
    );
    if (results.size === 0) return values;
    const next = { ...values };
    // A missing result is null, as on the server (never '', which rules treat differently).
    for (const [name, result] of results) next[name] = result;
    return next;
  }

  function makeInitialState(seed: FormValues): FormFlowState {
    const values = withFormulas(seed);
    return {
      values,
      errors: {},
      touched: {},
      dirty: {},
      visibleFieldNames: computeVisibleFieldNames(values),
      currentStep: 0,
      stepCount,
      status: 'idle',
      isSubmitting: false,
      isValidating: false,
      submitCount: 0,
      submitError: null,
      result: null,
      uploadProgress: null,
      resumeToken: null,
      payment: null,
    };
  }

  /** Names of currently-visible, non-layout fields. */
  function computeVisibleFieldNames(values: FormValues): string[] {
    const { visible } = partitionFieldsByVisibility(schema.fields, valuesAsSent(schema, values));
    return visible
      .filter((field) => !isLayoutField(field.type))
      .map((field) => field.name);
  }

  /** Replace `state` with a patched copy and notify subscribers. */
  function setState(patch: Partial<FormFlowState>): void {
    state = { ...state, ...patch };
    notify();
  }

  /* ---------------- schema helpers ---------------- */

  function getField(name: string): FormField | undefined {
    return schema.fields.find((f) => f.name === name);
  }

  /**
   * Visibility test for the field lists. Inputs use `visibleFieldNames`; layout
   * blocks are only shown when asked for, by their own conditional rule.
   */
  function visibilityFilter(options?: FieldListOptions): (field: FormField) => boolean {
    const visible = new Set(state.visibleFieldNames);
    const layout = options?.includeLayout
      ? new Set(partitionFieldsByVisibility(schema.fields, valuesAsSent(schema, state.values)).visible)
      : undefined;
    return (field) =>
      isLayoutField(field.type) ? (layout?.has(field) ?? false) : visible.has(field.name);
  }

  function getVisibleFields(options?: FieldListOptions): FormField[] {
    return schema.fields.filter(visibilityFilter(options)).sort((a, b) => a.order - b.order);
  }

  /**
   * Resolve a step's fields. `step.fields` stores field IDs, so map them back to
   * the schema fields (preserving the step's order) and keep only currently-
   * visible ones (layout blocks only with `includeLayout`). For a single-layout
   * form, every visible field is "the step".
   */
  function getStepFields(
    stepIndex: number = state.currentStep,
    options?: FieldListOptions
  ): FormField[] {
    if (!isMultiStep) return getVisibleFields(options);
    const step = steps[stepIndex];
    if (!step) return [];
    const isShown = visibilityFilter(options);
    const byId = new Map(schema.fields.map((f) => [f.id, f] as const));
    const fields: FormField[] = [];
    for (const id of step.fields) {
      const field = byId.get(id);
      if (field && isShown(field)) {
        fields.push(field);
      }
    }
    return fields;
  }

  /* ---------------- value mutations ---------------- */

  /**
   * Recompute visibility after a value change and DROP the errors of any field
   * that just became hidden (a hidden field enforces nothing).
   */
  function applyValueChange(changedValues: FormValues, patch: Partial<FormFlowState>): void {
    const previousValues = state.values;
    const nextValues = withFormulas(changedValues);
    const nextVisible = computeVisibleFieldNames(nextValues);
    const visibleSet = new Set(nextVisible);
    const nextErrors: FormErrors = {};
    for (const [name, msgs] of Object.entries(state.errors)) {
      if (visibleSet.has(name)) nextErrors[name] = msgs;
    }
    setState({
      values: nextValues,
      visibleFieldNames: nextVisible,
      errors: nextErrors,
      ...patch,
    });
    // A computed field cannot be edited or blurred: re-check it when its value
    // changes while it shows an error, so fixing an input clears the error.
    for (const name of formulaNames) {
      if (nextValues[name] !== previousValues[name] && (state.errors[name]?.length ?? 0) > 0) {
        runFieldValidation(name);
      }
    }
  }

  function setFieldValue(name: string, value: unknown): void {
    if (layoutNames.has(name)) return;
    const nextValues = { ...state.values, [name]: value };
    const nextDirty = { ...state.dirty, [name]: true };

    // Re-validate on change when configured, or when the field already has an
    // error and `revalidateOn === 'change'`.
    const hadError = (state.errors[name]?.length ?? 0) > 0;
    const shouldValidate =
      validateOn === 'change' || (hadError && revalidateOn === 'change');

    applyValueChange(nextValues, { dirty: nextDirty });
    trackStartOnce();

    if (shouldValidate) {
      runFieldValidation(name);
    }
  }

  function setValues(input: FormValues): void {
    const values = withoutLayoutKeys(input);
    const nextValues = { ...state.values, ...values };
    const nextDirty = { ...state.dirty };
    for (const key of Object.keys(values)) nextDirty[key] = true;
    applyValueChange(nextValues, { dirty: nextDirty });
    trackStartOnce();
  }

  function setFieldTouched(name: string, touched = true): void {
    if (layoutNames.has(name)) return;
    setState({ touched: { ...state.touched, [name]: touched } });
    if (touched) trackStartOnce();
    // Validate on blur when configured (or re-validate an errored field).
    const hadError = (state.errors[name]?.length ?? 0) > 0;
    if (touched && (validateOn === 'blur' || (hadError && revalidateOn === 'blur'))) {
      runFieldValidation(name);
    }
  }

  function setFieldError(name: string, errors: string[] | null): void {
    if (layoutNames.has(name)) return;
    const nextErrors = { ...state.errors };
    if (errors && errors.length > 0) {
      nextErrors[name] = errors;
    } else {
      delete nextErrors[name];
    }
    setState({ errors: nextErrors });
  }

  function reset(values?: FormValues): void {
    // The stored attempt is kept: the next submit releases its session first.
    redirected = null;
    for (const key of Object.keys(captchaTokens)) {
      delete captchaTokens[key as CaptchaProvider];
    }
    state = makeInitialState(buildInitialValues(values ?? options.initialValues));
    notify();
  }

  /* ---------------- captcha ---------------- */

  function setCaptchaToken(provider: CaptchaProvider, token: string): void {
    captchaTokens[provider] = token;
    // Token state lives outside `state`; no re-render is required, but emit a
    // notify so any UI reflecting "captcha solved" can update if it subscribes.
    notify();
  }

  /* ---------------- validation ---------------- */

  /** Validate a single field against the full data; returns its messages. */
  function validateField(name: string): string[] {
    const field = getField(name);
    if (!field) return [];
    // Hidden fields enforce nothing.
    if (!state.visibleFieldNames.includes(name)) return [];
    const result =
      field.type === 'file'
        ? validateFiles([field], valuesAsSent(schema, state.values), schema.fields)
        : validateFields([field], valuesAsSent(schema, state.values), schema.fields);
    return result.errors[name] ?? [];
  }

  /** Validate a field and fold the result into `state.errors`. */
  function runFieldValidation(name: string): string[] {
    const messages = validateField(name);
    setFieldError(name, messages.length > 0 ? messages : null);
    return messages;
  }

  function validateForm(): ValidationResult {
    const result = validateFormFields(schema.fields, valuesAsSent(schema, state.values));
    setState({ errors: result.errors });
    return result;
  }

  function validateCurrentStep(): ValidationResult {
    if (!isMultiStep) return validateForm();
    const step = steps[state.currentStep];
    if (!step) return { valid: true, errors: {} };
    // Validate only this step's fields (matched by id or name), against the full
    // data — identical to the server's validateSubset.
    const result = validateSubset(schema.fields, step.fields, valuesAsSent(schema, state.values));
    // Merge step errors into state (without clobbering other steps' errors).
    const nextErrors = { ...state.errors, ...result.errors };
    // Drop any now-passing fields belonging to this step.
    for (const field of getStepFields()) {
      if (!result.errors[field.name]) delete nextErrors[field.name];
    }
    setState({ errors: nextErrors });
    return result;
  }

  /* ---------------- navigation ---------------- */

  function clampStep(index: number): number {
    return Math.max(0, Math.min(index, stepCount - 1));
  }

  /** Validate the current step (client, or server when enabled). */
  async function validateStepForAdvance(): Promise<boolean> {
    if (!isMultiStep) {
      return validateCurrentStep().valid;
    }

    if (serverStepValidation) {
      const currentStep = state.currentStep;
      const step = steps[currentStep];
      const stepIndicator = step?.id ?? currentStep;
      setState({ isValidating: true });
      try {
        const validationRequest = client.validateStep(schema.slug, state.values, stepIndicator, {
          schema,
        });
        // The plugin records a start as soon as it handles first-step validation,
        // including validation-error responses. Avoid posting a duplicate later.
        if (currentStep === 0) hasTrackedStart = true;
        await validationRequest;
        setState({ isValidating: false });
        return true;
      } catch (err) {
        setState({ isValidating: false });
        if (isFormFlowError(err) && err.code === 'validation') {
          // Merge server field errors into state.
          setState({ errors: { ...state.errors, ...(err.fieldErrors ?? {}) } });
          return false;
        }
        throw err;
      }
    }

    return validateCurrentStep().valid;
  }

  async function goToStep(index: number): Promise<boolean> {
    const target = clampStep(index);
    // Moving backward (or to the same step) never requires validation.
    if (target <= state.currentStep) {
      setState({ currentStep: target });
      return true;
    }
    // Moving forward validates the current step first.
    const valid = await validateStepForAdvance();
    if (!valid) return false;
    setState({ currentStep: target });
    return true;
  }

  async function nextStep(): Promise<boolean> {
    trackStartOnce();
    if (state.currentStep >= stepCount - 1) {
      // Already on the last step — validate but do not advance past the end.
      return validateStepForAdvance();
    }
    const valid = await validateStepForAdvance();
    if (!valid) return false;
    setState({ currentStep: state.currentStep + 1 });
    return true;
  }

  function prevStep(): void {
    if (state.currentStep > 0) {
      setState({ currentStep: state.currentStep - 1 });
    }
  }

  /* ---------------- submission ---------------- */

  function honeypotValueFor(): string | undefined {
    return schema.settings.spam?.honeypot
      ? ((state.values[schema.settings.spam.honeypotFieldName || DEFAULT_HONEYPOT_FIELD] as
          | string
          | undefined) ?? '')
      : undefined;
  }

  /* ---------------- payment (Stripe Checkout, see ./payment) ---------------- */

  /**
   * The attempt of a payable form, kept in `paymentStorage` so it survives the
   * trip to Stripe Checkout and back, and a reload: its key makes a resubmit
   * with the same values the same submission on the server (which reuses its
   * open session, or opens exactly one new one after it expired), and its
   * session is what the return page checks. Never the values, never a secret.
   */
  interface PaymentAttempt {
    key: string;
    /** A fingerprint of the values it was submitted with (never the values). */
    values: string;
    /** Set once the server answered with a Checkout Session. */
    session?: string;
  }
  const storage =
    options.paymentStorage !== undefined
      ? options.paymentStorage
      : (() => {
          try {
            return typeof sessionStorage === 'undefined' ? null : sessionStorage;
          } catch {
            return null; // e.g. storage disabled by the browser
          }
        })();
  const storageKey = `formflow:payment:${schema.slug}`;
  /** Used only when `paymentStorage` is unavailable. */
  let memoryAttempt: PaymentAttempt | null = null;
  const readAttempt = (): PaymentAttempt | null => {
    if (storage) {
      try {
        const raw = storage.getItem(storageKey);
        const parsed = raw ? (JSON.parse(raw) as PaymentAttempt) : null;
        return parsed && typeof parsed.key === 'string' && parsed.key ? parsed : null;
      } catch {
        // Unreadable: fall back to this store's copy.
      }
    }
    return memoryAttempt;
  };
  const keepAttempt = (attempt: PaymentAttempt | null) => {
    memoryAttempt = attempt;
    try {
      if (attempt) storage?.setItem(storageKey, JSON.stringify(attempt));
      else storage?.removeItem(storageKey);
    } catch {
      // Memory still holds it for this page.
    }
  };

  /** The submit in flight: overlapping calls share it. */
  let inFlight: Promise<SubmitOutcome> | null = null;
  /** Set once the visitor is on the way to Stripe Checkout: later submits do nothing. */
  let redirected: SubmitOutcome | null = null;

  /** A comparable snapshot of the values (files by name, size and date). */
  const snapshot = (values: FormValues) =>
    JSON.stringify(values, (_key, value) =>
      isFile(value) ? { name: value.name, size: value.size, lastModified: value.lastModified } : value
    );

  const paymentField = () => schema.fields.find(isChargingPaymentField);
  const paymentFailure = (field: string, message: string) =>
    new FormFlowError(message, {
      code: 'payment_failed',
      status: 0,
      fieldErrors: { [field]: [message] },
    });
  const SETTLED = ['paid', 'processing', 'partially_refunded', 'refunded'];

  type SubmitOutcome = { ok: boolean; result?: SubmitSuccess; error?: FormFlowError };

  /** Submit the form. A call while a submit is running returns that same submit. */
  function submit(): Promise<SubmitOutcome> {
    if (redirected) return Promise.resolve(redirected);
    if (!inFlight) {
      inFlight = runSubmit().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  /** Show a session's state: paid or processing is the result; otherwise nothing was paid. */
  function settlePayment(
    check: { status: string; amount: number; currency: string },
    session: string,
    values: FormValues
  ): SubmitOutcome {
    const field = paymentField()?.name ?? 'payment';
    if (SETTLED.includes(check.status)) {
      keepAttempt(null);
      const status = check.status === 'processing' ? 'processing' : 'paid';
      const result: SubmitSuccess = {
        success: true,
        message: schema.successMessage ?? 'Thank you for your submission',
        redirectUrl: null,
        payment: {
          provider: 'stripe',
          session,
          amount: check.amount,
          currency: check.currency,
          status,
        },
      };
      setState({
        status: 'success',
        isSubmitting: false,
        result,
        submitError: null,
        uploadProgress: null,
        resumeToken: null,
        payment: {
          status: status === 'paid' ? 'succeeded' : 'processing',
          error: null,
          amount: check.amount,
          currency: check.currency,
        },
      });
      options.onSubmitSuccess?.(result, values);
      return { ok: true, result };
    }
    // Not paid: the attempt's key stays, so submitting the same values again
    // is the same submission, with exactly one new session.
    const failed = check.status === 'failed';
    const message = failed
      ? 'The payment failed. Submit again to pay.'
      : 'The payment was not completed. Submit again to pay.';
    const error = paymentFailure(field, message);
    setState({
      status: 'error',
      isSubmitting: false,
      submitError: error,
      errors: { ...state.errors, ...(error.fieldErrors ?? {}) },
      payment: {
        status: failed ? 'failed' : 'canceled',
        error: message,
        amount: check.amount,
        currency: check.currency,
      },
    });
    options.onSubmitError?.(error);
    return { ok: false, error };
  }

  /**
   * The return from Stripe Checkout (`?formflow_form=<slug>&formflow_session=…`
   * or `&formflow_canceled=1`): read the session's real state from the plugin
   * and show it. From the cancel page the session is expired first, so it can
   * never be paid. Null when the URL is not a return for this form.
   */
  async function checkPaymentReturn(search?: string): Promise<SubmitOutcome | null> {
    const back = readCheckoutReturn(
      schema.slug,
      search ?? (typeof location === 'undefined' ? '' : location.search)
    );
    const session = back?.session ?? readAttempt()?.session;
    if (!back || !session || !client.checkPayment) return null;
    setState({ status: 'submitting', isSubmitting: true, submitError: null });
    try {
      const check = await client.checkPayment(schema.slug, { session, cancel: back.canceled });
      return settlePayment(check, session, {});
    } catch {
      const error = paymentFailure(
        paymentField()?.name ?? 'payment',
        'We could not check your payment. Please reload the page.'
      );
      setState({ status: 'error', isSubmitting: false, submitError: error });
      return { ok: false, error };
    }
  }

  async function runSubmit(): Promise<SubmitOutcome> {
    trackStartOnce(true);
    // Validate the whole form first — never hit the network when invalid.
    const validation = validateForm();
    if (!validation.valid) {
      setState({
        status: 'error',
        submitCount: state.submitCount + 1,
        // Touch every errored field so adapters can surface messages.
        touched: { ...state.touched, ...touchAll(validation.errors) },
      });
      return { ok: false };
    }

    // One immutable snapshot of what is submitted and priced.
    const values = state.values;
    const print = fingerprint(snapshot(values));

    setState({
      status: 'submitting',
      isSubmitting: true,
      submitError: null,
      result: null,
      submitCount: state.submitCount + 1,
      uploadProgress: null,
    });

    try {
      const field = schema.fields.find(
        (f) => isChargingPaymentField(f) && state.visibleFieldNames.includes(f.name)
      );
      let paymentKey: string | undefined;
      if (field) {
        if (!schema.settings.payment) {
          throw paymentFailure(field.name, 'Card payments are not available for this form.');
        }
        const earlier = readAttempt();
        if (earlier?.session && client.checkPayment) {
          // Back from Checkout without its return (the browser's back button, a
          // reload): release that session first, or show its payment if it
          // went through. It can never be paid after this.
          let check: { status: string; amount: number; currency: string } | null = null;
          try {
            check = await client.checkPayment(schema.slug, {
              session: earlier.session,
              cancel: true,
            });
          } catch (err) {
            if (!isFormFlowError(err) || err.code !== 'not_found') {
              throw paymentFailure(
                field.name,
                'We could not check your earlier payment. Please try again.'
              );
            }
          }
          if (check && SETTLED.includes(check.status)) {
            return settlePayment(check, earlier.session, values);
          }
        }
        // Same values: the same attempt (and submission) on the server.
        paymentKey = earlier && earlier.values === print ? earlier.key : newPaymentKey();
        // Durable before the request: a reload during it resubmits the same attempt.
        keepAttempt({ key: paymentKey, values: print });
      }

      const response = await client.submit(
        schema.slug,
        {
          schema,
          values,
          honeypotValue: honeypotValueFor(),
          captchaTokens: { ...captchaTokens },
          ...(paymentKey ? { paymentKey } : {}),
        },
        {
          onUploadProgress: (pct) => setState({ uploadProgress: pct }),
        }
      );

      if (field) {
        const info = response.payment;
        if (!info) {
          // A payable form whose submit started no payment (e.g. a plugin
          // without Stripe payments behind this schema): say so.
          throw paymentFailure(
            field.name,
            'The form was saved, but no payment was started. Please contact the site owner.'
          );
        }
        if (info.url && info.session) {
          keepAttempt({ key: paymentKey!, values: print, session: info.session });
          setState({
            payment: { status: 'redirecting', error: null, amount: info.amount, currency: info.currency },
          });
          redirected = { ok: true, result: response };
          (options.redirectToCheckout ?? redirectTo)(info.url);
          return redirected;
        }
        // Nothing left to pay: this attempt was already paid.
        return settlePayment(info, info.session ?? '', values);
      }

      setState({
        status: 'success',
        isSubmitting: false,
        result: response,
        submitError: null,
        uploadProgress: null,
        resumeToken: null,
      });
      options.onSubmitSuccess?.(response, values);
      return { ok: true, result: response };
    } catch (err) {
      const error = isFormFlowError(err)
        ? err
        : new FormFlowError(
            err instanceof Error ? err.message : 'Submission failed',
            { code: 'unknown', status: 0, cause: err }
          );

      // Merge server validation and payment errors into the field error map.
      const mergedErrors =
        error.code === 'validation' || error.code === 'payment_failed'
          ? { ...state.errors, ...(error.fieldErrors ?? {}) }
          : state.errors;

      setState({
        status: 'error',
        isSubmitting: false,
        submitError: error,
        errors: mergedErrors,
        uploadProgress: null,
      });
      options.onSubmitError?.(error);
      return { ok: false, error };
    }
  }

  /** Mark every key in an error map as touched. */
  function touchAll(errors: FormErrors): Record<string, boolean> {
    const touched: Record<string, boolean> = {};
    for (const name of Object.keys(errors)) touched[name] = true;
    return touched;
  }

  async function savePartial(): Promise<PartialSaveResult> {
    const result = await client.savePartial(schema.slug, withoutLayoutKeys(state.values), {
      resumeToken: state.resumeToken ?? undefined,
    });
    setState({ resumeToken: result.resumeToken });
    return result;
  }

  async function loadPartial(resumeToken: string): Promise<PartialResumeResult> {
    const result = await client.loadPartial(schema.slug, resumeToken);
    const nextValues = { ...state.values, ...withoutLayoutKeys(result.data) };
    applyValueChange(nextValues, { resumeToken });
    return result;
  }

  async function geocode(query: string): Promise<GeocodeResult[]> {
    if (!client.geocode) {
      throw new FormFlowError('This client cannot geocode', { code: 'not_found', status: 404 });
    }
    return client.geocode(schema.slug, query);
  }

  /* ---------------- public store ---------------- */

  if (
    options.handlePaymentReturn !== false &&
    typeof location !== 'undefined' &&
    readCheckoutReturn(schema.slug, location.search)
  ) {
    void checkPaymentReturn();
  }

  return {
    schema,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getField,
    getVisibleFields,
    getStepFields,
    setFieldValue,
    setValues,
    setFieldTouched,
    setFieldError,
    reset,
    setCaptchaToken,
    validateField,
    validateForm,
    validateCurrentStep,
    goToStep,
    nextStep,
    prevStep,
    submit,
    savePartial,
    loadPartial,
    geocode,
    checkPaymentReturn,
  };
}
