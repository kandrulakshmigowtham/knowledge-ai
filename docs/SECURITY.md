# Security

## Scope

KnowledgeAI is built for one person on one computer: no accounts, no login, everything stored and processed locally (PostgreSQL in Docker, models in Ollama). That decision shapes the threat model. There is nothing to authenticate, so the job is to keep the application reachable only by its owner, and to treat everything that is *saved* (web pages, notes) and everything that is *sent* (requests) as untrusted.

Who or what could cause harm, and how each case is handled:

| Threat | Handling |
|---|---|
| A saved address that points inside the network (SSRF) | Address and every redirect validated; names resolved and checked; checked again at connection time |
| A hostile web page (huge, deeply nested, broken encoding) | 2 MB and 15 s limits, content-type allow-list, parser failures become a clean 422 |
| A page or note that tries to give instructions to the AI (prompt injection) | Sources are fenced and declared untrusted; the fence cannot be closed from inside a source; citations are verified; unanswerable questions never reach the model |
| A page or note that contains script (XSS) | Everything is shown as text; no HTML is ever inserted; links only for http and https |
| Another device on the network | The API listens on this computer only |
| Another website open in the browser (cross-origin reads, DNS rebinding) | One allowed origin (CORS) and a Host header check |
| Malformed or oversized requests | Validation on every input, 1 MB body limit, clean errors |
| Abuse of the slow endpoint | At most two questions at a time; cancelled questions stop the model |
| Leaking internals | Generic 500 messages, no stack traces, no framework banner, structured logs only on the server |
| Secrets in the repository | Only `.env.example` files are committed; `.env` is ignored |

## Controls and the evidence for them

| Requirement | Control | Tests and checks |
|---|---|---|
| Input validation (Zod) | Every body, query string and path parameter is parsed by a schema; unknown shapes, wrong types, empty or oversized values return `400 VALIDATION_ERROR` with field details | `ingest.test.js`, `items.test.js`, `search.test.js`, `query.test.js`; `npm run e2e` |
| SSRF protection | http/https only; credentials in addresses refused; `localhost`, `.local`, `.internal` refused; IP literals (including decimal, hex, IPv4-mapped IPv6, 6to4, NAT64, Teredo) checked; every address a name resolves to must be public; the check runs again when the connection is made (DNS rebinding); redirects followed by hand (max 5) and re-validated | `ssrf.test.js`, `ipAddress.test.js`, `urlFetcher.test.js`; e2e blocks `localhost` and `169.254.169.254` |
| Request size limits | JSON body 1 MB (`413 PAYLOAD_TOO_LARGE`), note 50,000 characters, title 200, address 2,048, question 1,000, fetched page 2 MB (declared and streamed) and 200,000 characters of text | `ingest.test.js`, `urlFetcher.test.js`; e2e sends a 1.3 MB body |
| Centralised errors | One error handler; intentional errors carry safe messages; everything else becomes `500 INTERNAL_ERROR` | `middleware.test.js`, `app.test.js`; e2e checks every error body for stack traces |
| Structured logging | pino JSON logs with a request id (`X-Request-Id`); request logs hold method, path and status only, never bodies or headers; authorization and cookie headers are redacted | `app.test.js` |
| No stack traces or secrets to clients | Errors are logged with detail on the server and returned with a code and a plain message | e2e: "no internal details" check on each error response |
| Secrets management | `.env` files are ignored; `.env.example` contains only local development defaults | see "Checking the repository" below |

### Added during the security review

1. **Network exposure (fixed).** The API used to listen on every network interface, so anyone on the same Wi-Fi could read, change or delete the library and use the computer's processor. It now listens on `127.0.0.1` only (`HOST`). Measured before and after: reachable on the machine's network address (HTTP 200) before; refused after.
2. **DNS rebinding (fixed).** Binding to localhost does not stop a web page from another site making its own domain point at `127.0.0.1` and reading the API through the user's browser. Requests are now accepted only when the `Host` header is `localhost`, `127.0.0.1` or `[::1]` (`ALLOWED_HOSTS`); anything else gets `403 HOST_NOT_ALLOWED`. Tested for every route and in the end-to-end check.
3. **Prompt fence could be closed from inside a source (fixed).** Saved text is placed between `<sources>` tags and the model is told it is untrusted. A saved page containing `</sources>` could end that block early and make the rest look like it came from the user. Tags with that name are now removed from every title and passage, repeatedly, so `<</sources>sources>` cannot rebuild one.
4. **Cancel did not cancel (fixed).** Pressing Cancel (or closing the tab) only made the browser stop waiting; the backend kept the model busy for up to a minute. The backend now notices the closed connection, aborts the call to Ollama (which stops generating) and logs it.
5. **No limit on simultaneous questions (fixed).** Each question occupies the local model for many seconds. At most `QUERY_MAX_CONCURRENT` (default 2) run at once; the next gets `429 ASSISTANT_BUSY` until one finishes. A cancelled question frees its place immediately.
6. **Dependency audit.** The backend's test tool (`vitest` 3.x with `tinypool`, `glob`, `minimatch`) had two critical and several moderate advisories. They only affect the developer's test runs, but upgrading to the current version removed all of them with no test changes. `npm audit` for the backend went from 16 findings to 9, and for the frontend it is 0.

### Probed by hand against a running backend (all behaved correctly)

A text/plain body, no body, an array or `null` body, invalid JSON, a non-string question, an object as question, `limit=0`, `limit=abc`, `offset=-1`, an enormous offset, a `limit` above the maximum, a malformed id on read and delete, `%` and `_` in the title search (matched literally), a 2 MB body, an unsupported method, a foreign `Origin` (not echoed back), and a 49,000-character note made of emoji (multi-byte, accepted). Each returned a clean JSON error with the right status, with nothing in the server log at error level.

## Accepted risks and known limits

- **No login.** By design (single user, local). If the API is ever exposed beyond this computer (`HOST=0.0.0.0`), it needs authentication in front of it first. See "What to change before real deployment" in the README.
- **Cheerio dependency chain (9 advisories: parse5, css-what, domutils and their adapters).** Cheerio 1.2.0 is the newest release and still depends on them; the only automatic fix would downgrade Cheerio to 0.22. Assessment: the advisories are denial-of-service in HTML parsing (deeply nested or oddly encoded markup). Mitigations in place: pages are limited to 2 MB and 15 s; invalid surrogate pairs are normalised before parsing; parser failures and stack overflows are caught and returned as a clean 422; the only selectors used are fixed strings in our own code. Remaining effect: a hostile page can make one request slow or fail, not run code or read data. Parsing happens on the main thread, so a very slow page briefly delays other requests; moving extraction to a worker thread is listed under improvements. To be rechecked when Cheerio ships a release built on patched versions.
- **Default database password.** `knowledge_dev_password` is a local development default and the database port is published on `127.0.0.1` only. Change it (`POSTGRES_PASSWORD` and `DATABASE_URL`) for anything that is not a personal machine.
- **In-process limits.** The question limit and the background worker assume a single backend process. Two backend instances would each allow two questions, and the stale-job recovery assumes one worker. Scaling out needs a shared limiter and a worker lock (see the README, "What breaks at scale").
- **Search terms are logged** as part of the request path (`/items?q=...`). Acceptable on a personal computer; remove or hash them before sharing logs.
- **Prompt injection cannot be fully prevented.** The measures above reduce it; a small local model can still be talked into odd output by a crafted source. Answers always show the sources they cite, so they can be checked.
- **The frontend is served by the Vite development server.** For a production build (`npm run build`) the files must be served with a Content-Security-Policy header by whatever hosts them.

## Checking the repository for secrets

Run from the project folder; the only expected matches are the development password in `docker-compose.yml`, `.env.example` and the docs.

```powershell
git ls-files | Select-String -Pattern "(^|/)\.env$"            # no output expected
git log --all --oneline -- "*.env"                              # no output expected
git grep -n -I -i -E "password|secret|token|api[_-]?key" -- . ":!*package-lock.json"
```
