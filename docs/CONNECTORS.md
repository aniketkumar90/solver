# Website connector engine (Phase 2)

## Connection behavior

`GenericConnector` implements verification, technology detection, website information, public page discovery, sitemap, robots.txt, page metadata, and connection status. Provider-specific WordPress/PHP/React connectors are not claimed or activated. Unknown technology remains `unknown` unless a useful response signal clears the confidence threshold.

Adding a website verifies the public URL, records connection state, creates one generic read-only connector and environment, then runs a bounded discovery. Discovery records title, canonical URL, meta description, H1s, same-host links, image URLs/alt attributes, HTTP status, robots directives, sitemap URL list, and per-page crawl result. It follows sitemap indexes to a bounded depth, processes pages sequentially, defaults to 20 and caps at 40. Sitemap and robots responses have separate byte limits. Only same-host pages are persisted. Robots matching supports `*`, terminal `$`, and longest matching rule with allow winning ties.

Statuses are `pending`, `connected`, `verification_required`, `failed`, and `disconnected`. A 401/403 yields `verification_required`; other failed public requests remain visible with a failure code. A manager may reverify or rediscover. A viewer can read connection data but cannot issue/revoke tokens, verify, or start discovery. Super admins can inspect platform-wide environments and logs. Ordinary website data queries include owner and websiteId.

## Domain-control token

An owner can issue a token only for HTTPS. The raw token is returned once and must be placed as plain text at the site's `/.well-known/solver-verification.txt`. The verifier requests that exact-origin URL over HTTPS, rejects a redirect to a different origin, compares the value against the stored hash using a timing-safe comparison, then records verified `public:read` scope. Regeneration replaces the hash; revocation invalidates it. This is ownership proof, not a write API or permission to edit site content.

## SSRF controls

`SafeHttpClient` accepts HTTP(S), standard ports only, rejects credentials, localhost, local names, private/reserved IPv4/IPv6 and metadata/link-local addresses. It resolves each DNS hop, rejects mixed public/private answers, and pins the selected public IP in the socket lookup so DNS changes cannot redirect an in-flight request. Every redirect is separately parsed, resolved, and checked, with a four-hop ceiling. Requests have configurable timeouts and response byte caps, request identity encoding, and are serialized with a minimum per-host interval. Errors do not return internal addresses or credentials.

## Local verification

Run `cd server && npm test` for mocked safe-transport and connector tests. The test transport uses `example.com` with a controlled public-IP resolver and stubbed responses; the SSRF tests verify private target and redirect rejection without contacting internal services. Database-backed tenant API tests still require a disposable MongoDB test database and are not run against the configured application database.

Configure `CONNECTOR_TIMEOUT_MS` and `CONNECTOR_MAX_RESPONSE_BYTES` in `server/.env`. No credentials for external sites are stored, and no content-modification method exists in this phase.
