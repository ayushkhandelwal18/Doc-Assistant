# InfraDocs — Infrastructure Document Intelligence (Assignment 3)

InfraDocs is a grounded Retrieval-Augmented Generation (RAG) workspace built for highway and civil infrastructure engineering teams. It answers engineers' questions **strictly from authorized project PDFs**, enforces package-level access control before retrieval, resolves latest effective rules across circulars, quotes exact clauses verbatim (**Variant A**), isolates scanned OCR pages, preserves complete engineering tables, and opens cited PDF pages with passage highlighting directly inside an integrated PDF.js viewer.

---

## 1. Main Features

- **Role-Based Access Control (RBAC) & Package Isolation:**
  - `ADMIN`: Uploads/replaces PDFs, retries failed jobs, edits document metadata, creates package-scoped engineers, and inspects workspace feedback and evaluation results.
  - `HEAD_OFFICE`: Accesses and queries documents across **all** packages (`PKG-01`, `PKG-02`, `PKG-03`, and global).
  - `ENGINEER`: Retrieves and chats **only** across assigned package documents plus explicit global documents — enforced inside Qdrant and PostgreSQL before any context reaches Gemini.
- **Asynchronous PDF Extraction, OCR & Atomic Table Indexing:**
  - `QUEUED` → `PROCESSING` → `READY` / `FAILED` (with safe failure reasons).
  - Extracts native PDF text via PyMuPDF (`fitz`), extracts structured tables via `page.find_tables()` (keeping complete tables together up to 12,000 characters), and runs 300 DPI Tesseract OCR automatically on image-only pages (`< 50` visible chars), isolating OCR pages into dedicated single-page chunks.
- **Safe Document Replacement:** Uploading a replacement version keeps the prior version active until indexing completes, atomically swaps `activeVersionId`, and cleans up superseded Qdrant vectors so outdated rules never appear in answers.
- **Variant A — Exact Clause Retrieval:** Detects single and nested clause references (e.g. `Clause 13.3`, `Clause 4.12.3`, `Clause 1704`, `Section 15.29`), matches exact clause boundaries without colliding with sibling numbers (e.g. `4.1` vs `4.1.2`), overrides vector ranking (`weight = 10`), and prompts Gemini to quote the clause word-for-word with `[Document Name, Page Number]` citations.
- **Circular Amendments & Effective-Date Precedence:** Tracks `amendsDocumentId`, `targetClauseNumber`, and `effectiveDate`; applies the latest circular whose `effectiveDate <= today`, ignores future-dated circulars (`not-yet-effective`), flags older ones (`superseded`), states what changed, and cites both original and amending documents.
- **Zero Hallucination & Integrated PDF.js Citation Viewer:** Validates every factual line against `[[cite:UUID]]` markers tied to retrieved chunks, persists `[Document Title, Page Number]` citations and `relatedPassages`, refuses gracefully when evidence is missing, and opens the cited page in a custom PDF.js viewer with zoom, page navigation, supporting-passage drawer, and exact text-layer highlighting.

---

## 2. Technology Stack & Rationale

| Layer | Choice | Why Chosen |
| --- | --- | --- |
| Frontend | React 19 + Vite + `pdfjs-dist` (`6.5.438`) | Fast SPA with programmatic canvas + `TextLayer` access for exact citation page navigation and highlighting without native browser PDF chrome. |
| Backend API | Node.js + Express 5 + Zod + Prisma (`@prisma/client` 6.x) | Clean separation between HTTP API, durable `DocumentJob` queue (`FOR UPDATE SKIP LOCKED`), Admin-triggered in-process indexing runner (`POST /api/documents/:id/process`), strict input validation, and HttpOnly JWT auth. |
| Relational Database | PostgreSQL 17 | Stores users, packages, document versions, jobs, `DocumentChunk` records, full-text `tsvector` GIN search, conversations, citations, and feedback. |
| Vector Store | Qdrant (`infradocs_chunks_v1`) | Fast filtered cosine ANN search restricting `documentVersionId` inside authorized active READY sets prior to ranking. |
| PDF & OCR Service | FastAPI + PyMuPDF (`fitz`) + Tesseract OCR | Isolates native C/Python PDF parsing, `find_tables()`, and 300 DPI OCR outside the Node event loop. |
| LLM & Embeddings | `gemini-3.5-flash-lite` & `gemini-embedding-2` (768d) | Fast SSE streaming answers paired with 768-dimensional semantic vectors configurable cleanly via `server/.env`. |

---

## 3. System Architecture & Data Model Overview

```text
React/Vite Client (:5173)
  ├─ Login, Overview, Packages, Documents, Admin Docs/Users/Feedback
  ├─ Chat UI (SSE stream, FormattedAnswer, Feedback, Sidebar Rename/Delete)
  └─ PdfCitationModal (PDF.js canvas + textLayer highlight + Zoom/Page controls)
        │ HttpOnly JWT Cookies (/api/*)
        ▼
Express API Server (:3000) ──────────────────────────────► Gemini 3.5 Flash-Lite
  │                                                         (SSE generation)
  ├─ Hybrid Retrieval (server/src/services/hybrid-retrieval.service.js)
  │    1. Resolve authorized active READY docs (RBAC + package + !isEvaluationFixture)
  │    2. Qdrant semantic ANN (768d) + PostgreSQL FTS + Exact-Clause boundary match
  │    3. RRF merge (sorted before slice; exact-clause weight=10) + Circular precedence
  ├─ Citation Validator (server/src/services/chat.service.js)
  │    Verifies [[cite:UUID]], resolves exact printed page, strips ungrounded lines
  ▼
PostgreSQL (:5432) & Qdrant (:6333) ◄── Admin-Triggered Indexing Runner (in-process)
                                           └─► Python PDF/OCR Service (:8001)
```

- **Core Prisma Models (`server/prisma/schema.prisma`):** `User`, `Package`, `UserPackage`, `Document` (including `type`, `issueDate`, `effectiveDate`, `amendsDocumentId`, `targetClauseNumber`, `isEvaluationFixture`, `activeVersionId`), `DocumentVersion` (`pageCount`, `ocrPages`, `storageKey`, `sha256`), `DocumentPackage`, `DocumentJob`, `DocumentChunk`, `Conversation`, `Message` (`citations`, `relatedPassages`), and `Feedback`.

---

## 4. Prerequisites & Running with Your Own API Key (Panel Setup)

- **Prerequisites:** Node.js 20+, npm, Docker Desktop with Docker Compose (and Windows PowerShell 5.1+ or bash).
- **1. Copy environment templates from `B:\InfraDocs`:**

```powershell
if (-not (Test-Path .\server\.env)) { Copy-Item .\server\.env.example .\server\.env }
if (-not (Test-Path .\server\.env.compose)) { Copy-Item .\server\.env.compose.example .\server\.env.compose }
if (-not (Test-Path .\pdf-service\.env)) { Copy-Item .\pdf-service\.env.example .\pdf-service\.env }
```

- **2. Configure secrets and your Gemini API key (never put keys in `client/` or commit `.env` files):**
  - In `server\.env`, set:
    - `GEMINI_API_KEY=<your-gemini-api-key>` (required for embeddings and chat; **replace with your own panel Gemini API key**)
    - `GEMINI_CHAT_MODEL=gemini-3.5-flash-lite`
    - `GEMINI_EMBEDDING_MODEL=gemini-embedding-2`
    - `GEMINI_EMBEDDING_DIMENSIONS=768`
    - `JWT_SECRET=<32+ random hex bytes>` (`node -p "require('node:crypto').randomBytes(32).toString('hex')"`)
    - `PDF_SERVICE_TOKEN=<random token>` (must match `pdf-service\.env`)
    - `DATABASE_URL=postgresql://infradocs:<password>@127.0.0.1:5432/infradocs`
  - In `server\.env.compose`, set matching `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD`.
  - In `pdf-service\.env`, set matching `PDF_SERVICE_TOKEN`.

---

## 5. Docker, Migrations, Sample Corpus & One-Command Startup

### Option A — Practical One-Command Startup (Recommended)

From the repository root (`B:\InfraDocs`):

```powershell
powershell -File .\start-infradocs.ps1
```

*(or `node .\start-dev.mjs`)*

This idempotently starts PostgreSQL, Qdrant, and `pdf-service` via Docker Compose, waits for health endpoints, runs `prisma:generate`, `db:deploy`, `db:seed`, runs `seed-sample-corpus.js` (skipping already-READY PDFs), and starts the **Backend API (`:3000`)** and **Vite Frontend (`:5173`)** together (Admin triggers indexing via **Process / Start Indexing** in the UI; no separate worker daemon is required). Add `-Build` / `--build` only on networks without Docker Hub proxy restrictions.

### Option B — Step-by-Step Startup

```powershell
# 1. Start PostgreSQL, Qdrant, and PDF/OCR service
docker compose up -d
# Optional on networks with unrestricted Docker Hub access:
# docker compose up -d --build

# 2. Apply Prisma schema/migrations and seed demo accounts
npm --prefix server install
npm --prefix server run prisma:generate
npm --prefix server run prisma:validate
npm --prefix server run db:deploy
npm --prefix server run db:seed

# 3. Generate & index the 25-PDF (600-page) NH-48 road project corpus
New-Item -ItemType Directory -Force -Path .\server\sample-pdfs | Out-Null
docker run --rm -v "${PWD}\server\scripts:/scripts:ro" -v "${PWD}\server\sample-pdfs:/out" infradocs-pdf-service python /scripts/generate_sample_pdfs.py /out
node .\server\scripts\seed-sample-corpus.js

# 4. Run API and Frontend in separate PowerShell windows (no separate worker required)
npm --prefix server start
npm --prefix client install
npm --prefix client run dev
# Optional legacy CLI polling worker (not required when using Admin "Process / Start Indexing"):
# npm --prefix server run worker
```

Open `http://localhost:5173` (API health check: `http://127.0.0.1:3000/api/health`).

> **Docker Reproducibility Note:** `compose.yaml` bind-mounts `./pdf-service/main.py` and `./pdf-service/tests` directly into `pdf-service` so container restarts always run the latest repository PDF/OCR/table extraction code even behind TLS proxies that block `FROM python:3.12-slim` pulls. On an unrestricted network, run `docker compose build pdf-service`.

---

## 6. Development-Only Demo Accounts

Seeded idempotently by `npm --prefix server run db:seed` (blocked automatically when `NODE_ENV=production`):

| Email | Password | Role | Package Scope |
| --- | --- | --- | --- |
| `admin@gmail.com` | `admin123` | `ADMIN` | All packages + Upload/Replace/Users/Feedback |
| `headoffice@gmail.com` | `head123` | `HEAD_OFFICE` | All packages (`PKG-01`, `PKG-02`, `PKG-03`, Global) |
| `engineer1@gmail.com` | `engineer1` | `ENGINEER` | `PKG-01` + Global only |
| `engineer2@gmail.com` | `engineer2` | `ENGINEER` | `PKG-02` + Global only |
| `engineer3@gmail.com` | `engineer3` | `ENGINEER` | `PKG-03` + Global only |

---

## 7. Running Tests & Live Evaluation

### Automated Test Suites, Lint & Build

```powershell
# Backend API & unit tests (56 tests across auth, RBAC, chunking, tables, OCR, Variant A, replacement, chat)
npm --prefix server run test:api

# Frontend unit tests, ESLint, and Vite production build
node --test client/test/chat-data.test.js client/test/pdf-highlight.test.js
npm --prefix client run lint
npm --prefix client run build

# Python PDF/OCR/table extraction tests inside pdf-service container
docker compose run --rm pdf-service python -m unittest discover -s tests
```

### 25-Case Evaluation Dataset & Live Benchmark

All 25 evaluation cases grounded in the NH-48 25-PDF corpus live in:
- Dataset: `server/evaluation/cases.json` (schema: `server/evaluation/schema.json`)
- Human-readable Q&A reference: `server/evaluation/25_Evaluation_Questions_and_Answers.md`
- Reports: `server/evaluation/results.json`, `server/evaluation/report.md`, and dated snapshots under `server/evaluation/reports/` (viewable by Admin at `/admin/feedback`)

```powershell
# Validate schema, coverage minimums, and corpus document/page integrity
npm --prefix server run evaluate:validate

# Execute the full 25-case live RAG evaluation against PostgreSQL, Qdrant & Gemini
node server/scripts/evaluate-chat.js --live
```

**Verified Live 25-Case Results (`server/evaluation/reports/2026-12-02_evaluation_report.md`):**
- **Cases Evaluated / Passed:** `25 / 25` (`22` answerable + `3` negative/security cases; `0` errors)
- **Top-5 Document & Page Retrieval Accuracy:** `100%` (`22/22`)
- **Citation Accuracy & Completeness:** `100%` (`25/25`; `0` missing/incorrect citations)
- **Expected Fact Coverage / Answer Faithfulness:** `100%` (`22/22` and `25/25`)
- **OCR (`2/2`), Tables (`3/3`), Circular Amendments (`6/6`), Exact Clauses / Variant A (`5/5`), Authorized MOMs (`4/4`), RBAC Security Blocks (`3/3`, `0` leakage):** `100%`

---

## 8. Assumptions & Known Limitations

- Because Rodic did not assign a proprietary PDF set or variant, **Variant A (Exact clause retrieval)** was implemented and verified against the reproducible 25-PDF (**600-page**) fictional NH-48 project dataset.
- Gemini free-tier `gemini-embedding-2` quotas enforce 30,000 tokens/min; `seed-sample-corpus.js` paces bulk seeding within quota, and `gemini-embeddings.service.js` honors `RetryInfo.retryDelay` on HTTP 429.
- On hosts with intercepting TLS proxies, `docker compose build pdf-service` fails pulling `python:3.12-slim` from Docker Hub; `compose.yaml` bind-mounts repository files as a reproducible workaround until Docker trusts the proxy CA.
- Demo screen recording (`.mp4`) is left to manual capture (`submission/DEMO_RECORDING_SCRIPT.md`) because automated headless desktop video capture was not enabled on the host.
