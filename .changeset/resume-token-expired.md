---
'@formflowjs/core': minor
---

Add the `'expired'` `FormFlowError` code. The FormFlow plugin now expires save-and-resume tokens and answers `loadPartial` for an expired token with HTTP 410 (`ResumeTokenExpiredError`). The SDK maps that to `code: 'expired'` (it was `'unknown'`), so apps can tell an expired draft apart from an unknown token (`'not_found'`) and start the form fresh. `PartialSaveResult.expiresAt` is now documented as the real expiry.

**TypeScript: exhaustive switches on `error.code` need a new case.** `FormFlowErrorCode` gains a member. Code that switches over every code and ends with a `never` check (`const unreachable: never = error.code`) stops compiling until you add `case 'expired':`. A `default:` branch keeps compiling, but `'expired'` now lands there instead of in the branch you use for `'unknown'`. The change is to types only. Runtime behaviour differs only for HTTP 410, which no earlier plugin release sends.

**Compatibility with plugin versions:**
- **Plugins without `saveResumeExpiryDays` (`@formflowjs/strapi-plugin-formflow` 1.5.x and earlier):** tokens never expire and `'expired'` is never raised. `expiresAt` is an advisory date 7 days out. Nothing else changes.
- **Plugins with expiry, used with this SDK:** an expired token rejects with `code: 'expired'` (status 410). A token whose draft the plugin has already deleted also gives `'expired'`, except tokens issued before the plugin upgrade, which give `'not_found'` once their draft is deleted. Saving with an expired token still succeeds and returns a new token, which the store keeps automatically.
- **Plugins with expiry, used with an older SDK:** the same 410 arrives as `code: 'unknown'`, with `status: 410` and the plugin's "This saved progress has expired" message. Check `error.status === 410` if you can't upgrade yet.
- Resume tokens are opaque. Newer plugins issue tokens containing a `.`, and the SDK already URL-encodes tokens, so don't parse or validate their format.
