---
'@formflowjs/core': patch
---

Client-side email validation now runs in linear time, so a long crafted value can no longer freeze the page (CodeQL `js/polynomial-redos`).

It accepts and rejects exactly the same addresses as before and as the FormFlow plugin, so it can ship before or after the matching plugin release.
