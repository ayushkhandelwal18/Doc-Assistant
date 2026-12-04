# InfraDocs – Infrastructure Document Intelligence

**InfraDocs** is a grounded Retrieval-Augmented Generation (RAG) workspace built for highway and civil infrastructure engineering teams. It answers technical, contractual, quality-assurance, and meeting-record questions **strictly from authorized project PDFs**, enforces server-side package access control prior to retrieval, quotes exact clauses verbatim (**Variant A**), resolves circular amendment precedence by effective date, extracts multi-row tables and scanned OCR pages, and opens cited pages inside an integrated PDF.js viewer with exact passage highlighting.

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

### What InfraDocs Does
InfraDocs transforms multi-hundred-page infrastructure documentation—Conditions of Contract, Technical Specifications, Quality Assurance Manuals, Geotechnical/Hydrology/Pavement/Bridge reports, Package Minutes of Meeting (MOMs), and sequential Policy Circulars—into a traceable, permission-aware Q&A and document verification system.

### Problem It Solves
Engineering teams reviewing large project repositories face four recurring failure modes when using generic search tools or ungrounded LLM chatbots:
- **Hallucinated numerical specs:** Generic models invent clauses or safety limits when documentation is absent or ambiguous.
- **Outdated rules from superseded circulars:** Sequential circulars modify base contract dates, binder grades, or curing durations; answering from the base contract alone causes compliance failures.
- **Cross-package data leakage:** Package-specific MOMs or site findings (e.g., `PKG-02` vs. `PKG-01`) must never leak to engineers assigned to another package.
- **Missed exact clauses, tables, and scanned addenda:** Pure vector similarity often misses exact alphanumeric clause lookups (`Clause 13.3`, `Clause 1704`, `Section 15.29`), splits multi-row QC tables across chunks, or skips scanned bitmap pages.

### Intended Users & Main Use Cases
| Role | Primary Intended Users | Main Use Cases |
| --- | --- | --- |
| **Admin (`ADMIN`)** | Document Controllers, System Administrators | Upload project PDFs, assign metadata/packages/circular links, replace versions safely, manually trigger **Process / Start Indexing**, manage engineer accounts, inspect user feedback & evaluation scores. |
| **Engineer (`ENGINEER`)** | Package / Site Civil Engineers | Browse package-authorized documents (`PKG-01` / `PKG-02` / `PKG-03` + Global), ask grounded clause/table/MOM questions with clickable PDF citations, submit thumbs-up/down feedback. |
| **Head Office (`HEAD_OFFICE`)** | Project Directors, PMC / Quality Heads | Read-only cross-package visibility and Q&A across all project packages (`PKG-01`, `PKG-02`, `PKG-03`, Global) without administrative mutation rights. |

---

## 2. Live Hosted Application

> **Important Distinction:** Use the **Frontend Web App** link in your browser to interact with InfraDocs. The Backend API and PDF/OCR URLs below are cloud runtime services accessed programmatically by the frontend/backend.

| Service | Platform | Live URL | Purpose |
| --- | --- | --- | --- |
| **Frontend Web App (Start Here)** | Vercel | **https://infra-docs-assistant.vercel.app/** | User-facing React + PDF.js workspace |
| **Backend API Service** | Render Web Service | https://infra-docs-backend.onrender.com | Express 5 REST API, SSE RAG chat, RBAC & in-process indexing |
| **Backend Health Check** | Render Web Service | https://infra-docs-backend.onrender.com/api/health | Returns `{"status":"ok"}` when Node API is awake |
| **PDF / OCR Extraction Service** | Render Docker Web Service | https://infra-docs-pdf-service.onrender.com | Internal FastAPI service running PyMuPDF & 300 DPI Tesseract OCR |
| **PDF Service Health Check** | Render Docker Web Service | https://infra-docs-pdf-service.onrender.com/health | Returns `{"status":"ok"}` when OCR container is awake |

*(If a Render free-tier service has spun down after inactivity, opening `/api/health` or `/health` first wakes the container within ~25–45 seconds.)*

---

## 3. Demo Login Credentials

The accounts below are intentionally seeded non-personal evaluation accounts defined in [`server/prisma/seed.js`](server/prisma/seed.js) (`seedDemoAccounts()`, which automatically blocks seeding if `NODE_ENV=production`). All three roles (`ADMIN`, `HEAD_OFFICE`, `ENGINEER`) are verified on the live deployment.

| Role | Demo Email | Demo Password | Access Scope |
| --- | --- | --- | --- |
| **`ADMIN`** | `admin@gmail.com` | `admin123` | All packages + Upload, Replace, **Process / Start Indexing**, User Management, Feedback & Evaluations |
| **`HEAD_OFFICE`** | `headoffice@gmail.com` | `head123` | Cross-package read & Q&A access (`PKG-01`, `PKG-02`, `PKG-03`, Global) |
| **`ENGINEER` (`PKG-01`)** | `engineer1@gmail.com` | `engineer1` | `PKG-01` + Global documents only |
| **`ENGINEER` (`PKG-02`)** | `engineer2@gmail.com` | `engineer2` | `PKG-02` + Global documents only |
| **`ENGINEER` (`PKG-03`)** | `engineer3@gmail.com` | `engineer3` | `PKG-03` + Global documents only |

> **Note:** No production API keys, JWT signing secrets, or personal credentials are exposed here. Evaluators deploying their own instance with custom credentials can create new engineer accounts from `/admin/users` or update `server/prisma/seed.js` locally before seeding a non-production database.

---

## 4. Features & Live UI Screenshots

All screenshots below were captured directly from the redesigned, live Vercel frontend (**`https://infra-docs-assistant.vercel.app/`**) with zero mocked UI overlays and zero exposed secrets.

### Login & Workspace Overview
- **Role-Based Sign-In (`/login`):** HttpOnly JWT cookie authentication (`SameSite=None; Secure` across Vercel ↔ Render).
- **Administrator Overview (`/admin`):** Live corpus counters (`25` active NH-48 documents, `3` packages), quick workspace shortcuts, and organization scope badge.

| Sign-In Screen | Administrator Overview Dashboard |
| :---: | :---: |
| ![Login Screen](docs/screenshots/01-login.png) | ![Overview Dashboard](docs/screenshots/02-overview-dashboard.png) |

### Package Isolation (`ADMIN` vs. `ENGINEER`) & Document Library
- **Package Access Control (`/packages`):** `ADMIN` & `HEAD_OFFICE` see all 3 project packages (`PKG-01`, `PKG-02`, `PKG-03`), whereas `Engineer 1` sees strictly **`PKG-01`** (`1 package`).
- **Project Document Library (`/documents`):** Real-time search/status filtering and **click-to-open PDF preview** for every authorized document.

| Admin All-Packages View | Engineer 1 Restricted Package View (`PKG-01` Only) |
| :---: | :---: |
| ![Admin Packages](docs/screenshots/03-packages.png) | ![Engineer Packages](docs/screenshots/12-engineer-packages.png) |

| Document Library (`/documents`) | Live PDF.js Viewer Modal (`Conditions of Contract (NH-48)`) |
| :---: | :---: |
| ![Documents Library](docs/screenshots/04-documents-library.png) | ![PDF.js Viewer](docs/screenshots/09-pdf-viewer.png) |

### Admin Document Management, Manual Indexing & Lifecycle Controls
- **Upload & Version Control (`/admin/documents`):** Tracks `Total documents` (`25`), `Ready` (`25`), `Processing` (`0`), and `Failed` (`0`). New uploads or replacements start as `QUEUED` and run via **Process / Start Indexing** (`POST /api/documents/:documentId/process`) with non-flickering row-level status polling.

| Admin Upload Form & Counters | Admin Document Table (`READY`, `v1`, `Replace PDF`, `Details`) |
| :---: | :---: |
| ![Admin Document Management](docs/screenshots/05-admin-document-management.png) | ![Admin Document Table](docs/screenshots/05b-admin-documents-table.png) |

### User Management, Feedback & Grounded Evaluation Dashboard
- **User Management (`/admin/users`):** Create package-scoped engineer accounts without returning password hashes.
- **Feedback & Grounded RAG Evaluation (`/admin/feedback`):** Displays visual evaluation progress tiles (`25/25 evaluated`, `100%` Top-5 & citation accuracy, `0%` access control violations) alongside user message ratings/comments.

| User Management (`/admin/users`) | Feedback & Evaluation Metrics (`/admin/feedback`) |
| :---: | :---: |
| ![Admin Users](docs/screenshots/06-admin-users.png) | ![Feedback and Evaluations](docs/screenshots/07-feedback-evaluations.png) |

### Grounded Chat Assistant Workspace
- **Chat Workspace (`/chat`):** Scoped package selector, saved conversation history (rename/delete), immediate composer clearing on submission (`Enter` to send, `Shift+Enter` for newline), SSE streaming, inline `[Document Title, Page]` citations, `VERIFIED SOURCES` cards, `Closest relevant passages`, and `PDF.js` page highlighting modal.

| Chat Assistant Workspace (`/chat`) |
| :---: |
| ![Chat Assistant](docs/screenshots/08-chat-assistant.png) |

*(Note: A dedicated live NH-48 clause-cited answer + highlighted PDF modal screenshot is omitted here because the read-only capture session preserved live cloud data without submitting new NH-48 chat queries; clicking any `VERIFIED SOURCES` card on a ready NH-48 conversation opens [`PdfCitationModal.jsx`](client/src/components/PdfCitationModal.jsx) with TextLayer passage highlights.)*

---

## 5. Architecture

InfraDocs decouples static client delivery, API/RAG orchestration, C-native PDF/OCR parsing, transactional relational state, vector ANN retrieval, and private binary PDF storage without needing a separate background worker service:

```mermaid
flowchart LR
    User["Users\nAdmin / Engineer / Head Office"] -->|HTTPS Browser + HttpOnly JWT Cookie| Vercel["Vercel Frontend\nReact 19 + Vite 8 + PDF.js"]
    Vercel -->|REST JSON + SSE Stream\n/api/* credentials: include| Backend["Render Web Service\nNode.js + Express 5 + Prisma\nAuth / RBAC / Hybrid RAG / Indexing Runner"]

    Backend -->|SQL + tsvector FTS +\nExact Clause Match| Neon[("Neon PostgreSQL\nUsers, Packages, Versions,\nJobs, Chunks, Chat, Feedback")]
    Backend -->|768d Filtered Cosine ANN| Qdrant[("Qdrant Cloud\ninfradocs_chunks_v1")]
    Backend -->|Private S3 API\nGet/Put/Delete PDF Proxy| B2[("Backblaze B2\nallPrivate PDF Bucket")]
    Backend -->|HTTPS POST /extract\nBearer Token Auth| PDF["Render Docker Service\nPython FastAPI + PyMuPDF +\n300 DPI Tesseract OCR"]
    Backend -->|HTTPS Embeddings & SSE Chat\nx-goog-api-key Server-Side| Gemini["Google Gemini API\ngemini-embedding-2 + gemini-3.5-flash-lite"]
```

### Component Responsibilities
- **Vercel Frontend ([`client/`](client/)):** Role-guarded React 19 SPA, non-flickering Admin `/status` polling, immediate-clear SSE chat composer, and PDF.js canvas + `TextLayer` passage highlighter.
- **Render Node.js/Express Backend ([`server/`](server/)):** Authentication (`HttpOnly` JWT cookies), server-side package RBAC, upload/replace APIs, bounded in-process `DocumentIndexingRunner`, hybrid RAG engine, strict `[[cite:UUID]]` validator, and authenticated private PDF streaming proxy.
- **Render Python FastAPI PDF/OCR Service ([`pdf-service/`](pdf-service/)):** Stateless Dockerized extraction service running PyMuPDF (`fitz`), structured `find_tables()` serialization, and 300 DPI Tesseract OCR on scanned pages (`< 50` visible text characters).
- **Neon PostgreSQL ([`schema.prisma`](server/prisma/schema.prisma)):** Authoritative store for users, packages, document metadata/amendment links, immutable `DocumentVersion` records, `DocumentJob` locks, `DocumentChunk` full-text (`tsvector`), conversations, citations, and feedback.
- **Qdrant Cloud:** Stores 768-dimensional Cosine embeddings in `infradocs_chunks_v1` indexed by `documentVersionId` and `documentId`.
- **Backblaze B2:** Private S3-compatible PDF object storage (`allPrivate`), never exposed publicly; streamed exclusively through RBAC-checked Express endpoints.
- **Google Gemini API:** Generates 768-dimensional embeddings (`gemini-embedding-2`) and citation-grounded streamed answers (`gemini-3.5-flash-lite`).

---

## 6. End-to-End Workflow

Both ingestion/indexing and retrieval/generation execute with strict version integrity and **pre-LLM authorization filtering**:

```mermaid
flowchart TD
    A["1. Admin Uploads PDF\nMetadata, Package Scope & Amendment Links"] --> B["Store Privately in Backblaze B2\nCreate Document + Version (vN) + Job = QUEUED"]
    B --> C["2. Admin Clicks Process / Start Indexing\nPOST /api/documents/:id/process"]
    C --> D["In-Process Runner Claims Job\nFOR UPDATE SKIP LOCKED -> PROCESSING"]
    D --> E["FastAPI PDF/OCR Service\nPyMuPDF Text + find_tables() + 300 DPI OCR"]
    E --> F["Page-Aware & Atomic Table Chunking\nPreserve Clauses & Isolate OCR Pages"]
    F --> G["Gemini API Embeddings (768d)\nUpsert Vectors to Qdrant Cloud"]
    G --> H["Atomic DB Promotion: READY\nUpdate activeVersionId & Delete Superseded Vectors"]

    Q["3. Engineer / Head Office Asks Question\nChat UI Clears Composer Immediately"] --> R["PRE-LLM RBAC GATE\nPostgreSQL Resolves Authorized activeVersionIds\n(Assigned Packages + Global, READY, Non-Fixture)"]
    R --> S["Variant A Clause Extraction + Triple Retrieval\nQdrant Filtered ANN + Postgres FTS + Exact Clause SQL"]
    S --> T["RRF Merge & Circular Precedence\nApply Latest effectiveDate <= Today; Flag Future Drafts"]
    T --> U["Gemini Grounded SSE Generation\nEvery Claim Must Cite Validated [[cite:UUID]]"]
    U --> V["Render Verified [Document, Page] Cards\n(Or Safe Refusal if Zero Validated Lines)"]
    V --> W["PDF.js Modal Opens Cited Page\nAuthenticated Backend Proxy Streams PDF + Highlights Passage"]
```

---

## 7. Technology Stack

Verified directly from [`client/package.json`](client/package.json), [`server/package.json`](server/package.json), [`pdf-service/requirements.txt`](pdf-service/requirements.txt), [`pdf-service/Dockerfile`](pdf-service/Dockerfile), [`compose.yaml`](compose.yaml), and [`server/src/config/env.js`](server/src/config/env.js):

| Layer | Technology & Version | Usage in InfraDocs |
| --- | --- | --- |
| **Frontend** | React (`^19.3.1`), React Router (`^7.18.7`), Vite (`^8.4.0`), `pdfjs-dist` (`^6.5.438`) | SPA workspace, client-side PDF rendering (`pdf.worker`), TextLayer highlight geometry |
| **Backend** | Node.js 20+, Express (`^5.3.0`), Prisma (`@prisma/client` `^6.12.0`), Zod (`^4.6.7`), `multer` (`^2.5.0`), `helmet` (`^8.3.0`), `express-rate-limit` (`^8.7.5`), `cors` (`^2.8.6`), `morgan` (`^1.12.1`) | REST API, SSE streaming, schema validation, rate limiting, in-process indexing runner |
| **Authentication** | `jsonwebtoken` (`^9.0.3`), `bcryptjs` (`^3.0.3`), `cookie-parser` (`^1.4.7`) | `HS256` JWT stored in `HttpOnly` `infradocs_session` cookie |
| **Database** | PostgreSQL 17 (`postgres:17-alpine` local / Neon cloud) | Users, RBAC packages, versions, jobs, `tsvector` FTS chunks, chat & feedback |
| **Vector Database** | Qdrant (`qdrant/qdrant:latest` local / Qdrant Cloud) | Collection `infradocs_chunks_v1`, 768d Cosine distance |
| **Object Storage** | Backblaze B2 (`@aws-sdk/client-s3` `^3.1183.0`) or local disk | Private S3-compatible PDF object storage (`STORAGE_DRIVER=b2` / `local`) |
| **PDF & OCR** | Python 3.12 (`python:3.12-slim`), FastAPI (`0.121.3`), PyMuPDF (`1.26.7`), `python-multipart` (`0.0.20`), `uvicorn[standard]` (`0.38.0`), `tesseract-ocr` (`eng`) | Page text, `find_tables()`, 300 DPI OCR extraction |
| **LLM & Embeddings** | Google Gemini API (`gemini-3.5-flash-lite` chat, `gemini-embedding-2` 768d embeddings) | Semantic indexing & citation-grounded SSE answers |
| **Hosting** | Vercel (Frontend), Render Web Service (Node API), Render Docker Web Service (PDF/OCR) | Production cloud deployment |

---

## 8. How to Use the Hosted Application

1. **Open the App:** Navigate to **https://infra-docs-assistant.vercel.app/**.
2. **Sign In:** Enter one of the demo accounts above (`admin@gmail.com`, `headoffice@gmail.com`, or `engineer1@gmail.com`).
3. **Browse Authorized Documents (`/documents`):**
   - View only files permitted for your role and assigned packages.
   - Use the search box or status filter (`READY`, `QUEUED`, `PROCESSING`, `FAILED`) to locate manuals, circulars, contracts, or MOMs.
   - **Click any `READY` row** to open the original PDF inside the PDF.js viewer.
4. **Ask Grounded Questions (`/chat`):**
   - Optionally narrow search scope to a specific accessible package, type a query (e.g., `What does Clause 13.3 say?`, `Has any circular changed the Clause 7.4 completion date?`), and press `Enter` (`Shift+Enter` adds a new line).
   - Inspect streamed bulleted answers, `[Document Title, Page]` inline links, `VERIFIED SOURCES` cards, and collapsible `Closest relevant passages`.
   - Click **Open PDF** on any citation card to jump directly to the cited page with highlighted supporting passages.
   - Rate answers using **Helpful / Needs work** with an optional comment.
5. **Admin Lifecycle Operations (`/admin/documents` & `/admin/users`):**
   - Upload a PDF with metadata, effective date, package assignment, or circular amendment fields (`QUEUED` status).
   - Click **Process / Start Indexing** to extract text/tables/OCR and build Qdrant vectors (`PROCESSING` → `READY`).
   - Use **Replace PDF** on existing documents to index `v(N+1)` safely without taking `v(N)` offline until `v(N+1)` succeeds.

---

## 9. Local Docker Setup

In local development, **PostgreSQL (`:5432`)**, **Qdrant (`:6333`)**, and the **FastAPI PDF/OCR service (`:8001`)** run inside Docker Compose ([`compose.yaml`](compose.yaml)), while the **Express backend (`:3000`)** and **Vite React client (`:5173`)** run directly on the host via Node.js.

> **Important:** A fresh local Docker setup starts with an empty PostgreSQL database and empty local Qdrant/uploads storage—it does **not** automatically contain production cloud PDFs or Neon records. Follow Steps 5–6 below to generate/import the sample corpus or upload your own permitted PDFs.

### Step 1: Clone & Install Dependencies
```powershell
git clone https://github.com/ayushkhandelwal18/Doc-Assistant.git
cd Doc-Assistant
npm --prefix server install
npm --prefix client install
```

### Step 2: Create Local Environment Files (Never Commit `.env`)
```powershell
if (-not (Test-Path .\server\.env)) { Copy-Item .\server\.env.example .\server\.env }
if (-not (Test-Path .\server\.env.compose)) { Copy-Item .\server\.env.compose.example .\server\.env.compose }
if (-not (Test-Path .\pdf-service\.env)) { Copy-Item .\pdf-service\.env.example .\pdf-service\.env }
if (-not (Test-Path .\client\.env)) { Copy-Item .\client\.env.example .\client\.env }
```
Edit `server\.env`, `server\.env.compose`, and `pdf-service\.env` so:
- `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD` match `DATABASE_URL` and `DIRECT_URL` (`localhost:5432`).
- `PDF_SERVICE_TOKEN` matches between `server\.env` and `pdf-service\.env`.
- `JWT_SECRET` has at least 32 random characters.
- `GEMINI_API_KEY` is set to your Google AI Studio Gemini key.
- `STORAGE_DRIVER=local`, `NODE_ENV=development`, and `QDRANT_URL=http://localhost:6333`.

### Step 3: Start Docker Infrastructure & Initialize Database
Option A — One-command launcher ([`start-infradocs.ps1`](start-infradocs.ps1) / [`start-dev.mjs`](start-dev.mjs)):
```powershell
powershell -File .\start-infradocs.ps1
```
*(Pass `-Build` if you need to rebuild the `pdf-service` Docker image locally, or `-SkipCorpus` to skip checking `server/sample-pdfs`.)*

Option B — Step-by-step startup:
```powershell
# 1. Start Postgres, Qdrant, and PDF/OCR containers
docker compose up -d

# 2. Generate Prisma Client, apply migrations, and seed demo users/packages
npm --prefix server run prisma:generate
npm --prefix server run db:deploy
npm --prefix server run db:seed
```

### Step 4: Launch Backend API & Frontend Dev Server (If Using Option B)
```powershell
# Terminal 1 — Backend API (http://localhost:3000)
npm --prefix server start

# Terminal 2 — React Frontend (http://localhost:5173)
npm --prefix client run dev
```

---

## 10. Required Credentials

| Credential / Service | Where to Obtain It | Used By | Never Expose In |
| --- | --- | --- | --- |
| **Neon PostgreSQL (`DATABASE_URL`, `DIRECT_URL`)** | Neon Console → Project → Connection Details (`-pooler` URL for `DATABASE_URL`, direct unpooled URL for `DIRECT_URL`, with `?sslmode=require`) | Render Backend | Git, `README.md`, `client/` |
| **Qdrant Cloud (`QDRANT_CLUSTER_ENDPOINT`, `QDRANT_API_KEY`)** | Qdrant Cloud Dashboard → Clusters → API Keys | Render Backend | Git, `client/` |
| **Google Gemini API (`GEMINI_API_KEY`)** | Google AI Studio (`aistudio.google.com/apikey`) | Render Backend & Local Backend | Git, `client/`, logs |
| **Backblaze B2 (`B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_NAME`, `B2_ENDPOINT`)** | Backblaze B2 Console → App Keys (bucket-scoped key with `readFiles`, `writeFiles`, `deleteFiles` on private `allPrivate` bucket) | Render Backend | Git, `client/`, public buckets |
| **JWT Signing Secret (`JWT_SECRET`)** | Generate a local CSPRNG hex/base64 string (`>= 32` characters) | Render Backend & Local Backend | Git, `client/` |
| **PDF Service Shared Token (`PDF_SERVICE_TOKEN`)** | Generate a random 64-character shared secret identical across Backend & PDF Service | Backend ↔ PDF/OCR Service | Git, `client/` |

---

## 11. Environment Variable Configuration

Every variable below is verified directly against [`server/src/config/env.js`](server/src/config/env.js), [`server/prisma/schema.prisma`](server/prisma/schema.prisma), [`pdf-service/main.py`](pdf-service/main.py), [`client/src/lib/api.js`](client/src/lib/api.js), and [`compose.yaml`](compose.yaml).

### A. Vercel Frontend (`client/.env` / Vercel Project Settings)
| Variable | Req / Opt | Example / Placeholder | Notes |
| --- | --- | --- | --- |
| `VITE_API_URL` | **Required in Prod** (Opt local) | `https://infra-docs-backend.onrender.com/api` | Defaults to `http://localhost:3000/api` locally (`api.js`) |

### B. Render Backend Web Service (`server/` Environment Variables)
| Variable | Req / Opt | Example / Placeholder | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | **Required** | `production` | Enables production `QDRANT_CLUSTER_ENDPOINT`, `b2`, `Secure` cookies, and strict CORS |
| `PORT` | Optional | `10000` (injected by Render; default `3000`) | Must be integer `1–65535` |
| `DATABASE_URL` | **Required** | `postgresql://<user>:<pass>@<neon-pooler>.neon.tech/neondb?sslmode=require` | Pooled PostgreSQL URL for Prisma runtime |
| `DIRECT_URL` | **Required** | `postgresql://<user>:<pass>@<neon-direct>.neon.tech/neondb?sslmode=require` | Direct unpooled URL used by `prisma migrate deploy` |
| `CORS_ORIGIN` | **Required in Prod** | `https://infra-docs-assistant.vercel.app` | Comma-separated allowed origins; wildcards (`*`) rejected |
| `COOKIE_SAME_SITE` | Optional | `none` | Defaults to `none` in `production`, `lax` otherwise |
| `TRUST_PROXY` | Optional | `1` | Defaults to `1` in `production`, `false` otherwise |
| `JWT_SECRET` | **Required** | `<random-32+-char-secret>` | Must be >= 32 chars and not contain `replace_with` |
| `JWT_EXPIRES_IN_SECONDS` | Optional | `3600` | Session TTL (`60–86400`) |
| `QDRANT_CLUSTER_ENDPOINT` | **Required in Prod** | `https://<cluster-id>.aws.cloud.qdrant.io` | Preferred Qdrant endpoint when `NODE_ENV=production` |
| `QDRANT_API_KEY` | **Required for Cloud** | `<qdrant-cloud-api-key>` | Sent via `api-key` header for non-localhost Qdrant |
| `QDRANT_COLLECTION` | Optional | `infradocs_chunks_v1` | Vector collection name |
| `STORAGE_DRIVER` | Optional (`b2` in prod) | `b2` | Defaults to `b2` in `production`, `local` in dev |
| `B2_KEY_ID` | **Required if `b2`** | `<005-scoped-b2-key-id>` | Also accepts legacy `keyID` alias |
| `B2_APPLICATION_KEY` | **Required if `b2`** | `<b2-application-key>` | Also accepts legacy `applicationKey` alias |
| `B2_ENDPOINT` | **Required if `b2`** | `https://s3.us-east-005.backblazeb2.com` | Also accepts `bucket_endpoint` alias |
| `B2_BUCKET_NAME` | **Required if `b2`** | `Infra-Docs` | Also accepts `B2_BUCKET` alias |
| `B2_REGION` | Optional | `us-east-005` | Inferred from `B2_ENDPOINT` if omitted |
| `PDF_SERVICE_URL` | **Required** | `https://infra-docs-pdf-service.onrender.com` | Or Render internal service URL (`http://<service>:<port>`) |
| `PDF_SERVICE_TOKEN` | **Required** | `<shared-64-char-token>` | Sent as `Authorization: Bearer <token>` to `/extract` |
| `GEMINI_API_KEY` | **Required** | `<google-gemini-api-key>` | Sent server-side in `x-goog-api-key` header |
| `GEMINI_EMBEDDING_MODEL` | Optional | `gemini-embedding-2` | Default `gemini-embedding-2` |
| `GEMINI_EMBEDDING_DIMENSIONS` | Optional | `768` | Integer `128–3072` (must match Qdrant collection dimensions) |
| `GEMINI_CHAT_MODEL` | Optional | `gemini-3.5-flash-lite` | Default `gemini-3.5-flash-lite` |
| `MAX_PDF_BYTES` | Optional | `26214400` | Integer `1024–104857600` (25 MB default) |
| `MAX_CONCURRENT_INDEXING_JOBS` | Optional | `2` | Integer `1–10` |

### C. Render PDF / OCR Docker Service (`pdf-service/`)
| Variable | Req / Opt | Example / Placeholder | Notes |
| --- | --- | --- | --- |
| `PDF_SERVICE_TOKEN` | **Required** | `<shared-64-char-token>` | Must match backend; `/extract` returns `503` if empty |
| `MAX_PDF_BYTES` | Optional | `26214400` | Default `25 MB` |
| `MAX_PDF_PAGES` | Optional | `500` | Maximum allowed page count per PDF |
| `OCR_MIN_TEXT_CHARS` | Optional | `50` | Visible non-whitespace char threshold triggering 300 DPI OCR |
| `TESSERACT_LANGUAGE` | Optional | `eng` | Installed Tesseract language pack (`tesseract-ocr-eng`) |

### D. Additional Local Docker Variables (`server/.env` & `server/.env.compose`)
| Variable | Where Used | Example / Placeholder | Notes |
| --- | --- | --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | `server/.env.compose` | `infradocs`, `infradocs_dev`, `<local-pw>` | Used by local Docker `postgres:17-alpine` |
| `QDRANT_URL` | `server/.env` (non-prod) | `http://localhost:6333` | Used locally instead of `QDRANT_CLUSTER_ENDPOINT` |
| `DOCUMENT_STORAGE_DIR` | `server/.env` (local) | `./uploads` | Local PDF storage directory when `STORAGE_DRIVER=local` |

---

## 12. Sample PDFs & Document Import

- **Sample Corpus Design (`25` PDFs / `600` Pages):** Generated via [`server/scripts/generate_sample_pdfs.py`](server/scripts/generate_sample_pdfs.py) and cataloged in `server/sample-pdfs/manifest.json` covering NH-48 Conditions of Contract (80 pages), Technical Specifications (100 pages), Quality Assurance Manual (60 pages including Table 4.2 and 2 scanned bitmap OCR pages at Pages 58–59), 6 sequential Circulars (including an unactivated future-dated Circular 03 `2099-01-01`), package-restricted MOMs (`PKG-01/02/03`), and specialized engineering design reports.
- **Generating & Seeding Locally:**
  ```powershell
  New-Item -ItemType Directory -Force -Path .\server\sample-pdfs | Out-Null
  docker compose exec -T pdf-service python -c "import pathlib; print('ready')"
  docker run --rm -v "${PWD}\server\scripts:/scripts:ro" -v "${PWD}\server\sample-pdfs:/out" infradocs-pdf-service python /scripts/generate_sample_pdfs.py /out
  node .\server\scripts\seed-sample-corpus.js
  ```
- **Admin Upload & Manual Indexing Flow:** Evaluators can also upload their own permitted PDFs in `/admin/documents`, select `documentType`, assign `All Packages` or specific `PKG-01..03` packages, optionally link circular amendment fields (`amendsDocumentId`, `targetClauseNumber`, `effectiveDate`), submit (`QUEUED`), and click **Process / Start Indexing** until status transitions to **`READY`**.
- **Repository Hygiene:** Both `server/uploads/` and `server/sample-pdfs/` are excluded by [`.gitignore`](.gitignore) so confidential MOMs or large sample PDF binaries are never pushed to GitHub.

---

## 13. Tests & Evaluation Results

### Automated Regression Suites (Rerun Directly in This Verification Cycle)

> Note: Backend integration tests seed demo fixtures and write temporary rows against `DATABASE_URL`; when running locally, always target local Docker PostgreSQL (`127.0.0.1:5432`) rather than Neon.

| Suite / Check | Exact Command | Latest Result | Scope Verified |
| --- | --- | --- | --- |
| **Backend API & Unit Suite** | `npm --prefix server run test:api` *(against local Docker Postgres)* | **63 passed, 0 failed, 0 skipped** | Auth/RBAC, package isolation, upload/replace/process state machine, startup job recovery, hybrid retrieval, Variant A boundaries, B2/Qdrant clients, redacted Gemini diagnostics |
| **Frontend Unit Tests** | `node --test client/test/*.test.js` | **13 passed, 0 failed, 0 skipped** | Row-level status polling merge, chat composer draft preservation/restore, SSE normalization, PDF passage cleaning & TextLayer highlight matching |
| **Frontend Lint & Build** | `npm --prefix client run lint` & `npm --prefix client run build` | **Passed (`0` ESLint errors, `46` modules built)** | React hooks rules & clean Vite production bundle (`dist/`) |
| **PDF / OCR Container Tests** | `docker compose exec -T pdf-service python -m unittest discover -s tests -v` | **3 passed, 0 failed** | `%PDF-` / MIME validation, native text vs. 300 DPI OCR trigger & 1-based page numbers |
| **Evaluation Dataset Validator** | `npm --prefix server run evaluate:validate` | **`valid: true` (`25` cases, `0` errors)** | JSON Schema & corpus/package integrity across all 25 cases |
| **Live Hosted Browser Check** | Playwright headless check on `https://infra-docs-assistant.vercel.app/` | **`0` console page errors** | Verified live `/login`, `/admin`, `/packages` (`Admin` vs `Engineer 1`), `/documents` + live PDF.js viewer (`Conditions of Contract`), `/admin/documents`, `/admin/users`, `/admin/feedback`, `/chat` |

**Combined Automated Code Suite:** **79 / 79 tests passing** (`63` backend + `13` frontend + `3` Python PDF/OCR).

### 25-Case RAG Evaluation Results (Prior Recorded Live Benchmark Runs)

The live Gemini + RAG benchmark (`npm --prefix server run evaluate:live`) is documented in [`server/evaluation/cases.json`](server/evaluation/cases.json), [`server/evaluation/25_Evaluation_Questions_and_Answers.md`](server/evaluation/25_Evaluation_Questions_and_Answers.md), [`server/evaluation/report.md`](server/evaluation/report.md), and [`server/evaluation/reports/2026-12-02_evaluation_report.md`](server/evaluation/reports/2026-12-02_evaluation_report.md) *(recorded prior to final UI styling updates; not rerun during this documentation pass to avoid extra Gemini quota consumption)*:

| Metric / Category | Recorded Result | Coverage Detail |
| --- | --- | --- |
| **Overall Pass Rate** | **25 / 25 (`100%`)** | `0` failed, `0` errors, `16` distinct expected NH-48 documents |
| **Top-5 Document & Page Accuracy** | **100% (`22 / 22`)** | All answerable cases retrieve exact document & expected page in Top 5 |
| **Citation Accuracy & Completeness** | **100% (`25 / 25`)** | `0` missing citations, `0` fabricated or wrong-page citations |
| **Expected Fact Coverage & Faithfulness** | **100% (`22 / 22` / `25 / 25`)** | Every key technical figure & grounded refusal matches corpus ground truth |
| **Access Control Violations** | **0% (`0 / 25`)** | Unauthorized `PKG-02` MOM & `PKG-03` Geotech blocked cleanly (`2/2` RBAC + `1/1` unanswerable) |
| **Category Breakdown** | **100% across all categories** | Variant A Exact Clause (`5/5`), Circular Amendments (`6/6`), Effective Dates (`3/3`), Tables (`3/3`), OCR Pages (`2/2`), Authorized MOMs (`4/4`), Security & Unanswerable (`3/3`) |

---

## 14. Limitations & Deployment Notes

1. **Free-Tier Cold Starts (Render):** Both `infra-docs-backend` and `infra-docs-pdf-service` run on Render free-tier web instances and may sleep after inactivity, causing an initial `25–45s` wake delay on the first request after idle periods.
2. **In-Process Indexing & Restart Recovery:** Admin-triggered **Process / Start Indexing** executes inside [`DocumentIndexingRunner`](server/src/services/document-indexing-runner.service.js) (`MAX_CONCURRENT_INDEXING_JOBS=2`) without a separate background worker daemon. If Render restarts or scales down mid-job, `recoverStaleDocumentJobs()` in [`server/src/server.js`](server/src/server.js) safely resets interrupted `PROCESSING` locks back to `QUEUED` (without false `READY` promotion) so an Admin can retry cleanly. *(Legacy CLI worker [`server/src/workers/document-worker.js`](server/src/workers/document-worker.js) remains only as an optional manual fallback.)*
3. **Gemini Free-Tier Daily Embedding Quota:** Repeated large PDF indexing can hit Google's free-tier daily embedding request cap (`1,000` requests/day on `gemini-embedding-2`) or dual-stack IPv6 connect timeouts on some Windows networks; all 25 NH-48 corpus PDFs are already indexed and `READY` in Qdrant Cloud and Backblaze B2.
4. **Live Chat Screenshot Scope:** Existing live user chat history on the hosted deployment contained an earlier test conversation referencing an unattached test document rather than NH-48; read-only verification respected your requirement not to mutate live database conversations.

---

## 15. Repository Structure

```text
InfraDocs/
├── .env.example                            # Multi-service environment template (no secrets)
├── .gitignore                              # Excludes .env*, node_modules, .venv, uploads, sample-pdfs, /submission/
├── README.md                               # Project documentation & deployment guide
├── SUBMISSION_CLEANUP_AUDIT.md             # Non-destructive repository cleanup & hygiene audit
├── compose.yaml                            # Local Docker Compose (postgres:17-alpine, qdrant, pdf-service)
├── start-dev.mjs                           # Unified local startup script
├── start-infradocs.ps1                     # Windows PowerShell launcher for start-dev.mjs
├── docs/
│   └── screenshots/                        # Live deployed UI screenshots (https://infra-docs-assistant.vercel.app/)
├── client/                                 # React 19 + Vite 8 + PDF.js frontend (Vercel root)
│   ├── .env.example
│   ├── .gitignore
│   ├── eslint.config.js
│   ├── index.html
│   ├── package.json
│   ├── vercel.json                         # SPA route rewrite rules for Vercel
│   ├── vite.config.js
│   ├── public/
│   ├── src/
│   │   ├── App.jsx                         # Role-protected routes
│   │   ├── App.css / index.css             # Light SaaS design system & responsive layouts
│   │   ├── auth/                           # Session context & hooks
│   │   ├── components/                     # AppShell, ProtectedRoute, PdfCitationModal, roleRoutes
│   │   ├── hooks/                          # useApiResource (single-flight + AbortController)
│   │   ├── lib/                            # api.js, pdf-highlight.js
│   │   └── pages/                          # Login, Dashboard, Packages, Documents, Chat, Admin pages & data helpers
│   └── test/                               # 13 frontend unit tests (node --test client/test/*.test.js)
├── pdf-service/                            # FastAPI + PyMuPDF + Tesseract OCR service (Render Docker root)
│   ├── .env.example
│   ├── Dockerfile
│   ├── main.py                             # /health and Bearer-protected /extract endpoints
│   ├── requirements.txt
│   └── tests/test_extraction.py            # 3 Python unittest cases
└── server/                                 # Node.js + Express 5 + Prisma backend (Render Web root)
    ├── .env.example
    ├── .env.compose.example
    ├── package.json
    ├── evaluation/                         # 25-case benchmark dataset, schema, Q&A reference & reports
    ├── prisma/
    │   ├── schema.prisma
    │   ├── seed.js                         # Dev-only idempotent demo users & packages
    │   └── migrations/                     # PostgreSQL migrations
    ├── scripts/                            # Sample PDF generator, corpus seeder, RAG evaluator & Neon/Qdrant/B2 migrators
    ├── src/
    │   ├── app.js / server.js              # Express app, startup lock recovery & 0.0.0.0:$PORT listener
    │   ├── config/                         # env.js, prisma.js
    │   ├── controllers/                    # Auth, Package, Document, Chat, Admin & Health controllers
    │   ├── middleware/                     # Authenticate, Authorize, Multer upload, Zod validate, Error handler
    │   ├── routes/                         # Express routers mounted under /api/*
    │   ├── services/                       # Hybrid retrieval, Gemini chat/embeddings, Qdrant, B2/local storage, chunking, indexing runner
    │   ├── utils/                          # Zod schemas, RBAC document access, redacted diagnostics, http errors
    │   └── workers/document-worker.js      # Optional legacy standalone worker fallback
    └── test/                               # 63 backend API & unit tests across 5 test files
```
