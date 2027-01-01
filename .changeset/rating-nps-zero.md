---
'@formflowjs/core': patch
---

Rating / NPS fields, matching the FormFlow plugin:

- Client-side validation accepts 0 when the field's scale includes it (a "Minimum Value" rule of 0, as the plugin's NPS preset uses). Rating fields without rules keep the 1–10 scale; min/max rules narrow it; out-of-range and non-whole values are rejected with one "between min and max" message.
- Rating values and min/max bounds are parsed strictly: only whole numbers and integer strings count, so `false`, `[null]` and `''` are never a 0 score.
- `required` treats 0 as an answer. An unanswered rating is sent (and saved for resume) as `null`, so it is never stored as 0.
- Conditional equals/not_equals on a rating source compare numbers, so `'0'`, `'00'` and `0` all match a rule on 0.
- `validation: null` and null rule entries no longer break validation.
- New exports: `ratingScale(rules)` (to render the right range) and `parseRatingNumber(value)`. `validateFieldType` takes an optional third `rules` argument.
