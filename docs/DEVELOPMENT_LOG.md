# Development Log

## Environment
Windows 11, i5-1135G7, 16 GB RAM, no dedicated GPU (CPU-only models). Node 26, Docker 29, Git 2.39.

## Decisions
- Postgres with pgvector, run in Docker (`pgvector/pgvector:pg17`), bound to 127.0.0.1
- Ollama: `nomic-embed-text` for embeddings, `llama3.2:3b` for chat
- Background processing with a jobs table in Postgres, no message broker
- Tailwind CSS v4 via the `@tailwindcss/vite` plugin (no PostCSS config)
- Plain SQL migrations applied by a small runner (`npm run db:migrate`), tracked in `schema_migrations`
- UUID primary keys, `ON DELETE CASCADE` from chunks to items
- Embedding column is `vector(768)` with an HNSW cosine index. Dimension to be re-verified in Stage 9
- Environment variables validated with Zod at startup; the app refuses to start on bad config
- Logging with pino (JSON), pino-http for request logs with a per-request id; `pino-pretty` only in dev
- API response format: success is `{ "data": ... }` (lists add `meta`), errors are `{ "error": { "code", "message", "details?" } }`
- Unexpected errors return a generic 500 message; details are logged, never sent to the client
- `createApp()` is separate from `server.js` so tests can use Supertest without opening a port
- Layering: routes -> validators/middleware -> controllers -> services -> repositories (all SQL lives in repositories)
- Notes: content is normalized (line endings, NUL characters, blank-line runs) and limited to 50,000 characters; title is optional and derived from the first line
- New items are stored with status `pending`; chunking and embedding are added in later stages

### URL fetching and SSRF protection
- Only http/https; URLs with credentials are rejected; `localhost`, `.local`, `.internal` names are rejected
- IP literals are checked up front (the URL parser normalizes forms like `http://2130706433/` to `127.0.0.1`). The OS skips DNS for IP literals, so the connection-time guard cannot see them
- Host names are resolved and refused if ANY returned address is private, loopback, link-local (cloud metadata `169.254.169.254`), multicast, reserved, or an IPv6 form that can wrap IPv4 (mapped, 6to4, NAT64, Teredo)
- A second check runs at connection time through a custom DNS `lookup` on the HTTP client, so the validated address is the address that is used (defence against DNS rebinding)
- Redirects are followed by hand (max 5); every hop goes through the same validation
- One 15 s overall time limit, a 2 MB response limit (declared and streamed), content-type allow-list (HTML, XHTML, plain text)
- Network errors are translated to safe messages; internal details are only logged
- Cheerio extraction: remove scripts, styles, nav, footer, aside and similar; prefer `<main>`/`<article>`; keep headings, paragraphs and list items on their own lines; text capped at 200,000 characters (flagged in metadata)
- First real run on Wikipedia let page furniture through (language picker, "Edit links", `[1]` citation markers). Fixed with MediaWiki-specific selectors plus a general rule that removes lists of 6+ short link-only items (link text >= 90% of the list, <= 4 words per item). Trade-off: a "See also" list made only of short links is dropped too
- `npm audit --omit=dev` reports 7 issues, all inside Cheerio's dependencies (no non-breaking fix exists; the suggested `--force` fix downgrades Cheerio to 0.22). Assessed individually:
  - parse5 (high, GHSA-wp8c-jm64-5g84): two consecutive low surrogates make the parser throw. Reproduced locally. Not reachable through the fetch path (decoding replaces unpaired surrogates), and now also mitigated with `toWellFormed()` plus a try/catch that returns 422 instead of a 500
  - css-what (moderate): deeply nested or re-emitted selectors. The only selectors we pass are fixed strings in our own code, never user input
  - To revisit when Cheerio releases a version built on parse5 >= 8.1.1
- A URL can be saved once (partial unique index on `source_url`, migration 002); duplicates return 409 with the existing item id
- A failed fetch returns an error and stores nothing, so the library only shows items that were fetched successfully
- Known limits: pages that render content with JavaScript return `NO_CONTENT`; charset comes from the HTTP header only (no `<meta charset>` sniffing)

## Progress
- [x] Environment checked
- [x] Repository created
- [x] Frontend (Vite, React, Tailwind, Axios) and backend (Express) scaffolded, `/health` connected
- [x] Removed unused Vite template files
- [x] Postgres + pgvector in Docker, schema migration, DB connection pool
- [x] Express foundation: config, logging, validation middleware, error handling, graceful shutdown, first tests
- [x] Text-note ingestion: `POST /ingest`, `GET /items`, `GET /items/:id`, with tests
- [x] Secure URL ingestion: SSRF protection, redirect validation, Cheerio extraction, duplicate detection
