# InfraDocs Cloud Deployment Guide

This guide documents how to deploy **InfraDocs** across Vercel, Render, Neon PostgreSQL, Qdrant Cloud, Backblaze B2, and the Gemini API while preserving the existing local Docker Compose development workflow.

---

## 1. Target Production Architecture

| Component | Platform / Service | Root Directory | Purpose |
| --- | --- | --- | --- |
| **Frontend** | Vercel (Vite + React + PDF.js) | `client` | SPA UI, Admin Process trigger, chat streaming viewer, PDF.js preview & highlighting |
| **Backend API** | Render Web Service (Node 24 / Express) | `server` | Auth (HttpOnly JWT cookies), RBAC, REST API, SSE streaming, private PDF proxy, bounded in-process Admin-triggered indexing |
| **PDF/OCR Service** | Render Docker Web Service (FastAPI) | `pdf-service` | PyMuPDF text/table extraction and Tesseract OCR (`eng`) |
| **Relational DB** | Neon PostgreSQL | — | Pooled (`DATABASE_URL`) + Direct (`DIRECT_URL`) with SSL (`sslmode=require`) |
| **Vector Store** | Qdrant Cloud | — | `infradocs_chunks_v1` collection (`768` dims, `Cosine`, payload indexes) |
| **PDF Object Storage** | Backblaze B2 (Private Bucket) | — | Stores original PDFs privately under `documents/<documentId>/<uuid>.pdf` |
| **LLM & Embeddings** | Google Gemini API | — | Embeddings (`gemini-embedding-2`, 768 dims) and grounded chat generation |

---

## 2. Service Build & Start Commands

### A. Render Python PDF/OCR Service (`pdf-service/`)
- **Environment**: Docker
- **Root Directory**: `pdf-service`
- **Dockerfile Path**: `Dockerfile` (already defaults `PORT` to `8000` locally and uses Render's injected `$PORT` in production: `uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}`)
- **Health Check Path**: `/health`
- **Network**: Private / internal URL (e.g., `http://infradocs-pdf:10000`) referenced via `PDF_SERVICE_URL` on the Render Backend.

### B. Render Backend Web Service (`server/`)
- **Environment**: Node (Node.js 22+)
- **Root Directory**: `server`
- **Build Command**:
  ```bash
  npm ci && npx prisma generate && npx prisma migrate deploy
  ```
- **Start Command**:
  ```bash
  npm start
  ```
  (Binds cleanly to `0.0.0.0:$PORT` via `src/server.js`, recovers any interrupted `PROCESSING` locks on startup, and runs Admin-triggered indexing via `POST /api/documents/:documentId/process` with bounded concurrency `MAX_CONCURRENT_INDEXING_JOBS`.)
- **Health Check Path**: `/api/health`
- **No separate Background Worker required**: `npm run worker` remains available only as an optional legacy CLI runner.

### C. Vercel Frontend (`client/`)
- **Framework Preset**: Vite
- **Root Directory**: `client`
- **Build Command**:
  ```bash
  npm run build
  ```
- **Output Directory**: `dist`
- **SPA Routing**: Handled by [`client/vercel.json`](client/vercel.json) so direct visits/reloads on `/documents`, `/chat`, `/login`, and admin routes resolve to `index.html`.

---

## 3. Environment Variable Matrix

> Never commit `.env` files or paste live keys into frontend `VITE_*` variables.

### 3.1 Vercel Frontend (`client/`)

| Variable Name | Service | Purpose | Secret? | Where to Obtain |
| --- | --- | --- | --- | --- |
| `VITE_API_URL` | Vercel Frontend | Public base URL of Render Backend API (e.g. `https://infradocs-api.onrender.com/api`, no trailing slash) | No | Render Backend Web Service public URL + `/api` |

### 3.2 Render Backend Web Service (`server/`)

| Variable Name | Service | Purpose | Secret? | Where to Obtain |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | Backend API | Enables production mode (strict CORS, `Secure` cookies, default B2 storage, `QDRANT_CLUSTER_ENDPOINT`) | No | Set to `production` |
| `PORT` | Backend API | Port to bind HTTP server on `0.0.0.0` | No | Automatically injected by Render (`10000` default) |
| `CORS_ORIGIN` | Backend API | Exact allowed frontend origins, comma-separated, no wildcard (`https://your-app.vercel.app`) | No | Vercel project production domain |
| `COOKIE_SAME_SITE` | Backend API | Cross-site cookie mode (`none` required for Vercel ↔ Render HTTPS `HttpOnly` auth cookies; defaults to `none` in `production`, `lax` locally) | No | Set to `none` (optional; automatic when `NODE_ENV=production`) |
| `TRUST_PROXY` | Backend API | Express proxy trust hop count for Render TLS proxy & rate-limiter IP tracking (`1` default in `production`) | No | Set to `1` (optional; automatic when `NODE_ENV=production`) |
| `DATABASE_URL` | Backend API | Neon pooled connection string (`?sslmode=require`) for runtime queries | Yes | Neon Console → Connection Details → Pooled connection string |
| `DIRECT_URL` | Backend API | Neon direct/unpooled connection string (`?sslmode=require`) used by `prisma migrate deploy` during builds | Yes | Neon Console → Connection Details → Direct connection string |
| `QDRANT_CLUSTER_ENDPOINT` | Backend API | Qdrant Cloud HTTPS endpoint (`https://<cluster>.aws.cloud.qdrant.io`) | No | Qdrant Cloud Console → Cluster Overview |
| `QDRANT_API_KEY` | Backend API | Qdrant Cloud API key sent via `api-key` header | Yes | Qdrant Cloud Console → API Keys |
| `QDRANT_COLLECTION` | Backend API | Collection name (`infradocs_chunks_v1`) | No | Matches migrated collection name |
| `STORAGE_DRIVER` | Backend API | Selects object storage driver (`b2` in production, `local` locally) | No | Set to `b2` |
| `B2_KEY_ID` | Backend API | Backblaze B2 bucket-scoped Application Key ID (recommended `005...` key for S3 SDK; legacy alias `keyID` also read) | Yes | Backblaze B2 Console → Application Keys |
| `B2_APPLICATION_KEY` | Backend API | Backblaze B2 Application Key secret (legacy alias `applicationKey` also read) | Yes | Backblaze B2 Console → Application Keys (shown once at creation) |
| `B2_ENDPOINT` | Backend API | Backblaze B2 S3-compatible endpoint (`https://s3.us-east-005.backblazeb2.com`; legacy alias `bucket_endpoint` also read) | No | Backblaze B2 Console → Bucket Details (`Endpoint`) |
| `B2_BUCKET_NAME` | Backend API | Private Backblaze B2 bucket name (e.g. `Infra-Docs`; never make public) | No | Backblaze B2 Console → Buckets |
| `B2_REGION` | Backend API | S3 signing region matching `B2_ENDPOINT` (e.g. `us-east-005`) | No | Derived from `B2_ENDPOINT` (`s3.<region>.backblazeb2.com`) |
| `PDF_SERVICE_URL` | Backend API | Base URL for FastAPI PDF/OCR service (`http://<service-host>:<port>` via Render Private Network) | No | Render Python PDF Service → Internal Service URL |
| `PDF_SERVICE_TOKEN` | Backend API | Bearer token authenticating requests to the Python PDF/OCR service | Yes | Generate 64-char random hex/base64 token (must match PDF service) |
| `JWT_SECRET` | Backend API | HMAC-SHA256 signing key for `HttpOnly` `infradocs_session` cookies (min 32 chars) | Yes | Generate with `openssl rand -hex 32` |
| `JWT_EXPIRES_IN_SECONDS` | Backend API | Session cookie TTL in seconds (default `3600`) | No | Configuration (`60`–`86400`) |
| `MAX_PDF_BYTES` | Backend API | Upload size limit in bytes (default `26214400` = 25 MB) | No | Configuration (`1024`–`104857600`) |
| `MAX_CONCURRENT_INDEXING_JOBS` | Backend API | Maximum concurrent in-process indexing jobs triggered via Admin **Process / Start Indexing** (`2` default, `1`–`10`) | No | Application config |
| `GEMINI_API_KEY` | Backend API | Google Gemini API key (embeddings + chat completion) | Yes | Google AI Studio |
| `GEMINI_EMBEDDING_MODEL` | Backend API | Embedding model (`gemini-embedding-2`) | No | Application config |
| `GEMINI_EMBEDDING_DIMENSIONS` | Backend API | Embedding vector size (`768`; must match Qdrant collection) | No | Application config |
| `GEMINI_CHAT_MODEL` | Backend API | Chat generation model (`gemini-3.5-flash-lite`) | No | Application config |

### 3.3 Render Python PDF/OCR Service (`pdf-service/`)

| Variable Name | Service | Purpose | Secret? | Where to Obtain |
| --- | --- | --- | --- | --- |
| `PDF_SERVICE_TOKEN` | PDF Service | Shared bearer secret verified in `/extract` (`Authorization: Bearer ...`) | Yes | Must match Backend `PDF_SERVICE_TOKEN` |
| `MAX_PDF_BYTES` | PDF Service | Maximum PDF payload accepted (`26214400` = 25 MB) | No | Match Backend `MAX_PDF_BYTES` |
| `MAX_PDF_PAGES` | PDF Service | Max pages allowed per PDF (`500`) | No | Application config |
| `OCR_MIN_TEXT_CHARS` | PDF Service | Threshold below which Tesseract OCR runs (`50`) | No | Application config |
| `TESSERACT_LANGUAGE` | PDF Service | Installed OCR language pack (`eng`) | No | Installed in `Dockerfile` |

---

## 4. Backblaze B2 Security Recommendations

1. Keep the `Infra-Docs` bucket strictly **`allPrivate`** — PDFs are always streamed/proxied only after JWT authentication + `documentAccessWhere` package/role authorization in `server/src/controllers/document.controller.js`.
2. **Create a bucket-scoped Application Key in Backblaze B2 before production deploy**:
   - In Backblaze B2 → *Application Keys* → *Add a New Application Key*, scope access strictly to the `Infra-Docs` bucket with capabilities `listBuckets`, `listFiles`, `readFiles`, `writeFiles`, `deleteFiles`.
   - Use that scoped `005...` key ID as `B2_KEY_ID` and its secret as `B2_APPLICATION_KEY` so the AWS S3 SDK (`@aws-sdk/client-s3`) operates natively with least privilege instead of a Master Application Key.

---

## 5. Safe Cloud Migration Scripts (Idempotent)

From the repository root (`InfraDocs/`), scripts are located in `server/scripts/`:

1. **Neon Schema & Data Migration**:
   ```bash
   node server/scripts/migrate-postgres-to-neon.js
   ```
2. **Qdrant Cloud Collection & Vector Migration**:
   ```bash
   node server/scripts/migrate-qdrant-to-cloud.js
   ```
3. **Backblaze B2 PDF Migration (verifies sizes before updating DB `storageKey`, preserves local files)**:
   ```bash
   node server/scripts/migrate-pdfs-to-b2.js --bucket Infra-Docs
   ```

---

## 6. Local Development & Rollback Path

- Local development continues using Docker Compose (`compose.yaml`: PostgreSQL 17, local Qdrant, local `pdf-service`) plus local disk uploads (`server/uploads/`).
- Keep `STORAGE_DRIVER=local` (the default when `NODE_ENV=development`) and local `DATABASE_URL` / `QDRANT_URL=http://localhost:6333` in `server/.env`.
- Run local startup anytime via:
  ```bash
  node start-dev.mjs
  ```
- **Rollback**: If you ever need to revert from Backblaze B2 back to local filesystem storage without changing database keys, set `STORAGE_DRIVER=local` with `DOCUMENT_STORAGE_DIR=./uploads` — `LocalDocumentStorage` automatically resolves both flat `<uuid>.pdf` keys and `documents/<documentId>/<uuid>.pdf` keys from the local backup directory.
