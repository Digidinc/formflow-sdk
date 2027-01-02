# @formflowjs/core

## 1.6.0

### Minor Changes

- 463963c: Payments for the Stripe payment field (plugin 1.11.0+), on Stripe Checkout.

  - **`store.submit()`** sends the form with an attempt key (`__formflow.payment`). The plugin computes the amount, stores the submission as awaiting payment and answers with a Stripe Checkout Session (`result.payment.url`, `session`); the store sends the visitor there (`redirectToCheckout` option, default `window.location.assign`) and stays submitting, so a second click does nothing. `state.payment.status` is `redirecting`. There is no component to render and no Stripe package to install: card details, 3-D Secure and declines are all handled on Stripe's page.
  - **Return page:** Stripe sends the visitor back to the field's success or cancel URL with `?formflow_form=<slug>&formflow_session=cs_…` (or `&formflow_canceled=1`). A store created there reads the session's real state from the plugin (`client.checkPayment`) and shows it (`handlePaymentReturn`, default on; or `store.checkPaymentReturn()`): `succeeded` or `processing` is a success (`result.payment.status` `paid` or `processing`); `canceled` or `failed` is a `payment_failed` error on the field. `readCheckoutReturn(slug, search)` parses the parameters.
  - **One payment per attempt:** the attempt (key, a fingerprint of the values, the session id; never the values or a secret) is kept in `sessionStorage` (`paymentStorage` option) and written before the request. Submitting the same values again, after a reload or from the cancel page, is the same submission: the plugin reuses its open session, or opens exactly one new one after it expired. From the cancel page, and before a new submit after the back button, the plugin expires the earlier session so it can never be paid; if it went through meanwhile, that payment is the result and nothing new starts.
  - **Core helpers:** `isChargingPaymentField`, `paymentFieldConfig`, `paymentAmount` (live amount from the fixed amount or the calculated field), `checkAmount`, `toMinorUnits`, `formatMinorAmount` (Stripe's currency rules, same vectors as the plugin: UGX and ISK in two-decimal form, extra decimals refused, an amount that rounds to zero is nothing to pay), `readCheckoutReturn`. New types: `PublicPaymentConfig` (`settings.payment`), `SubmitPayment` (`result.payment`), `PaymentStatus`, `CheckoutReturn`.
  - **Compatibility:** with an older plugin (no `settings.payment`) a payment field keeps the capture-only check of a `pi_…` id. A payable form whose plugin answers without a payment fails with a clear `payment_failed` error. Charging payment fields are skipped by client validation and never sent.

## 1.5.0

### Minor Changes

- 84aa403: Add the address field's map. `FormFlowAddressMap`, in React and Vue, renders a **Show map** button. Once the visitor clicks it, Leaflet loads and they can place or drag a pin. **Find on map** (when the form has geocoding) and **Remove pin** are also available. The pin is stored in the value as `{ address, lat, lng }`, and text inputs keep editing only the address text. The SDK never imports Leaflet: apps with a map pass a loader (`leaflet={() => import('leaflet')}`), so apps without a map build and run without Leaflet installed, and the map chunk loads only on the first click. Nothing is requested from a tile server until the visitor clicks.

  Core adds the `hasAddressMap`, `getAddressText`, `setAddressText`, `getAddressLocation` and `setAddressLocation` helpers. It also adds `client.geocode` and `store.geocode` (the plugin's `POST /forms/:slug/geocode`, the address in the body), `findAddressOnMap`, `mountAddressMap`, the `LeafletLoader`, and the `PublicMapConfig`, `AddressLocation` and `GeocodeResult` types. Client validation of a pin matches the server, and conditions on an address field compare its text when it carries a pin; values without a pin compare exactly as before. "Find on map" searches only address parts and ignores answers that arrive after the text changed, after a newer search, or after any manual pin action (placement, drag or removal, through the new `setAddressPin`, even one that ends where it started). On multipart forms a pinned address on a map field is sent as JSON and named in the `__formflow.pins` control key (a prefix the plugin reserves), which tells the plugin to decode exactly that field. The key is never sent if the form has a real field of that name or uses it as the honeypot name, and a pin on a field without the map is sent as plain JSON text; visibility and step validation use the same object. Unpinned values keep the text released plugins read. In React and Vue, only a pinned value gets the text view in the input prop getters; any other value, such as a stored structured address from a custom input, is passed through unchanged as in 1.4.0.

  Needs a FormFlow plugin version with the address map; with older plugins, forms have no `settings.map` and the component renders nothing.

## 1.4.0

### Minor Changes

- e0a737b: Calculated fields now show their formula result live. The FormFlow plugin (1.8.0 and later) sends a calculated field's formula as `attributes.formula`, for example `qty * price` or `if(total > 100, total * 0.9, total)`.

  - **Core:** the store computes every calculated field that has a formula whenever a value changes (and on start, `reset` and `loadPartial`), and writes the result into `values`. A formula field is read-only: `setFieldValue` and `initialValues` cannot override it. "No value" (a non-numeric input, a division by zero, a number too large to store) is `null`, as on the server, so conditional rules treat it the same on both sides. Empty inputs and fields hidden by their conditional rule count as 0, and fields are resolved in dependency order over formulas and conditional rules, exactly as on the server, so the value shown is always the value stored, even when a rule reads a calculated field. A form that has any file field (visible or not, with or without a File attached) now always submits as multipart; other forms submit JSON as before. The format is fixed by the schema, so it never changes while totals or visibility change. For multipart forms, conditional rules and validation run on the values as they will be sent (text), because that is what the server reads. With `serverStepValidation`, step checks send a JSON body with exactly the fields and values the final submit sends (the same visible fields, text for a multipart form, checkbox arrays kept, and a provided file as `{ name, size, type }`: present, but never uploaded on a step). `client.validateStep()` does this when given `{ schema }` and keeps its flat JSON body of all values otherwise. When a calculated field shows a validation error and its value changes, it is validated again, so fixing an input clears the error. The formula is parsed and evaluated by a small built-in evaluator (no `eval` or `new Function`) that matches the plugin's, so the value you show is the value the server stores. The server always recomputes it on submit and never trusts the client value. `fieldFormula(field)`, `parseFormula()` and `evaluateFormula()` are exported for custom UIs.
  - **React / Vue:** `getInputProps()` / `getTextareaProps()` (React) and `inputProps` (Vue) set `readOnly` / `readonly` on a calculated field that has a formula.

  **Compatibility:** with plugin versions before 1.8.0, or calculated fields without a formula, nothing changes: no formula is sent, nothing is computed and the value is whatever your app sets. Older SDK versions work with plugin 1.8.0 too: they ignore the formula and the server computes and stores the value anyway. The exception is a conditional rule that reads a calculated field: older SDKs do not compute that value, so they may show or hide the wrong fields. Use 1.4.0 or later for such forms.

## 1.3.0

### Minor Changes

- af06f04: Render heading, paragraph and divider blocks from the form builder. Before, `fields`, `stepFields` and the step controller's `fields` always left layout blocks out, so a form's headings and paragraph text never showed on the frontend.

  - **Core:** `store.getVisibleFields({ includeLayout: true })` and `store.getStepFields(index, { includeLayout: true })` also return the visible layout blocks, in their place (`order`, or step order) and by their own conditional rule. The new `getLayoutContent(field)` returns `{ type: 'heading', level, text }`, `{ type: 'paragraph', text }`, `{ type: 'divider' }`, or `null` for an input. `level` is always `h1`–`h4` (`h2` when missing or unknown), and a paragraph without content shows its label, as in the builder preview. `text` is always a string and plain text: a label or content that is not a string (for example an object from hand-edited data) becomes `''`. Render it as text, never as HTML.
  - **React / Vue:** `useFormFlow()` returns `fieldsWithLayout` and `stepFieldsWithLayout`, and `<FormFlowStep>` passes `fieldsWithLayout`. The new `<FormFlowLayoutBlock field={f} />` renders a block as `<h1>`–`<h4>`, `<p>` or `<hr>` with its text as a text node, and renders nothing for an input.

  Nothing changes for existing code: `fields`, `stepFields`, `visibleFieldNames`, validation and the submit payload still leave layout blocks out, and layout blocks are never validated or submitted. Layout block names are also kept out of form state and drafts: they are dropped from `initialValues`, `setValues`, `reset` and loaded drafts, and `setFieldValue`, `setFieldTouched` and `setFieldError` ignore them, so `values`, `touched`, `dirty`, `errors` and the `savePartial` body only hold inputs. (An input that shares a name with a layout block is kept.)

  **Compatibility with plugin versions:**

  - **`@formflowjs/strapi-plugin-formflow` 1.7.1 and later** send the heading level and paragraph content (`attributes`) in the public schema.
  - **1.7.0 and earlier** send no `attributes`: headings render at `h2` with their label, and paragraphs show their label instead of their content.
  - **Older SDK versions with a newer plugin** ignore the new data, as before.

### Patch Changes

- d7bec57: Client-side email validation now runs in linear time, so a long crafted value can no longer freeze the page (CodeQL `js/polynomial-redos`).

  It accepts and rejects exactly the same addresses as before and as the FormFlow plugin, so it can ship before or after the matching plugin release.

## 1.2.0

### Minor Changes

- 4925e1a: Tell an expired save-and-resume token apart from an unknown one. The FormFlow plugin now expires save-and-resume tokens and answers `loadPartial` for an expired token with HTTP 410 (`ResumeTokenExpiredError`). The SDK maps that to the existing `code: 'not_found'` and sets a new optional field, `error.reason`, to `'expired'`. Before, a 410 came back as `'unknown'`. Check `error.reason === 'expired'` to show a "your saved progress has expired" message, or treat it like any `not_found` and start the form fresh. `PartialSaveResult.expiresAt` is now documented as the real expiry.

  The public `FormFlowErrorCode` union is unchanged, so exhaustive `switch` statements over `error.code` keep compiling.

  **Compatibility with plugin versions:**

  - **Plugins without `saveResumeExpiryDays` (`@formflowjs/strapi-plugin-formflow` 1.6.x and earlier):** tokens never expire, so `reason` is never set. `expiresAt` is an advisory date 7 days out.
  - **Plugins with expiry, used with this SDK:** an expired token rejects with `code: 'not_found'`, `reason: 'expired'`, `status: 410`. This also holds once the plugin has deleted the draft, except for tokens issued before the plugin upgrade, which give a plain `not_found` (404) at that point. Saving with an expired token still succeeds and returns a new token, which the store keeps automatically.
  - **Plugins with expiry, used with an older SDK:** the 410 arrives as `code: 'unknown'` with `status: 410` and the plugin's "This saved progress has expired" message.
  - Resume tokens are opaque. Newer plugins issue tokens that contain a `.`, and the SDK already URL-encodes tokens.

## 1.1.0

### Minor Changes

- 6161ed7: Export `ratingScale(rules)` and `parseRatingNumber(value)` so renderers can draw the right range for a rating field (0–10 for NPS, 1–10 by default).

  `validateFieldType` takes an optional `rules` argument, and `validateFields` / `validateFiles` take an optional `allFields` (the full schema) for subset calls. Existing calls keep working.

### Patch Changes

- 6161ed7: Required fields shown by conditional logic are now always validated, and hidden ones never are.

  Validation decides hidden fields with the same logic as `partitionFieldsByVisibility`, matching fields by id or name, so a rule on a rating of 0 matches `0`, `'0'` and `'00'` alike. Submit payloads keep values as entered.

- 6161ed7: Fields with `validation: null` or empty rule entries no longer break client-side validation.
- 6161ed7: Client-side validation now accepts a rating of 0 when the field's scale includes it, matching the FormFlow plugin.

  Every min and max rule applies, the strictest wins, bounds saved by older plugin versions (such as `5.5` or `'5e0'`) are still enforced, and a broken rule's custom message is shown. `false`, `[null]` and blanks are never a 0 score, and `required` treats 0 as an answer. Release this after the plugin version that accepts 0, or the server will still reject what the browser allows.

## 1.0.6

### Patch Changes

- 1d86c72: Point published package documentation to the canonical FormFlow website at `https://formflow.digid.ca`.

## 1.0.5

### Patch Changes

- 7e94c27: Ship the MIT license with each package and clarify Bardiya Rahimi's ownership and Digid Inc.'s commercial publisher role.

## 1.0.4

### Patch Changes

- ea7d5d6: Update repository, homepage, and issues URLs to the new Digidinc org (`github.com/Digidinc/formflow-sdk`, and the Strapi plugin link `github.com/Digidinc/strapi-plugin-formflow`) after the GitHub org migration.

## 1.0.3

### Patch Changes

- fcd6b92: Record one best-effort form-start analytics event from SDK stores and expose the same start hook to direct client consumers.

## 1.0.2

### Patch Changes

- 93c90e7: Resolve conditional visibility through the complete source graph so rendered fields, client validation, and serialized submissions stay aligned with the FormFlow plugin. Invalid, hidden, ambiguous, layout-only, and cyclic sources now fail closed.

## 1.0.1

### Patch Changes

- ac52477: Fix repository links and reference @formflowjs/strapi-plugin-formflow in package READMEs.

## 1.0.0

### Major Changes

- first minor version
