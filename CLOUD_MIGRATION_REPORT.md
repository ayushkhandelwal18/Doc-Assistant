# InfraDocs Cloud Migration Report

**Migration Verification Date:** 2026-12-02  
**Deployment Status:** Ready for manual deployment on Render and Vercel (not auto-deployed)

---

## 1. Executive Summary

InfraDocs has been prepared and verified against its target cloud data and storage services while preserving 100% compatibility with the existing local Docker Compose development workflow (`postgres:17-alpine`, local `qdrant`, `pdf-service`, and local `server/uploads/` backup files).

All data, vectors, and original PDFs were safely migrated using repeatable, non-destructive scripts and verified end-to-end:
- **Neon PostgreSQL**: 6/6 Prisma migrations applied via `DIRECT_URL` (`ep-shy-violet-bdrxszk1.c-8.us-east-2.aws.neon.tech`), pooled queries via `DATABASE_URL` (`ep-shy-violet-bdrxszk1-pooler.c-8.us-east-2.aws.neon.tech`) with SSL (`sslmode=require`), and 100% row parity across all 11 tables.
- **Qdrant Cloud**: `infradocs_chunks_v1` collection (`768` dimensions, `Cosine` distance, keyword payload indexes on `documentVersionId` and `documentId`) created and verified with all **89** active chunk vectors and full payload metadata.
- **Backblaze B2**: All **26** existing non-deleted document PDFs (covering all **25** active documents plus 1 retained version) uploaded to private bucket `Infra-Docs` (`allPrivate`), size/metadata verified via `head()`, and linked in Neon `DocumentVersion.storageKey` (`documents/<documentId>/<uuid>.pdf`). Local files in `server/uploads/` remain untouched as backup.
- **Live Cloud RAG Evaluation**: **25/25** live evaluation cases passed against Neon PostgreSQL + Qdrant Cloud + Gemini API (`100%` citation accuracy, `0` RBAC violations).

---

## 2. Code & Infrastructure Changes

| Component | File | Change Summary |
| --- | --- | --- |
| **Prisma Schema** | `server/prisma/schema.prisma` | Added `directUrl = env("DIRECT_URL")` to support pooled runtime + direct Prisma migrations on Neon. |
| **Environment Config** | `server/src/config/env.js` | Mapped `QDRANT_CLUSTER_ENDPOINT`, `QDRANT_API_KEY`, `STORAGE_DRIVER`, `B2_KEY_ID`/`B2_APPLICATION_KEY`/`B2_ENDPOINT`/`B2_BUCKET_NAME`/`B2_REGION` (with aliases for `keyID`/`applicationKey`/`bucket_endpoint`), `COOKIE_SAME_SITE` (defaults to `none` in `production`, `lax` locally), normalized `CORS_ORIGIN`, and `TRUST_PROXY`. |
| **Object Storage Abstraction** | `server/src/services/document-storage.service.js` | Added `BackblazeB2Storage` (`@aws-sdk/client-s3` primary for scoped `005...` S3 Application Keys + B2 Native fallback compatibility for 12-char Master Keys), `head()` verification, `ENOENT` 404 mapping, and `LocalDocumentStorage` rollback path for `documents/<documentId>/<uuid>.pdf` keys. |
| **Qdrant Cloud Client** | `server/src/services/qdrant.service.js` | Sent `api-key` auth header across all endpoints including `ensureCollection()`, and created idempotent keyword payload indexes (`documentVersionId`, `documentId`). |
| **Controllers & Transactions** | `server/src/controllers/document.controller.js`, `server/src/services/document-job.service.js`, `server/src/services/document-processing.service.js`, `server/prisma/seed.js` | Passed document/filename metadata to `documentStorage.save`, preserved original filenames in `Content-Disposition`, and configured `{ maxWait: 10_000, timeout: 25_000 }` on multi-step Prisma interactive transactions for remote Neon TLS latency. |
| **Chat Resilience & Cookies** | `server/src/services/gemini-chat.service.js`, `server/src/controllers/auth.controller.js`, `server/src/app.js`, `server/src/server.js` | Added pre-stream transient `429`/`503` retries for Gemini streaming, enabled `trust proxy` and `SameSite=None; Secure` cookies in production for Vercel ↔ Render cross-site auth, and bound Express explicitly to `0.0.0.0:$PORT`. |
| **PDF/OCR Service Container** | `pdf-service/Dockerfile` | Updated `CMD` to `uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}` for Render Docker port binding while keeping local port `8000` unchanged. |
| **Frontend Vercel Config** | `client/vercel.json`, `client/src/lib/api.js`, `client/src/pages/AdminDocumentsPage.jsx` | Added Vercel SPA rewrites (`/(.*) -> /index.html`) and normalized trailing slashes on `VITE_API_URL`. |
| **Migration Tooling & Docs** | `server/scripts/lib/cloud-env.js`, `server/scripts/migrate-postgres-to-neon.js`, `server/scripts/migrate-pdfs-to-b2.js`, `server/scripts/migrate-qdrant-to-cloud.js`, `.env.example`, `server/.env.example`, `client/.env.example`, `DEPLOYMENT_GUIDE.md` | Added repeatable, non-destructive migration scripts and complete cloud environment documentation with no secrets. |

---

## 3. Migration & Cloud Verification Results

### 3.1 Neon PostgreSQL (`migrate-postgres-to-neon.js`)
- **Applied Migrations**: All 6 Prisma migrations applied cleanly onto `neondb`.
- **Table Parity Verified (`source -> target`)**:
  - `packages`: `3 -> 3`
  - `users`: `5 -> 5`
  - `userPackages`: `3 -> 3`
  - `documents`: `28 -> 28` (`25` active, `3` soft-deleted)
  - `documentPackages`: `13 -> 13`
  - `documentVersions`: `30 -> 30`
  - `documentJobs`: `30 -> 30`
  - `documentChunks`: `354 -> 354`
  - `conversations`: `4 -> 4`
  - `messages`: `18 -> 18`
  - `feedback`: `2 -> 2`

### 3.2 Qdrant Cloud (`migrate-qdrant-to-cloud.js`)
- **Cluster**: `https://2aa26d64-0f2b-4477-84d8-b47db2ed71f2.ca-central-1-0.aws.cloud.qdrant.io`
- **Collection**: `infradocs_chunks_v1` (`768` dims, `Cosine`)
- **Vectors Migrated & Verified**: `89` active points (`sourcePoints: 89`, `targetPoints: 89`, matching all `89` active `DocumentChunk` rows).
- **Post-cleanup Audit**: After running live upload/replacement verification, confirmed `89` active points remain in Qdrant Cloud with `0` orphan test vectors.

### 3.3 Backblaze B2 Private Storage (`migrate-pdfs-to-b2.js`)
- **Bucket**: `Infra-Docs` (`bucketType: allPrivate`, endpoint `https://s3.us-east-005.backblazeb2.com`)
- **Initial Run**: `26` PDFs uploaded and size/content-type verified (`25` active versions + `1` retained historical version on non-deleted documents; `4` soft-deleted records without local files skipped safely; `0` failures).
- **Idempotency Re-run**: `uploadedAndVerified: 0`, `alreadyVerified: 26`, `failures: 0`.
- **Backup Preservation**: All local files in `server/uploads/` remain intact.

### 3.4 Live Cloud Stack & Playwright PDF.js E2E (`verify_cloud_stack.mjs`)
Executed against a live Node backend connected to **Neon PostgreSQL (pooled)**, **Qdrant Cloud**, **Backblaze B2 (`Infra-Docs`)**, **Gemini API**, and local **FastAPI PDF/OCR service**:
- `/api/health` returned `200 {"status":"ok"}`.
- Auth & RBAC verified for `ADMIN` (25 documents), `HEAD_OFFICE` (25 documents), and `ENGINEER` (18 documents; `404` on restricted `PKG-02` B2 PDF download/preview).
- Retrieval of 23.3 MB `Quality Assurance Manual` PDF (`03-quality-manual.pdf`) directly from Backblaze B2 returned `200 application/pdf` with preserved filename header.
- Upload (`POST /api/documents/upload` → B2) → background job processing (`claimNextDocumentJob` + `processDocumentJob` via Neon, PDF service, Gemini embeddings, Qdrant Cloud) → replacement (`V1 -> V2`) → verified `V2` active retrieval → clean delete verified.
- Live SSE `/stream` chat verified for Variant A exact clause (`Clause 13.3`), Circular 06 amendment override, and WMM table frequency retrieval.
- Playwright Chrome UI (`1366x860`) verified `/documents` PDF.js Page 1 load + jump to Page 3 from Backblaze B2 (`0` highlight boxes) and Chat citation click (`Conditions of Contract (NH-48)` Page 4 from B2 with `6` passage highlight boxes).

### 3.5 Automated Tests, Lint, Build, and 25-Case Evaluation
- **Live 25-Case Cloud Evaluation** (`server/scripts/evaluate-chat.js` against Neon + Qdrant Cloud + Gemini):
  - **25 / 25 passed** (`0` failed, `0` errors)
  - `citationAccuracy`: `1.0` | `expectedFactCoverage`: `1.0` | `answerFaithfulness`: `1.0` | `amendmentHandling`: `1.0` | `unanswerableHandling`: `1.0` | `accessControlViolation`: `0`
  - Breakdown: OCR `2/2`, Table `3/3`, Amendment `6/6`, Exact Clause `5/5`, MOM Authorized `4/4`, Security Blocked `3/3`, Multi-Document `5/5`, Effective Date `3/3`
- **Backend API & Unit Suite** (`npm --prefix server run test:api` against local Postgres + mocked unit suites): **59 / 59 passed** (includes new Qdrant Cloud header & `BackblazeB2Storage` unit tests)
- **Client Unit Suite** (`node --test client/test/*.test.js`): **10 / 10 passed**
- **Client Lint & Build** (`npm --prefix client run lint`, `npm --prefix client run build`): **Passed** (`0` errors; `dist/` built cleanly)
- **Python PDF Service Tests** (`docker compose exec -T pdf-service python -m unittest discover -s tests -v`): **3 / 3 passed**

---

## 4. Remaining Manual Steps Before Going Live

1. **Create a Backblaze B2 Bucket-Scoped Application Key (Recommended)**:
   - Currently `server/.env` contains a 12-character B2 Master Application Key (`keyID`). Generate a bucket-scoped Application Key (`005...` key ID) restricted to bucket `Infra-Docs` (`readFiles`, `writeFiles`, `deleteFiles`, `listFiles`, `listBuckets`) and enter it as `B2_KEY_ID` + `B2_APPLICATION_KEY` in Render so AWS SDK S3 operations run with least privilege.
2. **Deploy Render Python PDF/OCR Service (`pdf-service/`)**:
   - Create a Docker Web Service on Render (`Root Directory: pdf-service`), set `PDF_SERVICE_TOKEN` and extraction limits, set health check `/health`, and note its internal Render URL (e.g., `http://<service-name>:10000`).
3. **Deploy Render Backend Web Service & Render Background Worker (`server/`)**:
   - Add the production environment variables documented in [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) (`NODE_ENV=production`, `DATABASE_URL`, `DIRECT_URL`, `QDRANT_CLUSTER_ENDPOINT`, `QDRANT_API_KEY`, `STORAGE_DRIVER=b2`, `B2_*`, `PDF_SERVICE_URL`, `PDF_SERVICE_TOKEN`, `GEMINI_API_KEY`, `JWT_SECRET`, `CORS_ORIGIN`).
   - Ensure **only 1 instance** is running for the Background Worker service (`npm run worker`).
4. **Deploy Vercel Frontend (`client/`)**:
   - Set `Root Directory: client`, `Build Command: npm run build`, `Output Directory: dist`, and configure `VITE_API_URL=https://<your-render-backend>.onrender.com/api`.
5. **Update Render `CORS_ORIGIN`**:
   - Set `CORS_ORIGIN` on the Render Backend (and Worker) to the exact production `https://<your-app>.vercel.app` URL (no trailing slash) and redeploy/restart if updated after Vercel provisions the domain.
6. **Note for Local `server/.env`**:
   - Your local `server/.env` currently defines both local PostgreSQL settings at the top and Neon/cloud settings appended below (`dotenv` loads the last `DATABASE_URL` when running CLI tools). For isolated local development and `npm --prefix server run test:api`, keep separate `.env.cloud` or ensure `DATABASE_URL` points to `localhost:5432` locally.
