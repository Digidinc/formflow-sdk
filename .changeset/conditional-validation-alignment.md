---
'@formflowjs/core': patch
---

Required fields shown by conditional logic are now always validated, and hidden ones never are.

Validation decides hidden fields with the same logic as `partitionFieldsByVisibility`, matching fields by id or name, so a rule on a rating of 0 matches `0`, `'0'` and `'00'` alike. Submit payloads keep values as entered.
