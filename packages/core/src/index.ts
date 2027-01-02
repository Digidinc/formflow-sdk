/**
 * @formflowjs/core — framework-agnostic engine for FormFlow.
 *
 * Public surface: schema/value/result TYPES, the load-bearing CONSTANTS and
 * their helpers, conditional-visibility logic, file rules, client-side
 * VALIDATION (parity with the Strapi plugin), typed ERRORS, payload
 * SERIALIZATION, the content-API CLIENT, and the reactive form STORE.
 *
 * This package imports NO framework (no react/vue) and is SSR/RSC-safe: it never
 * touches `window`/`document` at module top level. The React and Vue adapters
 * are thin bindings over the {@link createFormStore} state container exported
 * here.
 */

/* ---- types ---- */
export type {
  // field types
  FieldTypeName,
  FieldTypeCategory,
  FieldTier,
  FieldWidth,
  FieldTypeDefinition,
  FieldOption,
  // validation rules
  ValidationRule,
  ValidationRuleType,
  // conditional
  ConditionalOperator,
  ConditionalRule,
  // form schema
  FormField,
  FormLayout,
  FormStep,
  PublicRecaptchaConfig,
  PublicSpamConfig,
  FormSettings,
  FormSchema,
  PublicMapConfig,
  PublicPaymentConfig,
  SubmitPayment,
  PaymentStatus,
  AddressLocation,
  GeocodeResult,
  // values / errors / results
  FormValues,
  FormErrors,
  ValidationResult,
  SubmitSuccess,
  StepValidationSuccess,
  PartialSaveResult,
  PartialResumeResult,
  // captcha
  CaptchaProvider,
  CaptchaConfig,
  CaptchaTokens,
  // files
  UploadedFileMeta,
} from './types';

/* ---- constants + helpers ---- */
export {
  DEFAULT_API_PREFIX,
  STEP_INDICATOR_FIELD,
  ADDRESS_PINS_FIELD,
  RESUME_TOKEN_FIELD,
  DEFAULT_HONEYPOT_FIELD,
  CAPTCHA_TOKEN_FIELD,
  RECAPTCHA_ALT_TOKEN_FIELD,
  LAYOUT_FIELD_TYPES,
  CHOICE_FIELD_TYPES,
  MULTI_VALUE_FIELD_TYPES,
  DEFAULT_VALUE_FIELD_TYPES,
  PRO_FIELD_TYPES,
  BUSINESS_FIELD_TYPES,
  CONDITIONAL_OPERATORS,
  VALUELESS_OPERATORS,
  HEADING_LEVELS,
  isLayoutField,
  getLayoutContent,
  type LayoutContent,
  isChoiceField,
  isMultiValueField,
  isProFieldType,
  fieldTierForType,
} from './constants';

/* ---- calculated-field formulas ---- */
export { fieldFormula, parseFormula, evaluateFormula } from './formula';

/* ---- conditional logic ---- */
export {
  isEmptyValue,
  evaluateConditional,
  isFieldVisible,
  partitionFieldsByVisibility,
} from './conditional';

/* ---- address map ---- */
export {
  hasAddressMap,
  hasAddressPin,
  getAddressLocation,
  getAddressText,
  setAddressText,
  setAddressLocation,
} from './address';
export {
  mountAddressMap,
  findAddressOnMap,
  setAddressPin,
  type MountAddressMapOptions,
  type LeafletLoader,
  type AddressMapHandle,
  type FindAddressResult,
} from './address-map';

/* ---- card payments (Stripe Payment Element) ---- */
export {
  PAYMENT_KEY_FIELD,
  isChargingPaymentField,
  paymentFieldConfig,
  paymentAmount,
  toMinorUnits,
  checkAmount,
  type AmountCheck,
  formatMinorAmount,
  mountPaymentElement,
  newPaymentKey,
  type PaymentFieldConfig,
  type StripeLoader,
  type PaymentController,
  type PaymentConfirmResult,
  type PaymentElementHandle,
  type MountPaymentElementOptions,
} from './payment';

/* ---- rating / NPS scale ---- */
export { parseRatingNumber, ratingScale, RATING_SCALE_LIMITS, DEFAULT_RATING_SCALE } from './rating';

/* ---- file rules ---- */
export {
  getFileInfo,
  isFile,
  isFileTypeAllowed,
  validateFile,
  type FileLike,
} from './file-rules';

/* ---- validation (parity with the server) ---- */
export {
  isEmpty,
  coerceBoolean,
  runValidationRule,
  validateFieldType,
  validateFieldOptions,
  validateFields,
  validateFiles,
  validateSubset,
  validateForm,
} from './validation';

/* ---- errors ---- */
export {
  FormFlowError,
  isFormFlowError,
  parseApiError,
  type FormFlowErrorCode,
  type FormFlowErrorInit,
} from './errors';

/* ---- serialize ---- */
export {
  buildSubmitData,
  type BuildSubmitDataExtras,
  type SubmitData,
} from './serialize';

/* ---- client ---- */
export {
  createFormFlowClient,
  type FormFlowClient,
  type FormFlowClientOptions,
  type GetFormOptions,
  type SubmitPayload,
  type SubmitOptions,
  type PartialOptions,
} from './client';

/* ---- store ---- */
export {
  createFormStore,
  type FormFlowStore,
  type FormFlowState,
  type FormStoreOptions,
  type FieldListOptions,
  type ValidateOn,
  type RevalidateOn,
  type PaymentState,
} from './store';
