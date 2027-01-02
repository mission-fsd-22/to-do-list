# DAILY-M1-03 account API contract

All routes are on the localhost Daily Express server. Request bodies for POST are JSON. Mutating requests require an `Origin` header exactly matching the request origin (`scheme://host[:port]`); a missing or different origin returns `403 {"error":"origin_forbidden"}`. The server does not trust browser-supplied account IDs. Profile IDs are decimal strings.

| Method and route | Request | Success | Failure categories |
| --- | --- | --- | --- |
| `POST /api/accounts` | `{name, email, jobTitle, password, confirmation}` | `201 {id,email,name,jobTitle}`; no session cookie | `400 validation_error`, `409 email_taken`, `503 service_unavailable` |
| `POST /api/sessions` | `{email,password}` | `201 {"status":"signed_in"}` and session cookie | `400 validation_error`, `401 invalid_credentials`, `429 too_many_attempts`, `503 service_unavailable` |
| `GET /api/profile` | Session cookie | `200 {id,email,name,jobTitle}` | `401 session_required`, `503 service_unavailable` |
| `DELETE /api/sessions/current` | Session cookie and same-origin `Origin`; no body | `204` and expired cookie | `401 session_required`, `503 service_unavailable` |

Invalid JSON gives `400 invalid_json`; non-JSON POST gives `415 unsupported_media_type`. Credentials, hash, raw token and DB details never appear in response bodies. Email is trimmed and lowercased, then checked by a unique database constraint. Name and job title are trimmed; name is 1–160 characters, job title 0–160, email at most 320. Password is 12–128 characters and at most 256 UTF-8 bytes at registration; confirmation must match. Login accepts a nonempty password up to the same maxima. Invalid credentials use one response for unknown email and wrong password. Five failed login attempts for one IP/email pair within 15 minutes yield `429` until the window expires; this process-local limit resets on server restart.

Passwords use Node `scrypt` with a random 16-byte salt, `N=131072`, `r=8`, `p=1`, 64-byte output and a versioned stored format. Sessions use a random 32-byte opaque token; only its SHA-256 digest is stored in MySQL. The cookie is `daily_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, no Domain, and `Max-Age=604800` (7 days). Server-side expiry is 7 days from creation; every protected read verifies expiry and revocation. Sign-out persists revocation and expires the browser cookie. `DAILY_COOKIE_SECURE=true` adds `Secure`; the current local HTTP test keeps it false. LAN/second-device access still awaits D-04's trusted HTTPS decision. Never enable a general `trust proxy` setting for this localhost service.

Ticket 04 should submit registration without assuming a login, call login to receive the cookie, use same-origin credentials on profile/sign-out requests, and treat a `401 session_required` as signed out. No account ID from the UI belongs in a request for the current profile. Future task handlers must use the same session lookup before deriving owner ID.
