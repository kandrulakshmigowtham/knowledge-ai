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
- New notes are stored with status `pending`; chunking and embedding are added in later stages
- `POST /ingest` accepts `type: "note" | "url"`; URL ingestion returns 501 until Stage 6

## Progress
- [x] Environment checked
- [x] Repository created
- [x] Frontend (Vite, React, Tailwind, Axios) and backend (Express) scaffolded, `/health` connected
- [x] Removed unused Vite template files
- [x] Postgres + pgvector in Docker, schema migration, DB connection pool
- [x] Express foundation: config, logging, validation middleware, error handling, graceful shutdown, first tests
- [x] Text-note ingestion: `POST /ingest`, `GET /items`, `GET /items/:id`, with tests
