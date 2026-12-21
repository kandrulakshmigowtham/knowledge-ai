# Development Log

## Environment
Windows 11, i5-1135G7, 16 GB RAM, no dedicated GPU (CPU-only models). Node 26, Docker 29, Git 2.39.

## Decisions
- Postgres with pgvector, run in Docker
- Ollama: `nomic-embed-text` for embeddings, `llama3.2:3b` for chat
- Background processing with a jobs table in Postgres, no message broker
- Tailwind CSS v4 via the `@tailwindcss/vite` plugin (no PostCSS config)

## Progress
- [x] Environment checked
- [x] Repository created
- [x] Frontend (Vite, React, Tailwind, Axios) and backend (Express) scaffolded, `/health` connected
