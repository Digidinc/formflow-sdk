---
'@formflowjs/core': patch
---

Client-side validation now accepts 0 on a rating field whose scale includes it (a "Minimum Value" rule of 0, as the FormFlow plugin uses for NPS 0–10), matching the server. Rating fields without a min rule keep the 1–10 scale, out-of-range and non-whole values are still rejected, and `required` treats 0 as an answer. `validateFieldType` takes an optional third `rules` argument.
