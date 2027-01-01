# @formflowjs/core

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
