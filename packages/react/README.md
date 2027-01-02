# @formflowjs/react

Headless React adapter for [FormFlow](https://formflow.digid.ca) — the [`@formflowjs/strapi-plugin-formflow`](https://github.com/Digidinc/strapi-plugin-formflow) Strapi plugin. Fetch a form schema by slug and render it with **your own markup and styles** (Tailwind, shadcn, MUI, plain CSS). The SDK owns schema typing, client-side validation (parity with the server), conditional visibility, multi-step flow, file uploads, and captcha/honeypot plumbing. It ships **no CSS** and renders no markup of its own.

- **Headless** — every element is yours; the SDK hands you value + errors + ARIA-complete prop getters.
- **SSR / RSC-safe** — `useSyncExternalStore` with a server snapshot, `useId` for ids, no top-level browser globals. A `"use client"` banner is baked into the build for the Next.js App Router.
- **Typed** — full TypeScript types for the public content-API contract.

```bash
npm i @formflowjs/react @formflowjs/core
# peer deps: react >= 18, react-dom >= 18
```

## Core concepts

| Export | Purpose |
| --- | --- |
| `<FormFlowProvider form={schema} baseUrl="…">` | Creates and owns a reactive store (or accepts an external `store`). |
| `useFormFlow()` | `{ schema, state, values, errors, isSubmitting, status, result, fields, stepFields, fieldsWithLayout, stepFieldsWithLayout, currentStep, stepCount, isFirstStep, isLastStep, setFieldValue, submit, reset, nextStep, prevStep, goToStep, savePartial, loadPartial, setCaptchaToken, getFormProps() }` |
| `<FormFlowField name="…" render={…}>` | Per-field binding; render prop **or** children-as-function. Exposes `value/errors/error/invalid/touched/dirty/visible`, `setValue/setTouched`, and prop getters. |
| `<FormFlowStep render={…}>` | Multi-step controller: `{ index, total, fields, fieldsWithLayout, isFirst, isLast, getNextProps(), getPrevProps(), getSubmitProps() }`. |
| `<FormFlowLayoutBlock field={f} />` | Renders a heading, paragraph or divider from `fieldsWithLayout` as `<h1>`–`<h4>`, `<p>` or `<hr>`. Content is plain text (never HTML); input fields render nothing. |
| `<FormFlowAddressMap name="where" leaflet={() => import('leaflet')} />` | The map of an address field with the map on (`hasAddressMap(field)`): a **Show map** button, then a Leaflet map where the visitor places or drags a pin, plus **Find on map** (when `settings.map.geocoding`) and **Remove pin**. The pin is stored in the value as `lat`/`lng`; keep your own text input for the address. See [Address map](#address-map). |
| `<FormFlowPaymentElement name="pay" stripe={() => import('@stripe/stripe-js')} />` | Stripe's Payment Element for a charging payment field (`isChargingPaymentField(field)`, plugin 1.11.0+). `submit()` then checks the card, submits, and confirms the payment (3-D Secure in Stripe's modal). See [Card payments](#card-payments). |
| `<FormFlowHoneypot />` | Renders the schema's honeypot input (visually hidden, `aria-hidden`, `tabindex=-1`, autocomplete off). |

### `FormFlowField` prop getters

`getInputProps()`, `getTextareaProps()`, `getSelectProps()`, `getCheckboxProps(optionValue?)`, `getRadioProps(optionValue)`, `getOptionProps(optionValue)`, `getControlProps()` (a `role="group"` wrapper for choice groups), `getLabelProps()`, `getErrorProps()`, `getDescriptionProps()`, `getFileProps()`.

Each getter accepts an `overrides` object merged last, and wires full ARIA (`aria-invalid`, `aria-required`, `aria-describedby`) plus `data-invalid` / `data-touched` / `data-dirty` / `data-required` so you can style purely from state — no class toggling needed.

## Fetch the schema

`@formflowjs/core` ships a tiny content-API client:

```ts
import { createFormFlowClient } from '@formflowjs/core';

const client = createFormFlowClient({ baseUrl: 'https://cms.example.com' });
const schema = await client.getForm('contact-form'); // FormSchema
```

You can pass `client` to the provider via `options={{ client }}`, or just pass `baseUrl` and let the provider create one.

---

## Next.js (App Router)

The form is interactive, so it lives in a Client Component. Fetch the schema in a Server Component and hand it down.

```tsx
// app/contact/page.tsx  (Server Component)
import { createFormFlowClient } from '@formflowjs/core';
import { ContactForm } from './contact-form';

export default async function Page() {
  const client = createFormFlowClient({ baseUrl: process.env.CMS_URL! });
  const schema = await client.getForm('contact-form');
  return <ContactForm schema={schema} />;
}
```

```tsx
// app/contact/contact-form.tsx
'use client';

import {
  FormFlowProvider,
  FormFlowField,
  FormFlowHoneypot,
  useFormFlow,
  type FormSchema,
} from '@formflowjs/react';

function Fields() {
  const f = useFormFlow();
  return (
    <form {...f.getFormProps()}>
      <FormFlowHoneypot />
      {f.fields.map((field) => (
        <FormFlowField
          key={field.name}
          name={field.name}
          render={(api) => (
            <p>
              <label {...api.getLabelProps()}>{api.field.label}</label>
              {field.type === 'textarea' ? (
                <textarea {...api.getTextareaProps()} />
              ) : (
                <input {...api.getInputProps()} />
              )}
              {api.invalid && <span {...api.getErrorProps()}>{api.error}</span>}
            </p>
          )}
        />
      ))}
      <button type="submit" disabled={f.isSubmitting}>
        {f.schema.settings.submitButtonText}
      </button>
      {f.status === 'success' && <p role="status">{f.result?.message}</p>}
    </form>
  );
}

export function ContactForm({ schema }: { schema: FormSchema }) {
  return (
    <FormFlowProvider form={schema} baseUrl={process.env.NEXT_PUBLIC_CMS_URL}>
      <Fields />
    </FormFlowProvider>
  );
}
```

> The published bundle already carries a `"use client"` banner, but keep your own wrapper marked `"use client"` so the JSX that calls the hooks runs on the client.

---

## Astro (`client:load`)

Render the React island with a `client:*` directive and pass the schema as a prop (fetch it in the `.astro` frontmatter).

```astro
---
// src/pages/contact.astro
import { createFormFlowClient } from '@formflowjs/core';
import ContactForm from '../components/ContactForm.tsx';

const client = createFormFlowClient({ baseUrl: import.meta.env.CMS_URL });
const schema = await client.getForm('contact-form');
---
<ContactForm schema={schema} client:load />
```

```tsx
// src/components/ContactForm.tsx
import {
  FormFlowProvider,
  FormFlowField,
  FormFlowHoneypot,
  useFormFlow,
  type FormSchema,
} from '@formflowjs/react';

function Fields() {
  const f = useFormFlow();
  return (
    <form {...f.getFormProps()}>
      <FormFlowHoneypot />
      {f.fields.map((field) => (
        <FormFlowField key={field.name} name={field.name}>
          {(api) => (
            <label>
              {api.field.label}
              <input {...api.getInputProps()} />
              {api.invalid && <span {...api.getErrorProps()}>{api.error}</span>}
            </label>
          )}
        </FormFlowField>
      ))}
      <button type="submit">Submit</button>
    </form>
  );
}

export default function ContactForm({ schema }: { schema: FormSchema }) {
  return (
    <FormFlowProvider form={schema} baseUrl={import.meta.env.PUBLIC_CMS_URL}>
      <Fields />
    </FormFlowProvider>
  );
}
```

> Use `client:load` for a form that must be interactive immediately, or `client:visible` to hydrate when it scrolls into view.

---

## Vite + React

A plain client-side app: fetch on mount, then render.

```tsx
// src/App.tsx
import { useEffect, useState } from 'react';
import {
  createFormFlowClient,
  type FormSchema,
} from '@formflowjs/core';
import {
  FormFlowProvider,
  FormFlowField,
  FormFlowHoneypot,
  useFormFlow,
} from '@formflowjs/react';

const client = createFormFlowClient({ baseUrl: import.meta.env.VITE_CMS_URL });

function Fields() {
  const f = useFormFlow();
  return (
    <form {...f.getFormProps()} className="space-y-4">
      <FormFlowHoneypot />
      {f.fields.map((field) => (
        <FormFlowField
          key={field.name}
          name={field.name}
          render={(api) => (
            <div className="flex flex-col gap-1">
              <label {...api.getLabelProps()} className="font-medium">
                {api.field.label}
              </label>
              <input
                {...api.getInputProps()}
                className="rounded border px-3 py-2 data-[invalid]:border-red-500"
              />
              {api.invalid && (
                <span {...api.getErrorProps()} className="text-sm text-red-600">
                  {api.error}
                </span>
              )}
            </div>
          )}
        />
      ))}
      <button
        type="submit"
        disabled={f.isSubmitting}
        className="rounded bg-black px-4 py-2 text-white"
      >
        {f.schema.settings.submitButtonText}
      </button>
      {f.status === 'success' && <p role="status">{f.result?.message}</p>}
    </form>
  );
}

export default function App() {
  const [schema, setSchema] = useState<FormSchema | null>(null);
  useEffect(() => {
    client.getForm('contact-form').then(setSchema);
  }, []);
  if (!schema) return <p>Loading…</p>;
  return (
    <FormFlowProvider form={schema} baseUrl={import.meta.env.VITE_CMS_URL}>
      <Fields />
    </FormFlowProvider>
  );
}
```

> The `data-[invalid]:` / `data-[touched]:` Tailwind variants pair naturally with the `data-*` attributes the prop getters emit.

---

## Multi-step forms

When the schema's `settings.layout === 'multi-step'`, drive the wizard with `<FormFlowStep>`:

```tsx
import { FormFlowStep, FormFlowField } from '@formflowjs/react';

<FormFlowStep
  render={({ fields, isFirst, isLast, getPrevProps, getNextProps, getSubmitProps }) => (
    <>
      {fields.map((field) => (
        <FormFlowField key={field.name} name={field.name} render={/* … */} />
      ))}
      <div>
        {!isFirst && <button {...getPrevProps()}>Back</button>}
        {isLast ? (
          <button {...getSubmitProps()}>Finish</button>
        ) : (
          <button {...getNextProps()}>Next</button>
        )}
      </div>
    </>
  )}
/>
```

`getNextProps()` validates the current step (client-side, or server-side when `options.serverStepValidation` is set) and advances only when valid.

## Address map

An address field whose map is on (`hasAddressMap(field)`, Pro) gets `settings.map` in the schema. Render your normal text input, then add the map:

```bash
npm i leaflet   # only for apps with a map; the SDK itself never imports it
```

```tsx
import 'leaflet/dist/leaflet.css'; // Leaflet's own stylesheet; the map is broken without it
import { FormFlowAddressMap, FormFlowField, hasAddressMap } from '@formflowjs/react';

<FormFlowField name="where">{(f) => <textarea {...f.getTextareaProps()} />}</FormFlowField>
const loadLeaflet = () => import('leaflet'); // your bundler splits Leaflet into its own chunk

{hasAddressMap(field) && <FormFlowAddressMap name="where" leaflet={loadLeaflet} height={320} />}
```

- **Lazy, optional and private.** The component renders only buttons at first. It calls your `leaflet` loader, and tiles are requested from `settings.map.tileUrl`, only after the visitor clicks **Show map** or **Find on map**. The SDK contains no reference to Leaflet, so apps without a map build and run without it installed.
- **Licence.** Leaflet is BSD-2-Clause: if you ship it, include its notice (the examples emit `THIRD-PARTY-NOTICES.txt` next to the build).
- **Value.** Placing a pin turns `'1 Main St'` into `{ address: '1 Main St', lat, lng }`. Removing it turns the value back into the string. The prop getters show and edit only the text, so typing never drops the pin. Use `getAddressLocation(value)` and `setAddressLocation(value, loc)` to read or set the pin yourself.
- **Find on map** sends one request to the plugin per click (`POST /forms/:slug/geocode`, the address in the body), and the plugin does the geocoding on the server. There is no autocomplete. A structured value is searched by its address parts only (`address`, or `street`, `city`, `postalCode`, `country` and similar). An answer that arrives after the text changed, or after a newer search, is ignored. Misses and the plugin's rate limits show up as a short `role="status"` message.
- **Options.** `tileUrl`, `attribution` and `height` override the defaults. `labels` translates the button and status texts (see `DEFAULT_ADDRESS_MAP_LABELS`). Extra props go on the wrapper `<div data-formflow-address-map>`.
- **Keyboard and screen readers.** Placing a pin takes a pointer. The text address and **Find on map** work from the keyboard, and the text stays the main answer.

## Card payments

A payment field with an amount and currency (`isChargingPaymentField(field)`, Pro, plugin 1.11.0+) charges a card through the form owner's Stripe account. The schema then carries `settings.payment.publishableKey` (never a secret key). Render the Payment Element where the field goes:

```bash
npm i @stripe/stripe-js   # only for apps that take payments; the SDK itself never imports it
```

```tsx
import { FormFlowPaymentElement, isChargingPaymentField } from '@formflowjs/react';

const loadStripe = () => import('@stripe/stripe-js'); // loads Stripe.js only when needed

{isChargingPaymentField(field) && <FormFlowPaymentElement name={field.name} stripe={loadStripe} />}
```

- **Flow.** `submit()` checks the card details first (nothing is sent if they are incomplete), then submits the form with an idempotency key. The plugin computes the amount, stores the submission as awaiting payment and returns the PaymentIntent, which the store confirms with Stripe. 3-D Secure opens in Stripe's modal. The plugin marks the submission paid or failed from Stripe's webhook.
- **Outcome.** `state.payment` is `{ status: 'confirming' | 'succeeded' | 'processing' | 'failed', error, amount, currency }`, where `amount` (minor units) is what the server is charging. `processing` means Stripe is still settling the payment: treat it as not paid yet (the plugin marks the submission paid or failed from Stripe's webhook), and `result.payment.status` says the same (`paid` or `processing`). A decline or failed 3-D Secure sets `submitError.code === 'payment_failed'` and puts Stripe's message in `state.errors[name]`. The submission is already stored, so the next `submit()` only retries the payment with the card now entered, as long as the form is unchanged; after an edit it starts a new attempt and charges the server's new amount. Before either, the store asks the plugin for the earlier attempt's real state (its answer may have been lost while Stripe still charged): if it succeeded or is processing, that is the result and no new payment starts; after an edit, the plugin first cancels the earlier PaymentIntent at Stripe, and the new attempt begins only once it can no longer charge. If that check cannot be done, `submit()` fails with `payment_failed` and starts nothing. An attempt whose outcome is unknown is also kept in `sessionStorage` (its PaymentIntent id and attempt key, never the client secret; set `paymentStorage` in the store options to change or disable this), so `reset()` or a reload within the session cannot forget it: the next checkout resolves it the same way first. The key is stored before the submit request goes out, so a `reset()` during a submit keeps it. Two mounted forms for the same form share that record and submit one at a time: if both submit at once, one payment starts and both show its result. Once an earlier attempt is verified canceled, exactly one new attempt starts. A submit retried after a network error reuses its key, so it never creates a second payment, and calling `submit()` while one runs returns that same submit, so only one confirmation is ever in flight. The PaymentIntent's client secret never appears in `result`, state or callbacks.
- **Amount.** Stripe loads once there is an amount (for a calculated amount, once its inputs give one). `paymentAmount(field, values)` and `formatMinorAmount(amount, currency)` show the live amount; the server recomputes it and charges its own result.
- **Options.** `appearance` and `locale` are passed to Stripe Elements; `onChange` receives the element's change event (e.g. `complete`). `returnUrl` is only used if a bank insists on a full-page redirect. Extra props go on the wrapper `<div data-formflow-payment>`.
- **Cards only** (including card wallets). Card details go from the browser to Stripe; neither your app nor FormFlow sees them. If you set a Content Security Policy, allow `https://js.stripe.com` for scripts and frames and `https://hooks.stripe.com` for frames.
- **Older plugins** send no `settings.payment`: the component renders nothing and a payment field keeps the older capture-only behaviour (your app sends a `pi_…` id).

## Captcha & honeypot

The honeypot is rendered for you by `<FormFlowHoneypot />`. Captcha widgets stay your responsibility — render reCAPTCHA / Turnstile / hCaptcha yourself and feed the token into the store:

```tsx
const f = useFormFlow();
// in the widget's onVerify callback:
f.setCaptchaToken('recaptcha', token);
```

Site keys: the public schema exposes the reCAPTCHA site key + version (`schema.settings.spam.recaptcha`). Turnstile/hCaptcha keys are never in the schema — pass them via `options.captcha`.

## License

[MIT](LICENSE). Developed and maintained by Bardiya Rahimi; commercially published by Digid Inc.
