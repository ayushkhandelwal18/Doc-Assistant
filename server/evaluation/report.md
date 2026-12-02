# InfraDocs RAG evaluation

Generated: 2026-12-02T11:02:49.318Z

- Cases: 25
- Evaluated: 0
- Awaiting human annotation: 25
- Skipped: 0
- Errors: 0
- Live Gemini calls: 0

## Metrics

| Metric | Result (pass / evaluated) |
| --- | ---: |
| correctDocumentTop5 | Not evaluated |
| correctPageTop5 | Not evaluated |
| citesExpectedPage | Not evaluated |
| citationAccuracy | Not evaluated |
| citationCompleteness | Not evaluated |
| expectedFactCoverage | Not evaluated |
| answerFaithfulness | Not evaluated |
| unanswerableHandling | Not evaluated |
| amendmentHandling | Not evaluated |
| accessControlViolation | Not evaluated |

## Cases

| ID | Scenario | Status | Retrieved chunks | Citations |
| --- | --- | --- | ---: | ---: |
| eval-001 | exact-clause-variant-a | needs-human-annotation | — | — |
| eval-002 | exact-clause-variant-a | needs-human-annotation | — | — |
| eval-003 | table-test-frequency | needs-human-annotation | — | — |
| eval-004 | technical-specification | needs-human-annotation | — | — |
| eval-005 | technical-specification | needs-human-annotation | — | — |
| eval-006 | circular-amendment-latest | needs-human-annotation | — | — |
| eval-007 | circular-amendment-precedence | needs-human-annotation | — | — |
| eval-008 | circular-future-date | needs-human-annotation | — | — |
| eval-009 | circular-amendment-spec | needs-human-annotation | — | — |
| eval-010 | circular-amendment-curing | needs-human-annotation | — | — |
| eval-011 | scanned-ocr-page | needs-human-annotation | — | — |
| eval-012 | scanned-ocr-page | needs-human-annotation | — | — |
| eval-013 | restricted-mom-allowed | needs-human-annotation | — | — |
| eval-014 | restricted-mom-isolation | needs-human-annotation | — | — |
| eval-015 | head-office-cross-package | needs-human-annotation | — | — |
| eval-016 | unanswerable-absent-fact | needs-human-annotation | — | — |
| eval-017 | document-replacement | needs-human-annotation | — | — |
| eval-018 | table-layer-density | needs-human-annotation | — | — |
| eval-019 | table-subgrade-criteria | needs-human-annotation | — | — |
| eval-020 | pavement-crust-design | needs-human-annotation | — | — |
| eval-021 | drainage-design | needs-human-annotation | — | — |
| eval-022 | safety-plan | needs-human-annotation | — | — |
| eval-023 | environmental-compliance | needs-human-annotation | — | — |
| eval-024 | pkg03-isolation | needs-human-annotation | — | — |
| eval-025 | admin-library-check | needs-human-annotation | — | — |

Metrics include only completed evaluations; provider errors and cases awaiting human annotation are excluded. Expected-fact coverage is an exact phrase check against reviewed annotations. Answer faithfulness checks that annotated facts occur in cited retrieved passages; it is a deterministic evidence check, not a semantic human judgment.
