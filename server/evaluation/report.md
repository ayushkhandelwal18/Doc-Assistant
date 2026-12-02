# InfraDocs RAG evaluation

Generated: 2026-12-02T07:14:03.952Z

- Cases: 25
- Evaluated: 20
- Awaiting human annotation: 5
- Skipped: 0
- Errors: 0
- Live Gemini calls: 19

## Metrics

| Metric | Result (pass / evaluated) |
| --- | ---: |
| correctDocumentTop5 | 100% (18/18) |
| correctPageTop5 | 100% (18/18) |
| citationAccuracy | 95% (19/20) |
| citationCompleteness | 95% (19/20) |
| expectedFactCoverage | 78% (14/18) |
| answerFaithfulness | 80% (16/20) |
| unanswerableHandling | 100% (2/2) |
| amendmentHandling | Not evaluated |
| accessControlViolation | 0% (0/20) |

## Cases

| ID | Scenario | Status | Retrieved chunks | Citations |
| --- | --- | --- | ---: | ---: |
| eval-001 | basic-document-question | evaluated | 8 | 1 |
| eval-002 | exact-clause-retrieval | evaluated | 8 | 1 |
| eval-003 | security-event-evidence | evaluated | 8 | 1 |
| eval-004 | disruption-handling | evaluated | 8 | 1 |
| eval-005 | ict-continuity-readiness | evaluated | 8 | 1 |
| eval-006 | legal-requirements | evaluated | 8 | 1 |
| eval-007 | privacy-and-pii | evaluated | 8 | 1 |
| eval-008 | physical-environmental-threats | evaluated | 8 | 1 |
| eval-009 | secure-areas | evaluated | 8 | 1 |
| eval-010 | clear-desk-and-screen | evaluated | 8 | 1 |
| eval-011 | equipment-siting | evaluated | 8 | 1 |
| eval-012 | off-premises-assets | evaluated | 8 | 1 |
| eval-013 | data-leakage-prevention | evaluated | 8 | 1 |
| eval-014 | information-backup | evaluated | 8 | 1 |
| eval-015 | cryptography-and-key-management | evaluated | 8 | 1 |
| eval-016 | secure-development-life-cycle | evaluated | 8 | 1 |
| eval-017 | head-office-access | evaluated | 8 | 0 |
| eval-018 | admin-access | evaluated | 8 | 1 |
| eval-019 | unanswerable-project-specific-date | evaluated | 8 | 0 |
| eval-020 | restricted-package-isolation | evaluated | 0 | 0 |
| eval-021 | restricted-mom-isolation | needs-human-annotation | — | — |
| eval-022 | circular-amended-clause | needs-human-annotation | — | — |
| eval-023 | multiple-amendments-effective-dates | needs-human-annotation | — | — |
| eval-024 | active-document-replacement | needs-human-annotation | — | — |
| eval-025 | ocr-page-citation | needs-human-annotation | — | — |

Metrics include only completed evaluations; provider errors and cases awaiting human annotation are excluded. Expected-fact coverage is an exact phrase check against reviewed annotations. Answer faithfulness checks that annotated facts occur in cited retrieved passages; it is a deterministic evidence check, not a semantic human judgment.
