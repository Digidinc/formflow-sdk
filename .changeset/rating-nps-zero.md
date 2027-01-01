---
'@formflowjs/core': patch
---

Rating / NPS fields, matching the FormFlow plugin:

- Client-side validation accepts 0 when the field's scale includes it (a "Minimum Value" rule of 0, as the plugin's NPS preset uses). Rating fields without rules keep the 1–10 scale.
- Every min/max rule applies and the strictest wins; a decimal bound kept by an older form is rounded inwards (max 5.5 allows up to 5), never widened. A broken rule's custom message is shown; otherwise "Rating must be a whole number between {min} and {max}".
- Rating values are parsed strictly: only whole numbers and integer strings count, so `false`, `[null]` and `''` are never a 0 score. `required` treats 0 as an answer.
- Conditional equals/not_equals on a rating source compare numbers, so `'0'`, `'00'` and `0` all match a rule on 0.
- Validation decides hidden fields with the same graph as `partitionFieldsByVisibility`, so a visible required follow-up is always enforced and a hidden one never is. `validateFields` / `validateFiles` take an optional `allFields` (the full schema) for subset calls.
- Submit payloads send values as entered, so the server evaluates conditional logic (including `contains`) on the same values.
- `validation: null` and null rule entries no longer break validation.
- New exports: `ratingScale(rules)` and `parseRatingNumber(value)`. `validateFieldType` takes an optional third `rules` argument.
