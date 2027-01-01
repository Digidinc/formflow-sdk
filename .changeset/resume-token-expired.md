---
'@formflowjs/core': minor
---

Add the `'expired'` `FormFlowError` code. The FormFlow plugin now expires save-and-resume tokens and answers `loadPartial` for an expired token with HTTP 410 (`ResumeTokenExpiredError`); the SDK maps that to `code: 'expired'` (it was `'unknown'`) so apps can tell an expired draft apart from an unknown token (`'not_found'`) and start the form fresh. `PartialSaveResult.expiresAt` is now documented as the real expiry.
