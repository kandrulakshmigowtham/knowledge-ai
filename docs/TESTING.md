# Testing

Three layers, each answering a different question.

| Layer | Question it answers | Needs |
|---|---|---|
| Unit and API tests (mocks at the edges) | Is each piece of logic correct, including every error path? | nothing running |
| Integration tests (real PostgreSQL with pgvector) | Do the SQL, the vector index and the transactions behave as designed? | Docker with the database |
| End-to-end check (`npm run e2e`) plus a manual walkthrough | Does the whole system work with a real Ollama and a real browser? | Docker, Ollama, backend running |

Tests never call the internet or Ollama. External boundaries (the website being fetched, Ollama, DNS) are replaced by fakes, so a test result does not depend on the network or on how fast the CPU answers. What the fakes cannot prove is covered by the end-to-end check and the manual steps below.

## Running everything

```powershell
# Backend: unit and API tests (integration tests are skipped without a database)
cd backend
npm test

# Backend: the same plus the integration tests (Docker database must be running)
$env:TEST_DATABASE_URL = "postgresql://knowledge:knowledge_dev_password@localhost:5432/knowledge_ai"
npm test
Remove-Item Env:TEST_DATABASE_URL

# Frontend
cd ..\frontend
npm test
npm run lint
npm run build
```

The integration tests create a temporary schema, run the real migrations inside it and drop it afterwards, so they never touch your saved data.

### Coverage

```powershell
cd backend
npm run test:coverage      # needs TEST_DATABASE_URL set to include the repositories
cd ..\frontend
npm run test:coverage
```

Reports are printed in the terminal and written to `coverage/` (not committed). `server.js` (start-up and shutdown) and the API wrapper `api.js` are not unit tested; the end-to-end check exercises both.

### End-to-end check

Start Docker, Ollama and the backend (`npm run dev` in `backend`), then in another terminal:

```powershell
cd backend
npm run e2e
```

It uses only the HTTP API, like the frontend. It saves one note, waits for it to be embedded, searches and asks questions about it, checks the error responses (validation, blocked addresses, unknown routes, no internal details in errors), deletes what it created and exits with code 1 if any check fails. To include a real web page and the duplicate check:

```powershell
$env:E2E_URL = "https://en.wikipedia.org/wiki/PostgreSQL"; npm run e2e; Remove-Item Env:E2E_URL
```

Other settings: `E2E_API_URL` (default `http://localhost:3001`), `E2E_TIMEOUT_MS` (default 180000), and `E2E_NOTE`, `E2E_QUESTION`, `E2E_FACT`, `E2E_UNRELATED` to use different test text.

## What is covered, by requirement

### Backend

| Area | Test files |
|---|---|
| Ingestion validation | `ingest.test.js`, `middleware.test.js` |
| Note ingestion | `ingest.test.js`, `items.test.js`, `integration/chunks.integration.test.js` |
| URL ingestion and extraction | `ingest.test.js`, `urlFetcher.test.js`, `contentExtractor.test.js` |
| SSRF protection | `ssrf.test.js`, `ipAddress.test.js`, `urlFetcher.test.js` |
| Fetch errors (timeout, size, redirects, status codes, content type) | `urlFetcher.test.js` |
| Background processing, retries, stale jobs | `worker.test.js`, `processing.test.js`, `integration/jobs.integration.test.js` |
| Chunking | `chunker.test.js`, `processing.test.js` |
| Embeddings | `embedding.service.test.js`, `ollama.client.test.js`, `vector.test.js`, `processing.test.js` |
| Vector storage and retrieval | `search.service.test.js`, `search.test.js`, `integration/chunks.integration.test.js` |
| Question answering endpoint (including cancelling and the limit on simultaneous questions) | `query.test.js`, `query.service.test.js`, `prompt.test.js`, `concurrencyLimit.test.js`, `ollama.client.test.js` |
| Host check, network exposure | `hostGuard.test.js`, `app.test.js`; the end-to-end check |
| Statistics and AI health | `stats.test.js`, `aiHealth.test.js` |
| Error handling, no leaked internals | `app.test.js`, `middleware.test.js`, and the error cases in each endpoint test |

### Frontend (React Testing Library, API module mocked)

| Area | Test files |
|---|---|
| Routing and navigation | `utils/routes.test.js`, `App.test.jsx`, `components/components.test.jsx` |
| Dashboard | `pages/DashboardPage.test.jsx` |
| Add knowledge (validation, success, duplicate, errors) | `pages/AddKnowledgePage.test.jsx` |
| Library (search, filters, pagination, delete) | `pages/LibraryPage.test.jsx` |
| Item page (retry, delete, 404, live status) | `pages/ItemDetailPage.test.jsx` |
| AI Assistant (answer, sources, cancel, errors, state kept) | `pages/AssistantPage.test.jsx` |
| Data loading and polling | `hooks/useFetch.test.jsx`, `hooks/useDebouncedValue.test.jsx` |
| Error messages, formatting, link safety | `utils/errors.test.js`, `utils/format.test.js`, `components/ErrorBoundary.test.jsx` |

## Do the tests test anything?

Passing tests prove little if they cannot fail. During development, behaviours were deliberately broken and the matching tests were checked to fail (for example the URL scheme check, resetting to page one when a filter changes, cited sources listed first, cancelling a request when the screen is left, keeping the answer after navigating away). Several real bugs were found by running the real thing rather than the tests, and each now has a test: the search command dropping its first word, a relevance threshold that let an unrelated question through, an assistant that lost its answer after opening a source.

## Manual walkthrough (real browser, real Ollama)

1. Dashboard: backend and Ollama show as running, statistics match the library.
2. Add a note, then a web page. Status moves from Queued to Processing to Ready without a reload.
3. Save the same web page again: reported as already saved with a link to it. Try `example.com` (no `https://`), an empty note, and `http://localhost:3001/health` (blocked).
4. Library: search by title, filter by status and type, delete with confirmation.
5. Stop Ollama, add a note: it becomes Failed with a reason. Start Ollama, press Retry: it becomes Ready.
6. AI Assistant: a question about saved text gives an answer with cited sources and their passages; an unrelated question says there is not enough information; open a source and press Back: the answer is still there; Cancel works; with Ollama stopped a clear error appears.
7. Stop the backend: every screen shows a clear message instead of a blank page; restart it and press Try again.

## Recorded results

Run on the development machine (Windows 11, i5-1135G7, 16 GB RAM, CPU only) on 2026-12-25, with Ollama 0.40.25, `nomic-embed-text` and `llama3.2:3b`.

| Check | Result |
|---|---|
| Backend tests, no database | 372 passed, 34 integration tests skipped |
| Backend tests with the database | 406 passed |
| Backend coverage (with database) | 89.2 % statements, 91.0 % branches, 90.6 % functions |
| Frontend tests | 139 passed |
| Frontend lint and production build | no errors |
| Frontend coverage | 93.8 % statements, 94.7 % branches, 98.0 % lines |
| End-to-end check against the real system | 22 of 23 checks passed. The one failure was in the check itself (it assumed the Wikipedia page had never been saved; it had been, so the backend correctly answered 409). Fixed so a page that is already saved is checked and left in place |

After the security review (2026-12-26), re-run on the same machine:

| Check | Result |
|---|---|
| Backend tests, no database | 429 passed, 34 integration tests skipped |
| Backend tests with the database | 463 passed |
| End-to-end check, with `E2E_URL` set | 28 of 28 checks passed |

Coverage was not measured again after the security review; the figures above are from the earlier run.

What the end-to-end run measured with the real models: a saved note was embedded in 3 s; a related question scored 0.89 in search; the first answer took 17 s (model loading) and the next 2.4 s; the answer was "The office coffee machine on floor 4 is called Brewster [1]."; an unrelated question was refused without calling the model.

Lowest coverage and why: `server.js`, `database/migrate.js` and `database/check.js` are start-up and command-line code (0 % in unit tests; start-up is exercised by the end-to-end check and the migration runner by every integration run); `knowledgeItems.repository.js` is at 68 % because some of its list and filter branches are only reached through the running API; the frontend `api.js` wrapper is mocked in the screen tests.

## Known limits of the test suite

- The AI model's wording is not deterministic. The end-to-end check asserts that an answer exists, cites the right source and mentions the fact, and that an unrelated question is refused, but a different model could phrase the answer differently.
- Relevance (`SEARCH_MIN_SCORE`) was calibrated on a handful of real questions, not a benchmark set.
- The end-to-end check assumes the library contains nothing about the unrelated question (by default, sourdough bread). If it does, that one check reports it as answered.
- Load behaviour (many users, large libraries) is not tested. See the README for what is expected to break at scale.
- The browser walkthrough is manual; there is no automated browser test.
