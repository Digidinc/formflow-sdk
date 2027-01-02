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
import {
  isChargingPaymentField,
  newPaymentKey,
  paymentAmount,
  type PaymentController,
} from './payment';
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
   * The card payment of the last submit (charging payment field), or null.
   * `failed` after a decline: the submission is stored, and the next
   * `submit()` retries the payment with the card details now entered.
   */
  payment: PaymentState | null;
}

export interface PaymentState {
  /**
   * `processing` is not paid yet: Stripe is still settling it, and the plugin
   * marks the submission paid or failed from Stripe's webhook.
   */
  status: 'confirming' | 'succeeded' | 'processing' | 'failed';
  /** Stripe's message for a declined or failed payment. */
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
   * Where an unresolved card payment attempt (its PaymentIntent id and attempt
   * key, never the client secret) is kept, so `reset()` or a page reload within
   * the session cannot forget a payment that may have charged. Default:
   * `sessionStorage` when available; `null` keeps it in memory only (it still
   * survives `reset()`).
   */
  paymentStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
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
   * Connect the mounted Payment Element of a charging payment field (the
   * adapters' `FormFlowPaymentElement` does this); `null` disconnects it.
   */
  attachPayment(name: string, controller: PaymentController | null): void;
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

/**
 * The running submit of each payable form (by its storage key), shared by
 * every store on the page, including other copies of this package.
 */
const paymentFlights: Map<string, Promise<unknown>> = ((
  globalThis as { __formflowPaymentFlights?: Map<string, Promise<unknown>> }
).__formflowPaymentFlights ??= new Map());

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
    paymentKey = null;
    // The unresolved attempt is kept in storage: it may have charged, so the
    // next checkout resolves it first (see runSubmit). A submit still running
    // keeps its own copy of the key.
    pendingPayment = null;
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

  /* ---------------- card payment (see ./payment) ---------------- */

  const paymentControllers = new Map<string, PaymentController>();
  /** Idempotency key of the current attempt and the values it was made for. */
  let paymentKey: { key: string; values: string } | null = null;
  /**
   * A stored submission whose payment outcome is not known to be final (a
   * declined card, or a confirmation whose answer never arrived), with the
   * values it stored and the attempt key that proves it. Before it is retried
   * or replaced, the plugin reads its real state from Stripe: it may already
   * have charged.
   */
  let pendingPayment: {
    response: SubmitSuccess;
    field: string;
    values: string;
    submitted: FormValues;
    key: string;
    intent: string;
  } | null = null;
  /**
   * The attempt that may charge, kept in `paymentStorage`, which every store
   * of this form on the page shares. It is written before the submit request
   * (key only), gets the PaymentIntent id before the confirmation starts, and
   * is cleared only once the outcome is final (paid, processing, canceled, or
   * no payment). It survives `reset()` and reloads, and it is read afresh on
   * every submit, so any store resolves it before starting a payment.
   */
  interface UnresolvedAttempt {
    key: string;
    field: string;
    /** A fingerprint of the values it was submitted with (never the values). */
    values?: string;
    /** Absent while the server has not answered the submit yet. */
    intent?: string;
    amount?: number;
    currency?: string;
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
  let memoryAttempt: UnresolvedAttempt | null = null;
  const readUnresolved = (): UnresolvedAttempt | null => {
    if (storage) {
      try {
        const raw = storage.getItem(storageKey);
        const parsed = raw ? (JSON.parse(raw) as UnresolvedAttempt) : null;
        return parsed && typeof parsed.key === 'string' && parsed.key ? parsed : null;
      } catch {
        // Unreadable: fall back to this store's copy.
      }
    }
    return memoryAttempt;
  };
  const keepUnresolved = (attempt: UnresolvedAttempt | null) => {
    memoryAttempt = attempt;
    try {
      if (attempt) storage?.setItem(storageKey, JSON.stringify(attempt));
      else storage?.removeItem(storageKey);
    } catch {
      // Memory still holds it for this page.
    }
  };

  /** The submit in flight: overlapping calls share it, so one confirmation runs at a time. */
  let inFlight: Promise<SubmitOutcome> | null = null;

  /** A comparable snapshot of the values (files by name, size and date). */
  const snapshot = (values: FormValues) =>
    JSON.stringify(values, (_key, value) =>
      isFile(value) ? { name: value.name, size: value.size, lastModified: value.lastModified } : value
    );

  function attachPayment(name: string, controller: PaymentController | null): void {
    if (controller) paymentControllers.set(name, controller);
    else paymentControllers.delete(name);
  }

  const paymentFailure = (field: string, message: string) =>
    new FormFlowError(message, {
      code: 'payment_failed',
      status: 0,
      fieldErrors: { [field]: [message] },
    });

  type SubmitOutcome = { ok: boolean; result?: SubmitSuccess; error?: FormFlowError };

  /** Submit the form. A call while a submit is running returns that same submit. */
  function submit(): Promise<SubmitOutcome> {
    if (!inFlight) {
      inFlight = (chargesPayment ? submitOncePerForm() : runSubmit()).finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  const chargesPayment = schema.fields.some(isChargingPaymentField);
  /**
   * A payable form's submits across every store on the page run one at a
   * time. A store whose submit overlaps another store's waits for it and, if
   * that one succeeded, takes its result: it is the same visitor's payment,
   * so a second one never starts. Otherwise it runs its own submit, which
   * first resolves whatever attempt the other store left in shared storage.
   */
  async function submitOncePerForm(): Promise<SubmitOutcome> {
    let other: Promise<SubmitOutcome> | undefined;
    while ((other = paymentFlights.get(storageKey) as Promise<SubmitOutcome> | undefined)) {
      setState({ status: 'submitting', isSubmitting: true, submitError: null, result: null });
      const outcome = await other.catch((): SubmitOutcome => ({ ok: false }));
      if (paymentFlights.get(storageKey) === other) paymentFlights.delete(storageKey);
      if (outcome.ok && outcome.result) {
        const paid = outcome.result.payment;
        setState({
          status: 'success',
          isSubmitting: false,
          result: outcome.result,
          submitError: null,
          uploadProgress: null,
          resumeToken: null,
          submitCount: state.submitCount + 1,
          ...(paid
            ? {
                payment: {
                  status: paid.status === 'processing' ? 'processing' : 'succeeded',
                  error: null,
                  amount: paid.amount,
                  currency: paid.currency,
                },
              }
            : {}),
        });
        options.onSubmitSuccess?.(outcome.result, state.values);
        return outcome;
      }
    }
    const mine = runSubmit();
    paymentFlights.set(storageKey, mine);
    try {
      return await mine;
    } finally {
      if (paymentFlights.get(storageKey) === mine) paymentFlights.delete(storageKey);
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
    const current = snapshot(values);
    if (paymentKey && paymentKey.values !== current) paymentKey = null;

    setState({
      status: 'submitting',
      isSubmitting: true,
      submitError: null,
      result: null,
      submitCount: state.submitCount + 1,
      uploadProgress: null,
    });

    try {
      const recorded = readUnresolved();
      const unresolved = recorded?.intent ? { ...recorded, intent: recorded.intent } : null;
      if (pendingPayment || unresolved) {
        // Never start or repeat a payment while the earlier one might have
        // charged: ask the plugin for its real state first. Without the same
        // form values and the client secret in memory (after an edit, a
        // reset() or a reload) the earlier intent cannot be retried, so the
        // plugin also cancels it if it can still be canceled.
        const earlier = pendingPayment ?? null;
        const attempt = earlier ?? unresolved!;
        const changed = !earlier || earlier.values !== current;
        let check: { status: string; amount: number; currency: string };
        try {
          if (!client.checkPayment) throw new Error('unsupported');
          check = await client.checkPayment(schema.slug, {
            paymentIntent: attempt.intent,
            paymentKey: attempt.key,
            cancel: changed,
          });
        } catch {
          throw paymentFailure(
            attempt.field,
            'We could not check your earlier payment. Please try again.'
          );
        }
        if (['paid', 'processing', 'partially_refunded', 'refunded'].includes(check.status)) {
          // The earlier attempt went through (its answer was lost): that is the payment.
          const status = check.status === 'processing' ? 'processing' : 'paid';
          const info = earlier
            ? (({ clientSecret: _secret, ...rest }) => rest)(earlier.response.payment!)
            : {
                provider: 'stripe' as const,
                paymentIntent: attempt.intent,
                amount: check.amount,
                currency: check.currency,
              };
          const result: SubmitSuccess = earlier
            ? { ...earlier.response, payment: { ...info, status } }
            : {
                success: true,
                message: schema.successMessage ?? 'Thank you for your submission',
                redirectUrl: null,
                payment: { ...info, status },
              };
          pendingPayment = null;
          paymentKey = null;
          keepUnresolved(null);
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
          options.onSubmitSuccess?.(result, earlier?.submitted ?? {});
          return { ok: true, result };
        }
        if (check.status === 'canceled') {
          // It can never charge now. Drop its key too, or the plugin would
          // answer the canceled intent again: exactly one new attempt follows.
          pendingPayment = null;
          paymentKey = null;
          keepUnresolved(null);
        } else if (changed) {
          throw paymentFailure(
            attempt.field,
            'Your earlier payment could not be released yet. Please try again.'
          );
        }
        // Unchanged and still payable: confirm the same PaymentIntent again.
      }

      const field = pendingPayment
        ? getField(pendingPayment.field)
        : schema.fields.find(
            (f) => isChargingPaymentField(f) && state.visibleFieldNames.includes(f.name)
          );
      const controller = field ? paymentControllers.get(field.name) : undefined;
      // Check the card first (before anything is stored), as Stripe requires.
      let prepared = false;
      const prepare = async () => {
        if (!field) return;
        if (!schema.settings.payment || !controller) {
          throw paymentFailure(
            field.name,
            schema.settings.payment
              ? 'The card form is not ready yet.'
              : 'Card payments are not available for this form.'
          );
        }
        const problem = await controller.prepare();
        if (problem) throw paymentFailure(field.name, problem);
        prepared = true;
      };
      if (field && (pendingPayment || paymentAmount(field, values) !== null)) await prepare();

      let response: SubmitSuccess;
      let submitted: FormValues;
      // The proof of this attempt, held locally: a reset() while the request
      // runs must not lose it.
      let attemptKey: string | undefined;
      const valuesPrint = fingerprint(current);
      if (pendingPayment) {
        // Already stored with these very values: only the payment is retried.
        response = pendingPayment.response;
        submitted = pendingPayment.submitted;
        attemptKey = pendingPayment.key;
      } else {
        if (field) {
          const sent = readUnresolved();
          // A submit whose answer never arrived, same values: send the same key,
          // so the server answers with that attempt instead of starting another.
          if (
            !paymentKey &&
            sent &&
            !sent.intent &&
            sent.field === field.name &&
            sent.values === valuesPrint
          ) {
            paymentKey = { key: sent.key, values: current };
          }
          paymentKey ??= { key: newPaymentKey(), values: current };
          attemptKey = paymentKey.key;
          // Durable before the request: from here on the server may start a payment.
          keepUnresolved({ key: attemptKey, field: field.name, values: valuesPrint });
        }
        response = await client.submit(
          schema.slug,
          {
            schema,
            values,
            honeypotValue: honeypotValueFor(),
            captchaTokens: { ...captchaTokens },
            ...(attemptKey ? { paymentKey: attemptKey } : {}),
          },
          {
            onUploadProgress: (pct) => setState({ uploadProgress: pct }),
          }
        );
        submitted = values;
      }

      let result: SubmitSuccess = response;
      if (field && prepared && !response.payment) {
        // A payable form whose submit started no payment (e.g. a plugin without
        // Stripe payments behind this schema): say so instead of "success".
        throw paymentFailure(
          field.name,
          'The form was saved, but no payment was started. Please contact the site owner.'
        );
      }
      if (response.payment && field) {
        const { clientSecret, ...info } = response.payment;
        const priced = { amount: info.amount, currency: info.currency };
        let status = info.status;
        if (status === 'canceled') {
          // A replay of an attempt that was canceled: never confirm it, and
          // drop its key so the next submit is one fresh attempt.
          paymentKey = null;
          pendingPayment = null;
          keepUnresolved(null);
          throw paymentFailure(
            field.name,
            'This payment was canceled. Submit again to start a new payment.'
          );
        }
        if (status !== 'paid' && status !== 'processing') {
          if (!attemptKey || !info.paymentIntent) {
            // Never confirm a payment this browser could not check later.
            throw paymentFailure(
              field.name,
              'The payment could not be started safely. Please try again.'
            );
          }
          pendingPayment = {
            response,
            field: field.name,
            values: current,
            submitted,
            key: attemptKey,
            intent: info.paymentIntent,
          };
          // Durable before confirming: from here on it may charge.
          keepUnresolved({
            key: attemptKey,
            field: field.name,
            values: valuesPrint,
            intent: info.paymentIntent,
            amount: info.amount,
            currency: info.currency,
          });
          if (!prepared) await prepare();
          const { [field.name]: _previous, ...errors } = state.errors;
          setState({ payment: { status: 'confirming', error: null, ...priced }, errors });
          const outcome = await controller!.confirm(clientSecret ?? '');
          if ('error' in outcome) throw paymentFailure(field.name, outcome.error);
          status = outcome.status === 'succeeded' ? 'paid' : 'processing';
        }
        setState({
          payment: { status: status === 'paid' ? 'succeeded' : 'processing', error: null, ...priced },
        });
        // The client secret stays inside the store.
        result = { ...response, payment: { ...info, status } };
      }
      pendingPayment = null;
      paymentKey = null;
      keepUnresolved(null);

      setState({
        status: 'success',
        isSubmitting: false,
        result,
        submitError: null,
        uploadProgress: null,
        resumeToken: null,
      });
      options.onSubmitSuccess?.(result, submitted);
      return { ok: true, result };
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
      const pendingInfo = pendingPayment?.response.payment;

      setState({
        status: 'error',
        isSubmitting: false,
        submitError: error,
        errors: mergedErrors,
        uploadProgress: null,
        ...(error.code === 'payment_failed' && pendingInfo
          ? {
              payment: {
                status: 'failed' as const,
                error: error.message,
                amount: pendingInfo.amount,
                currency: pendingInfo.currency,
              },
            }
          : {}),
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
    attachPayment,
  };
}
