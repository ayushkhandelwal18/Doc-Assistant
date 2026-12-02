# InfraDocs — Final Assignment 3 Verification Report

**Project:** InfraDocs — Infrastructure Document Intelligence (RAG Document Assistant)  
**Repository:** `B:\InfraDocs`  
**Variant Implemented:** Variant A — Exact Clause Retrieval  
**Verification Timestamp:** 2026-12-02T17:26+05:30  

---

## A. Requirement-by-Requirement Compliance

| # | Requirement | Status | Verification Evidence & File References |
|---|---|---|---|
| **1** | **PDF Upload, Metadata, Background Indexing, OCR & Atomic Tables** | **PASS** | Async queue (`QUEUED → PROCESSING → READY / FAILED`), PyMuPDF text + `page.find_tables()` ([pdf-service/main.py](file:///B:/InfraDocs/pdf-service/main.py)), atomic tables up to 12,000 chars + isolated single-page OCR chunks ([document-chunking.service.js](file:///B:/InfraDocs/server/src/services/document-chunking.service.js)), PDF-service unit tests `3/3` pass. |
| **2** | **Replace a Document (Zero Leakage of Old Version)** | **PASS** | Transactional `activeVersionId` swap + Qdrant superseded-version deletion ([document-processing.service.js](file:///B:/InfraDocs/server/src/services/document-processing.service.js)); verified live M35 → M40 replacement & regression tests in [document-pipeline.test.js](file:///B:/InfraDocs/server/test/document-pipeline.test.js). |
| **3** | **Cited Answers `[Document Name, Page Number]` + PDF Viewer** | **PASS** | Strict `[[cite:UUID]]` validation, printed page footer resolution (`resolveCitationPageNumber`) in [chat.service.js](file:///B:/InfraDocs/server/src/services/chat.service.js), custom PDF.js viewer with TextLayer highlights in [PdfCitationModal.jsx](file:///B:/InfraDocs/client/src/components/PdfCitationModal.jsx) & [pdf-highlight.js](file:///B:/InfraDocs/client/src/lib/pdf-highlight.js). |
| **4** | **Circular Amendments & Effective-Date Precedence** | **PASS** | Resolves `amendsDocumentId` + `targetClauseNumber` + `effectiveDate <= today`, skips `not-yet-effective` (Circular 03 `2099-01-01`), tags `superseded` (Circular 01), applies Circular 02/04/05/06 ([hybrid-retrieval.service.js](file:///B:/InfraDocs/server/src/services/hybrid-retrieval.service.js)). `6/6` (100%) in live eval. |
| **5** | **Role & Package-Scoped Retrieval RBAC** | **PASS** | `resolveAccessibleDocuments` restricts Qdrant + PostgreSQL FTS/exact-clause queries before Gemini context ([hybrid-retrieval.service.js](file:///B:/InfraDocs/server/src/services/hybrid-retrieval.service.js)); `isEvaluationFixture: false` isolates dummy fixtures. `0/25` violations (`2/2` unauthorized MOM/Geotech queries blocked). |
| **6** | **No Hallucination + Closest Relevant Passages** | **PASS** | Unanswerable queries return exact insufficient-evidence string, `0` citations, and persist up to 3 `relatedPassages` ([chat.service.js](file:///B:/InfraDocs/server/src/services/chat.service.js)). Verified `1/1` unanswerable (`Bridge 17`). |
| **7** | **Multi-Turn Follow-Up Context** | **PASS** | Combines prior 3 user turns for retrieval while stripping `[..., Page N]` suffixes from model history so follow-ups preserve citation markers (`eval-023` verified live). |
| **8** | **UI / UX, Feedback, Sidebar Actions & Responsive Design** | **PASS** | Verified in live Chrome Playwright across Desktop (`1440×900`) and Mobile (`390×844`): Login, Admin/Engineer Dashboards, Upload/Status/Replace UI, Eval Dashboard, Streaming Chat, PDF.js Highlight Modal (Page 4, Prev/Next, Zoom), Feedback, Rename & Delete. |
| **9** | **25-Case Evaluation Dataset & Live Benchmark** | **PASS** | Real 25-case dataset ([cases.json](file:///B:/InfraDocs/server/evaluation/cases.json), [25_Evaluation_Questions_and_Answers.md](file:///B:/InfraDocs/server/evaluation/25_Evaluation_Questions_and_Answers.md)), schema/DB validator (`valid: true`), and live evaluation report (`25/25` passed). |
| **Var A** | **Exact Clause Retrieval (Low Similarity & Verbatim Quote)** | **PASS** | Sorts hybrid RRF candidate scores before truncating (`weight = 10` exact clause ranks #1 even past 25+ semantic chunks), enforces strict clause boundaries (`4.1` vs `4.1.2`), verified `5/5` (100%). |
| **Repo** | **Docker Reproducibility & Clean One-Command Startup** | **PARTIAL** | `compose.yaml` bind-mounts `pdf-service/main.py` & `tests/` + one-command launcher [start-infradocs.ps1](file:///B:/InfraDocs/start-infradocs.ps1) verified; `docker compose build pdf-service` hits host proxy TLS `x509` blocker pulling `python:3.12-slim` from Docker Hub. |
| **Docs** | **README, 12-Slide PPT, Demo Script & Submission Folder** | **PASS** | Updated [README.md](file:///B:/InfraDocs/README.md), generated [InfraDocs_Assignment_3_Presentation.pptx](file:///B:/InfraDocs/submission/InfraDocs_Assignment_3_Presentation.pptx), [DEMO_RECORDING_SCRIPT.md](file:///B:/InfraDocs/submission/DEMO_RECORDING_SCRIPT.md), and [README_SUBMISSION_CHECKLIST.md](file:///B:/InfraDocs/submission/README_SUBMISSION_CHECKLIST.md). *(Manual `.mp4` screen recording left for user capture.)* |

---

## B. Evaluation Dataset Summary

- **Total Cases:** **25** (0 placeholders, 0 TODOs, 0 duplicate IDs; validated by `npm --prefix server run evaluate:validate`).
- **Source-Verified Coverage:** **25 / 25** verified directly against the 25 NH-48 indexed PDFs (`600` total pages) and scanned page images (Pages `58`, `59`).
- **Document & Role Spread:** **16 distinct expected documents** spanning `CONTRACT`, `TECHNICAL_SPECIFICATION`, `QUALITY_MANUAL`, all `6` `CIRCULAR`s, `4` package-scoped `MOM`s, `GEOTECH`, `DRAINAGE`, `PAVEMENT`, `BRIDGE` manuals, across pages `1, 2, 3, 4, 33, 58, 59`; roles `ENGINEER` (`PKG-01`, `PKG-02`, `PKG-03`), `HEAD_OFFICE`, and `ADMIN`.
- **Category Counts:** Exact Clause / Variant A (`5`), Technical Spec & Contract (`9`), Table (`3`), Circular Amendments (`6`), Authorized & Restricted MOM (`5`), Scanned OCR (`2`), Multi-Document (`5`), Date/Effective Date (`3`), Negative / Security & Unanswerable (`3` — `2` RBAC blocks + `1` absent fact).

---

## C. Live 25-Case Evaluation Results

Executed live against PostgreSQL, Qdrant, and Gemini (`node server/scripts/evaluate-chat.js --live`).  
Full reports: [results.json](file:///B:/InfraDocs/server/evaluation/results.json) | [2026-12-02_evaluation_report.md](file:///B:/InfraDocs/server/evaluation/reports/2026-12-02_evaluation_report.md)

| Metric | Result | Passed / Eligible |
| --- | --- | --- |
| **Top-5 Document Retrieval Accuracy** | **100%** | `22 / 22` |
| **Top-5 Page Retrieval Accuracy** | **100%** | `22 / 22` |
| **Citation Accuracy (Expected Doc & Page)** | **100%** | `25 / 25` |
| **Cites Expected Page** | **100%** | `25 / 25` |
| **Citation Completeness** | **100%** | `25 / 25` |
| **Missing / Incorrect Citations** | **0 / 0** | `0` across all 22 answerable cases |
| **Expected Fact Coverage** | **100%** | `22 / 22` |
| **Answer Faithfulness** | **100%** | `25 / 25` |
| **Unanswerable Refusal (`Bridge 17`)** | **100%** | `1 / 1` (`3/3` incl. security refusals) |
| **Unauthorized Access Blocked (PKG-02 MOM & PKG-03 Geotech)** | **100%** | `2 / 2` (`0` access-control violations) |
| **OCR Scanned Pages (`Clause 9.8` p.58, `Clause 9.9` p.59)** | **100%** | `2 / 2` |
| **Table Questions (`Table 4.2` p.2)** | **100%** | `3 / 3` |
| **Circular Amendments & Effective Dates** | **100%** | `6 / 6` amendments, `3 / 3` effective dates |
| **Variant A Exact Clause Retrieval** | **100%** | `5 / 5` |

---

## D. Automated Test Suites, Lint & Build Results

All commands executed cleanly after final code edits:

| Suite / Check | Command | Result |
| --- | --- | --- |
| **Backend API & Unit Suite** | `npm --prefix server run test:api` | **56 / 56 passed** (`0` failed, `0` skipped; `22.87s`) |
| **Frontend Unit Tests** | `node --test client/test/chat-data.test.js client/test/pdf-highlight.test.js` | **10 / 10 passed** (`84ms`) |
| **Frontend ESLint** | `npm --prefix client run lint` | **Passed** (`0` errors) |
| **Frontend Production Build** | `npm --prefix client run build` | **Passed** (`vite build` in `235ms`) |
| **PDF/OCR Service Tests** | `docker compose run --rm pdf-service python -m unittest discover -s tests` | **3 / 3 passed** (`0.001s`) |
| **Dataset Validation** | `npm --prefix server run evaluate:validate` | **`valid: true`** (`25` cases, `0` errors) |

---

## E. Docker & Clean Startup Verification + Investigation of Stuck Record `abcd`

1. **Docker & PDF-Service Reproducibility:**
   - **Finding:** Running `docker compose build pdf-service` fails on this host because Docker Desktop hits an intercepting TLS certificate (`x509: certificate signed by unknown authority`) pulling `docker.io/library/python:3.12-slim`. Moreover, the cached `infradocs-pdf-service` image lacked recent `extract_structured_tables` changes.
   - **Fix Applied:** Added volume bind-mounts (`./pdf-service/main.py:/app/main.py:ro`, `./pdf-service/tests:/app/tests:ro`) in [compose.yaml](file:///B:/InfraDocs/compose.yaml) and `COPY tests ./tests` in [pdf-service/Dockerfile](file:///B:/InfraDocs/pdf-service/Dockerfile). Recreated `infradocs-pdf-service-1`, confirmed `extract_structured_tables` is live, and passed `docker compose run --rm pdf-service python -m unittest discover -s tests`.
   - **One-Command Launcher:** Added non-destructive [start-infradocs.ps1](file:///B:/InfraDocs/start-infradocs.ps1) and [start-dev.mjs](file:///B:/InfraDocs/start-dev.mjs) starting Docker infra, Prisma migrations/seed, sample corpus seed, Express API, durable worker, and Vite client.
   - **Command Needed After Proxy CA Fix:** `docker compose up -d --build`

2. **Pre-existing Stuck Document `abcd` (`e6238a43-2aaf-409d-9c1f-07efb1963f41`):**
   - **Investigation:** Uploaded earlier (`2026-12-02T10:22:44Z`) by `admin@gmail.com` using valid 23-page contract PDF `01_Infrastructure_Construction_Contract.pdf` (*North Valley Integrated Infrastructure Development Project*, `PKG-03`). Not part of the 25-PDF NH-48 sample corpus. It had `activeVersionId: null` and `192/225` partial Qdrant points from an interrupted earlier run.
   - **Safe Recovery Result:** Recovered via `claimNextDocumentJob()` (attempt #3) + `processDocumentJob()` with rate-paced embeddings — **no data deleted**. Document now reports `status: "READY"`, `pageCount: 23`, `chunkCount: 225`, `qdrantPointCount: 225`, `jobStatus: "COMPLETED"`.

---

## F. Live Browser UI & PDF Viewer Verification

Verified using headless Google Chrome (`Playwright` → `C:\Program Files\Google\Chrome\Application\chrome.exe`) against `http://localhost:5173` and `http://127.0.0.1:3000`:

- **Verified Workflows (All Passed):** Login page (`1440×900`, 0 overflow); Administrator Overview (`02_admin_dashboard.png` visually confirmed); Admin Documents upload form, `27` `READY` badges, and `Replace PDF` actions; Admin Feedback & Evaluation dashboard showing `25/25 evaluated` (`100%`); Engineer Overview; Streaming Chat answering `"What does Clause 13.3 say?"`; Citation card opening PDF.js directly on **Page 4** with amber text highlighting (`Citation highlighted on page`); Prev (`4/80`) / Next (`5/80`) page buttons, Zoom In (`220%`) / Zoom Out (`200%`), Close modal (`aria-label="Close document viewer"`); Thumbs-Up feedback (`Saved`); Conversation Rename & Delete; Mobile viewport (`390×844`) responsive check with `0` horizontal overflow and `0` JS/HTTP errors.
- *(Note: Standalone Chrome DevTools MCP (`DevToolsActivePort`) remained `False`, so browser verification ran directly through Playwright driving installed Chrome.)*

---

## G. Submission Readiness

- [x] Source repository (`B:\InfraDocs`) intact, clean, and tested (`56/56` backend, `10/10` frontend, `3/3` PDF service)
- [x] Updated [README.md](file:///B:/InfraDocs/README.md) with own-API-key & PowerShell instructions (zero secrets committed)
- [x] 25 real evaluation cases (`cases.json` + `25_Evaluation_Questions_and_Answers.md`) & live dated evaluation report
- [x] 12-slide PPT (`submission/InfraDocs_Assignment_3_Presentation.pptx`) with architecture diagram, chart, and real UI screenshots
- [x] 4-minute Demo Script (`submission/DEMO_RECORDING_SCRIPT.md`) & submission checklist
- [ ] Manual screen-recording video capture (follow `DEMO_RECORDING_SCRIPT.md` on Windows)

---

## H. Remaining Work & Final Status

- **Genuine Remaining Items:**
  1. Re-run `docker compose build pdf-service` once Docker trusts the host proxy CA (currently bypassed cleanly by repository bind-mounts in `compose.yaml`).
  2. Manually record the 3–5 minute walkthrough video using `Win + Alt + R` / OBS Studio per [DEMO_RECORDING_SCRIPT.md](file:///B:/InfraDocs/submission/DEMO_RECORDING_SCRIPT.md).

### **Final Status: READY WITH MINOR LIMITATIONS**
*(All application code, Variant A exact clause retrieval, 25-case real evaluation, tests, README, PPT, and submission artifacts are complete and verified; only fresh Docker Hub base-image pull under host TLS proxy and manual desktop video capture remain environment-dependent.)*
