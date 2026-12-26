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

### Asynchronous processing (job queue)
- No message broker: a PostgreSQL table (`ingestion_jobs`) is the queue and an in-process worker polls it (every 1 s by default). Saving an item and creating its job happen in one transaction, so an item can never be saved without a job
- Claiming uses `UPDATE ... WHERE id = (SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1)`, so two workers can never take the same job. Tested with 10 parallel claims for 5 jobs against a real PostgreSQL
- Job and item statuses: `pending` -> `processing` -> `completed` or `failed`. While a failed attempt waits for its retry, the item goes back to `pending` and shows the reason in `error_message`
- Retries: up to 3 attempts, waiting 5 s then 10 s (doubling). Errors marked non-retryable (item deleted, item has no content) fail immediately. A partial unique index allows one active job per item
- What the user sees: only messages written on purpose (`JobError`, `AppError`) are stored in `error_message`; any other error becomes "Processing failed. Please try again later." and the detail stays in `ingestion_jobs.last_error` and the logs
- Crash recovery: jobs stuck in `processing` longer than 10 minutes are re-queued (or failed if attempts are used up). At startup the worker re-queues anything left in `processing` straight away, which assumes a single backend instance (documented limitation)
- The worker runs one job at a time, skips polling while a long job is running, and graceful shutdown waits for the job in progress before closing the database pool
- `POST /ingest` now returns 202 Accepted. New endpoints: `DELETE /items/:id` (chunks and jobs are removed by cascade) and `POST /items/:id/retry` (failed items only; 409 otherwise)
- `processItem` currently only checks that the item exists and has content. Chunking (Stage 8) and embeddings (Stage 10) plug in there. Items marked `completed` before Stage 10 have no vectors yet, so Stage 10 adds a re-index step
- Migration 003 also queues items saved in Stages 5-6 that were still `pending`
- Tests: worker logic with fakes (retry delays, permanent failure, error hiding, DB failures, shutdown); `tests/integration/jobs.integration.test.js` runs the queue SQL against a real PostgreSQL in a temporary schema when `TEST_DATABASE_URL` is set, and is skipped otherwise

### Text chunking
- Each item's text is split into chunks of at most 1000 characters (about 250 tokens) with 150 characters of overlap. One embedding per whole article would blur every topic together; small focused chunks match a question precisely, and the top few still fit in the small local model's prompt on a CPU-only machine (5 chunks is about 5000 characters)
- The splitter (`utils/chunker.js`) prefers natural boundaries in this order: blank line (paragraph), line break, sentence end, word. Only text with no usable boundary (a very long unbroken string) is cut at a fixed length, and never between the two halves of an emoji
- Overlap starts at a sentence boundary when it can, otherwise at a word boundary, so a chunk never begins in the middle of a word. It is only added where it fits inside the size limit
- Chunks are stored by the worker (`processItem`). Re-processing an item replaces its chunks in one transaction, so running it twice is safe and a search never sees half an old set and half a new one
- Migration 004 makes `knowledge_chunks.embedding` nullable: Stage 8 stores chunks, Stage 10 fills in the vectors. Searches must filter on `embedding IS NOT NULL`. A partial index finds chunks that still need an embedding
- Items completed before this stage have no chunks. The Stage 10 re-index step covers them
- The worker now backs off when the database fails (2 s, 4 s, 8 s ... up to 30 s) instead of logging an error every second. Found when migration 003 had not been applied yet and the log filled with identical errors
- Tests: chunker (size limit on several kinds of text, no words lost or reordered, overlap, boundaries, emoji, invalid options, 1 MB input); processing with mocked repositories; worker backoff with fake timers; `tests/integration/chunks.integration.test.js` against a real PostgreSQL (replace, rollback on failure, special characters, cascade delete, running twice)

### Local AI (Ollama)
- Ollama runs natively on Windows (not in Docker) and listens on `localhost:11434`. Models: `nomic-embed-text` for embeddings and `llama3.2:3b` for answers. The machine has no GPU, so everything runs on the CPU; the 1B variant of the chat model is the fallback if answers are too slow
- All access goes through one small client (`clients/ollama.client.js`) so timeouts and error messages are handled in one place. Failures become `OllamaError` (HTTP 503) with codes `OLLAMA_UNAVAILABLE`, `OLLAMA_TIMEOUT`, `OLLAMA_MODEL_MISSING` and `OLLAMA_BAD_RESPONSE`. The messages say what to do ("ollama pull <model>") and never include addresses or raw error text. They are not `JobError`s, so the worker retries them if Ollama is temporarily down
- Model names, address, vector size and timeouts are environment settings with defaults. `EMBEDDING_DIMENSIONS` (768) must match the `vector(768)` column; the check script fails with instructions if the model returns a different size, because a mismatch would otherwise show up later as a confusing database error
- `npm run ollama:check` verifies in order: Ollama is running, both models are installed, the embedding vector size matches, related sentences score higher than unrelated ones, and the chat model answers. It exits with code 1 and a fix on any failure
- The first request to each model is slow because the model is loaded into memory, so the default timeouts are generous (60 s embeddings, 180 s chat)
- Tests: the client with a fake `fetch` (requests, every error type, invalid responses, no leaking of addresses); the check script was also run against a fake Ollama server for the success, wrong-size, missing-model and not-running cases. Measured on the real machine (Ollama 0.40.25, CPU only): `nomic-embed-text` returns 768-number vectors, matching the database column; the first embedding call, including loading the model, took 3.2 s, and embedding 3 short texts afterwards took 0.1 s; related sentences scored 0.772 and unrelated ones 0.309 (cosine); the first reply from `llama3.2:3b`, including loading, took 11.4 s

### Embeddings and vector storage
- `processItem` now does three steps: chunk, embed every chunk, then replace the item's chunks. Embedding happens BEFORE anything is written, and the replace is one transaction, so a failed attempt (Ollama down, timeout, wrong vector size) leaves the item's previous chunks untouched and searchable
- Vectors are stored in `knowledge_chunks.embedding vector(768)` with the HNSW cosine index from migration 001. Embeddings are sent to PostgreSQL as text (`[0.1,0.2,...]`) and cast with `::vector`; `utils/vector.js` rejects non-finite numbers before they reach the database
- `nomic-embed-text` expects a task prefix: stored text is embedded as `search_document: <chunk>` and questions as `search_query: <question>` (`embedDocuments` / `embedQuery`). The prefix is added only when embedding; the stored chunk text stays exactly as written. Retrieval quality depends on using the same convention for both sides
- Chunks are embedded in batches of 16 per request. The service checks every returned vector against `EMBEDDING_DIMENSIONS`
- Failure handling: Ollama unreachable, timeout or bad response -> retried (5 s, 10 s). Model not installed, or wrong vector size -> fails immediately with a message saying how to fix it (retrying cannot help). Item deleted while it was being embedded -> fails immediately without writing anything
- Known behaviour: if Ollama is down while an already-completed item is re-indexed, the item is shown as `failed` (with the reason) even though its old chunks are still intact and searchable. Retrying it from the library fixes the status
- `npm run reindex` queues completed items that have no chunks or have chunks without vectors (everything saved before this stage); `npm run reindex -- --all` queues every completed item, needed after changing the embedding model or the chunk size. It only creates jobs; the running backend's worker processes them. Items that already have an active job are skipped
- Tests: embedding service with a fake client (prefixes, batching and order, size check, errors pass through); processing with every failure mode; vector formatting; integration tests against real PostgreSQL with pgvector (vector sizes, nearest-neighbour by cosine distance, wrong-size vector rejected with old chunks kept, reindex rules). The job queue integration test now uses fake embeddings so it does not need Ollama

### Semantic search
- `POST /search` takes `{ query, limit? }` (question 1 to 1000 characters, limit 1 to 20, default 5) and returns the closest chunks with their item (title, type, URL), chunk number, text and a similarity score. It is a building block for the answer endpoint and is also useful for debugging retrieval
- Pipeline: embed the question with the `search_query:` prefix, then one SQL query ordered by cosine distance (`embedding <=> $1::vector`, which uses the HNSW index) joined to the item. Only chunks that have a vector are searched. Score = 1 - cosine distance, so 1 means the same meaning and 0 unrelated
- Relevance threshold: matches below `SEARCH_MIN_SCORE` are dropped, so a question the saved content cannot answer returns an empty list instead of the least unrelated chunks. This is what lets the answer step say "not enough information" instead of inventing an answer from irrelevant text. `npm run search -- "question"` prints every candidate with its score so the value can be tuned from real data
- Ollama being down gives a 503 with `OLLAMA_UNAVAILABLE` and a message saying how to fix it
- Tests: search service (threshold boundary, rounding, default limit, errors), the endpoint (validation, shapes, 503, no internal details in 500s), and repository integration tests against real pgvector (ordering, limit, unembedded chunks never returned, wrong vector size rejected)

#### Threshold calibration (measured on the real machine, nomic-embed-text)
Best score per question against the saved Wikipedia article on RAG plus two short notes: "What is retrieval-augmented generation?" 0.821; "How does RAG reduce hallucinations?" 0.744; "What is pgvector used for?" 0.763 (the two pgvector notes; the loosely related RAG chunks scored 0.55 and below); unrelated "How do I bake sourdough bread?" 0.516 and "Who won the cricket world cup?" 0.528. With the first guess of 0.5 an unrelated question still returned a chunk. `SEARCH_MIN_SCORE` is now 0.6: about 0.07 above the highest unrelated score and 0.14 below the lowest relevant best match. Only five questions were measured, and very short keyword-style queries may score lower and be rejected too often, so the value is a setting rather than a constant

### Answering questions (RAG)
- `POST /query` takes `{ question, limit? }` (question 1 to 1000 characters; 1 to 8 context chunks, default 5) and returns `{ answer, answered, sources[] }` plus the model name and threshold in `meta`
- Steps: search (only chunks above the relevance threshold survive), then ask the chat model to answer from those chunks only, then clean up the citations
- No relevant chunk: the model is NOT called. It would only invent an answer, and skipping it also saves seconds of CPU time. The reply is HTTP 200 with `answered: false`, an explanatory message and no sources
- The prompt numbers the sources [1]..[n], tells the model to use only them, to cite every statement as [n], and to reply with the exact word `NOT_ENOUGH_INFORMATION` when the sources do not contain the answer. That reply becomes `answered: false` as well. Temperature is 0.1 and the context window is set to 4096 tokens so five chunks and the question always fit
- Citations are checked in code, not trusted: a marker that points at a source that was never given (the model made up a number) is removed from the answer. Every source returned has `cited: true/false`, so the interface can show the ones the answer used first. If the model cites nothing, the answer is still returned with all retrieved sources listed as not cited
- Prompt injection: saved pages are untrusted text. They are wrapped in `<sources>` tags, the instructions tell the model to treat them as information only, and `[n]` markers inside chunk text are rewritten as `(n)` so they cannot be mistaken for source numbers. A 3B model cannot be made fully immune to instructions hidden in a saved page; this reduces the risk and the answer is always shown next to the text it came from
- Ollama problems are reported as 503 with a message saying how to fix them (not running, too slow, model not installed); nothing internal is returned. Logs record the number of sources, how many were cited, whether it was answered and the time taken, not the question text
- Limitations: one question at a time with no conversation memory; answers on a CPU take roughly 10 to 60 seconds; requests are not queued or rate limited, and Ollama processes them one after another
- Tests: prompt building and citation parsing; the query service with fake search and chat (including invented citations, NOT_ENOUGH_INFORMATION, empty replies, errors); the endpoint (validation, shapes, 503 for every Ollama error, no internal details in 500s)

### Dashboard and knowledge library (frontend)
- Small additions to the API for the interface: `GET /stats` (items by status and type, chunk counts), `GET /health/ai` (is Ollama running, are both models installed; always answers 200 and never throws, so the dashboard can show a helpful hint) and `chunkCount` in `GET /items/:id`
- Screens: Dashboard (backend and Ollama status, statistics, five most recent items), Add Knowledge (note or web page), Library (title search, status and type filters, pagination, delete) and an item page (details, saved text, retry for failed items, delete). The AI Assistant screen comes in the next stage
- Routing uses the address hash (`#/library/<id>`) with a small hand-written router, so there is no extra dependency and refreshing or sharing an address works without server configuration. Unknown addresses show a "Page not found" screen
- Data loading goes through one hook, `useFetch`: it ignores answers for a request that is no longer wanted, keeps the last good data if a refresh fails, and polls every 3 s only while something is queued or processing, so statuses move from Queued to Processing to Ready without reloading the page
- Forms check the same limits as the backend (note 50,000 characters, title 200, address 2,048, http/https only) so mistakes are explained before anything is sent; the backend still validates everything again. A duplicate web page links to the item that already exists
- Deleting always asks "Delete permanently?" first. The library steps back a page when the last item of a page is deleted
- Saved text is rendered as plain text (never as HTML); source links are shown as links only for http and https addresses and open with `rel="noopener noreferrer"`. Error messages come from the API's `error.message`; a stopped backend gets a plain explanation, and nothing internal is ever shown. An error boundary shows a message instead of a blank page if a screen crashes
- The debounced title search sends one request after typing pauses (300 ms) instead of one per key press
- Tests (Vitest + React Testing Library, API module mocked): routing, error descriptions, formatting and URL safety, `useFetch` (stale answers, reload, failed refresh, polling and stopping), debounce, every screen (success, validation, duplicate, server and network errors, filters, pagination, delete confirm and cancel, retry, 404, polling), error boundary and app routing. To check the tests really test something, two behaviours were broken on purpose (URL scheme check, reset to the first page on filter change) and the matching tests failed.
- Checked by hand in the browser against the real backend and Ollama: dashboard status, saving a note and a web page, status moving to Ready without a reload, duplicate address, address validation, library search and filters, delete with confirmation, a failed item with Retry, backend stopped and restarted, unknown addresses and refresh on an item page. Two findings: (1) a web page that does not exist (HTTP 404) is rejected while saving ("The website responded with HTTP 404") and no item is created, so a Failed item with a Retry button only appears when processing itself fails, for example when Ollama is stopped; (2) closing the Ollama window from the tray does not necessarily stop its server, so the dashboard can stay green until the process is ended. The dashboard status is read when the page opens, not continuously

### AI Assistant screen (frontend)
- New screen `#/assistant` with a "AI Assistant" link in the menu. One question box (up to 1000 characters, checked before sending), `Ask` button or Ctrl + Enter; a plain Enter adds a new line
- The answer is written on a CPU and can take a minute, so the request waits up to 5 minutes (the other calls wait 15 to 30 s). While waiting the page shows a message with a running seconds counter and a Cancel button; the form is locked so two questions cannot overlap. Cancelling, or leaving the screen, aborts the request (`AbortController`), and an answer that arrives after a cancel is ignored
- The answer is shown as plain text with `[1]`-style markers turned into small badges (never inserted as HTML). Under it, "Sources used" lists the passages the answer cited, then "Also retrieved" lists the rest. Each source shows its number, the item title (a link to the item page), type, which part of the item it came from, the match percentage, the passage itself and, for web pages, the original address (shown as a link only for http and https)
- When the saved knowledge does not contain the answer, the backend replies `answered: false`; the screen shows a "Not enough information" box instead of an answer, with no invented sources
- Errors: Ollama stopped, model missing, answer too slow, backend unreachable all show the backend's own plain-language message with a "Try again" button, and the question stays in the box
- The last question and answer are kept in `sessionStorage` (for as long as the browser tab is open), so opening a source and pressing Back does not wipe them. Found while testing by hand: the first version lost both. Stored data is validated when read and ignored if it has the wrong shape; a browser that refuses to store anything only means the screen forgets. A "Clear" button removes the question, the answer and the stored copy
- Test setup now sets `IS_REACT_ACT_ENVIRONMENT`, which removes the "not configured to support act(...)" warnings that appeared in the Stage 13 test output
- Tests: 31 new (answer and source rendering, cited sources first, not-enough-information, text never rendered as markup, safe links, validation, Ctrl + Enter, waiting message and clock, cancel, stale answer ignored, cancel on leaving the screen, answer kept after leaving and returning, Clear, bad stored data, storage refused, each Ollama error, retry, replacing an old answer, routing and menu). Three behaviours were broken on purpose (cited-first ordering, ignoring a cancelled answer, cancelling on unmount) and the matching tests failed. Frontend total 139 passing. Not yet checked: the screen in a real browser with real Ollama answers

### Testing and end-to-end verification
- `npm run e2e` (`backend/scripts/e2e.js`) checks a RUNNING system over HTTP only: health, Ollama readiness, refusal of bad requests (empty note, invalid JSON, oversized note, `localhost` and cloud-metadata addresses, a non-http address, empty question, unknown route and item) with clean error bodies, a note saved and embedded for real, listing and statistics, semantic search for a related and an unrelated question, a question answered with a cited source that contains the expected fact, an unrelated question that is refused, optional real web page and duplicate (`E2E_URL`), and deletion. Everything it creates is deleted, also when a check fails. Exit code 1 on any failure
- The script itself was tested: against a real pgvector database with a stand-in Ollama server all 22 checks passed; it was then run with a wrong expected fact, with Ollama stopped and with the backend stopped, and failed with a clear message each time. Real-machine results are in `docs/TESTING.md` (Recorded results)
- First run on the real system: 22 of 23 checks passed. The one failure was a flaw in the script, not in the app: with `E2E_URL` set to the Wikipedia page saved back in the URL stage, the backend correctly answered 409 DUPLICATE_URL and the script expected 202. The script now treats an already-saved page as already fetched, checks it, runs the duplicate check and never deletes it (it is the user's data). Measured with the real models: embedding 3 s, related search score 0.89, first answer 17 s, warm answer 2.4 s
- The frontend test output still showed "not wrapped in act(...)" warnings in `App.test.jsx` (the dashboard was still loading when a test moved to another screen). Not reproducible in the sandbox, timing dependent. Fixed by waiting for the dashboard's four requests to finish before navigating
- `npm audit` after adding the coverage tool: 16 findings in the backend. 9 are in production dependencies and all belong to the Cheerio chain already assessed in the URL stage. The 2 critical ones (`vitest`, `tinypool`) and the moderate ones (`glob`, `minimatch`) are in the test tooling only and are not part of the running application. To be handled in the security review
- `test:coverage` scripts for both projects (`@vitest/coverage-v8`, same version as Vitest), reports written to `coverage/` which is git-ignored
- `docs/TESTING.md` maps each required test area to the files that cover it, explains what the fakes cannot prove, and lists the manual walkthrough
- Frontend test fixtures used `database: "connected"` but the real `/health` returns `"up"`; fixed so the tests use the real shape

### Security and quality review
Full write-up in `docs/SECURITY.md`. The review read every request path against the spec's security requirements, probed the running backend with malformed input (all handled with clean errors) and audited the dependencies. Findings and fixes:
- The API listened on every network interface although the app has no login. Confirmed (answered on the machine's network address), fixed: it now listens on `127.0.0.1` (`HOST`), refused on the network address afterwards
- DNS rebinding: added a Host header check (`ALLOWED_HOSTS`, default `localhost`, `127.0.0.1`, `[::1]`), `403 HOST_NOT_ALLOWED` otherwise
- Prompt: text inside a saved page could close the `<sources>` fence. Fence tags are now stripped from titles and passages, repeatedly (a tag nested inside a tag is also handled)
- Pressing Cancel in the assistant did not stop the model: the backend kept working. The client closing the connection now aborts the call to Ollama. Verified against a deliberately slow stand-in server: the model connection was closed before it finished and the backend logged it
- No limit on simultaneous questions: added `QUERY_MAX_CONCURRENT` (default 2), the next one gets `429 ASSISTANT_BUSY`; abandoned questions free their place at once. Verified with three parallel requests (200, 200, 429)
- Backend test tool upgraded from Vitest 3.2.7 to 5.1.2 (same as the frontend). Removes the 2 critical and the moderate advisories that only concerned test tooling; `npm audit` 16 findings to 9
- The remaining 9 are all the Cheerio chain, no fix exists upstream (Cheerio 1.2.0 is the latest and still depends on them; the automatic fix downgrades to 0.22). Mitigations and the remaining effect are in `docs/SECURITY.md`
- Tests added: 57 backend tests (prompt fence in 11 variants, cancellation and the limiter at endpoint level, the limiter alone, the Host check including every route, Ollama call cancellation). Each fix was also broken on purpose and its tests failed (12 failures for the three behavioural fixes, 2 for the Host check)
- End-to-end check extended with four checks (security headers, foreign origin not allowed, oversized body 413, rebound Host 403); 26 checks in total
- In the sandbox, running the database tests while a backend used the same in-memory database made them fail randomly (the stand-in database shares one session between all connections). Not a problem of the code; confirmed by 6 stable runs with the backend stopped. With the real PostgreSQL the tests use a private schema
- Results on the real machine: backend 429 passed, 34 integration tests skipped without the database (463 tests, all passed with it). `npm audit --omit=dev`: 9 findings, all the Cheerio chain. End-to-end check **28 of 28** with `E2E_URL` set (answer "The office coffee machine on floor 4 is called Brewster [1].", 12 s cold, 1.7 s warm, search score 0.8913)
- Network exposure re-checked: `http://localhost:3001/health` answered 200; the machine's two network addresses refused the connection
- Cancel on the real system: the backend logged that the request was aborted and that the model call was cancelled (6.9 s), and Ollama's CPU time stayed flat for 65 s afterwards. Limitation of this measurement: the model was probably still loading when Cancel was pressed, so stopping in the middle of generating text was not measured separately
- Secrets check: no `.env` tracked and none ever committed; searching the history for the database password finds it only in `.env.example`, `backend/.env.example`, `docker-compose.yml`, the docs and deliberate test strings (the default local development password and test data)
- Commit `ef76763`

### Documentation and submission check
- Wrote the README with every section the specification asks for, plus project structure and troubleshooting. Commands are given for Windows PowerShell with macOS/Linux variants
- Wrote `docs/ARCHITECTURE.md` (component, ingestion, question and data-model diagrams in Mermaid) and `docs/API.md` (every endpoint, examples, error codes and limits). Facts were taken from the code, not from memory
- Two comments in the code were out of date (a note about URL ingestion "in a later stage" and a misplaced explanation of `SEARCH_MIN_SCORE`); corrected, no behaviour change
- Recorded the Stage 16 results in this log and in `docs/TESTING.md`

## Progress
- [x] Environment checked
- [x] Repository created
- [x] Frontend (Vite, React, Tailwind, Axios) and backend (Express) scaffolded, `/health` connected
- [x] Removed unused Vite template files
- [x] Postgres + pgvector in Docker, schema migration, DB connection pool
- [x] Express foundation: config, logging, validation middleware, error handling, graceful shutdown, first tests
- [x] Text-note ingestion: `POST /ingest`, `GET /items`, `GET /items/:id`, with tests
- [x] Secure URL ingestion: SSRF protection, redirect validation, Cheerio extraction, duplicate detection
- [x] Asynchronous ingestion: job table, worker with retries and crash recovery, statuses, delete and retry endpoints
- [x] Text chunking: paragraph/sentence-aware splitter with overlap, chunks stored per item, worker backs off on database errors
- [x] Ollama client, settings and `npm run ollama:check` (real installation and model downloads done by hand)
- [x] Embeddings with nomic-embed-text, vectors stored in pgvector, re-index command for earlier items
- [x] Semantic search endpoint with relevance threshold (threshold to be tuned on real scores)
- [x] `POST /query`: answers from saved sources only, with checked citations and a not-enough-information path
- [x] React dashboard and library: status, statistics, add note/web page, search and filters, item page with retry and delete, live status updates
- [x] AI Assistant screen: ask questions, answer with cited sources and passages, cancel, not-enough-information and error states
- [x] End-to-end check script, coverage commands and testing document (results on the real machine recorded after the run)
- [x] Security and quality review: network exposure, Host check, prompt fence, real cancellation, limit on simultaneous questions, dependency audit, security document
- [x] README, architecture and API documentation, final submission check
