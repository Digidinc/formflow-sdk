---
'@formflowjs/core': minor
---

Tell an expired save-and-resume token apart from an unknown one. The FormFlow plugin now expires save-and-resume tokens and answers `loadPartial` for an expired token with HTTP 410 (`ResumeTokenExpiredError`). The SDK maps that to the existing `code: 'not_found'` and sets a new optional field, `error.reason`, to `'expired'`. Before, a 410 came back as `'unknown'`. Check `error.reason === 'expired'` to show a "your saved progress has expired" message, or treat it like any `not_found` and start the form fresh. `PartialSaveResult.expiresAt` is now documented as the real expiry.

The public `FormFlowErrorCode` union is unchanged, so exhaustive `switch` statements over `error.code` keep compiling.

**Compatibility with plugin versions:**
- **Plugins without `saveResumeExpiryDays` (`@formflowjs/strapi-plugin-formflow` 1.6.x and earlier):** tokens never expire, so `reason` is never set. `expiresAt` is an advisory date 7 days out.
- **Plugins with expiry, used with this SDK:** an expired token rejects with `code: 'not_found'`, `reason: 'expired'`, `status: 410`. This also holds once the plugin has deleted the draft, except for tokens issued before the plugin upgrade, which give a plain `not_found` (404) at that point. Saving with an expired token still succeeds and returns a new token, which the store keeps automatically.
- **Plugins with expiry, used with an older SDK:** the 410 arrives as `code: 'unknown'` with `status: 410` and the plugin's "This saved progress has expired" message.
- Resume tokens are opaque. Newer plugins issue tokens that contain a `.`, and the SDK already URL-encodes tokens.
