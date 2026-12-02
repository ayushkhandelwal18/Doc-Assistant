# InfraDocs — Infrastructure Document Intelligence

InfraDocs is a grounded RAG assistant for infrastructure and highway engineering teams. It uses a React/Vite frontend (with an integrated PDF.js citation viewer), Express API, PostgreSQL/Prisma, Qdrant vector database, Gemini models, and an isolated Python PDF/OCR service.

It implements all **9 mandatory requirements**, **Variant A (Exact clause retrieval)**, and a **deferred evaluation scaffold**.

---

## Architecture overview

- **React/Vite client (`client/`)** — Login, role-scoped Overview, Packages, Documents, Admin Document Management (upload/replace/retry/metadata), Admin User Management, Admin Feedback/Evaluation view, Chat Assistant with SSE streaming, and an integrated **PDF.js citation viewer** (`pdfjs-dist`) that opens the cited page and highlights the retrieved passage.
- **Express API (`server/`)** — HttpOnly-cookie JWT authentication, RBAC and package-level authorization, Zod input validation, rate limiting, chat SSE streaming, citation validation, and protected PDF/citation endpoints.
- **PostgreSQL + Prisma (`server/prisma/schema.prisma`)** — Relational data model: `User`, `Package`, `UserPackage`, `Document`, `DocumentVersion`, `DocumentPackage`, `DocumentJob`, `DocumentChunk`, `Conversation`, `Message` (storing `citations` and `relatedPassages`), and `Feedback`.
- **Qdrant (`infradocs_chunks_v1`)** — 768-dimensional cosine vector store filtered strictly to `documentVersionId IN (authorized active READY versions)` before any context reaches Gemini.
- **Document worker (`server/src/workers/document-worker.js`)** — Claims durable `DocumentJob` records, calls `pdf-service`, builds atomic table-preserving chunks, generates Gemini embeddings, upserts Qdrant points, and atomically activates the new `DocumentVersion` only after indexing succeeds (cleaning up superseded version vectors).
- **PDF/OCR service (`pdf-service/main.py`)** — FastAPI service using PyMuPDF (`fitz`) for page-numbered text and structured table extraction (`find_tables()`), falling back to Tesseract OCR (`300 DPI`) when a page has fewer than 50 visible characters.

### AI / LLM & Embedding Models

- **Chat / Answer Generation Model:** `gemini-3.5-flash-lite` (configurable via `GEMINI_CHAT_MODEL` in `server/.env`)
- **Embedding Model:** `gemini-embedding-2` with `768` dimensions (configurable via `GEMINI_EMBEDDING_MODEL` and `GEMINI_EMBEDDING_DIMENSIONS`)

---

## Variant A & Key RAG Guarantees

- **Variant A — Exact clause retrieval (`server/src/services/hybrid-retrieval.service.js`, `chat.service.js`):**
  Detects clause/section references (e.g. `Clause 13.3`, `Clause 4.12.3`, `Section 505`), queries exact clause numbers and clause-boundary matches in PostgreSQL, overrides vector ranking (`weight = 10`), applies package authorization and circular amendments, and instructs Gemini to quote the clause **word for word** with `[Document Name, Page Number]` citations.
- **Table Integrity (`server/src/services/document-chunking.service.js`):**
  Detects `|`-delimited and tabular blocks and keeps complete tables (including cross-page table continuations) together in a single atomic chunk so test-frequency tables are never split into unrelated row fragments.
- **Latest Rule Wins (Circular Amendments):**
  Resolves `CIRCULAR` documents targeting `(amendsDocumentId, targetClauseNumber)`, applies the latest circular whose `effectiveDate <= today`, ignores future-dated circulars (`not-yet-effective`), flags older circulars (`superseded`), and cites both the original clause and the latest effective circular.
- **Access Control at Retrieval:**
  `resolveAccessibleDocuments` filters by user role, `UserPackage` assignments, `status = 'READY'`, `activeVersion.status = 'READY'`, and `isEvaluationFixture = false` **before** Qdrant, PostgreSQL full-text/clause lookup, or Gemini prompt construction.
- **No Guessing & Citation Validation:**
  Every factual statement must cite a retrieved chunk ID (`[[cite:UUID]]`) which is verified against retrieved chunks and mapped to `[Document Title, Page Number]`. When evidence is absent, the assistant returns `"I could not find sufficient information in the accessible documents to answer this question."` and persists/displays the closest relevant passages.

---

## Assumptions

- Rodic did not assign a specific variant or provide a proprietary PDF dataset; therefore **Variant A (Exact clause retrieval)** was selected and implemented completely.
- A reproducible fictional **NH-48 Four-Laning Road Project** sample corpus (**25 PDFs, 600 pages**) is generated and indexed locally (`1` Conditions of Contract doc, `1` Technical Specification, `1` Quality Manual with a multi-row concrete/pavement test-frequency table and `2` image-only scanned OCR pages, `6` Circulars with effective dates, `8` package-restricted MOMs, and `8` supporting engineering reports).
- Free-tier `gemini-embedding-2` quotas limit embedding throughput to 30,000 tokens/minute; `gemini-embeddings.service.js` honors `RetryInfo.retryDelay` on HTTP 429 and `seed-sample-corpus.js` paces bulk seeding cleanly within quota.

---

## Prerequisites

- Node.js 20+ and npm
- Docker Desktop with Docker Compose
- Python 3.12 (only needed to run `pdf-service` unit tests directly on host)

---

## Running with Your Own API Key (Panel / Evaluator Setup)

1. Copy the environment templates from the project root:

```powershell
if (-not (Test-Path .\server\.env)) { Copy-Item .\server\.env.example .\server\.env }
if (-not (Test-Path .\server\.env.compose)) { Copy-Item .\server\.env.compose.example .\server\.env.compose }
if (-not (Test-Path .\pdf-service\.env)) { Copy-Item .\pdf-service\.env.example .\pdf-service\.env }
```

2. Edit `server\.env` (and matching DB credentials in `server\.env.compose`, and matching `PDF_SERVICE_TOKEN` in `pdf-service\.env`):
   - `GEMINI_API_KEY` — **insert your own Google Gemini API key here** (never put API keys in `client/`).
   - `JWT_SECRET` — generate 32+ random bytes: `node -p "require('node:crypto').randomBytes(32).toString('hex')"`
   - `PDF_SERVICE_TOKEN` — generate a second random token and set the exact same value in both `server\.env` and `pdf-service\.env`.
   - `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `DATABASE_URL` — match `server\.env.compose`.

3. Start PostgreSQL, Qdrant, and the PDF/OCR service:

```powershell
docker compose up -d --build
docker compose ps
```

4. Install server dependencies, apply Prisma migrations (without resetting), and seed demo users/packages:

```powershell
Set-Location .\server
npm install
npm run prisma:generate
npm run prisma:validate
npm run db:deploy
npm run db:seed
```

5. *(Optional)* Generate and index the 25-PDF (600-page) sample NH-48 road project corpus:

```powershell
New-Item -ItemType Directory -Force -Path .\sample-pdfs | Out-Null
docker run --rm -v "${PWD}\scripts:/scripts:ro" -v "${PWD}\sample-pdfs:/out" infradocs-pdf-service python /scripts/generate_sample_pdfs.py /out
node .\scripts\seed-sample-corpus.js
```

6. Start the API server, background worker, and React frontend in separate PowerShell windows:

```powershell
# Terminal 1 — API
Set-Location .\server
npm run dev

# Terminal 2 — Durable Document Worker
Set-Location .\server
npm run worker

# Terminal 3 — Frontend
Set-Location .\client
npm install
npm run dev
```

Open `http://localhost:5173` (API health: `http://localhost:3000/api/health`).

---

## Development-Only Demo Accounts

Created idempotently by `npm run db:seed` (refuses to run when `NODE_ENV=production`):

| Email | Password | Role | Package Scope |
| --- | --- | --- | --- |
| `admin@gmail.com` | `admin123` | `ADMIN` | All packages + Upload/Users/Feedback |
| `headoffice@gmail.com` | `head123` | `HEAD_OFFICE` | All packages (read/chat) |
| `engineer1@gmail.com` | `engineer1` | `ENGINEER` | `PKG-01` only + Global docs |
| `engineer2@gmail.com` | `engineer2` | `ENGINEER` | `PKG-02` only + Global docs |
| `engineer3@gmail.com` | `engineer3` | `ENGINEER` | `PKG-03` only + Global docs |

---

## Tests & Verification Commands

```powershell
# Backend integration & unit tests (auth, RBAC, chunking/tables, amendments, Variant A, replacement, chat API)
Set-Location .\server
npm run test:api

# Frontend unit tests, ESLint, and Vite production build
Set-Location ..\client
node --test .\test\*.test.js
npm run lint
npm run build

# PDF/OCR service Python unit tests (via Docker container)
Set-Location ..
docker compose run --rm -v "${PWD}\pdf-service\tests:/tmp/pdf-tests:ro" pdf-service python -m unittest discover -s /tmp/pdf-tests
```

---

## Evaluation (Deferred)

Per the assignment specification, the evaluation dataset and live benchmark results are deferred until the evaluator provides their own ground-truth PDFs and questions:

- **Schema:** `server/evaluation/schema.json` defines the JSON Schema for an evaluation set of at least 25 cases (`id`, `question`, `expectedDocumentTitle` / `expectedDocumentId`, `expectedPageNumber`, `accessRole`, `packageCode`, `answerable`, `needsHumanAnnotation`).
- **Placeholder set:** `server/evaluation/cases.json` contains 25 structured placeholder cases marked `needsHumanAnnotation: true`.
- **Scaffold script:** `server/scripts/evaluate-chat.js` (`npm --prefix server run evaluate:chat`) skips unannotated placeholders and, once annotated, reports:
  1. `correctPageTop5` — how often the expected page appears in the top-5 retrieved chunks.
  2. `citesExpectedPage` (and `citationAccuracy`) — how often the generated answer cites the expected document and page.
  3. Access-control violation rate (`accessControlViolation`).

Results are written to `server/evaluation/results.json` and `server/evaluation/report.md` (viewable by Admin at `/admin/feedback`).
