# KnowledgeAI

A personal AI knowledge inbox that runs entirely on your own computer. Save text notes and web pages, then ask questions in plain language. Answers are written by a local language model, only from what you saved, and every answer shows the sources and passages it came from.

No cloud services, no API keys, no paid APIs: PostgreSQL with pgvector stores the data and Ollama runs the models.

## Contents

1. [Features](#features)
2. [Tech stack](#tech-stack)
3. [Architecture](#architecture)
4. [Prerequisites](#prerequisites)
5. [Installation and first start](#installation-and-first-start)
6. [Configuration](#configuration)
7. [Using the app](#using-the-app)
8. [API](#api)
9. [How the RAG pipeline works](#how-the-rag-pipeline-works)
10. [Design decisions](#design-decisions)
11. [Error handling](#error-handling)
12. [Security](#security)
13. [Testing](#testing)
14. [Project structure](#project-structure)
15. [Troubleshooting](#troubleshooting)
16. [Limitations](#limitations)
17. [What breaks at scale](#what-breaks-at-scale)
18. [Production improvements](#production-improvements)
19. [Further documentation](#further-documentation)

## Features

- Save plain-text notes and website addresses. For an address, the server downloads the page, removes navigation and scripts and keeps the readable text.
- Background processing: every item is split into chunks, embedded and stored without blocking the request. Status is shown as Pending, Processing, Completed or Failed, with retry for failed items.
- Semantic search over everything saved (meaning, not just keywords).
- AI Assistant: ask a question, get an answer with numbered citations. Each citation links to the saved item and shows the exact passage used. If the saved material does not contain the answer, the assistant says so instead of guessing.
- Dashboard (counts, status, whether the database and the AI models are ready), Add Knowledge, Knowledge Library (search, filters, item detail, delete) and AI Assistant.
- Protection against server-side request forgery (SSRF) when fetching web pages, request validation, size limits, structured logs and clean error responses.

## Tech stack

| Part | Technology |
|---|---|
| Frontend | React 19, Vite, JavaScript, Tailwind CSS v4, Axios, React Hooks |
| Backend | Node.js, Express 5, Zod, Pino, Helmet, CORS, Cheerio, undici |
| Database | PostgreSQL 17 with the pgvector extension (Docker image `pgvector/pgvector:pg17`) |
| AI | Ollama (local): `nomic-embed-text` for embeddings (768 dimensions), `llama3.2:3b` for answers |
| Tests | Vitest, Supertest, React Testing Library, jsdom |

## Architecture

```mermaid
flowchart LR
  U[Browser<br/>React app] -->|HTTP JSON| A[Express API]
  A --> DB[(PostgreSQL<br/>+ pgvector)]
  A -->|fetch pages<br/>SSRF-protected| W[Websites]
  A -->|embeddings and chat| O[Ollama<br/>local models]
  WK[Background worker<br/>same process] --> DB
  WK --> O
```

The API follows the layering routes → validators and middleware → controllers → services → repositories, and all SQL lives in the repositories. A background worker inside the same Node process takes jobs from a table in PostgreSQL. The full set of diagrams (ingestion, query, data model) is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Prerequisites

Install these first. Nothing else is needed.

| Tool | Version | Check with |
|---|---|---|
| Node.js | 20 or newer (developed on 26) | `node --version` |
| npm | comes with Node | `npm --version` |
| Docker Desktop (or Docker Engine with Compose v2) | any recent | `docker --version` |
| Ollama | 0.5 or newer (developed on 0.40) | `ollama --version` |
| Git | any recent | `git --version` |

Hardware: the models run on the CPU if you have no GPU. About 16 GB of RAM is comfortable, 8 GB is the practical minimum. Disk: about 3 GB for the two models.

## Installation and first start

Run all commands from the repository folder. Commands are for Windows PowerShell; macOS and Linux differences are marked.

### 1. Get the code

```powershell
git clone https://github.com/kandrulakshmigowtham/knowledge-ai.git
cd knowledge-ai
```

### 2. Start the database

Make sure Docker Desktop is running, then:

```powershell
docker compose up -d
docker compose ps
```

`docker compose ps` should show `knowledge-ai-postgres` as `healthy` after a few seconds. The database is only reachable from this computer (`127.0.0.1:5432`).

### 3. Install and start the models (Ollama)

Start Ollama (on Windows and macOS the desktop app starts it; on Linux run `ollama serve` in another terminal), then download the two models once:

```powershell
ollama pull nomic-embed-text
ollama pull llama3.2:3b
```

### 4. Configure and install the backend

```powershell
cd backend
Copy-Item .env.example .env          # macOS/Linux: cp .env.example .env
npm install
npm run db:migrate
npm run ollama:check
```

`db:migrate` creates the tables. `ollama:check` prints whether Ollama is reachable and both models are installed. The defaults in `.env.example` work with the Docker setup above without changes.

### 5. Start the backend

```powershell
npm run dev
```

It listens on `http://localhost:3001`. Check it from another terminal:

```powershell
Invoke-WebRequest -UseBasicParsing http://localhost:3001/health   # macOS/Linux: curl http://localhost:3001/health
```

Expected: `{"data":{"status":"ok","database":"up",...}}`.

### 6. Configure, install and start the frontend

In a second terminal, from the repository folder:

```powershell
cd frontend
Copy-Item .env.example .env          # macOS/Linux: cp .env.example .env
npm install
npm run dev
```

Open **http://localhost:5173** (use `localhost`, not `127.0.0.1`: the API only allows that origin and host name by default, see [Configuration](#configuration)).

The Dashboard shows the database and AI status. The first question after starting Ollama is slow (about 15 to 20 seconds on a CPU) because the model is loaded into memory; later ones take a few seconds.

### Stopping

Press `Ctrl+C` in the two terminals. `docker compose stop` stops the database and keeps the data; `docker compose down -v` also deletes it.

## Configuration

Environment files are never committed. Only the `.env.example` templates are.

**Root `.env.example`** (optional, used by `docker-compose.yml`): `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`. Without a root `.env` the defaults (`knowledge`, `knowledge_dev_password`, `knowledge_ai`) apply. If you change them, change `DATABASE_URL` in `backend/.env` to match. The default password is for local development only.

**`backend/.env`**

| Variable | Default | Meaning |
|---|---|---|
| `NODE_ENV` | development | `development`, `test` or `production` |
| `HOST` | 127.0.0.1 | Address the API listens on (only this computer) |
| `PORT` | 3001 | API port |
| `CORS_ORIGIN` | http://localhost:5173 | The one browser origin allowed to call the API |
| `ALLOWED_HOSTS` | localhost,127.0.0.1,[::1] | Host names the API answers to (DNS rebinding defence) |
| `LOG_LEVEL` | info | pino level |
| `JSON_BODY_LIMIT` | 1mb | Maximum request body |
| `DATABASE_URL` | postgres URL for the Docker database | Connection string |
| `WORKER_ENABLED` | true | Run the background worker in this process |
| `WORKER_POLL_INTERVAL_MS` | 1000 | How often the worker looks for jobs |
| `JOB_MAX_ATTEMPTS` | 3 | Tries per item before it is marked Failed |
| `JOB_RETRY_BASE_SECONDS` | 5 | Base of the retry back-off |
| `JOB_LOCK_TIMEOUT_SECONDS` | 600 | A job running longer than this is treated as crashed and re-queued |
| `OLLAMA_BASE_URL` | http://localhost:11434 | Where Ollama runs |
| `OLLAMA_EMBEDDING_MODEL` | nomic-embed-text | Embedding model |
| `OLLAMA_CHAT_MODEL` | llama3.2:3b | Chat model |
| `EMBEDDING_DIMENSIONS` | 768 | Must match the model and the `vector(768)` column |
| `OLLAMA_EMBED_TIMEOUT_MS` | 60000 | Embedding call timeout |
| `OLLAMA_CHAT_TIMEOUT_MS` | 180000 | Answer timeout |
| `QUERY_MAX_CONCURRENT` | 2 | Questions answered at once; more get 429 |
| `SEARCH_MIN_SCORE` | 0.6 | Minimum cosine similarity for a chunk to count as relevant |

**`frontend/.env`**: `VITE_API_BASE_URL` (default `http://localhost:3001`).

The backend validates its configuration with Zod at start-up and refuses to run with a clear message when something is wrong.

Changing the embedding model to one with a different number of dimensions needs a new migration for the `vector(768)` column and a re-index (`npm run reindex`).

## Using the app

1. **Add Knowledge**: choose *Note* (optional title, text up to 50,000 characters) or *Web page* (an http/https address). Notes are accepted at once. For a web page the server downloads and reads the page while you wait (up to 15 seconds); a page that cannot be fetched, is not HTML or text, or answers with an error is rejected with an explanation and nothing is saved. Saving the same address twice is refused with a link to the existing item.
2. **Library**: every item with its status. It refreshes by itself while items are Pending or Processing. Filter by status or type, search titles, open an item to see the full content and chunk count, retry a Failed item or delete it (its chunks are deleted with it).
3. **AI Assistant**: type a question and press Ask. The answer cites sources as [1], [2]; each source card shows title, similarity score and the passage, and links to the item. Cancel stops a question in progress and also stops the model on the server. The last answer stays visible if you open a source and come back.
4. **Dashboard**: totals, status breakdown and whether the database and both models are ready.

Try it: save a note such as "The office coffee machine on floor 4 is called Brewster", wait until it shows Completed, then ask "What is the coffee machine called?". Ask something unrelated (for example about sourdough bread) and the assistant answers that the saved material does not contain it, without calling the model.

Items that were saved while Ollama was stopped end as Failed with the reason; start Ollama and press Retry.

## API

Base URL `http://localhost:3001`. Success responses are `{ "data": ... }` (lists also have `meta`); errors are `{ "error": { "code", "message", "details?" } }`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/ingest` | Save a note or a web page (202, processed in the background) |
| GET | `/items` | List items (`limit`, `offset`, `status`, `sourceType`, `q`) |
| GET | `/items/:id` | One item with full content and chunk count |
| DELETE | `/items/:id` | Delete an item and its chunks (204) |
| POST | `/items/:id/retry` | Re-queue a Failed item (202) |
| POST | `/search` | Semantic search, returns chunks with scores |
| POST | `/query` | Ask a question, returns the answer and its sources |
| GET | `/stats` | Counts for the dashboard |
| GET | `/health` | Liveness and database check |
| GET | `/health/ai` | Ollama and model status |

Example:

```powershell
$body = '{"type":"note","title":"Coffee","content":"The office coffee machine on floor 4 is called Brewster."}'
Invoke-RestMethod -Method Post -Uri http://localhost:3001/ingest -ContentType 'application/json' -Body $body

$q = '{"question":"What is the coffee machine called?"}'
Invoke-RestMethod -Method Post -Uri http://localhost:3001/query -ContentType 'application/json' -Body $q
```

All request and response shapes, limits and error codes are in [docs/API.md](docs/API.md).

## How the RAG pipeline works

RAG (retrieval-augmented generation) means the model does not answer from memory; it is first given the relevant passages from your own data and told to answer only from them.

**Indexing** (background, per item)
1. Text is normalised and split into chunks of about 1000 characters with 150 characters of overlap.
2. Each chunk is converted into a 768-number vector by `nomic-embed-text` (with the model's `search_document:` prefix) in batches of 16.
3. Chunks and vectors are written in one step, so a failure part-way never leaves an item with half its chunks. When an item is re-processed the old chunks stay until the new ones are ready.

**Answering** (`POST /query`)
1. The question is embedded (with the `search_query:` prefix).
2. PostgreSQL returns the nearest chunks by cosine distance (HNSW index). Chunks scoring below `SEARCH_MIN_SCORE` are dropped.
3. If nothing is relevant the model is not called and the response says it could not answer (`answered: false`).
4. Otherwise the best chunks (default 5, at most 8) are put into a prompt inside a `<sources>` block, numbered, with strict instructions: answer only from the sources, cite with [n], reply `NOT_ENOUGH_INFORMATION` if the answer is not there.
5. The answer is checked: citation numbers that do not exist are removed, and a "not enough information" reply becomes `answered: false`. The response lists every retrieved source with a `cited` flag so the UI can show which passages the answer relied on.

The model runs with a low temperature (0.1), a 4096-token context and a 600-token answer limit.

## Design decisions

**Chunking.** About 1000 characters (roughly 200 words) is small enough that one chunk is about one idea, so the embedding is focused, and large enough to keep a complete thought for the model. The splitter prefers natural boundaries in this order: paragraph, line, sentence, word, and only as a last resort cuts inside a word. 150 characters of overlap, started on a boundary, keep a sentence that straddles two chunks findable from both.

**Vector storage.** pgvector inside the same PostgreSQL that holds the items, rather than a separate vector database. One system to run and back up, chunks and vectors are deleted together with the item (foreign key with `ON DELETE CASCADE`), similarity search can be combined with ordinary SQL, and it is more than enough for a single-user library. An HNSW index with `vector_cosine_ops` gives fast approximate search. The cost is that very large collections would eventually favour a dedicated engine (see [What breaks at scale](#what-breaks-at-scale)).

**Background jobs in PostgreSQL.** A jobs table claimed with `FOR UPDATE SKIP LOCKED`, three attempts with growing delays, and recovery of jobs whose worker died. This avoids running a message broker for a single-user tool and keeps the queue transactional with the data.

**Relevance threshold.** Cosine similarity scores were measured on the real model: unrelated questions reached at most 0.53, the weakest relevant best match was 0.74, so 0.6 separates them. It is configurable.

**Local models.** `llama3.2:3b` is small enough for a CPU-only laptop. The trade-off is answer quality: it is good at extracting stated facts and weaker at reasoning across many passages.

## Error handling

- Every request body, query string and path parameter is validated with Zod; failures return `400 VALIDATION_ERROR` with per-field details.
- All errors pass through one handler and use the same shape. Known errors carry a code and a safe message; anything unexpected becomes a generic `500 INTERNAL_ERROR`. Stack traces and internals are logged, never sent to the client.
- Web page problems are specific: `INVALID_URL`, `URL_BLOCKED`, `HOST_NOT_FOUND`, `FETCH_TIMEOUT`, `FETCH_FAILED`, `TOO_MANY_REDIRECTS`, `CONTENT_TOO_LARGE`, `PARSE_FAILED`, `DUPLICATE_URL`.
- AI problems are reported as `503` with `OLLAMA_UNAVAILABLE`, `OLLAMA_TIMEOUT`, `OLLAMA_MODEL_MISSING` or `OLLAMA_BAD_RESPONSE`. During background processing these are retried; after the last attempt the item becomes Failed with a readable reason and a Retry button.
- The worker survives database outages (it backs off and continues) and the server shuts down gracefully on SIGINT/SIGTERM.
- Logs are structured JSON (pino) with a request id that is also returned in the `X-Request-Id` header. In development they are formatted by `pino-pretty`.

## Security

Summary; evidence and the review findings are in [docs/SECURITY.md](docs/SECURITY.md).

- **SSRF protection** for web pages: http/https only, no embedded credentials, `localhost`/`.local`/`.internal` refused, IP addresses checked in all notations (including IPv4 inside IPv6), every resolved address must be public, the check is repeated at connection time (DNS rebinding), redirects are followed manually (maximum 5) and each hop is re-validated, 15 s time limit, 2 MB response limit, content-type allow-list.
- **Network exposure**: the API and the database listen on `127.0.0.1` only. A Host-header allow-list returns 403 for other host names (DNS rebinding of the API itself), and CORS allows a single origin.
- **Input limits**: JSON body 1 MB, note 50,000 characters, URL 2048, question 1000, URL text 200,000 characters.
- **Prompt injection**: saved text is placed in a fenced `<sources>` block and the fence tags are stripped from titles and passages; the model is told to treat the block as data. This reduces but cannot eliminate the risk (see [Limitations](#limitations)).
- **Abuse limits**: at most 2 questions are answered at once (429 otherwise); a closed browser tab or Cancel stops the model call.
- **Secrets**: `.env` files are git-ignored; only `.env.example` templates are committed. No secrets are logged or returned.
- **Headers**: Helmet security headers on all responses.
- **Dependencies**: the frontend has no known vulnerabilities. The backend has 9 advisories, all in the Cheerio HTML parser chain, with no upstream fix (the latest Cheerio still depends on them). The effect and mitigations are written down in `docs/SECURITY.md`.

There is no authentication because the specification describes a single-user tool; the network restrictions above are what keep other machines out.

## Testing

```powershell
cd backend
npm test                 # unit and API tests (integration tests are skipped without the database)
npm run test:coverage

cd ../frontend
npm test
npm run test:coverage
npm run lint
npm run build
```

With the Docker database running, `npm test` in the backend also runs the integration tests against a private schema (about 460 tests in total). The frontend has about 140 tests. An end-to-end script runs the whole flow against the real running system (needs the backend, database and Ollama):

```powershell
cd backend
npm run e2e
```

Test layers, what is covered, results recorded on the development machine and the known limits of the suite are in [docs/TESTING.md](docs/TESTING.md).

## Project structure

```
knowledge-ai/
├── backend/
│   ├── src/
│   │   ├── app.js, server.js      Express app factory and start-up
│   │   ├── config/                environment validation, limits
│   │   ├── routes/ controllers/   HTTP layer
│   │   ├── validators/ middleware/ Zod schemas, errors, host guard, limiter
│   │   ├── services/              ingestion, URL fetch, extraction, embedding, search, query, chat
│   │   ├── repositories/          all SQL
│   │   ├── clients/               Ollama client
│   │   ├── worker/                background job worker
│   │   ├── database/              pool, migrations runner, migrations/*.sql
│   │   └── utils/                 chunker, SSRF checks, prompt builder, logger, errors
│   ├── scripts/                   ollama check, reindex, search CLI, end-to-end check
│   └── tests/                     unit, API and integration tests
├── frontend/
│   └── src/                       pages, components, hooks, services, tests
├── docs/                          architecture, API, security, testing, development log
├── docker-compose.yml             PostgreSQL + pgvector
└── .env.example                   database settings for Docker
```

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Backend fails with `ECONNREFUSED 127.0.0.1:5432` | The database is not running. Start Docker Desktop, then `docker compose up -d` |
| `Invalid environment configuration` at start | `backend/.env` is missing or wrong. Copy `.env.example` again and compare |
| Dashboard shows AI offline or models missing | Start Ollama and run both `ollama pull` commands; check with `npm run ollama:check`, then reload the page (the dashboard reads AI status on load) |
| First answer takes 15 to 20 seconds | The model is loading into memory on a CPU. Later answers are much faster |
| Items stay Failed | Ollama was unreachable or too slow. Start it and press Retry on the item |
| Browser shows a network or CORS error | Open the app as `http://localhost:5173`, not by IP address or another port, or change `CORS_ORIGIN` |
| `403 HOST_NOT_ALLOWED` | You called the API with a host name that is not in `ALLOWED_HOSTS` |
| Port 3001, 5173 or 5432 already in use | Stop the other program or change `PORT` / the compose port mapping and the matching settings |
| Web page rejected as blocked | The address points at a private or local network address; this is intended |
| Git prints "LF will be replaced by CRLF" | Harmless line-ending notice on Windows |
| Answers are poor | The 3B model is small. Use a larger one: `ollama pull llama3.1:8b` and set `OLLAMA_CHAT_MODEL` (needs more RAM, slower on CPU) |

## Limitations

- Single user, no login. Anyone who can reach the API can read and delete everything; it is bound to the local machine for that reason.
- Pages that need JavaScript to show their content (single-page apps) cannot be read, because the server downloads HTML only. Pages behind a login, PDFs and images are not supported.
- A web page is fetched once; it is not re-checked for changes.
- Answer quality depends on the small local model. It can still misread a passage or answer imprecisely, which is why the sources are always shown.
- Prompt injection can be reduced but not fully prevented in any LLM system; a saved page that contains hostile instructions could influence an answer.
- Retrieval is by meaning of single chunks. Questions that need many documents combined ("summarise everything I saved") work poorly.
- The relevance threshold was calibrated with a handful of real questions, not a benchmark.
- English text was used for calibration and testing; `nomic-embed-text` is weaker for other languages.
- The language of a note is not detected and text is not de-duplicated at chunk level.
- No automated browser test; the UI walkthrough was done by hand.
- The background worker's recovery logic assumes one running backend instance.

## What breaks at scale

This is built for one person and a few thousand items. Where it would give out first:

1. **Answer latency.** CPU inference is the bottleneck (seconds per answer, one at a time). More users means a queue; the 2-at-once limit is already a protection for that. Needs a GPU, a hosted model or a model server with batching.
2. **Single process.** The worker, API and HTML parsing share one Node process. Large pages or many ingestions compete with request handling. The concurrency limiter is in memory, so it does not work across several instances, and the stale-job recovery assumes one instance.
3. **Synchronous page fetch.** The fetch and parse of a URL happens inside the request (up to 15 s); many simultaneous adds would hold connections.
4. **Vector index size.** HNSW needs its graph in memory and gets slower to build and update as chunks reach the millions; re-indexing after changing the embedding model rewrites everything.
5. **Embedding throughput.** Embedding is sequential batches on a local model; a bulk import of thousands of pages takes hours on a laptop CPU.
6. **Database.** One PostgreSQL container with no replication or backups; offset pagination gets slower on large lists; `ILIKE` title search has no index.
7. **No multi-tenancy.** There is no user concept, so data cannot be separated.

## Production improvements

- Authentication and per-user data (user id on items and chunks, row-level security).
- Move page fetching and parsing into the job queue (or a separate worker process) and add a headless browser or reader service for JavaScript pages; add PDF support.
- Use a shared queue and rate limiter (Redis or the database) so several backend instances can run safely.
- Stream answers token by token to the browser.
- Hybrid retrieval (keyword plus vector) and a re-ranking step; adjustable chunking per content type; cache embeddings of repeated questions.
- Evaluation set for retrieval quality and answer faithfulness, used to tune the threshold and prompts.
- Backups, metrics and tracing (Prometheus/OpenTelemetry), health-based alerts, container images for the backend and frontend, CI running tests and `npm audit`, HTTPS behind a reverse proxy.
- Replace Cheerio's vulnerable parser chain once upstream publishes a fix, or isolate parsing in a sandboxed worker.
- Larger or GPU-hosted models behind the same Ollama-compatible interface.

## Further documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): components, data flow, sequence diagrams, data model
- [docs/API.md](docs/API.md): every endpoint, examples, error codes
- [docs/SECURITY.md](docs/SECURITY.md): threat model, controls, review findings, accepted risks
- [docs/TESTING.md](docs/TESTING.md): test layers, coverage, recorded results
- [docs/DEVELOPMENT_LOG.md](docs/DEVELOPMENT_LOG.md): decisions and what was done in each stage
