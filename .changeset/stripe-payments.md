---
'@formflowjs/core': minor
'@formflowjs/react': minor
'@formflowjs/vue': minor
---

Card payments for the Stripe payment field (plugin 1.11.0+).

- **`FormFlowPaymentElement`** (React and Vue) renders Stripe's Payment Element for a charging payment field. Pass `stripe={() => import('@stripe/stripe-js')}`: the SDK never imports Stripe.js, so apps without payments never need it, and it loads only once the form has an amount.
- **`store.submit()`** checks the card details, submits the form with an idempotency key (`__formflow.payment`), then confirms the PaymentIntent the plugin returns. 3-D Secure runs in Stripe's modal. `state.payment` reports `confirming` / `succeeded` / `processing` / `failed`. A decline or failed 3-D Secure is a `payment_failed` error with Stripe's message on the field, and the next `submit()` retries only the payment (the submission is already stored). A retried submit reuses its key, so it never pays twice.
- **Core helpers:** `isChargingPaymentField`, `paymentFieldConfig`, `paymentAmount` (live amount from the fixed amount or the calculated field), `toMinorUnits`, `formatMinorAmount`, `mountPaymentElement`, `store.attachPayment`. New types: `PublicPaymentConfig` (`settings.payment`), `SubmitPayment` (`result.payment`), `PaymentStatus`.
- **Compatibility:** with an older plugin (no `settings.payment`) the component renders nothing, and a payment field keeps the capture-only check of a `pi_…` id. Charging payment fields are skipped by client validation and never sent.
