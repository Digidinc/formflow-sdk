# @formflowjs/core

Framework-agnostic engine for [FormFlow](https://formflow.digid.ca) — the headless form renderer for the [`@formflowjs/strapi-plugin-formflow`](https://github.com/Digidinc/strapi-plugin-formflow) Strapi plugin.

This package owns everything except the rendering: schema typing, a content-API
client, client-side validation with **parity to the server**, conditional
visibility, multi-step flow, file uploads, captcha/honeypot plumbing, and a
reactive form store. It imports **no framework** and ships **no CSS**. It is
SSR/RSC-safe — no `window`/`document` access at module load.

Use it directly, or reach for the thin adapters:

- [`@formflowjs/react`](https://www.npmjs.com/package/@formflowjs/react)
- [`@formflowjs/vue`](https://www.npmjs.com/package/@formflowjs/vue)

## Install

```bash
npm install @formflowjs/core
# or: pnpm add @formflowjs/core / yarn add @formflowjs/core
```

## `createFormFlowClient` — talk to the content-API

```ts
import { createFormFlowClient } from '@formflowjs/core';

const client = createFormFlowClient({
  baseUrl: 'https://cms.example.com', // origin; '' for same-origin
  // apiPrefix: '/api/formflow',      // default
  // headers: { 'x-cdn-token': '…' }, // optional extra headers
  // fetch: customFetch,              // injectable for SSR / tests
});

// Fetch a public schema by slug (optionally per-locale).
const schema = await client.getForm('contact', { locale: 'en' });

// Submit (flat body; multipart when a file field holds a File).
const result = await client.submit('contact', {
  schema,
  values: { email: 'ada@example.com', message: 'Hi' },
});
// result: { success: true, message, redirectUrl }
```

Every method rejects with a typed `FormFlowError` on failure — branch on
`error.code` (`'validation' | 'rate_limited' | 'network' | …`) instead of HTTP
statuses. `error.fieldErrors` carries server validation messages keyed by field
name; `error.retryAfter` holds the rate-limit cooldown in seconds.
When a save-and-resume token has expired, `loadPartial` rejects with
`code: 'not_found'` and `reason: 'expired'` (HTTP 410), so you can tell an
expired draft from an unknown token. Only plugin releases that have the
`saveResumeExpiryDays` option send this; older plugins never expire tokens.

```ts
import { isFormFlowError } from '@formflowjs/core';

try {
  await client.submit('contact', { schema, values });
} catch (err) {
  if (isFormFlowError(err) && err.code === 'validation') {
    console.log(err.fieldErrors);
  }
}
```

## `createFormStore` — reactive form state

A single immutable-state observer store. Every mutation replaces `state` and
notifies subscribers, so it drives both React's `useSyncExternalStore` and Vue's
`shallowRef`.

```ts
import { createFormStore } from '@formflowjs/core';

const store = createFormStore(schema, {
  baseUrl: 'https://cms.example.com', // or pass `client`
  validateOn: 'blur',                 // 'change' | 'blur' | 'submit'
  onSubmitSuccess: (result) => { /* navigate to result.redirectUrl, etc. */ },
});

store.subscribe(() => render(store.getState()));

store.setFieldValue('email', 'ada@example.com'); // recomputes visibility + clears hidden errors
store.setFieldTouched('email');                  // validate-on-blur

// Multi-step:
await store.nextStep();   // validates the current step (client, or server)
store.prevStep();

// Captcha (collect the token from your widget):
store.setCaptchaToken('recaptcha', token);

// Submit (validates first — never hits the network when invalid):
const { ok, result, error } = await store.submit();
```

### Layout blocks

`store.getVisibleFields()` and `store.getStepFields()` return inputs only. Pass
`{ includeLayout: true }` to also get the visible heading, paragraph and divider
blocks in their place (step order, own conditional rule). Read what a block
shows with `getLayoutContent(field)`: `{ type: 'heading', level, text }`,
`{ type: 'paragraph', text }` or `{ type: 'divider' }`. `level` is always
`h1`–`h4` and `text` is plain text: render it as text, never as HTML. Blocks are
never validated or submitted.

```ts
for (const field of store.getStepFields(undefined, { includeLayout: true })) {
  const block = getLayoutContent(field); // null for an input
}
```

State snapshot (`store.getState()`) exposes `values`, `errors`, `touched`,
`dirty`, `visibleFieldNames`, `currentStep`/`stepCount`, `status`,
`isSubmitting`, `submitError`, `result`, `uploadProgress`, and `resumeToken`.

### Address map

An address field with `attributes.map === true` (`hasAddressMap(field)`) can carry a map pin: `{ address, lat, lng }` instead of a plain string. The server checks that the pin is a pair of numbers in range, and a pin alone counts as an answer. Helpers: `getAddressText`, `setAddressText`, `getAddressLocation`, and `setAddressLocation` (pass `null` to remove the pin and get the string back). `client.geocode(slug, query)` and `store.geocode(query)` call the plugin's `POST /forms/:slug/geocode` (the address in the JSON body, never the URL). `findAddressOnMap(store, name)` geocodes the field's address text and pins the first match, ignoring answers that arrive after the text changed. `mountAddressMap(el, options)` draws the Leaflet map with the Leaflet module your `options.leaflet` loader returns (e.g. `() => import('leaflet')`); the SDK never imports Leaflet itself. Conditions on an address field compare its text even when it carries a pin, like the server. The React and Vue adapters wrap all of this in `FormFlowAddressMap`. In multipart submissions (forms with files), a pinned address is sent as JSON text, and the plugin parses it back.

### Card payments

A payment field with an amount and currency (`isChargingPaymentField(field)`, plugin 1.11.0+) is paid on Stripe Checkout. `paymentFieldConfig(field)` reads its `attributes` (`currency`, `amount` or `amountField`, `description`, `successUrl`, `cancelUrl`); `paymentAmount(field, values)` is the live amount in minor units (the server recomputes it). `store.submit()` sends the form with an attempt key (`__formflow.payment`); the plugin stores the submission as awaiting payment and answers with its Checkout Session (`result.payment.url`, `session`), and the store sends the visitor there (`redirectToCheckout` option, default `window.location.assign`) with `state.payment.status === 'redirecting'`. Stripe returns them to the field's success URL with `?formflow_form=<slug>&formflow_session=cs_…` (or the cancel URL with `formflow_canceled=1`); a store created on that page reads the session's real state with `client.checkPayment` and shows it (`handlePaymentReturn`, default on; or call `store.checkPaymentReturn()`): paid or processing is a success, otherwise a `payment_failed` error. From the cancel page, or when submitting again after the back button, the plugin first expires the open session, so it can never be paid; a session that went through is the result instead. The attempt (key, a fingerprint of the values, the session id; never the values) is kept in `sessionStorage` (`paymentStorage` option) and written before the request, so submitting the same values again, or after a reload, is the same submission and gets exactly one new session. `readCheckoutReturn(slug, search)` parses the return parameters. `checkAmount`, `toMinorUnits` and `formatMinorAmount` follow Stripe's currency rules exactly like the plugin (5,000 UGX is `500000`; extra decimals are refused). The charging field itself is never validated or sent: the plugin sets it. A payment field without amount and currency keeps the older capture-only check (a `pi_…` id).

## Analytics and server-only behavior

Headless by design — no markup, no styles, and no widget rendering. A store
records one best-effort `start` event per session: normally when interaction
begins, or through first-step validation when server-side step validation is
enabled (with a submit fallback). Form-schema fetches and successful submissions
record views and completions server-side. Consumers using the client without a
store can call `client.trackStart?.(slug)` once when interaction begins.
Analytics failures never block form use.

Webhooks, email, exports, and autoresponders are server-only concerns.

## License

[MIT](LICENSE). Developed and maintained by Bardiya Rahimi; commercially published by Digid Inc.
