---
'@formflowjs/core': minor
'@formflowjs/react': minor
'@formflowjs/vue': minor
---

Calculated fields now show their formula result live. The FormFlow plugin (1.8.0 and later) sends a calculated field's formula as `attributes.formula`, for example `qty * price` or `if(total > 100, total * 0.9, total)`.

- **Core:** the store computes every calculated field that has a formula whenever a value changes (and on start, `reset` and `loadPartial`), and writes the result into `values`. A formula field is read-only: `setFieldValue` and `initialValues` cannot override it. "No value" (a non-numeric input, a division by zero, a number too large to store) is `null`, as on the server, so conditional rules treat it the same on both sides. Empty inputs and fields hidden by their conditional rule count as 0, and fields are resolved in dependency order over formulas and conditional rules, exactly as on the server, so the value shown is always the value stored, even when a rule reads a calculated field. When a submit will be multipart (a visible file field holds a File), conditional rules and validation run on the values as they will be sent (text), because that is what the server reads; a JSON submit uses the typed values as before. When a calculated field shows a validation error and its value changes, it is validated again, so fixing an input clears the error. The formula is parsed and evaluated by a small built-in evaluator (no `eval` or `new Function`) that matches the plugin's, so the value you show is the value the server stores. The server always recomputes it on submit and never trusts the client value. `fieldFormula(field)`, `parseFormula()` and `evaluateFormula()` are exported for custom UIs.
- **React / Vue:** `getInputProps()` / `getTextareaProps()` (React) and `inputProps` (Vue) set `readOnly` / `readonly` on a calculated field that has a formula.

**Compatibility:** with plugin versions before 1.8.0, or calculated fields without a formula, nothing changes: no formula is sent, nothing is computed and the value is whatever your app sets. Older SDK versions work with plugin 1.8.0 too: they ignore the formula and the server computes and stores the value anyway. The exception is a conditional rule that reads a calculated field: older SDKs do not compute that value, so they may show or hide the wrong fields. Use 1.4.0 or later for such forms.
