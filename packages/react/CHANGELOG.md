# @formflowjs/react

## 1.4.0

### Minor Changes

- e0a737b: Calculated fields now show their formula result live. The FormFlow plugin (1.8.0 and later) sends a calculated field's formula as `attributes.formula`, for example `qty * price` or `if(total > 100, total * 0.9, total)`.

  - **Core:** the store computes every calculated field that has a formula whenever a value changes (and on start, `reset` and `loadPartial`), and writes the result into `values`. A formula field is read-only: `setFieldValue` and `initialValues` cannot override it. "No value" (a non-numeric input, a division by zero, a number too large to store) is `null`, as on the server, so conditional rules treat it the same on both sides. Empty inputs and fields hidden by their conditional rule count as 0, and fields are resolved in dependency order over formulas and conditional rules, exactly as on the server, so the value shown is always the value stored, even when a rule reads a calculated field. A form that has any file field (visible or not, with or without a File attached) now always submits as multipart; other forms submit JSON as before. The format is fixed by the schema, so it never changes while totals or visibility change. For multipart forms, conditional rules and validation run on the values as they will be sent (text), because that is what the server reads. With `serverStepValidation`, step checks send a JSON body with exactly the fields and values the final submit sends (the same visible fields, text for a multipart form, checkbox arrays kept, and a provided file as `{ name, size, type }`: present, but never uploaded on a step). `client.validateStep()` does this when given `{ schema }` and keeps its flat JSON body of all values otherwise. When a calculated field shows a validation error and its value changes, it is validated again, so fixing an input clears the error. The formula is parsed and evaluated by a small built-in evaluator (no `eval` or `new Function`) that matches the plugin's, so the value you show is the value the server stores. The server always recomputes it on submit and never trusts the client value. `fieldFormula(field)`, `parseFormula()` and `evaluateFormula()` are exported for custom UIs.
  - **React / Vue:** `getInputProps()` / `getTextareaProps()` (React) and `inputProps` (Vue) set `readOnly` / `readonly` on a calculated field that has a formula.

  **Compatibility:** with plugin versions before 1.8.0, or calculated fields without a formula, nothing changes: no formula is sent, nothing is computed and the value is whatever your app sets. Older SDK versions work with plugin 1.8.0 too: they ignore the formula and the server computes and stores the value anyway. The exception is a conditional rule that reads a calculated field: older SDKs do not compute that value, so they may show or hide the wrong fields. Use 1.4.0 or later for such forms.

### Patch Changes

- Updated dependencies [e0a737b]
  - @formflowjs/core@1.4.0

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

- Updated dependencies [d7bec57]
- Updated dependencies [af06f04]
  - @formflowjs/core@1.3.0

## 1.2.0

### Patch Changes

- Updated dependencies [4925e1a]
  - @formflowjs/core@1.2.0

## 1.1.0

### Patch Changes

- Updated dependencies [6161ed7]
- Updated dependencies [6161ed7]
- Updated dependencies [6161ed7]
- Updated dependencies [6161ed7]
  - @formflowjs/core@1.1.0

## 1.0.6

### Patch Changes

- 1d86c72: Point published package documentation to the canonical FormFlow website at `https://formflow.digid.ca`.
- Updated dependencies [1d86c72]
  - @formflowjs/core@1.0.6

## 1.0.5

### Patch Changes

- 7e94c27: Ship the MIT license with each package and clarify Bardiya Rahimi's ownership and Digid Inc.'s commercial publisher role.
- Updated dependencies [7e94c27]
  - @formflowjs/core@1.0.5

## 1.0.4

### Patch Changes

- ea7d5d6: Update repository, homepage, and issues URLs to the new Digidinc org (`github.com/Digidinc/formflow-sdk`, and the Strapi plugin link `github.com/Digidinc/strapi-plugin-formflow`) after the GitHub org migration.
- Updated dependencies [ea7d5d6]
  - @formflowjs/core@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [fcd6b92]
  - @formflowjs/core@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [93c90e7]
  - @formflowjs/core@1.0.2

## 1.0.1

### Patch Changes

- ac52477: Fix repository links and reference @formflowjs/strapi-plugin-formflow in package READMEs.
- Updated dependencies [ac52477]
  - @formflowjs/core@1.0.1

## 1.0.0

### Major Changes

- first minor version

### Patch Changes

- Updated dependencies
  - @formflowjs/core@1.0.0
