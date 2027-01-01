---
'@formflowjs/core': minor
---

Export `ratingScale(rules)` and `parseRatingNumber(value)` so renderers can draw the right range for a rating field (0–10 for NPS, 1–10 by default).

`validateFieldType` takes an optional `rules` argument, and `validateFields` / `validateFiles` take an optional `allFields` (the full schema) for subset calls. Existing calls keep working.
