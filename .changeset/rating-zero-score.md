---
'@formflowjs/core': patch
---

Client-side validation now accepts a rating of 0 when the field's scale includes it, matching the FormFlow plugin.

Every min and max rule applies, the strictest wins, bounds saved by older plugin versions (such as `5.5` or `'5e0'`) are still enforced, and a broken rule's custom message is shown. `false`, `[null]` and blanks are never a 0 score, and `required` treats 0 as an answer. Release this after the plugin version that accepts 0, or the server will still reject what the browser allows.
