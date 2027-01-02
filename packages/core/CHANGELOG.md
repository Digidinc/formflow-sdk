# @formflowjs/core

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
