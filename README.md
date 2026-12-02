# InfraDocs — Infrastructure Document Intelligence

InfraDocs is an infrastructure-document intelligence application with a
React/Vite frontend, Express API, PostgreSQL/Prisma, Qdrant, Gemini, and an
isolated Python PDF/OCR service. It supports role- and package-scoped document
management, asynchronous PDF indexing, versioned retrieval, grounded chat with
validated page citations, protected PDF viewing, and feedback review.

## Architecture overview

- **React/Vite client** — login, package/document management, engineer chat,
  citation navigation, protected PDF viewer, and feedback controls.
- **Express API** — HttpOnly-cookie JWT authentication, role/package
  authorization, input validation, request IDs, rate limiting, chat SSE, and
  protected document endpoints.
- **PostgreSQL/Prisma** — users, package assignments, documents, immutable
  document versions, page-aware chunks, conversations, citations, jobs, and
  feedback.
- **Document worker** — claims durable jobs, calls the private PDF service,
  creates page-aware chunks, generates Gemini embeddings, indexes Qdrant, and
  activates the new version only after indexing completes.
- **PDF service** — validates PDFs, extracts text with PyMuPDF, and uses
  Tesseract OCR when a page has no extractable text.
- **Qdrant and Gemini** — vector search is filtered to authorized, READY active
  versions before passages are passed to Gemini. Chat streams are validated
  against retrieved chunk IDs and page-level citations before persistence.

## Requirements

- Node.js 20 or newer
- npm
- Docker Desktop with Docker Compose
- Python 3.12 (only needed to run the PDF service tests outside Docker)

## Environment variables

Environment files are local-only and must not be committed. Configure the
following names as appropriate; do not put server secrets in the client:

- **Server:** `NODE_ENV`, `PORT`, `CORS_ORIGIN`, `DATABASE_URL`, `JWT_SECRET`,
  `JWT_EXPIRES_IN_SECONDS`, `DOCUMENT_STORAGE_DIR`, `MAX_PDF_BYTES`,
  `QDRANT_URL`, `QDRANT_COLLECTION`, `PDF_SERVICE_URL`, `PDF_SERVICE_TOKEN`,
  `GEMINI_API_KEY`, `GEMINI_CHAT_MODEL`, `GEMINI_EMBEDDING_MODEL`, and
  `GEMINI_EMBEDDING_DIMENSIONS`.
- **Docker Compose/PostgreSQL:** `POSTGRES_DB`, `POSTGRES_USER`, and
  `POSTGRES_PASSWORD`.
- **PDF service:** `PDF_SERVICE_TOKEN`.
- **Client (optional):** `VITE_API_URL`.

## First-time setup (PowerShell)

From the project root, copy the local environment templates if the files do not
already exist:

```powershell
if (-not (Test-Path .\server\.env)) {
  Copy-Item .\server\.env.example .\server\.env
}
if (-not (Test-Path .\server\.env.compose)) {
  Copy-Item .\server\.env.compose.example .\server\.env.compose
}
if (-not (Test-Path .\pdf-service\.env)) {
  Copy-Item .\pdf-service\.env.example .\pdf-service\.env
}
```

In `server\.env`, set `JWT_SECRET` to at least 32 random characters and choose a
local PostgreSQL password. Use the same database name, user, and password in
`server\.env.compose`. Keep both `.env` files local; they are ignored by Git.
Generate a local JWT secret in PowerShell with
`node -p "require('node:crypto').randomBytes(32).toString('hex')"` and put it
only in `server\.env`. Run the same command again to create a separate random
`PDF_SERVICE_TOKEN`; put that token in both `server\.env` and
`pdf-service\.env`. Add your Gemini key to `server\.env` only; never put Gemini
credentials in frontend settings.

Start PostgreSQL, Qdrant, and the isolated PDF/OCR service from the project
root:

```powershell
docker compose up -d --build
docker compose ps
```

Install dependencies and apply the checked-in migrations without resetting the
database:

```powershell
Set-Location .\server
npm install
npm run prisma:generate
npm run prisma:validate
npm run db:deploy
npm run db:seed
npm run test:api
```

`db:seed` is for local development only and refuses to run when
`NODE_ENV=production`. It creates the five development demo accounts and three
sample packages idempotently.

Start the API, durable job worker, and frontend in separate PowerShell windows.
The worker calls the local PDF service and Gemini, so set `GEMINI_API_KEY` in
`server\.env` before uploading a document:

```powershell
Set-Location .\server
npm run dev
```

```powershell
Set-Location .\server
npm run worker
```

```powershell
Set-Location .\client
npm install
npm run dev
```

The frontend is at `http://localhost:5173`, the API at
`http://localhost:3000`, and the API health endpoint at
`http://localhost:3000/api/health`.
Sign in as the development admin and open **Document management** at
`http://localhost:5173/admin/documents`. Upload a PDF, provide its metadata and
package scope, then watch the status update. Original files are stored under
`server\uploads` (outside the public frontend) and are not served as public
paths. Qdrant persists its vectors in the Compose volume.

For a document to reach `READY`, PostgreSQL, Qdrant, the PDF service, the Node
worker, and a valid server-side Gemini key must all be available. The HTTP
upload responds with `202 Accepted`; indexing continues asynchronously. Failed
jobs retain an error/status for admins and can be retried from the management
page. A failed replacement leaves the prior READY active version available
while the failed replacement version remains retryable.

## Development-only demo accounts

These credentials are **local development/demo credentials only**. Never use
them in production. Passwords are bcrypt-hashed before storage; the login page
does not display these credentials.

| Email | Password | Role |
| --- | --- | --- |
| admin@gmail.com | admin123 | ADMIN |
| headoffice@gmail.com | head123 | HEAD_OFFICE |
| engineer1@gmail.com | engineer1 | ENGINEER — PKG-01 |
| engineer2@gmail.com | engineer2 | ENGINEER — PKG-02 |
| engineer3@gmail.com | engineer3 | ENGINEER — PKG-03 |

Admins and Head Office have organization-wide package/document read access.
Engineers are restricted by backend queries to their `UserPackage` assignments.
Only admins can manage users, create/update packages, and view feedback.

## Authentication and API

Login uses an HttpOnly, SameSite=Lax cookie containing a short-lived JWT.
`GET /api/auth/me` restores the session; `POST /api/auth/logout` clears the
cookie. Login attempts are rate-limited and request bodies are validated with
Zod. There is no public registration endpoint.

| Method | Endpoint | Access |
| --- | --- | --- |
| POST | `/api/auth/login` | Public, rate-limited |
| GET | `/api/auth/me` | Signed-in user |
| POST | `/api/auth/logout` | Public cookie clear |
| GET | `/api/packages` | Packages visible to the signed-in role |
| GET | `/api/packages/:packageId` | Role/package scoped |
| POST | `/api/packages` | ADMIN |
| PATCH | `/api/packages/:packageId` | ADMIN |
| GET | `/api/documents` | Role/package scoped |
| GET | `/api/documents/:documentId` | Role/package scoped |
| POST | `/api/documents/upload` | ADMIN; multipart PDF and metadata |
| GET | `/api/documents/:documentId/status` | Role/package scoped |
| GET | `/api/documents/:documentId/versions` | Role/package scoped |
| GET | `/api/documents/:documentId/download` | Role/package scoped; active version only |
| POST | `/api/documents/:documentId/retry` | ADMIN |
| POST | `/api/documents/:documentId/replace` | ADMIN; multipart PDF |
| PATCH | `/api/documents/:documentId` | ADMIN; metadata |
| DELETE | `/api/documents/:documentId` | ADMIN; soft delete |
| GET | `/api/chat/conversations` | Signed-in user; own conversations |
| POST | `/api/chat/conversations` | Signed-in user; package-scoped |
| GET/PATCH/DELETE | `/api/chat/conversations/:conversationId` | Conversation owner |
| POST | `/api/chat/conversations/:conversationId/messages` | Conversation owner |
| POST | `/api/chat/conversations/:conversationId/stream` | Conversation owner; SSE |
| POST | `/api/feedback` | Owner of the assistant message |
| GET | `/api/admin/users` | ADMIN |
| POST | `/api/admin/users` | ADMIN; creates ENGINEER accounts only |
| GET | `/api/admin/feedback` | ADMIN |
| GET | `/api/admin/evaluations` | ADMIN |

The frontend uses `VITE_API_URL` if set; otherwise it calls
`http://localhost:3000/api`. The optional frontend example is
`client\.env.example`.

Chat generation uses Server-Sent Events. The server persists the user question
before generation, rechecks conversation ownership and document authorization
for every request, and emits a recoverable error event if generation fails.
Only retrieved active-version passages are sent to Gemini. Assistant answers
and citations are persisted only after source markers and page citations are
validated against the retrieved chunks.

## Migrations and tests

Check migration status:

```powershell
Set-Location .\server
npx prisma migrate status
```

For future schema changes, create and review a migration with
`npx prisma migrate dev --name add_example_fields`. Do not use database resets
for this project. Apply checked-in migrations with `npm run db:deploy`.

Run the API integration tests (PostgreSQL must be running). They cover Phase 2
authentication/RBAC plus Phase 3 upload validation, package scoping, durable
job transitions, retry behavior, replacement activation/failure, chunk
metadata and OCR pages, Gemini request validation/retries, Qdrant payload
validation, conversation ownership, streaming, feedback, and protected PDF
access:

```powershell
Set-Location .\server
npm run test:api
```

Run frontend checks:

```powershell
Set-Location .\client
npm run lint
npm run build
```

To run the PDF service unit tests locally (the OCR branch is mocked there; the
Docker image includes Tesseract for real scanned-page extraction), use Python
3.12 and the checked-in requirements. Alternatively, run the tests using the
Python 3.12 service image:

```powershell
Set-Location .\pdf-service
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m unittest discover -s tests
```

```powershell
Set-Location B:\InfraDocs
docker compose run --rm -v "B:\InfraDocs\pdf-service\tests:/tmp/pdf-tests:ro" pdf-service python -m unittest discover -s /tmp/pdf-tests
```

Run the grounded RAG evaluation against PostgreSQL, Qdrant, and the configured
Gemini API:

```powershell
Set-Location .\server
npm run evaluate:chat
```

The evaluation writes `server\evaluation\results.json` and
`server\evaluation\report.md`. It contains 25 cases; cases without reviewed
source/page evidence remain marked for human annotation. Live Gemini quotas
and network availability can produce per-case errors. Scores use completed
cases only; exact expected-evidence phrase checks are deterministic signals,
not a substitute for human semantic review.

## Repeatable demo workflow

1. Start Docker infrastructure, API, worker, and frontend as above.
2. Sign in with the local-development admin, upload a PDF, set its package
   scope, and verify `QUEUED` → `PROCESSING` → `READY` on the document page.
3. Sign in as an engineer assigned to that package, ask a question grounded in
   the PDF, and verify the answer citation opens the cited PDF page.
4. Sign in as an engineer assigned to a different package and verify the
   restricted document is absent and direct document/citation URLs return 404.
5. Verify Head Office access with an organization-wide document, then ask an
   unanswerable question and confirm the grounded no-answer response.
6. Replace a document and verify the prior READY version remains active until
   indexing succeeds; test retry after a failed replacement.
7. Submit message feedback as the conversation owner and review it as Admin.

The current sample database contains one READY document and no circular
amendment or MOM fixture. Amendment-ordering, restricted-MOM, and OCR-specific
demo scenarios must not be presented as verified until representative source
documents and page-level annotations are added.

## Current limitations

- Evaluation cases for circular amendments, amendment chronology, scanned-page
  ground truth, restricted MOMs, and controlled version-replacement retrieval
  are explicitly pending human annotation.
- A live Gemini answer depends on the configured model, provider quota, and
  network; automated unit tests mock provider calls, while the evaluation and
  manual demo use real configured services.
- OCR-page metadata is persisted per active document version. The current
  sample document reports no OCR pages.

Stop the infrastructure containers while retaining their data:

```powershell
Set-Location B:\InfraDocs
docker compose down
```

`docker compose down --volumes` permanently deletes the local PostgreSQL and
Qdrant data.
