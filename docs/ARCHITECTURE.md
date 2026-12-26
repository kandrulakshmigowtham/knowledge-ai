# Architecture

KnowledgeAI is a monorepo with a React frontend, an Express backend, PostgreSQL with pgvector, and Ollama for the local models. This document explains how the parts fit together. Diagrams use Mermaid and render on GitHub.

## Components

```mermaid
flowchart TB
  subgraph Browser
    UI[React app<br/>Dashboard, Add, Library, Assistant]
  end
  subgraph Backend["Backend (one Node process)"]
    R[Routes] --> V[Validators and middleware]
    V --> C[Controllers]
    C --> S[Services]
    S --> RP[Repositories<br/>all SQL]
    WK[Ingestion worker] --> S
  end
  UI -->|Axios, JSON| R
  RP --> PG[(PostgreSQL + pgvector)]
  S -->|embed, chat| OL[Ollama<br/>nomic-embed-text, llama3.2:3b]
  S -->|SSRF-checked fetch| WEB[Public websites]
```

| Layer | Responsibility |
|---|---|
| Routes | Map URLs to controllers |
| Validators and middleware | Zod validation (`req.validated`), host guard, concurrency limit, JSON and size errors, central error handler |
| Controllers | Translate HTTP to a service call and back; no logic |
| Services | Business rules: ingestion, URL fetch and extraction, chunk and embed (processing), search, RAG query, AI health |
| Repositories | The only place that contains SQL |
| Clients | The Ollama HTTP client (timeouts, cancellation, error mapping) |
| Worker | Polls the job table and runs the processing service |
| Utils | Chunker, SSRF/IP checks, prompt builder, text normalisation, vector formatting, errors, logger |

`createApp()` builds the Express app without opening a port, so tests drive it with Supertest. `server.js` starts the listener, the worker and graceful shutdown.

## Frontend

Pages: Dashboard, Add Knowledge, Library, Item detail, AI Assistant. A small hash router (`#/`, `#/add`, `#/library`, `#/library/<id>`, `#/assistant`) is used so the static build needs no server-side routing. A `useFetch` hook handles loading, error and refetch, and polls every 3 seconds while any item is Pending or Processing. The assistant keeps the last question and answer in `sessionStorage`, so opening a source and pressing Back does not lose it. All HTTP goes through one Axios service module.

## Ingesting a note or web page

For a note, everything before the response is quick: validate, store, queue. For a web page the server fetches and reads the page inside the request, then queues the heavy part (chunking and embedding).

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as PostgreSQL
  participant W as Worker
  participant O as Ollama
  B->>A: POST /ingest (note or url)
  A->>A: Zod validation
  opt type = url
    A->>A: SSRF checks, fetch (15 s, 2 MB), extract text with Cheerio
    A->>D: duplicate check on source_url
  end
  A->>D: one transaction: insert item (pending) + insert job
  A-->>B: 202 {id, status: pending}
  loop poll
    W->>D: claim job (FOR UPDATE SKIP LOCKED)
    W->>D: item status = processing
    W->>W: split into chunks
    W->>O: embed chunks (batches of 16)
    W->>D: one transaction: replace chunks + vectors
    W->>D: item status = completed, job done
  end
  Note over W,D: On error: retry with back-off, 3 attempts, then item = failed with reason
  B->>A: GET /items (polls while pending or processing)
```

Failure handling: Ollama errors are treated as temporary and retried with a growing delay; after the last attempt the item is `failed` with a readable message and can be retried from the UI (`POST /items/:id/retry`). Embeddings are created before anything is written, so a failure leaves the previous chunks intact. A job that stays locked longer than `JOB_LOCK_TIMEOUT_SECONDS` (crashed worker) is made available again. If the database is unreachable the worker backs off instead of crashing.

## Answering a question

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as PostgreSQL
  participant O as Ollama
  B->>A: POST /query {question}
  A->>A: validate, concurrency limit (max 2, else 429)
  A->>O: embed "search_query: ..." 
  A->>D: nearest chunks by cosine distance (HNSW)
  A->>A: drop chunks with score below SEARCH_MIN_SCORE
  alt nothing relevant
    A-->>B: answered false, no sources, model not called
  else relevant chunks found
    A->>A: build prompt: rules + numbered sources in a fenced block
    A->>O: chat (temperature 0.1)
    O-->>A: answer with [n] citations
    A->>A: remove invalid citation numbers, detect NOT_ENOUGH_INFORMATION
    A-->>B: answer, answered, sources (cited flag, snippet, score)
  end
  Note over B,O: If the browser disconnects, the call to Ollama is aborted
```

## Data model

```mermaid
erDiagram
  knowledge_items ||--o{ knowledge_chunks : has
  knowledge_items ||--o{ ingestion_jobs : queued_by
  knowledge_items {
    uuid id PK
    text title
    text source_type "note or url"
    text original_content
    text source_url "unique when set"
    jsonb metadata
    text status "pending, processing, completed, failed"
    text error_message
    timestamptz created_at
    timestamptz updated_at "set by trigger"
  }
  knowledge_chunks {
    uuid id PK
    uuid item_id FK "ON DELETE CASCADE"
    int chunk_index "unique with item_id"
    text chunk_text
    vector_768 embedding "HNSW, cosine"
  }
  ingestion_jobs {
    uuid id PK
    uuid item_id FK
    text status
    int attempts
    timestamptz run_after
    timestamptz locked_at
    text last_error
  }
```

The diagram shows the important columns, not every one; the authoritative schema is in `backend/src/database/migrations/` (001 to 004), applied by `npm run db:migrate` and tracked in `schema_migrations`. The embedding column is nullable (migration 004) so an item's chunks can exist before their vectors are written.

## Key decisions

| Decision | Reason |
|---|---|
| pgvector in the same PostgreSQL | One system to run; vectors are deleted with their item; similarity search combines with normal SQL |
| Job table instead of a message broker | Single-user scale, transactional with the data, `SKIP LOCKED` gives safe claiming |
| Fetch and extract a URL synchronously, chunk and embed asynchronously | The user gets an immediate, specific error for a bad address (a 404 saves nothing); the slow part (model calls) does not block |
| Relevance threshold before calling the model | Saves a slow CPU call and prevents answers from unrelated passages |
| Citations validated server-side | The model can invent `[7]`; only numbers that match a retrieved source survive |
| `createApp()` separate from `server.js` | Testable without a network port |
| Plain SQL migrations | Few tables; no ORM needed; every query is visible in the repositories |
| API bound to 127.0.0.1 with Host allow-list | The app has no login, so it must not be reachable from the network |

## Configuration and limits

See the README for environment variables. Fixed limits live in `backend/src/config/limits.js`: note 50,000 characters, title 200, URL 2048, extracted web text 200,000, fetch timeout 15 s, fetch size 2 MB, 5 redirects, chunk 1000 with 150 overlap, embedding batch 16, search default 5 (max 20), answer context default 5 (max 8).
