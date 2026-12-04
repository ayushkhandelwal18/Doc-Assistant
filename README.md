# InfraDocs – Infrastructure Document Intelligence

InfraDocs is a document Q&A and review application for civil and highway infrastructure projects. It lets administrators organize project PDFs by contract package and lets engineers query contracts, technical specifications, quality manuals, meeting minutes (MOMs), and circulars with page-level citations and an in-app PDF viewer.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Live Hosted Application](#2-live-hosted-application)
3. [Demo Login Credentials](#3-demo-login-credentials)
4. [Features & Live UI Screenshots](#4-features--live-ui-screenshots)
5. [Architecture](#5-architecture)
6. [End-to-End Workflow](#6-end-to-end-workflow)
7. [Technology Stack](#7-technology-stack)
8. [How to Use the Hosted Application](#8-how-to-use-the-hosted-application)
9. [Local Docker Setup](#9-local-docker-setup)
10. [Required Credentials](#10-required-credentials)
11. [Environment Variable Configuration](#11-environment-variable-configuration)
12. [Sample PDFs & Document Import](#12-sample-pdfs--document-import)
13. [Tests & Evaluation Results](#13-tests--evaluation-results)
14. [Limitations & Deployment Notes](#14-limitations--deployment-notes)
15. [Repository Structure](#15-repository-structure)

---

## 1. Project Overview

InfraDocs was built to make large infrastructure document sets easier to search and review without losing track of source clauses, package boundaries, or circular updates.

### Problems It Addresses

- **Scattered engineering records:** Project requirements are spread across Conditions of Contract, Technical Specifications, Quality Assurance Manuals, Design Reports, site MOMs, and sequential Policy Circulars.
- **Ungrounded LLM answers:** General chatbots often guess numerical values or specifications when project documents do not contain the answer.
- **Circular amendments:** Sequential circulars revise earlier clauses over time, so answering from the base contract without checking effective dates produces outdated guidance.
- **Package access boundaries:** Package-specific reports and MOMs (such as `PKG-01`, `PKG-02`, and `PKG-03`) should only be visible to authorized teams.
- **Clauses, tables, and scanned pages:** Pure semantic search often misses exact clause references (`Clause 13.3`, `Clause 1704`, `Section 15.29`), splits multi-row tables across chunks, or skips scanned bitmap pages without OCR.

### Users and Core Use Cases

| Role | Who Uses It | Primary Tasks |
| --- | --- | --- |
| `ADMIN` | Document controllers and system administrators | Upload and replace PDFs, assign packages and circular amendment metadata, trigger indexing via Process / Start Indexing, manage engineer accounts, and review feedback and evaluation reports. |
| `ENGINEER` | Package and site engineers | Browse assigned package and global documents, ask questions scoped to accessible documents, verify `[Document Title, Page]` citations in the PDF viewer, and submit answer feedback. |
| `HEAD_OFFICE` | Project directors and quality heads | Read documents and ask questions across all project packages (`PKG-01`, `PKG-02`, `PKG-03`, and global files) without admin write permissions. |

---

## 2. Live Hosted Application

Open the **Frontend Web App** link below to use InfraDocs in a browser. The Backend and PDF/OCR URLs are API services used by the application rather than user-facing websites.

| Service | Platform | URL | Role |
| --- | --- | --- | --- |
| Frontend Web App | Vercel | **https://infra-docs-assistant.vercel.app/** | Browser workspace (React + PDF.js) |
| Backend API | Render Web Service | https://infra-docs-backend.onrender.com | Express API, RBAC, RAG retrieval, SSE streaming, indexing |
| Backend Health Check | Render Web Service | https://infra-docs-backend.onrender.com/api/health | Returns `{"status":"ok"}` when the Node API is awake |
| PDF / OCR Service | Render Docker Web Service | https://infra-docs-pdf-service.onrender.com | FastAPI service running PyMuPDF and 300 DPI Tesseract OCR |
| PDF Service Health Check | Render Docker Web Service | https://infra-docs-pdf-service.onrender.com/health | Returns `{"status":"ok"}` when the OCR container is awake |

Render free-tier instances sleep after inactivity. If the backend or PDF service has been idle, visiting `/api/health` or `/health` first wakes it up in roughly 25–45 seconds.

---

## 3. Demo Login Credentials

| Role | Email | Password | Document Scope |
| --- | --- | --- | --- |
| `ADMIN` | `admin@gmail.com` | `admin123` | All packages + upload, replace, indexing, users, feedback |
| `HEAD_OFFICE` | `headoffice@gmail.com` | `head123` | Read and chat across `PKG-01`, `PKG-02`, `PKG-03`, and global documents |
| `ENGINEER` (`PKG-01`) | `engineer1@gmail.com` | `engineer1` | `PKG-01` and global documents only |
| `ENGINEER` (`PKG-02`) | `engineer2@gmail.com` | `engineer2` | `PKG-02` and global documents only |
| `ENGINEER` (`PKG-03`) | `engineer3@gmail.com` | `engineer3` | `PKG-03` and global documents only |

---

## 4. Features & Live UI Screenshots

Screenshots from the hosted frontend at `https://infra-docs-assistant.vercel.app/`:

### Sign-In & Overview Dashboard

- **Role-based authentication (`/login`):** Uses bcrypt password verification and `HttpOnly` JWT session cookies (`SameSite=None; Secure` across Vercel and Render).
- **Overview (`/admin`, `/head-office`, `/engineer`):** Displays accessible package and document counts, role badge, and quick navigation cards.

| Sign-In Screen | Administrator Overview |
| :---: | :---: |
| ![Login Screen](docs/screenshots/01-login.png) | ![Overview Dashboard](docs/screenshots/02-overview-dashboard.png) |

### Package Isolation & Document Library

- **Package scope (`/packages`):** `ADMIN` and `HEAD_OFFICE` accounts view all three packages (`PKG-01`, `PKG-02`, `PKG-03`), while `Engineer 1` sees only `PKG-01`.
- **Document library (`/documents`):** Supports text search, status filtering, and click-to-open PDF viewing for every authorized file.

| Admin Packages View | Engineer 1 Packages View (`PKG-01` Only) |
| :---: | :---: |
| ![Admin Packages](docs/screenshots/03-packages.png) | ![Engineer Packages](docs/screenshots/12-engineer-packages.png) |

| Document Library (`/documents`) | In-App PDF.js Viewer (`Conditions of Contract (NH-48)`) |
| :---: | :---: |
| ![Documents Library](docs/screenshots/04-documents-library.png) | ![PDF.js Viewer](docs/screenshots/09-pdf-viewer.png) |

### Admin Document Management & Manual Indexing

- **Lifecycle controls (`/admin/documents`):** Tracks total, `READY`, `PROCESSING`, and `FAILED` documents. Uploaded PDFs start in `QUEUED` and wait until an Admin clicks **Process / Start Indexing**. Active jobs poll `GET /api/documents/:documentId/status` per row so the table stays in place without flickering.
- **Version replacement:** Uploading a new PDF version keeps the active `READY` version searchable until the new version finishes indexing and swaps atomically.

| Upload Form & Status Summary | Document Table (`READY`, `v1`, `Replace PDF`) |
| :---: | :---: |
| ![Admin Document Management](docs/screenshots/05-admin-document-management.png) | ![Admin Document Table](docs/screenshots/05b-admin-documents-table.png) |

### User Management, Feedback & Evaluation View

- **User management (`/admin/users`):** Lets Admins create package-scoped engineer accounts without returning password hashes.
- **Feedback & evaluation metrics (`/admin/feedback`):** Shows user ratings/comments alongside recorded 25-case benchmark scores.

| User Management (`/admin/users`) | Feedback & Evaluation Metrics (`/admin/feedback`) |
| :---: | :---: |
| ![Admin Users](docs/screenshots/06-admin-users.png) | ![Feedback and Evaluations](docs/screenshots/07-feedback-evaluations.png) |

### Grounded Chat Assistant

- **Chat workspace (`/chat`):** Includes package-scope filtering, conversation history (create, rename, delete), an immediate-clear composer (`Enter` sends, `Shift+Enter` adds a newline), SSE token streaming, `[Document Title, Page]` citations, `VERIFIED SOURCES` cards, `Closest relevant passages`, and rating controls.
- Clicking any `VERIFIED SOURCES` card opens [`PdfCitationModal.jsx`](client/src/components/PdfCitationModal.jsx) at the cited page with TextLayer passage highlighting.

### Engineer Chat, Source Citations & PDF Highlighting

The sequence below shows the end-to-end question-answering workflow from an Engineer (`PKG-01`) workspace on the deployed application:

1. **Question and Grounded Answer:** Engineer 1 asks about highway construction noise limits and dust-control measures. InfraDocs retrieves authorized project documents and streams bulleted answers with inline `[Document Title, Page]` references (`70 dB (A)`, `50 dB (A)`, `45 dB (A)` from Pages 12 and 13).

   ![Engineer Chat Question and Cited Answer](docs/screenshots/13-engineer-chat-answer.jpg)

2. **Verified Sources List:** Beneath the response, `VERIFIED SOURCES (4)` lists each supporting document and page reference with direct `Open PDF` links.

   ![Verified Sources with Open PDF Links](docs/screenshots/14-chat-verified-sources.jpg)

3. **Cited PDF Page Highlighting (Noise Limits — Page 12):** Clicking `Open PDF` on a Page 12 source opens the integrated PDF.js modal directly at Page `12` of `50` (`Clause 111.1`) and highlights the matching noise-limit lines on the page.

   ![PDF Viewer Highlighting Noise Limits on Page 12](docs/screenshots/15-pdf-citation-noise-page12.jpg)

4. **Cited PDF Page Highlighting (Dust Control — Page 13):** Opening a Page 13 citation navigates to Page `13` of `50` and highlights `Clause 111.5 Precautions against Dust`.

   ![PDF Viewer Highlighting Dust Control Clause on Page 13](docs/screenshots/16-pdf-citation-dust-page13.jpg)

5. **Closest Relevant Passages and Feedback:** Expanding `Closest relevant passages (3)` lets users inspect supporting retrieved chunks across accessible documents (such as the Environmental & Dust Control Compliance Manual and Bidding Documents) and rate the response (`Helpful` saved).

   ![Closest Relevant Passages and Saved Helpful Feedback](docs/screenshots/17-chat-passages-feedback-saved.jpg)

---

## 5. Architecture

InfraDocs separates static frontend hosting, API and RAG orchestration, Python PDF/OCR extraction, relational state, vector search, and private PDF object storage without running a separate background worker process.

```mermaid
flowchart LR
    User["Users\nAdmin / Engineer / Head Office"] -->|HTTPS + HttpOnly JWT Cookie| Vercel["Vercel Frontend\nReact 19 + Vite 8 + PDF.js"]
    Vercel -->|REST API + SSE Stream\n/api/* credentials: include| Backend["Render Node Backend\nExpress 5 + Prisma\nAuth / RBAC / Hybrid RAG / Indexing Runner"]

    Backend -->|SQL + tsvector FTS +\nExact Clause Lookup| Neon[("Neon PostgreSQL\nUsers, Packages, Versions,\nJobs, Chunks, Chat, Feedback")]
    Backend -->|768d Filtered Cosine ANN| Qdrant[("Qdrant Cloud\ninfradocs_chunks_v1")]
    Backend -->|Private S3 API\nPut/Get/Delete Stream Proxy| B2[("Backblaze B2\nallPrivate Bucket")]
    Backend -->|HTTPS POST /extract\nBearer Token Auth| PDF["Render PDF/OCR Service\nFastAPI + PyMuPDF +\n300 DPI Tesseract OCR"]
    Backend -->|HTTPS Embeddings & SSE\nx-goog-api-key Server-Side| Gemini["Google Gemini API\ngemini-embedding-2 + gemini-3.5-flash-lite"]
```

### Service Responsibilities

- **Vercel Frontend ([`client/`](client/)):** Role-guarded React SPA, row-level Admin status polling, SSE chat UI, and PDF.js canvas + TextLayer viewer.
- **Render Node Backend ([`server/`](server/)):** Session authentication (`HttpOnly` JWT cookies), package-level RBAC, document upload/replace APIs, bounded in-process `DocumentIndexingRunner`, hybrid retrieval engine, citation validator, and authenticated PDF streaming proxy.
- **Render PDF/OCR Service ([`pdf-service/`](pdf-service/)):** Stateless FastAPI container using PyMuPDF (`fitz`) for page text, `find_tables()` table extraction, and 300 DPI Tesseract OCR when a page has fewer than 50 non-whitespace characters.
- **Neon PostgreSQL ([`schema.prisma`](server/prisma/schema.prisma)):** Stores users, packages, document metadata, amendment links, `DocumentVersion` records, `DocumentJob` locks, `DocumentChunk` full-text (`tsvector`) rows, conversations, messages, and feedback.
- **Qdrant Cloud:** Stores 768-dimensional Cosine vectors (`infradocs_chunks_v1`) indexed on `documentVersionId` and `documentId`.
- **Backblaze B2:** Private S3-compatible bucket (`allPrivate`) holding uploaded PDFs; files are streamed only through authenticated backend endpoints.
- **Google Gemini API:** Generates 768-dimensional embeddings (`gemini-embedding-2`) and grounded streamed answers (`gemini-3.5-flash-lite`).

---

## 6. End-to-End Workflow

Document indexing runs on demand through the backend API, and authorization filtering happens in PostgreSQL before any chunks are retrieved or sent to Gemini.

```mermaid
flowchart TD
    A["1. Admin Uploads PDF\nMetadata, Package Scope & Amendment Links"] --> B["Save PDF to Backblaze B2\nCreate Document + Version (vN) + Job = QUEUED"]
    B --> C["2. Admin Clicks Process / Start Indexing\nPOST /api/documents/:id/process"]
    C --> D["In-Process Runner Claims Job\nFOR UPDATE SKIP LOCKED -> PROCESSING"]
    D --> E["FastAPI PDF/OCR Service\nPyMuPDF Text + find_tables() + 300 DPI OCR"]
    E --> F["Page & Atomic Table Chunking\nPreserve Clause Numbers & Isolate OCR Pages"]
    F --> G["Gemini Embeddings (768d)\nUpsert Vectors to Qdrant Cloud"]
    G --> H["Atomic DB Swap: READY\nUpdate activeVersionId & Delete Old v(N) Vectors"]

    Q["3. Engineer / Head Office Asks Question\nComposer Clears on Submit"] --> R["Pre-LLM Authorization Filter\nPostgreSQL Resolves Allowed activeVersionIds\n(Assigned Packages + Global, READY, Non-Fixture)"]
    R --> S["Variant A Clause Detection + Hybrid Search\nQdrant Filtered ANN + Postgres FTS + Exact Clause SQL"]
    S --> T["RRF Merge & Circular Precedence\nApply Latest effectiveDate <= Today; Skip Future Drafts"]
    T --> U["Gemini Grounded SSE Generation\nValidate Every Sentence Against [[cite:UUID]]"]
    U --> V["Render Answer & [Doc, Page] Cards\n(Or Refusal Message When Unsupported)"]
    V --> W["PDF.js Modal Opens Cited Page\nPrivate Backend Proxy Streams PDF + Highlights Passage"]
```

### Variant A — Exact Clause Retrieval

Questions that ask for a specific clause (such as `What does Clause 13.3 say?` or `What does Clause 1704 say?`) are handled through an exact-clause retrieval path in addition to normal vector and keyword search.

- **Clause detection:** `clauseFromQuestion()` in [`hybrid-retrieval.service.js`](server/src/services/hybrid-retrieval.service.js) extracts references like `Clause 13.3`, `Section 15.29`, `Clause 1704`, or nested dotted clause numbers such as `4.12.3`.
- **Bypassing low vector scores:** In parallel with Qdrant semantic search and PostgreSQL full-text search, `findExactClauseRows()` queries authorized `DocumentChunk` rows directly in PostgreSQL and checks strict clause boundaries with `hasClauseBoundary()` so related numbers like `4.1` and `4.1.2` do not collide.
- **Priority ranking:** Exact-clause matches receive an RRF score weight of `10` (compared to `1` for standard semantic and keyword results) before candidate sorting and truncation, placing the requested clause first even when semantic similarity ranks it low.
- **Original wording and citations:** When `isExactClauseQuery` matches phrases like `"What does Clause ... say?"`, `buildSystemInstruction()` in [`chat.service.js`](server/src/services/chat.service.js) instructs Gemini to quote the clause word for word, `resolveCitationPageNumber()` maps the passage to its exact printed page inside multi-page chunks, and `validateAnswerLine()` enforces valid `[Document Title, Page]` citations.

**Example Question and Expected Behaviour**
- **Question:** `What does Clause 13.3 say?`
- **Expected Behaviour:** Retrieves Clause 13.3 from `Conditions of Contract (NH-48)` even if other sections score higher in Qdrant, quotes the full wording on Variation responses (`14 days`, updated programme impact assessment, detailed rate analysis, unaffected works, and numbered Variation Orders), and attaches the `[Conditions of Contract (NH-48), Page 4]` citation.

---

## 7. Technology Stack

The project uses React 19 and Vite 8 for the frontend, Node.js (20+) and Express 5 for the backend, Python 3.12 with FastAPI for PDF/OCR extraction, and Docker Compose for local infrastructure services.

| Layer | Technology | Purpose |
| --- | --- | --- |
| Frontend | React 19, React Router, Vite 8, PDF.js (`pdfjs-dist`) | SPA interface, role-guarded routing, SSE chat UI, and in-app PDF page highlighting |
| Backend | Node.js 20+, Express 5, Prisma ORM, Zod, Multer, Helmet, `express-rate-limit` | REST and SSE API, input validation, rate limiting, hybrid RAG, and in-process indexing |
| Authentication | `jsonwebtoken`, `bcryptjs`, `cookie-parser` | `HS256` JWT sessions stored in `HttpOnly` cookies |
| Relational Database | PostgreSQL 17 (Local Docker / Neon) | Users, RBAC assignments, document versions, job queue state, FTS chunks, chat history, feedback |
| Vector Database | Qdrant (Local Docker / Qdrant Cloud) | 768-dimensional Cosine similarity search pre-filtered by authorized `documentVersionId` |
| Object Storage | Backblaze B2 (`@aws-sdk/client-s3`) or local filesystem | Private PDF storage (`STORAGE_DRIVER=b2` in production, `local` in dev) |
| PDF & OCR Service | Python 3.12, FastAPI, PyMuPDF, Tesseract OCR (`eng`), Uvicorn | Page text extraction, structured table serialization, and 300 DPI OCR on scanned pages |
| AI & Embeddings | Google Gemini API (`gemini-embedding-2`, `gemini-3.5-flash-lite`) | Document/query embeddings and citation-checked answer streaming |
| Cloud Hosting | Vercel, Render Web Service, Render Docker Web Service | Managed static frontend, Node API, and containerized PDF/OCR service |

---

## 8. How to Use the Hosted Application

1. Open **https://infra-docs-assistant.vercel.app/**.
2. Sign in using one of the demo accounts (`admin@gmail.com`, `headoffice@gmail.com`, or `engineer1@gmail.com`).
3. Browse files under **Documents** (`/documents`):
   - Only documents accessible to your role and assigned packages are shown.
   - Filter by title, reference, package, or status (`READY`, `QUEUED`, `PROCESSING`, `FAILED`).
   - Click any `READY` document row to preview its PDF in the modal viewer.
4. Ask questions in **Chat assistant** (`/chat`):
   - Optionally narrow the **Search scope** dropdown to a single accessible package.
   - Enter a question such as `What does Clause 13.3 say?` or `Has any circular changed the Clause 7.4 completion date?` and press `Enter` (`Shift+Enter` inserts a new line).
   - Review streamed citations (`[Document Title, Page]`), `VERIFIED SOURCES` cards, `Closest relevant passages`, and submit feedback (`Helpful` / `Needs work`).
   - Click **Open PDF** on a citation card to jump directly to that page with passage highlights.
5. Perform Admin operations (`/admin/documents`, `/admin/users`, `/packages`, `/admin/feedback`):
   - Upload new PDFs with metadata, package scope, and optional circular amendment targets (`amendsDocumentId`, `targetClauseNumber`, `effectiveDate`).
   - Click **Process / Start Indexing** on `QUEUED` or `FAILED` entries to run extraction, chunking, and Qdrant indexing.
   - Use **Replace PDF** to upload `v(N+1)` without interrupting searches against `v(N)` until indexing finishes.

---

## 9. Local Docker Setup

For local development, PostgreSQL (`:5432`), Qdrant (`:6333`), and the FastAPI PDF/OCR service (`:8001`) run in Docker via [`compose.yaml`](compose.yaml), while the Express backend (`:3000`) and Vite frontend (`:5173`) run on your host machine with Node.js.

A fresh local Docker setup starts with an empty PostgreSQL database, empty Qdrant index, and empty local `uploads/` directory. It does not automatically download production PDFs or Neon records; see [Sample PDFs & Document Import](#12-sample-pdfs--document-import) to populate local data.

### Step 1: Clone and Install Dependencies

```powershell
git clone https://github.com/ayushkhandelwal18/Doc-Assistant.git
cd Doc-Assistant
npm --prefix server install
npm --prefix client install
```

### Step 2: Configure Local Environment Files

Copy the template files without committing `.env` files to Git:

```powershell
if (-not (Test-Path .\server\.env)) { Copy-Item .\server\.env.example .\server\.env }
if (-not (Test-Path .\server\.env.compose)) { Copy-Item .\server\.env.compose.example .\server\.env.compose }
if (-not (Test-Path .\pdf-service\.env)) { Copy-Item .\pdf-service\.env.example .\pdf-service\.env }
if (-not (Test-Path .\client\.env)) { Copy-Item .\client\.env.example .\client\.env }
```

Update `server\.env`, `server\.env.compose`, and `pdf-service\.env`:

- Match `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD` with `DATABASE_URL` and `DIRECT_URL` (`localhost:5432`).
- Set identical `PDF_SERVICE_TOKEN` values in `server\.env` and `pdf-service\.env`.
- Set `JWT_SECRET` to a random string of at least 32 characters.
- Set `GEMINI_API_KEY` to your Gemini API key.
- Keep `NODE_ENV=development`, `STORAGE_DRIVER=local`, and `QDRANT_URL=http://localhost:6333`.

### Step 3: Start Docker Services, Migrations, and Seed Data

**Option A — Unified local launcher ([`start-infradocs.ps1`](start-infradocs.ps1) / [`start-dev.mjs`](start-dev.mjs)):**

```powershell
powershell -File .\start-infradocs.ps1
```

Pass `-Build` to rebuild the `pdf-service` container image, or `-SkipCorpus` to skip checking `server/sample-pdfs`.

**Option B — Manual step-by-step commands:**

```powershell
# 1. Start PostgreSQL, Qdrant, and PDF/OCR containers
docker compose up -d

# 2. Prepare Prisma client, run migrations, and seed demo accounts/packages
npm --prefix server run prisma:generate
npm --prefix server run db:deploy
npm --prefix server run db:seed

# 3. Start backend API (Terminal 1) and frontend client (Terminal 2)
npm --prefix server start
npm --prefix client run dev
```

Open `http://localhost:5173` in your browser (`http://127.0.0.1:3000/api/health` for API health).

---

## 10. Required Credentials

| Service / Credential | Where to Obtain It | Used By |
| --- | --- | --- |
| Neon PostgreSQL (`DATABASE_URL`, `DIRECT_URL`) | Neon Console → Project → Connection Details (pooled `-pooler` string for runtime, direct string for migrations, with `?sslmode=require`) | Render Backend |
| Qdrant Cloud (`QDRANT_CLUSTER_ENDPOINT`, `QDRANT_API_KEY`) | Qdrant Cloud Dashboard → Clusters → API Keys | Render Backend |
| Google Gemini API (`GEMINI_API_KEY`) | Google AI Studio (`aistudio.google.com/apikey`) | Render Backend & Local Backend |
| Backblaze B2 (`B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_NAME`, `B2_ENDPOINT`) | Backblaze B2 Console → Application Keys (bucket-scoped key with `readFiles`, `writeFiles`, `deleteFiles` on a private `allPrivate` bucket) | Render Backend |
| JWT Signing Secret (`JWT_SECRET`) | Generate locally using a CSPRNG (`>= 32` random characters) | Render Backend & Local Backend |
| PDF Service Token (`PDF_SERVICE_TOKEN`) | Generate a random shared secret (`64` characters recommended) configured identically on backend and PDF service | Backend ↔ PDF/OCR Service |

---

## 11. Environment Variable Configuration

Environment variables are grouped by deployment target below. Keep all secret values out of Git and client-side `VITE_*` bundles.

### Render Backend Web Service (`server/`)

| Variable | Requirement | Example Placeholder | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | Required in prod | `production` | Selects `QDRANT_CLUSTER_ENDPOINT`, `b2` storage default, `Secure` cookies, and strict CORS |
| `PORT` | Optional | `10000` (default `3000`) | HTTP listen port (`1–65535`) |
| `DATABASE_URL` | Required | `postgresql://<user>:<pass>@<pooler-host>/neondb?sslmode=require` | Prisma runtime PostgreSQL URL |
| `DIRECT_URL` | Required | `postgresql://<user>:<pass>@<direct-host>/neondb?sslmode=require` | Direct PostgreSQL URL used by `prisma migrate deploy` |
| `CORS_ORIGIN` | Required in prod | `https://infra-docs-assistant.vercel.app` | Comma-separated allowed origins (wildcards `*` rejected) |
| `COOKIE_SAME_SITE` | Optional | `none` | Defaults to `none` in `production`, `lax` otherwise |
| `TRUST_PROXY` | Optional | `1` | Defaults to `1` in `production`, `false` otherwise |
| `JWT_SECRET` | Required | `<random-32+-char-secret>` | Session signing secret (>= 32 chars, cannot contain `replace_with`) |
| `JWT_EXPIRES_IN_SECONDS` | Optional | `3600` | JWT cookie lifetime (`60–86400`) |
| `QDRANT_CLUSTER_ENDPOINT` | Required in prod | `https://<cluster>.aws.cloud.qdrant.io` | Qdrant Cloud cluster URL used first in `production` |
| `QDRANT_API_KEY` | Required for Cloud | `<qdrant-api-key>` | Sent as `api-key` header for non-localhost Qdrant |
| `QDRANT_COLLECTION` | Optional | `infradocs_chunks_v1` | Target vector collection name |
| `STORAGE_DRIVER` | Optional (`b2` in prod) | `b2` | `b2` or `local` (defaults to `b2` in `production`, `local` in dev) |
| `B2_KEY_ID` | Required when `b2` | `<b2-application-key-id>` | Also accepts legacy `keyID` |
| `B2_APPLICATION_KEY` | Required when `b2` | `<b2-application-key>` | Also accepts legacy `applicationKey` |
| `B2_ENDPOINT` | Required when `b2` | `https://s3.us-east-005.backblazeb2.com` | Also accepts `bucket_endpoint` |
| `B2_BUCKET_NAME` | Required when `b2` | `Infra-Docs` | Also accepts `B2_BUCKET` |
| `B2_REGION` | Optional | `us-east-005` | Inferred from `B2_ENDPOINT` if omitted |
| `PDF_SERVICE_URL` | Required | `https://infra-docs-pdf-service.onrender.com` | Base URL of FastAPI PDF/OCR service |
| `PDF_SERVICE_TOKEN` | Required | `<shared-64-char-token>` | Bearer token sent to `/extract` |
| `GEMINI_API_KEY` | Required | `<gemini-api-key>` | Sent server-side in `x-goog-api-key` header |
| `GEMINI_EMBEDDING_MODEL` | Optional | `gemini-embedding-2` | Embedding model name |
| `GEMINI_EMBEDDING_DIMENSIONS` | Optional | `768` | Vector size (`128–3072`, matching Qdrant collection) |
| `GEMINI_CHAT_MODEL` | Optional | `gemini-3.5-flash-lite` | Chat completion model name |
| `MAX_PDF_BYTES` | Optional | `26214400` | Max upload size in bytes (`1024–104857600`) |
| `MAX_CONCURRENT_INDEXING_JOBS` | Optional | `2` | Bounded in-process indexing concurrency (`1–10`) |

### Render PDF / OCR Docker Service (`pdf-service/`)

| Variable | Requirement | Example Placeholder | Purpose |
| --- | --- | --- | --- |
| `PDF_SERVICE_TOKEN` | Required | `<shared-64-char-token>` | Must match backend; `/extract` returns `503` if unset |
| `MAX_PDF_BYTES` | Optional | `26214400` | Maximum PDF payload accepted by `/extract` |
| `MAX_PDF_PAGES` | Optional | `500` | Maximum page limit per document |
| `OCR_MIN_TEXT_CHARS` | Optional | `50` | Minimum non-whitespace character count before running OCR |
| `TESSERACT_LANGUAGE` | Optional | `eng` | Installed Tesseract language pack (`tesseract-ocr-eng`) |

### Vercel Frontend (`client/`)

| Variable | Requirement | Example Placeholder | Purpose |
| --- | --- | --- | --- |
| `VITE_API_URL` | Required in prod | `https://infra-docs-backend.onrender.com/api` | API base URL; defaults locally to `http://localhost:3000/api` |

### Local Docker Overrides (`server/.env` & `server/.env.compose`)

| Variable | File | Example Placeholder | Purpose |
| --- | --- | --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | `server/.env.compose` | `infradocs`, `infradocs_dev`, `<local-password>` | Docker PostgreSQL container initialization |
| `QDRANT_URL` | `server/.env` | `http://localhost:6333` | Local Qdrant URL used when `NODE_ENV` is not `production` |
| `DOCUMENT_STORAGE_DIR` | `server/.env` | `./uploads` | Local disk directory used when `STORAGE_DRIVER=local` |

---

## 12. Sample PDFs & Document Import

The repository includes [`server/scripts/generate_sample_pdfs.py`](server/scripts/generate_sample_pdfs.py) and [`server/scripts/seed-sample-corpus.js`](server/scripts/seed-sample-corpus.js) to build a 25-PDF (600-page) sample highway project corpus:

- Conditions of Contract (`NH48-CON-001`, 80 pages) and Technical Specifications (`NH48-TS-002`, 100 pages)
- Quality Assurance Manual (`NH48-QM-003`, 60 pages, including Table 4.2 and two scanned OCR addendum pages at Pages 58–59)
- Six sequential Circulars (`NH48-CIR-001` through `NH48-CIR-006`, including a future-dated `2099-01-01` proposal)
- Package-scoped MOMs (`PKG-01`, `PKG-02`, `PKG-03`), Geotech, Drainage, Pavement, Bridge, Safety, and Environmental documents

To generate and register the sample corpus locally:

```powershell
New-Item -ItemType Directory -Force -Path .\server\sample-pdfs | Out-Null
docker run --rm -v "${PWD}\server\scripts:/scripts:ro" -v "${PWD}\server\sample-pdfs:/out" infradocs-pdf-service python /scripts/generate_sample_pdfs.py /out
node .\server\scripts\seed-sample-corpus.js
```

To import your own permitted PDFs:

1. Open `/admin/documents` as an Admin.
2. Upload the PDF, fill in title, document type, dates, package scope (`All Packages` or selected packages), and optional circular amendment fields (`amendsDocumentId`, `targetClauseNumber`).
3. Click **Process / Start Indexing** on the `QUEUED` row and wait for status to transition to `READY`.

Both `server/uploads/` and `server/sample-pdfs/` are listed in [`.gitignore`](.gitignore) so local PDFs and confidential project MOMs are never committed to Git.

---

## 13. Tests & Evaluation Results

### Automated Code Tests

Backend API tests write temporary records using `DATABASE_URL`; when running tests locally, make sure `server/.env` points `DATABASE_URL` and `DIRECT_URL` at local Docker PostgreSQL (`127.0.0.1:5432`) rather than Neon.

| Suite | Command | Result | Coverage |
| --- | --- | --- | --- |
| Backend API & Unit Tests | `npm --prefix server run test:api` | 63 passed, 0 failed, 0 skipped | Auth, RBAC, package boundaries, upload/replace/process flow, startup job recovery, Variant A clause lookup, B2/Qdrant clients, redacted error diagnostics |
| Frontend Unit Tests | `node --test client/test/*.test.js` | 13 passed, 0 failed, 0 skipped | Row-level status polling merge, chat composer draft state/restore, SSE normalization, PDF passage cleaning and highlight matching |
| PDF / OCR Container Tests | `docker compose exec -T pdf-service python -m unittest discover -s tests -v` | 3 passed, 0 failed | PDF header/MIME checks, native text vs. 300 DPI OCR extraction, 1-based page numbers |

### Build, Lint & Dataset Checks

- `npm --prefix client run lint`: passed with 0 ESLint errors.
- `npm --prefix client run build`: passed (`46` modules bundled to `client/dist/`).
- `npm --prefix server run evaluate:validate`: returned `valid: true` (`25` cases, `0` schema errors).

### Recorded Live RAG Evaluation

A 25-case live RAG evaluation (`npm --prefix server run evaluate:live`) is stored in [`server/evaluation/cases.json`](server/evaluation/cases.json), [`server/evaluation/25_Evaluation_Questions_and_Answers.md`](server/evaluation/25_Evaluation_Questions_and_Answers.md), [`server/evaluation/report.md`](server/evaluation/report.md), and [`server/evaluation/reports/2026-12-02_evaluation_report.md`](server/evaluation/reports/2026-12-02_evaluation_report.md). Those recorded runs cover 16 distinct documents across the 25-PDF NH-48 corpus and are not automatically rerun during code tests to avoid consuming Gemini quota:

| Metric / Category | Recorded Score | Notes |
| --- | --- | --- |
| Overall Cases Passed | 25 / 25 (100%) | 22 answerable + 2 unauthorized RBAC blocks + 1 out-of-corpus refusal |
| Top-5 Document & Page Accuracy | 22 / 22 (100%) | All answerable cases retrieved the target document and page in Top 5 |
| Citation Accuracy & Completeness | 25 / 25 (100%) | Every answer cited only supporting sources without fabricated pages |
| Expected Fact Coverage & Faithfulness | 22 / 22 and 25 / 25 (100%) | Expected clauses, values, and refusal responses matched corpus truth |
| Access Control Violations | 0 / 25 (0%) | Restricted `PKG-02` MOM and `PKG-03` Geotech queries blocked |
| Category Breakdown | 100% across all categories | Exact Clause / Variant A (5/5), Circulars (6/6), Effective Dates (3/3), Tables (3/3), OCR Pages (2/2), Authorized MOMs (4/4), Security & Unanswerable (3/3) |

---

## 14. Limitations & Deployment Notes

- **Render Free-Tier Cold Starts:** Both `infra-docs-backend` and `infra-docs-pdf-service` spin down after inactivity, adding roughly 25–45 seconds to the first request after idle periods.
- **In-Process Indexing & Restart Recovery:** Admin-triggered **Process / Start Indexing** runs inside [`DocumentIndexingRunner`](server/src/services/document-indexing-runner.service.js) (`MAX_CONCURRENT_INDEXING_JOBS=2`) without a separate background worker service. If the backend process restarts mid-job, `recoverStaleDocumentJobs()` in [`server/src/server.js`](server/src/server.js) resets interrupted `PROCESSING` locks back to `QUEUED` so an Admin can retry them safely. ([`server/src/workers/document-worker.js`](server/src/workers/document-worker.js) remains only as an optional CLI fallback.)
- **Gemini Embedding Quota Limits:** Free-tier daily quota (`1,000` requests/day on `gemini-embedding-2`) and dual-stack IPv6 connect timeouts on some Windows hosts can interrupt bulk indexing of large new PDFs. The 25 NH-48 project PDFs are already indexed and `READY` in Neon, Qdrant Cloud, and Backblaze B2.
- **Local Test Database Target:** Because integration tests seed fixtures and write temporary rows against `DATABASE_URL`, override `DATABASE_URL` and `DIRECT_URL` to localhost if your `server/.env` contains cloud connection strings.

---

## 15. Repository Structure

```text
InfraDocs/
├── .env.example                            # Multi-service environment template (no secrets)
├── .gitignore                              # Excludes .env*, node_modules, .venv, uploads, sample-pdfs, /submission/
├── README.md                               # Project documentation
├── compose.yaml                            # Local Docker services (postgres, qdrant, pdf-service)
├── start-dev.mjs                           # Local multi-service startup script
├── start-infradocs.ps1                     # Windows PowerShell wrapper for start-dev.mjs
├── docs/
│   └── screenshots/                        # 15 hosted UI and chat workflow screenshots
├── client/                                 # React + Vite + PDF.js frontend (Vercel root)
│   ├── .env.example
│   ├── .gitignore
│   ├── eslint.config.js
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── vercel.json                         # SPA route rewrite config
│   ├── vite.config.js
│   ├── public/
│   │   └── favicon.svg
│   ├── src/
│   │   ├── App.jsx                         # Role-guarded routes
│   │   ├── App.css                         # Workspace component styles
│   │   ├── index.css                       # Global design tokens
│   │   ├── main.jsx
│   │   ├── auth/                           # Session provider and hooks
│   │   ├── components/                     # AppShell, ProtectedRoute, PdfCitationModal, roleRoutes
│   │   ├── hooks/                          # useApiResource polling/fetch hook
│   │   ├── lib/                            # API client and PDF highlight matching
│   │   └── pages/                          # Login, Dashboard, Packages, Documents, Chat, Admin pages
│   └── test/                               # Frontend unit tests (13 tests)
├── pdf-service/                            # FastAPI + PyMuPDF + Tesseract OCR service (Render Docker root)
│   ├── .env.example
│   ├── Dockerfile
│   ├── main.py                             # /health and Bearer-protected /extract endpoints
│   ├── requirements.txt
│   └── tests/
│       └── test_extraction.py              # Python PDF/OCR tests (3 tests)
└── server/                                 # Node.js + Express + Prisma backend (Render Web root)
    ├── .env.example
    ├── .env.compose.example
    ├── package.json
    ├── package-lock.json
    ├── evaluation/                         # 25-case benchmark dataset, schema, Q&A reference & reports
    │   └── reports/                        # Dated evaluation outputs
    ├── prisma/
    │   ├── schema.prisma
    │   ├── seed.js                         # Dev-only demo users & packages
    │   └── migrations/                     # PostgreSQL migrations
    ├── scripts/                            # Sample PDF generator, corpus seeder, evaluator & cloud migration scripts
    │   └── lib/
    ├── src/
    │   ├── app.js                          # Express app setup and middleware
    │   ├── server.js                       # Startup lock recovery and HTTP listener
    │   ├── config/                         # env.js, prisma.js
    │   ├── controllers/                    # Request handlers for auth, packages, documents, chat, admin, health
    │   ├── middleware/                     # Auth, RBAC, multer upload, Zod validation, error handling
    │   ├── routes/                         # /api/* routers
    │   ├── services/                       # Hybrid retrieval, Gemini clients, Qdrant, B2/local storage, chunking, runner
    │   ├── utils/                          # Schemas, document access helpers, redacted diagnostics, http errors
    │   └── workers/
    │       └── document-worker.js          # Optional CLI worker fallback
    └── test/                               # Backend API and unit tests (63 tests)
```
