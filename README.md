# InfraDocs – Infrastructure Document Intelligence

**InfraDocs** is a grounded Retrieval-Augmented Generation (RAG) workspace built for highway and civil infrastructure engineering teams. It answers technical, contractual, and quality-assurance questions **strictly from authorized project PDFs**, enforces package-level access control before retrieval, quotes exact clauses verbatim (**Variant A**), applies the latest effective circular amendments, isolates scanned OCR pages, preserves multi-row engineering tables, and opens cited pages with exact passage highlighting inside an integrated PDF.js viewer.

---

## Table of Contents

1. [Project Overview & Problem Statement](#1-project-overview--problem-statement)
2. [Assignment Requirements & Compliance](#2-assignment-requirements--compliance)
3. [Key Features](#3-key-features)
4. [Technology Stack](#4-technology-stack)
5. [System Architecture](#5-system-architecture)
6. [Repository Structure](#6-repository-structure)
7. [Database Design & Prisma Models](#7-database-design--prisma-models)
8. [RAG Pipeline Explained Step by Step](#8-rag-pipeline-explained-step-by-step)
9. [Document Upload, Indexing, Retrieval & Replacement Workflows](#9-document-upload-indexing-retrieval--replacement-workflows)
10. [Authentication & Authorization Model](#10-authentication--authorization-model)
11. [Local Setup Instructions (From Scratch)](#11-local-setup-instructions-from-scratch)
12. [Environment Variables Reference](#12-environment-variables-reference)
13. [Admin-Triggered Manual Indexing Architecture](#13-admin-triggered-manual-indexing-architecture)
14. [Cloud Deployment Guide](#14-cloud-deployment-guide)
15. [Testing Instructions & Verified Results](#15-testing-instructions--verified-results)
16. [Evaluation Methodology & 25-Question Dataset](#16-evaluation-methodology--25-question-dataset)
17. [Known Limitations & Current Deployment Status](#17-known-limitations--current-deployment-status)
18. [Development Demo Credentials](#18-development-demo-credentials)
19. [Demo Instructions & Submission Checklist](#19-demo-instructions--submission-checklist)
20. [Future Improvements](#20-future-improvements)

---

## 1. Project Overview & Problem Statement

Large infrastructure projects span hundreds of pages across Conditions of Contract, Technical Specifications, Quality Assurance Manuals, Geotechnical/Drainage/Pavement/Bridge Design Reports, Package Minutes of Meeting (MOMs), and sequential Policy Circulars. Engineers lose hours searching PDFs manually, and general-purpose AI chatbots frequently:
- Hallucinate technical values when project clauses are absent.
- Cite superseded clauses instead of later amending circulars.
- Leak package-restricted MOMs or confidential reports across engineering teams.
- Fail on low-similarity exact clause queries (e.g. `What does Clause 13.3 say?`), scanned pages, or split multi-row tables.

**InfraDocs** solves these problems by coupling PostgreSQL + Qdrant hybrid retrieval, Python PyMuPDF/Tesseract PDF extraction, strict server-side package RBAC, Admin-controlled document lifecycle management, and PDF.js citation verification into a unified full-stack application.

---

## 2. Assignment Requirements & Compliance

| Requirement | How InfraDocs Satisfies It | Primary Implementation |
| --- | --- | --- |
| **1. Grounded Project-Only Q&A** | Restricts answers to retrieved database chunks with mandatory `[[cite:UUID]]` markers; outputs an exact insufficient-evidence refusal when unsupported. | [`server/src/services/chat.service.js`](server/src/services/chat.service.js) |
| **2. Exact Citations `[Doc, Page]` + Viewer** | Resolves printed page footers (`resolveCitationPageNumber`), validates UUID markers, and opens the exact page in a custom PDF.js modal with TextLayer highlights. | [`client/src/components/PdfCitationModal.jsx`](client/src/components/PdfCitationModal.jsx) |
| **3. Circular Amendments & Precedence** | Tracks `amendsDocumentId`, `targetClauseNumber`, and `effectiveDate`; selects latest circular where `effectiveDate <= today`, skips future-dated drafts (`not-yet-effective`), and cites both original & amending documents. | [`server/src/services/hybrid-retrieval.service.js`](server/src/services/hybrid-retrieval.service.js) |
| **4. Package RBAC & Head Office Scope** | Resolves authorized `activeVersionId` sets inside PostgreSQL and filters Qdrant/FTS queries prior to Gemini context creation (`ENGINEER` scoped to assigned packages + global; `HEAD_OFFICE` & `ADMIN` across all packages). | [`server/src/utils/document-access.js`](server/src/utils/document-access.js) |
| **5. Extraction, Tables & Scanned OCR** | FastAPI service runs PyMuPDF `page.find_tables()` (atomic tables up to 12,000 chars) and 300 DPI Tesseract OCR on pages with `< 50` visible text characters (isolated single-page OCR chunks). | [`pdf-service/main.py`](pdf-service/main.py), [`server/src/services/document-chunking.service.js`](server/src/services/document-chunking.service.js) |
| **6. Safe Document Replacement** | Uploading a replacement keeps the active `READY` version live during indexing, swaps `activeVersionId` atomically on success, and deletes superseded Qdrant vectors (`0` leakage of old text). | [`server/src/services/document-processing.service.js`](server/src/services/document-processing.service.js) |
| **7. Manual Admin Indexing & Statuses** | Uploads enter `QUEUED`; Admin clicks **Process / Start Indexing** (`POST /api/documents/:documentId/process`) to transition `QUEUED → PROCESSING → READY / FAILED` with duplicate-click guards and non-flickering status polling. | [`server/src/services/document-indexing-runner.service.js`](server/src/services/document-indexing-runner.service.js) |
| **8. Multi-Turn Chat, Feedback & Document Preview** | Preserves conversation history across turns, streams SSE tokens, records ratings/comments, and allows clicking any row on `/documents` to open the original PDF.js viewer. | [`client/src/pages/ChatPage.jsx`](client/src/pages/ChatPage.jsx), [`client/src/pages/DocumentsPage.jsx`](client/src/pages/DocumentsPage.jsx) |
| **9. 25-Case Evaluation & Regression Suite** | Reproducible 25-PDF (600-page) NH-48 corpus, JSON Schema–validated 25-case benchmark (`25/25` passed), and 78 automated tests across backend, frontend, and PDF service. | [`server/evaluation/cases.json`](server/evaluation/cases.json), [`server/scripts/evaluate-chat.js`](server/scripts/evaluate-chat.js) |
| **Variant A: Exact Clause Retrieval** | Detects single & nested clause references (`13.3`, `4.12.3`, `1704`, `15.29`), enforces strict clause boundaries (`4.1` vs `4.1.2`), ranks exact matches first (`weight = 10`), and enforces verbatim quoting. | [`server/src/services/hybrid-retrieval.service.js`](server/src/services/hybrid-retrieval.service.js) |

---

## 3. Key Features

- **PDF Upload & Rich Metadata:** Supports document classification (`CONTRACT`, `TECHNICAL_SPECIFICATION`, `QUALITY_MANUAL`, `CIRCULAR`, `MOM`, `OTHER`), `documentNumber`, `issueDate`, `effectiveDate`, multi-package assignments, global visibility, circular amendment targets (`amendsDocumentId`, `targetClauseNumber`), and `isEvaluationFixture` exclusion.
- **Extraction, Atomic Tables & OCR:** Extracts text via PyMuPDF (`fitz`), preserves multi-row engineering tables cleanly in unified chunks, and runs 300 DPI Tesseract OCR on scanned pages without mixing adjacent pages.
- **Admin-Triggered Manual Indexing:** New uploads start as `QUEUED` and run via **Process / Start Indexing** in [AdminDocumentsPage.jsx](client/src/pages/AdminDocumentsPage.jsx) through bounded in-process concurrency — no separate worker process needed.
- **Explicit Lifecycle States & Non-Flickering Polling:** Tracks `QUEUED`, `PROCESSING`, `READY`, and `FAILED` (with safe redacted diagnostics) using targeted `/status` polling that updates individual rows in-place without clearing the document list.
- **Document Replacement & Version History:** Keeps `v(N)` searchable until `v(N+1)` finishes indexing, atomically switches `activeVersionId`, and cleans up obsolete Qdrant points.
- **Gemini-Powered Grounded RAG Chat:** Streams Server-Sent Events (SSE) with inline `[Document Title, Page Number]` citations, `VERIFIED SOURCES` cards, collapsible `Closest relevant passages`, conversation rename/delete, and thumbs-up/down feedback.
- **Click-to-Open PDF Preview & Highlighting:** Clicking any document row on `/documents` or any citation card in `/chat` opens the PDF.js modal on the target page with zoom, page navigation, supporting-passage drawer, and yellow TextLayer highlights.
- **Admin Management Workspaces:** Dedicated views for Document Management (`/admin/documents`), User & Package Management (`/admin/users`), Feedback & Live Evaluation Metrics (`/admin/feedback`), Overview (`/admin`), Packages (`/packages`), Documents (`/documents`), and Chat (`/chat`).

---

## 4. Technology Stack

| Layer | Technologies & Libraries | Role in System |
| --- | --- | --- |
| **Frontend SPA** | React 19 (`^19.3.1`), React Router 7 (`^7.18.7`), Vite 8 (`^8.4.0`), `pdfjs-dist` (`^6.5.438`) | Role-based workspace UI, SSE streaming client, in-app PDF.js canvas + `TextLayer` viewer with passage highlighting. |
| **Backend API** | Node.js 20+, Express 5 (`^5.3.0`), Prisma (`@prisma/client` `^6.12.0`), Zod (`^4.6.7`), `multer`, `jsonwebtoken`, `bcryptjs`, `helmet`, `express-rate-limit` | Auth (`HttpOnly` JWT cookies), RBAC, rate-limited upload/chat APIs, private PDF streaming proxy, hybrid RAG, and bounded in-process indexing runner. |
| **Relational DB** | PostgreSQL 17 (Local Docker `postgres:17-alpine` / Cloud **Neon PostgreSQL**) | Users, packages, document versions, job state machine, `DocumentChunk` full-text (`tsvector` + exact clause), conversations, citations, and feedback. |
| **Vector Store** | **Qdrant** (`qdrant/qdrant:latest` locally / **Qdrant Cloud** in production) | 768-dimensional Cosine ANN search (`infradocs_chunks_v1`) pre-filtered by authorized active `documentVersionId`s. |
| **Object Storage** | Local disk (`server/uploads`) or **Backblaze B2** private S3 bucket (`@aws-sdk/client-s3`) | Stores uploaded PDFs privately under `documents/<documentId>/<uuid>.pdf`, streamed only through authenticated RBAC backend endpoints. |
| **PDF / OCR Service** | Python 3.12, FastAPI (`0.121.3`), PyMuPDF (`1.26.7`), `uvicorn`, Tesseract OCR (`eng`) | Stateless containerized PDF parser extracting page text, structured tables, and 300 DPI OCR text on scanned pages. |
| **AI & Embeddings** | Google Gemini API (`gemini-3.5-flash-lite` for chat SSE, `gemini-embedding-2` at `768` dims) | Document/query embeddings and citation-validated streaming answers. |

---

## 5. System Architecture

```mermaid
flowchart TB
    User["Engineers, Head Office & Admin Users"]
    Client["React + Vite + PDF.js Frontend (Vercel / localhost:5173)"]
    API["Express 5 Backend API (Render Web Service / localhost:3000)"]
    Indexing["In-Process DocumentIndexingRunner (POST /api/documents/:id/process)"]
    PDF["FastAPI PDF/OCR Service (Render Docker / localhost:8001)"]
    DB[("PostgreSQL 17 / Neon PostgreSQL")]
    Qdrant[("Qdrant / Qdrant Cloud")]
    Storage[("Local Disk / Backblaze B2 Private Bucket")]
    Gemini["Google Gemini API (Embeddings & Chat SSE)"]

    User -->|"HTTPS / HttpOnly JWT Cookie"| Client
    Client -->|"REST API + SSE Stream (/api/*)"| API
    Client -->|"Click-to-Open / Citation Jump"| API
    API -->|"Hybrid Retrieval (FTS + Exact Clause + RBAC)"| DB
    API -->|"Filtered Cosine ANN Search"| Qdrant
    API -->|"Authenticated Private PDF Proxy"| Storage
    API -->|"Grounded Chat Stream ([[cite:UUID]])"| Gemini
    API -->|"Admin Triggers Manual Indexing"| Indexing
    Indexing -->|"Claim & Track Job / Chunks"| DB
    Indexing -->|"Read / Store PDFs"| Storage
    Indexing -->|"Extract Text, Tables & 300 DPI OCR"| PDF
    Indexing -->|"Generate 768d Embeddings"| Gemini
    Indexing -->|"Upsert & Clean Version Vectors"| Qdrant
```

---

## 6. Repository Structure

```text
InfraDocs/
├── .env.example                           # Unified multi-service env template (no secrets)
├── compose.yaml                           # Local Docker Compose (postgres, qdrant, pdf-service)
├── start-dev.mjs                          # Unified local startup script (Docker + Prisma + API + Client)
├── start-infradocs.ps1                    # Windows PowerShell wrapper for start-dev.mjs
├── DEPLOYMENT_GUIDE.md                    # Production Render / Vercel / Neon / Qdrant / B2 runbook
├── CLOUD_MIGRATION_REPORT.md              # Cloud data migration & verification audit
├── InfraDocs_Final_Assignment_3_Report.md # Assignment compliance & benchmark audit
├── README.md                              # Complete project documentation
├── client/                                # React 19 + Vite + PDF.js frontend (Vercel root)
│   ├── .env.example                       # VITE_API_URL template
│   ├── package.json
│   ├── vercel.json                        # SPA route rewrite rules for Vercel
│   ├── src/
│   │   ├── App.jsx                        # Protected role routes
│   │   ├── auth/                          # Session context & hooks
│   │   ├── components/                    # AppShell, ProtectedRoute, PdfCitationModal
│   │   ├── hooks/                         # useApiResource (single-flight + AbortController)
│   │   ├── lib/                           # api.js, pdf-highlight.js
│   │   └── pages/                         # Dashboard, Packages, Documents, Chat, Admin pages & helpers
│   └── test/                              # 12 frontend unit tests (node --test)
├── pdf-service/                           # FastAPI + PyMuPDF + Tesseract service (Render Docker root)
│   ├── .env.example
│   ├── Dockerfile
│   ├── main.py                            # /health and Bearer-protected /extract endpoints
│   ├── requirements.txt
│   └── tests/                             # 3 Python unittest cases
├── server/                                # Node.js + Express 5 + Prisma backend (Render Web root)
│   ├── .env.example
│   ├── .env.compose.example
│   ├── package.json
│   ├── evaluation/                        # 25-case benchmark dataset, schema, Q&A reference & reports
│   ├── prisma/                            # schema.prisma, migrations/, seed.js
│   ├── scripts/                           # Corpus generator, seeder, evaluator, Neon/Qdrant/B2 migrators
│   ├── src/
│   │   ├── app.js / server.js             # Express setup, startup job recovery, 0.0.0.0:$PORT binding
│   │   ├── config/                        # env.js, prisma.js
│   │   ├── controllers/                   # auth, package, document, chat, admin handlers
│   │   ├── middleware/                    # authenticate, authorize, multer upload, Zod validate, error-handler
│   │   ├── routes/                        # Express routers under /api/*
│   │   ├── services/                      # RAG retrieval, chat streaming, chunking, indexing runner, B2/local storage, Qdrant, Gemini
│   │   ├── utils/                         # schemas, document-access, http-error, safe redacted diagnostics
│   │   └── workers/                       # Optional legacy CLI worker (not required in normal/cloud operation)
│   └── test/                              # 63 backend API & unit tests (node --test)
└── submission/                            # Assignment presentation, demo script & submission checklist
    ├── DEMO_RECORDING_SCRIPT.md
    ├── InfraDocs_Assignment_3_Presentation.pptx
    └── README_SUBMISSION_CHECKLIST.md
```

---

## 7. Database Design & Prisma Models

Defined in [`server/prisma/schema.prisma`](server/prisma/schema.prisma) using PostgreSQL + Prisma (`url = env("DATABASE_URL")` for pooled runtime queries and `directUrl = env("DIRECT_URL")` for migrations):

| Model | Purpose & Key Columns |
| --- | --- |
| **`User`** | Stores `email`, `passwordHash`, `fullName`, `role` (`ADMIN`, `ENGINEER`, `HEAD_OFFICE`), `isActive`, `isDemoAccount`. |
| **`Package` / `UserPackage`** | Defines contract packages (`PKG-01`, `PKG-02`, `PKG-03`) and many-to-many engineer assignments. |
| **`Document`** | Logical document metadata (`title`, `type`, `documentNumber`, `status`, `isGlobal`, `issueDate`, `effectiveDate`, `amendsDocumentId`, `targetClauseNumber`, `amendmentDescription`, `isEvaluationFixture`, `activeVersionId`, `deletedAt`). |
| **`DocumentVersion`** | Immutable PDF revision records (`version`, `status`, `storageKey`, `fileName`, `sizeBytes`, `pageCount`, `ocrPages[]`, `sha256`, `attemptCount`, `errorMessage`). |
| **`DocumentPackage`** | Multi-package junction table mapping non-global documents to one or more packages. |
| **`DocumentJob`** | Durable indexing state machine (`QUEUED`, `PROCESSING`, `COMPLETED`, `FAILED`, `CANCELLED`), `dedupeKey`, `attempts`, `maxAttempts`, `lockedAt`, `lastError`. |
| **`DocumentChunk`** | Indexed page/clause/table segments (`vectorId` matching Qdrant point ID, `documentVersionId`, `chunkIndex`, `pageStart`, `pageEnd`, `clauseNumber`, `heading`, `content`). |
| **`Conversation` & `Message`** | Persistent multi-turn chat sessions (`packageId`, `title`) and messages storing JSONB `citations` and `relatedPassages` snapshots. |
| **`Feedback`** | Per-user message ratings (`1` / `-1`) and optional comments linked to user, conversation, and message. |

---

## 8. RAG Pipeline Explained Step by Step

Implemented across [`hybrid-retrieval.service.js`](server/src/services/hybrid-retrieval.service.js) and [`chat.service.js`](server/src/services/chat.service.js):

1. **RBAC & Active Version Resolution:** Queries PostgreSQL for all non-deleted, `READY`, non-fixture (`isEvaluationFixture: false`) documents accessible to the authenticated user (`activeVersionId`). Unauthorized packages never enter vector or keyword searches.
2. **Multi-Turn Query Contextualization:** Uses up to 3 recent user turns when expanding follow-up queries while stripping prior inline citation tags from assistant history.
3. **Variant A Clause Extraction:** Extracts single or nested clause identifiers (e.g., `13.3`, `4.12.3`, `1704`, `15.29`, `9.8`) using regex boundary rules that prevent `4.1` from colliding with `4.1.2`.
4. **Parallel Hybrid Search:**
   - **Semantic ANN:** Embeds the query via Gemini (`gemini-embedding-2`, 768d) and queries Qdrant filtered by the authorized `documentVersionId` list.
   - **Full-Text Search (FTS):** Runs PostgreSQL `websearch_to_tsquery` + `ts_rank_cd` over `DocumentChunk`.
   - **Exact-Clause Boundary Match:** Queries PostgreSQL chunks matching exact clause headings/numbers inside authorized active versions.
5. **Reciprocal Rank Fusion (RRF) & Sorting:** Combines candidate rankings across sources and **sorts by fused score before slicing**, assigning exact-clause hits `weight = 10` so exact clauses always rank #1 even when semantic similarity is low.
6. **Circular Amendment Precedence:** Traces `amendsDocumentId` + `targetClauseNumber` links. Circulars with `effectiveDate > today` are tagged `not-yet-effective` and never applied as current rules; older effective circulars are tagged `superseded`; the latest effective circular (`effectiveDate <= today`) is paired with the original clause.
7. **Grounded SSE Generation & Strict Citation Validation:** Instructs Gemini (`gemini-3.5-flash-lite`) to end every factual line with `[[cite:UUID]]`. The backend validates every marker against the retrieved chunk IDs, strips unsupported lines, resolves the best printed page via `resolveCitationPageNumber`, persists up to 3 `relatedPassages`, or returns the fixed insufficient-evidence response if zero verified lines remain.

---

## 9. Document Upload, Indexing, Retrieval & Replacement Workflows

- **Upload (`POST /api/documents/upload`):** Admin submits PDF + metadata (validated by `multer` + Zod, rate-limited to 10 uploads / 15 min). Stored privately in `local` or Backblaze B2 storage; creates `Document`, `DocumentVersion (v1)`, and `DocumentJob` in **`QUEUED`** state (`202 Accepted`).
- **Manual Indexing (`POST /api/documents/:documentId/process`):** Admin clicks **Process / Start Indexing**. `DocumentIndexingRunner` claims the `QUEUED` or `FAILED` job inside a transactional `FOR UPDATE SKIP LOCKED` lock, sets `PROCESSING`, calls FastAPI `/extract` (PyMuPDF + `find_tables()` + 300 DPI Tesseract OCR), chunks pages/tables, generates 768d embeddings, upserts vectors to Qdrant, atomically promotes `activeVersionId`, and transitions to **`READY`** (or **`FAILED`** with safe redacted diagnostics).
- **Non-Flickering UI Status Polling:** [AdminDocumentsPage.jsx](client/src/pages/AdminDocumentsPage.jsx) fetches the full list once on mount, tracks active/queued IDs, polls `GET /api/documents/:documentId/status` sequentially, and patches only changed rows in-place via [admin-documents-data.js](client/src/pages/admin-documents-data.js).
- **Document Replacement (`POST /api/documents/:documentId/replace`):** Uploads version `N+1` in `QUEUED` state **without taking `v(N)` offline**. Once Admin processes `v(N+1)` to `READY`, `activeVersionId` atomically swaps and all Qdrant points for `v(N)` are deleted so superseded rules never leak into chat.
- **Direct Document Preview (`/documents`):** Both `ADMIN` and `HEAD_OFFICE` users (plus engineers for their accessible files) can click any row in [DocumentsPage.jsx](client/src/pages/DocumentsPage.jsx) to open the original PDF inside [PdfCitationModal.jsx](client/src/components/PdfCitationModal.jsx).

---

## 10. Authentication & Authorization Model

- **Session Authentication:** Email + bcrypt password login (`POST /api/auth/login`) sets a signed `HttpOnly`, `SameSite=Lax` (dev) / `SameSite=None; Secure` (production) JWT cookie (`infradocs_session`).
- **Roles:**
  - `ADMIN`: Full user, package, document upload/process/replace/delete, feedback, and evaluation report access.
  - `HEAD_OFFICE`: Cross-package read & chat access across all project packages (`PKG-01`, `PKG-02`, `PKG-03`, Global); no admin mutations.
  - `ENGINEER`: Strictly limited to explicitly assigned `UserPackage` entries plus `isGlobal: true` documents.
- **Security Hardening:** `helmet`, strict `CORS_ORIGIN` allowlist (`credentials: true`), Zod route/body/param validation, PDF magic-byte signature validation (`%PDF-`), rate limiting on login/upload/replace/chat, `Cache-Control: no-store` on `/api/*`, and private PDF streaming through authorized backend routes only.

---

## 11. Local Setup Instructions (From Scratch)

### Prerequisites
- **Node.js 20+** and **npm**
- **Docker Desktop** (with Docker Compose v2)
- **Google Gemini API key** (configured server-side only)

### Step 1: Clone the Repository
```powershell
git clone <your-repository-url>
cd InfraDocs
```

### Step 2: Configure Environment Files
Copy the provided templates (never commit `.env` files):
```powershell
if (-not (Test-Path .\server\.env)) { Copy-Item .\server\.env.example .\server\.env }
if (-not (Test-Path .\server\.env.compose)) { Copy-Item .\server\.env.compose.example .\server\.env.compose }
if (-not (Test-Path .\pdf-service\.env)) { Copy-Item .\pdf-service\.env.example .\pdf-service\.env }
if (-not (Test-Path .\client\.env)) { Copy-Item .\client\.env.example .\client\.env }
```
Edit `server\.env`, `server\.env.compose`, and `pdf-service\.env` so database credentials, `PDF_SERVICE_TOKEN`, `JWT_SECRET` (at least 32 random chars), and your `GEMINI_API_KEY` are set consistently.

### Step 3: Install Dependencies
```powershell
npm --prefix server install
npm --prefix client install
```

### Step 4: Start Docker Services, Migrate Database & Seed Sample Corpus

#### Option A — Recommended One-Command Local Launcher
From the repository root (`InfraDocs/`):
```powershell
powershell -File .\start-infradocs.ps1
```
*(or `node .\start-dev.mjs`; pass `-Build` / `--build` only if your Docker network allows pulling base images cleanly, or `-SkipCorpus` to skip checking `server/sample-pdfs`).*

This starts `postgres`, `qdrant`, and `pdf-service` via Docker Compose, waits for health endpoints, runs `prisma:generate`, `db:deploy`, and `db:seed`, idempotently checks the sample corpus, and launches the Backend API (`:3000`) and React Client (`:5173`).

#### Option B — Step-by-Step Startup
```powershell
# 1. Start PostgreSQL (:5432), Qdrant (:6333), and PDF/OCR service (:8001)
docker compose up -d

# 2. Generate Prisma Client, apply migrations, and seed demo users/packages
npm --prefix server run prisma:generate
npm --prefix server run prisma:validate
npm --prefix server run db:deploy
npm --prefix server run db:seed

# 3. Generate the 25-PDF (600-page) NH-48 corpus and seed records (requires Gemini quota to index new chunks)
New-Item -ItemType Directory -Force -Path .\server\sample-pdfs | Out-Null
docker run --rm -v "${PWD}\server\scripts:/scripts:ro" -v "${PWD}\server\sample-pdfs:/out" infradocs-pdf-service python /scripts/generate_sample_pdfs.py /out
node .\server\scripts\seed-sample-corpus.js

# 4. Run Backend API and Frontend Client in separate terminals
npm --prefix server start
npm --prefix client run dev
```

Open `http://localhost:5173` (Backend health: `http://127.0.0.1:3000/api/health`).

> **Docker TLS Proxy Note:** `compose.yaml` bind-mounts `./pdf-service/main.py` and `./pdf-service/tests` directly into `pdf-service` so container restarts pick up the latest repository PDF/OCR code even on networks where TLS proxies interfere with `docker compose build`.

---

## 12. Environment Variables Reference

Documented from [`.env.example`](.env.example), [`server/.env.example`](server/.env.example), [`server/.env.compose.example`](server/.env.compose.example), [`client/.env.example`](client/.env.example), and [`pdf-service/.env.example`](pdf-service/.env.example). **Never expose secrets in client `VITE_*` variables or commit `.env` files.**

### Frontend (`client/.env` / Vercel)
| Variable | Purpose | Example / Default | Secret? |
| --- | --- | --- | --- |
| `VITE_API_URL` | Base URL of the Express `/api` endpoint | `http://localhost:3000/api` (dev) / `https://<api>.onrender.com/api` (prod) | No |

### Backend API (`server/.env` / Render Web Service)
| Variable | Subsystem | Purpose | Secret? |
| --- | --- | --- | --- |
| `NODE_ENV` | Core | `development` locally; `production` enables `Secure` cross-site cookies, strict CORS, and B2 defaults | No |
| `PORT` | Core | HTTP bind port (`3000` locally; injected by Render in production) | No |
| `CORS_ORIGIN` | Security | Comma-separated allowed frontend origins (no `*` wildcard) | No |
| `COOKIE_SAME_SITE` | Auth | `lax` for localhost HTTP; `none` for cross-origin HTTPS (`Vercel -> Render`) | No |
| `TRUST_PROXY` | Security | `false` locally; `1` behind Render TLS proxy | No |
| `JWT_SECRET` | Auth | ≥ 32-character secret for signing `infradocs_session` JWT cookies | **Yes** |
| `JWT_EXPIRES_IN_SECONDS` | Auth | Cookie session TTL (`3600`, valid range `60–86400`) | No |
| `DATABASE_URL` | PostgreSQL / Neon | Runtime connection string (Neon pooled `-pooler` URL with `?sslmode=require` in prod) | **Yes** |
| `DIRECT_URL` | PostgreSQL / Neon | Direct unpooled connection URL required by `prisma migrate deploy` | **Yes** |
| `QDRANT_URL` | Qdrant (Local) | Local Qdrant endpoint (`http://localhost:6333`) used when not in production | No |
| `QDRANT_CLUSTER_ENDPOINT` | Qdrant Cloud | Production Qdrant Cloud cluster URL (`https://<cluster>.aws.cloud.qdrant.io`) | No |
| `QDRANT_API_KEY` | Qdrant Cloud | Qdrant Cloud API key sent in `api-key` header (ignored for localhost) | **Yes** |
| `QDRANT_COLLECTION` | Qdrant | Vector collection name (`infradocs_chunks_v1`) | No |
| `STORAGE_DRIVER` | Object Storage | `local` (disk `./uploads`) or `b2` (Backblaze B2 private bucket) | No |
| `DOCUMENT_STORAGE_DIR` | Local Storage | Local backup/upload directory (`./uploads`) | No |
| `B2_KEY_ID` | Backblaze B2 | Scoped B2 Application Key ID (e.g., `005...`; legacy alias `keyID` supported) | **Yes** |
| `B2_APPLICATION_KEY` | Backblaze B2 | Scoped B2 Application Key secret (legacy alias `applicationKey` supported) | **Yes** |
| `B2_ENDPOINT` | Backblaze B2 | S3-compatible endpoint (`https://s3.us-east-005.backblazeb2.com`; alias `bucket_endpoint`) | No |
| `B2_BUCKET_NAME` | Backblaze B2 | Private bucket name (keep `allPrivate`) | No |
| `B2_REGION` | Backblaze B2 | Signing region (`us-east-005`) | No |
| `MAX_PDF_BYTES` | Upload / Indexing | Maximum upload size in bytes (`26214400` = 25 MB) | No |
| `MAX_CONCURRENT_INDEXING_JOBS` | Indexing Runner | Concurrent in-process jobs triggered by Admin (`2` default, `1–10`) | No |
| `PDF_SERVICE_URL` | PDF/OCR Client | `http://127.0.0.1:8001` locally; Render internal service URL in production | No |
| `PDF_SERVICE_TOKEN` | PDF/OCR Client | Bearer token matching `pdf-service` | **Yes** |
| `GEMINI_API_KEY` | Gemini API | Google AI Studio / Gemini key used for embeddings & chat | **Yes** |
| `GEMINI_EMBEDDING_MODEL` | Gemini API | Embedding model (`gemini-embedding-2`) | No |
| `GEMINI_EMBEDDING_DIMENSIONS` | Gemini API | Vector dimensions (`768`; range `128–3072`, matches Qdrant) | No |
| `GEMINI_CHAT_MODEL` | Gemini API | Grounded chat streaming model (`gemini-3.5-flash-lite`) | No |

### Docker Compose Postgres (`server/.env.compose`)
- `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` (used only by local Docker `postgres` container).

### PDF/OCR Service (`pdf-service/.env` / Render Docker Service)
- `PDF_SERVICE_TOKEN` (**Secret**, must match backend), `MAX_PDF_BYTES` (`26214400`), `MAX_PDF_PAGES` (`500`), `OCR_MIN_TEXT_CHARS` (`50`), `TESSERACT_LANGUAGE` (`eng`).

---

## 13. Admin-Triggered Manual Indexing Architecture

InfraDocs eliminates the operational overhead of deploying a separate Render Background Worker service:

1. **Upload Creates `QUEUED` Job:** Uploading or replacing a PDF writes the file to storage, creates the `DocumentVersion` and `DocumentJob`, and returns immediately with `QUEUED`.
2. **Admin Clicks `Process / Start Indexing`:** Calls `POST /api/documents/:documentId/process`. [`DocumentIndexingRunner`](server/src/services/document-indexing-runner.service.js) enforces `409 Conflict` duplicate-click protection (`already-processing` / `already-ready`), claims the job via `claimDocumentJobByDocumentId()`, and executes [`processDocumentJob()`](server/src/services/document-processing.service.js) asynchronously in-process bounded by `MAX_CONCURRENT_INDEXING_JOBS` (`2` default, `maxPendingQueue: 25`).
3. **Startup Restart Recovery & Limitation:** Because manual indexing executes as an asynchronous in-process task inside the Node backend web service, a backend restart or Render instance spin-down mid-job interrupts active tasks. On startup (`server/src/server.js`), `recoverStaleDocumentJobs()` resets any abandoned `PROCESSING` locks cleanly back to `QUEUED` (without false `READY` promotion) so an Admin can immediately click **Process / Start Indexing** again. *(Legacy `npm --prefix server run worker` remains in the repo solely as an optional CLI fallback.)*

---

## 14. Cloud Deployment Guide

Full details are documented in [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md) and [`CLOUD_MIGRATION_REPORT.md`](CLOUD_MIGRATION_REPORT.md). Only **two Render web services** plus **one Vercel frontend** are required — **do not deploy a separate Background Worker**.

| Target Service | Platform | Root Directory | Build Command | Start Command & Health Check |
| --- | --- | --- | --- | --- |
| **PDF / OCR Service** | Render Docker Web Service | `pdf-service` | Dockerfile (`pdf-service/Dockerfile`) | `CMD`: `uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}` · Health: `/health` |
| **Node.js Backend API** | Render Node Web Service (Node 22+) | `server` | `npm ci && npx prisma generate && npx prisma migrate deploy` | Start: `npm start` (`0.0.0.0:$PORT`) · Health: `/api/health` |
| **React Frontend SPA** | Vercel (Vite preset) | `client` | `npm run build` (`dist/` + `client/vercel.json`) | Static CDN · Set `VITE_API_URL=https://<render-backend>.onrender.com/api` |
| **Relational DB** | Neon PostgreSQL | — | Managed (`sslmode=require`) | Use pooled `DATABASE_URL` + unpooled `DIRECT_URL` |
| **Vector Store** | Qdrant Cloud | — | Managed (`infradocs_chunks_v1`, `768`d Cosine) | Set `QDRANT_CLUSTER_ENDPOINT` + `QDRANT_API_KEY` |
| **Object Storage** | Backblaze B2 (`allPrivate`) | — | Managed Private S3 Bucket | Set `STORAGE_DRIVER=b2` + bucket-scoped `B2_KEY_ID` (`005...`) & `B2_APPLICATION_KEY` |
| **AI Provider** | Google Gemini API | — | Managed API | Set `GEMINI_API_KEY`, `GEMINI_EMBEDDING_MODEL=gemini-embedding-2`, `GEMINI_CHAT_MODEL=gemini-3.5-flash-lite` |

Idempotent cloud data migration helpers live in `server/scripts/`:
- `node server/scripts/migrate-postgres-to-neon.js`
- `node server/scripts/migrate-qdrant-to-cloud.js`
- `node server/scripts/migrate-pdfs-to-b2.js --bucket <bucket-name>`

---

## 15. Testing Instructions & Verified Results

### Run All Verification Commands
```powershell
# 1. Backend API & unit test suite (63 tests across auth, RBAC, upload/replace/process, Variant A, diagnostics)
npm --prefix server run test:api

# 2. Frontend unit tests (12 tests covering Admin polling helpers, chat state, PDF highlighting)
node --test client/test/*.test.js

# 3. Frontend ESLint & production Vite bundle
npm --prefix client run lint
npm --prefix client run build

# 4. Python PDF / table / OCR extraction tests (3 tests inside Docker container)
docker compose exec -T pdf-service python -m unittest discover -s tests -v
```

### Verified Test Summary (All Executed Locally After Latest Code Changes)
| Suite / Check | Result | Scope Covered |
| --- | --- | --- |
| **Backend (`npm --prefix server run test:api`)** | **63 / 63 Passed** (`0` failed, `0` skipped) | Auth, RBAC, package isolation, upload/replace/process state machine, startup job recovery, Qdrant/B2 storage, redacted Gemini error diagnostics |
| **Frontend (`node --test client/test/*.test.js`)** | **12 / 12 Passed** (`0` failed) | `admin-documents-data.js`, `chat-data.js`, `pdf-highlight.js` |
| **Frontend Lint & Build** | **Passed** (`0` ESLint errors, clean `dist/`) | React hooks, Vite production bundle |
| **Python PDF Service** | **3 / 3 Passed** | PDF magic-byte validation, native text vs. scanned 300 DPI OCR page numbering |
| **Evaluation Dataset Validator (`npm --prefix server run evaluate:validate`)** | **`valid: true`** (`25` cases, `0` errors) | Schema validation, role/document/page integrity against corpus |

---

## 16. Evaluation Methodology & 25-Question Dataset

All **25** benchmark cases live in [`server/evaluation/cases.json`](server/evaluation/cases.json) (schema: [`server/evaluation/schema.json`](server/evaluation/schema.json), readable Q&A guide: [`server/evaluation/25_Evaluation_Questions_and_Answers.md`](server/evaluation/25_Evaluation_Questions_and_Answers.md)), grounded against the **25-PDF / 600-page** NH-48 infrastructure corpus across **16 distinct expected documents**.

```powershell
# Validate dataset schema and corpus references
npm --prefix server run evaluate:validate

# Run live end-to-end 25-case benchmark (requires active Gemini API quota)
npm --prefix server run evaluate:live
```

**Recorded Live Benchmark Results** ([`server/evaluation/reports/2026-12-02_evaluation_report.md`](server/evaluation/reports/2026-12-02_evaluation_report.md) and [`CLOUD_MIGRATION_REPORT.md`](CLOUD_MIGRATION_REPORT.md)):
- **Evaluated / Passed:** `25 / 25` (`100%`, `0` errors — verified on both local Docker stack and migrated Neon + Qdrant Cloud + Backblaze B2 stack)
- **Top-5 Document & Page Accuracy:** `100%` (`22 / 22` answerable cases)
- **Citation Accuracy & Completeness:** `100%` (`25 / 25`, `0` missing/incorrect citations)
- **Expected Fact Coverage & Faithfulness:** `100%` (`22 / 22` and `25 / 25`)
- **Category Breakdown:** Exact Clause / Variant A (`5/5`), Circular Amendments (`6/6`), Effective Dates (`3/3`), Atomic Tables (`3/3`), Scanned OCR Pages (`2/2`), Authorized MOMs (`4/4`), Security & Unanswerable Refusals (`3/3` with `0` RBAC leakage violations)

---

## 17. Known Limitations & Current Deployment Status

1. **Deployment Status:** Neon PostgreSQL, Qdrant Cloud (`89` active vectors), and Backblaze B2 (`26` PDFs covering all `25` active corpus docs) are migrated and verified, while **production hosting on Render and Vercel has not yet been deployed live** (manual dashboard deployment per [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md)).
2. **Gemini Free-Tier Embedding Quota & IPv6 Timeout:** During repeated indexing experiments after the 25-PDF corpus was indexed, a test upload (`newdoc`, `225` chunks) failed before response with `UND_ERR_CONNECT_TIMEOUT` (observed alongside IPv6 connect timeouts on Windows while IPv4 succeeded) and live diagnostic probing confirmed the free-tier daily quota (`1,000` `embed_content_free_tier_requests/day` on `gemini-embedding-2`) is temporarily exhausted (`HTTP 429 RESOURCE_EXHAUSTED`). All **25 previously indexed NH-48 documents remain `READY` and searchable**, while indexing additional new PDFs requires quota availability or paid billing.
3. **In-Process Indexing Restart Sensitivity:** Admin-triggered tasks run asynchronously inside the Node web process; server restarts cancel active loops until startup recovery resets them to `QUEUED` for Admin retry.
4. **Local Database Configuration Note:** When cloud env values (`Neon`) are placed in `server/.env`, local `npm --prefix server run test:api` runs should pass local `DATABASE_URL` / `DIRECT_URL` so tests do not mutate cloud state.
5. **Corporate Proxy Docker Builds & Video Capture:** Hosts behind intercepting TLS proxies cannot build `FROM python:3.12-slim` directly (`compose.yaml` bind-mounts `./pdf-service` code locally as a workaround). Screen recording (`.mp4`) is manual via [`submission/DEMO_RECORDING_SCRIPT.md`](submission/DEMO_RECORDING_SCRIPT.md).

---

## 18. Development Demo Credentials

Seeded idempotently by `npm --prefix server run db:seed` strictly for development and panel demonstrations (automatically blocked when `NODE_ENV=production`):

| Role | Email | Password | Package Access |
| --- | --- | --- | --- |
| `ADMIN` | `admin@gmail.com` | `admin123` | All packages + Upload / Process / Replace / Users / Feedback |
| `HEAD_OFFICE` | `headoffice@gmail.com` | `head123` | All packages (`PKG-01`, `PKG-02`, `PKG-03`, Global) |
| `ENGINEER` | `engineer1@gmail.com` | `engineer1` | `PKG-01` + Global only |
| `ENGINEER` | `engineer2@gmail.com` | `engineer2` | `PKG-02` + Global only |
| `ENGINEER` | `engineer3@gmail.com` | `engineer3` | `PKG-03` + Global only |

---

## 19. Demo Instructions & Submission Checklist

- **Step-by-Step 4-Minute Walkthrough:** Follow [`submission/DEMO_RECORDING_SCRIPT.md`](submission/DEMO_RECORDING_SCRIPT.md) covering Admin document upload/processing, Variant A `Clause 13.3` streaming & PDF.js highlights, Circular `02`/`03` amendment precedence, `PKG-02` RBAC isolation vs. Head Office, Table `4.2` & scanned OCR Page `58`, and `M35 -> M40` replacement.
- **Submission Artifacts:**
  - [`README.md`](README.md) — Updated complete project & cloud deployment guide
  - [`submission/InfraDocs_Assignment_3_Presentation.pptx`](submission/InfraDocs_Assignment_3_Presentation.pptx) — 12-slide final presentation with architecture/workflow diagrams and verified UI screenshots
  - [`submission/README_SUBMISSION_CHECKLIST.md`](submission/README_SUBMISSION_CHECKLIST.md) — Final deliverable checklist
  - [`InfraDocs_Final_Assignment_3_Report.md`](InfraDocs_Final_Assignment_3_Report.md), [`CLOUD_MIGRATION_REPORT.md`](CLOUD_MIGRATION_REPORT.md), and [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md)

---

## 20. Future Improvements

- **Batch Embedding API Support (`:batchEmbedContents`):** Reduce embedding HTTP requests by up to 100× (e.g., 225 chunks in 3 requests instead of 225) and checkpoint embedded chunks so retries resume cleanly.
- **IPv4-First Connection Strategy:** Enforce IPv4-first DNS/Undici dispatch for external Gemini API calls on dual-stack hosts with broken IPv6 egress.
- **Fail-Fast Daily Quota Handling:** Detect `EmbedContentRequestsPerDay` `429` errors immediately instead of waiting on bounded retries, and surface actionable reset timing to Admins.
- **Automated Cloud CI/CD & E2E Regression Pipeline:** Wire GitHub Actions for backend/frontend/PDF test gates and automated Playwright visual checks prior to Render and Vercel deployments.
