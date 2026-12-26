# API reference

Base URL: `http://localhost:3001`. All bodies are JSON (`Content-Type: application/json`, maximum 1 MB). There is no authentication; the API listens on `127.0.0.1` only. Every response carries an `X-Request-Id` header that also appears in the server log.

## Conventions

Success:

```json
{ "data": { } }
```

Lists add paging information: `{ "data": [ ], "meta": { "total": 42, "limit": 20, "offset": 0 } }`.

Error (stack traces and internals are never included):

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Request validation failed", "details": [ { "field": "content", "message": "content must not be empty" } ] } }
```

`details` is present only for some errors. Ids are UUIDs. Timestamps are ISO 8601 strings.

Item status values: `pending` (queued), `processing`, `completed` (searchable), `failed` (see `errorMessage`).

## POST /ingest

Save a note or a web page. Returns immediately after the item is stored and queued; chunking and embedding happen in the background.

Note:

```json
{ "type": "note", "title": "Optional title", "content": "Text, 1 to 50000 characters" }
```

Web page:

```json
{ "type": "url", "url": "https://example.com/article", "title": "Optional title" }
```

`title` is optional (maximum 200 characters; for notes the first line is used when it is missing). For a web page the server fetches the page, extracts the readable text and checks for duplicates before answering, so this call can take up to about 15 seconds.

Response `202`:

```json
{ "data": { "id": "6b1f1c1e-…", "title": "Coffee", "sourceType": "note", "status": "pending" } }
```

Errors: `400 VALIDATION_ERROR`, `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`; for web pages `400 INVALID_URL`, `400 URL_BLOCKED`, `409 DUPLICATE_URL` (`details.existingItemId`), `422 CONTENT_TOO_LARGE`, `422 PARSE_FAILED` (not HTML or text, or no readable text), `502 FETCH_FAILED` (the site answered with an error status or the connection failed), `502 HOST_NOT_FOUND`, `502 TOO_MANY_REDIRECTS`, `504 FETCH_TIMEOUT`.

## GET /items

Query parameters (all optional): `limit` (1 to 100, default 20), `offset` (default 0), `status`, `sourceType` (`note` or `url`), `q` (title contains, case-insensitive). Newest first.

```json
{
  "data": [
    {
      "id": "6b1f1c1e-…", "title": "Coffee", "sourceType": "note", "sourceUrl": null,
      "status": "completed", "errorMessage": null, "metadata": { },
      "createdAt": "2026-12-26T09:00:00.000Z", "updatedAt": "2026-12-26T09:00:04.000Z"
    }
  ],
  "meta": { "total": 1, "limit": 20, "offset": 0 }
}
```

## GET /items/:id

The same fields plus `originalContent` (the full saved text) and `chunkCount`. `404 NOT_FOUND` if the id does not exist, `400 VALIDATION_ERROR` if it is not a UUID.

## DELETE /items/:id

Deletes the item, its chunks and its jobs. `204` with no body, or `404 NOT_FOUND`.

## POST /items/:id/retry

Queues a `failed` item again. `202`:

```json
{ "data": { "id": "6b1f1c1e-…", "status": "pending" } }
```

Errors: `404 NOT_FOUND`, `409 NOT_FAILED` (only failed items can be retried).

## POST /search

Semantic search over the saved chunks, without an AI answer.

```json
{ "query": "coffee machine", "limit": 5 }
```

`query` 1 to 1000 characters, `limit` 1 to 20 (default 5). Only chunks scoring at least `SEARCH_MIN_SCORE` are returned, best first. `score` is cosine similarity (0 to 1).

```json
{
  "data": [
    { "chunkId": "…", "itemId": "…", "title": "Coffee", "sourceType": "note", "sourceUrl": null,
      "chunkIndex": 0, "text": "The office coffee machine on floor 4 is called Brewster.", "score": 0.89 }
  ],
  "meta": { "query": "coffee machine", "limit": 5, "minScore": 0.6, "count": 1 }
}
```

Errors: `400 VALIDATION_ERROR`, `503 OLLAMA_UNAVAILABLE | OLLAMA_TIMEOUT | OLLAMA_MODEL_MISSING | OLLAMA_BAD_RESPONSE`.

## POST /query

Ask a question; the answer is written from the retrieved chunks only.

```json
{ "question": "What is the coffee machine called?", "limit": 5 }
```

`question` 1 to 1000 characters, `limit` (chunks used as context) 1 to 8, default 5.

```json
{
  "data": {
    "answer": "The office coffee machine on floor 4 is called Brewster [1].",
    "answered": true,
    "sources": [
      { "number": 1, "cited": true, "itemId": "…", "title": "Coffee", "sourceType": "note",
        "sourceUrl": null, "chunkIndex": 0,
        "snippet": "The office coffee machine on floor 4 is called Brewster.", "score": 0.89 }
    ]
  },
  "meta": { "question": "What is the coffee machine called?", "model": "llama3.2:3b", "minScore": 0.6 }
}
```

- `answered: false` means the saved material does not contain the answer (nothing relevant was found, or the model said so). `answer` then holds an explanatory message and `sources` is empty. When nothing was relevant, the model is not called at all.
- `cited` is true for sources the answer actually references with `[number]`.
- Disconnecting while the request runs cancels the model call.

Errors: `400 VALIDATION_ERROR`, `429 ASSISTANT_BUSY` (more than `QUERY_MAX_CONCURRENT` questions at once; try again shortly), `503` Ollama codes as for search.

## GET /stats

```json
{ "data": { "items": { "total": 3, "byStatus": { "completed": 2, "pending": 1 }, "bySourceType": { "note": 2, "url": 1 } },
            "chunks": { "total": 9, "embedded": 9 } } }
```

## GET /health

Liveness and database check. `200`:

```json
{ "data": { "status": "ok", "database": "up", "timestamp": "2026-12-26T09:00:00.000Z" } }
```

`503` with `status: "degraded"` and `database: "down"` when the database cannot be reached.

## GET /health/ai

Always `200`; reports the state of Ollama and the two models:

```json
{ "data": { "status": "ready",
            "models": { "embedding": { "name": "nomic-embed-text", "installed": true },
                        "chat": { "name": "llama3.2:3b", "installed": true } },
            "timestamp": "2026-12-26T09:00:00.000Z" } }
```

`status` is `ready`, `models_missing` or `unavailable` (Ollama not reachable).

## Error codes

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Body, query or id failed validation (`details` lists the fields) |
| 400 | `INVALID_JSON` | Body is not valid JSON |
| 400 | `INVALID_URL` | Not a valid http/https address |
| 400 | `URL_BLOCKED` | Address points to a private, local or otherwise blocked destination |
| 403 | `HOST_NOT_ALLOWED` | Host header is not in `ALLOWED_HOSTS` |
| 404 | `NOT_FOUND` | Unknown route or item |
| 409 | `DUPLICATE_URL` | The address is already saved (`details.existingItemId`) |
| 409 | `NOT_FAILED` | Retry requested for an item that has not failed |
| 413 | `PAYLOAD_TOO_LARGE` | Request body over the limit |
| 422 | `CONTENT_TOO_LARGE` | Fetched page is too large |
| 422 | `PARSE_FAILED` | Page is not readable HTML or text |
| 429 | `ASSISTANT_BUSY` | Too many questions at once |
| 500 | `INTERNAL_ERROR` | Unexpected error (details only in the server log) |
| 502 | `FETCH_FAILED`, `HOST_NOT_FOUND`, `TOO_MANY_REDIRECTS` | Problem reaching the web page |
| 503 | `OLLAMA_UNAVAILABLE`, `OLLAMA_TIMEOUT`, `OLLAMA_MODEL_MISSING`, `OLLAMA_BAD_RESPONSE` | The local AI is not usable |
| 504 | `FETCH_TIMEOUT` | The web page took longer than 15 s |

## Limits

| What | Limit |
|---|---|
| Request body | 1 MB |
| Note | 50,000 characters |
| Title | 200 characters |
| URL | 2048 characters |
| Extracted text of a web page | 200,000 characters |
| Downloaded page | 2 MB, 15 s, 5 redirects |
| Search / question text | 1000 characters |
| Search results | 5 default, 20 max |
| Question context chunks | 5 default, 8 max |
| Simultaneous questions | 2 (configurable) |
