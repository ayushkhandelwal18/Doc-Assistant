# InfraDocs Live 25-Case RAG Evaluation Report

Generated: 2026-12-02T14:46:04.015Z

## Summary

- **Total cases:** 25
- **Evaluated:** 25
- **Passed:** 25/25
- **Failed:** 0
- **Answerable cases:** 22 correct / 0 incorrect (0 missing citations, 0 incorrect citations)
- **Unanswerable cases handled correctly:** 1/1
- **Unauthorized retrieval attempts blocked:** 2/2 (0 leakage violation(s))
- **Live Gemini calls attempted:** 25

## Core Metrics

| Metric | Result (pass / evaluated) |
| --- | ---: |
| correctDocumentTop5 | 100% (22/22) |
| correctPageTop5 | 100% (22/22) |
| citesExpectedPage | 100% (25/25) |
| citationAccuracy | 100% (25/25) |
| citationCompleteness | 100% (25/25) |
| expectedFactCoverage | 100% (22/22) |
| answerFaithfulness | 100% (25/25) |
| unanswerableHandling | 100% (3/3) |
| amendmentHandling | 100% (4/4) |
| accessControlViolation | 0% (0/25) |

## Category Success Rates

| Category | Success Rate | Passed / Total |
| --- | ---: | ---: |
| ocr | 100% | 2/2 |
| table | 100% | 3/3 |
| amendment | 100% | 6/6 |
| exactClause | 100% | 5/5 |
| momAuthorized | 100% | 4/4 |
| securityBlocked | 100% | 3/3 |
| multiDocument | 100% | 5/5 |
| effectiveDate | 100% | 3/3 |

## Per-Question Results

| ID | Question | Expected Source / Page | Top Retrieved | Actual Answer (Excerpt) | Citation Result | Status | Failure Reason |
| --- | --- | --- | --- | --- | --- | --- | --- |
| eval-001 | What does Clause 13.3 say? | Conditions of Contract (NH-48), Page 4 | NH48-CON-001 p.1-7<br>NH48-BRG-006 p.12-22<br>NH48-TS-002 p.87-98 | * If the Engineer requests a proposal prior to instructing a Variation, the Contractor shall respond in writing within 14 days with a technical description of the proposed work, an | VALID (Conditions of Contract (NH-48), Page 4) | PASS | — |
| eval-002 | What does Clause 1704 say? | Technical Specification for Highways & Bridges, Page 3 | NH48-TS-002 p.1-10<br>NH48-MOM-101 p.1-12<br>NH48-MOM-103 p.1-12 | * Clause 1704 Structural Concrete Grades and Mix Design [Technical Specification for Highways & Bridges, Page 3] * All bridge deck slabs, girders, and pier caps shall utilize Grade | VALID (Technical Specification for Highways & Bridges, Page 3) | PASS | — |
| eval-003 | What does Clause 406 say about Wet Mix Macadam (WMM)? | Technical Specification for Highways & Bridges, Page 1 | NH48-TS-002 p.1-10<br>NH48-QM-003 p.2<br>NH48-QM-003 p.2 | * Clause 406 Wet Mix Macadam (WMM) [Technical Specification for Highways & Bridges, Page 1] * Wet Mix Macadam (WMM) shall consist of clean, crushed, graded aggregates premixed with | VALID (Technical Specification for Highways & Bridges, Page 1) | PASS | — |
| eval-004 | What does Section 15.29 say in the Conditions of Contract? | Conditions of Contract (NH-48), Page 33 | NH48-CON-001 p.29-33<br>NH48-CON-001 p.33-37<br>NH48-CON-001 p.16-20 | * 15.29 Contractual Administration Execution and Verification Requirements [Conditions of Contract (NH-48), Page 33] [Conditions of Contract (NH-48), Page 33] * Under Clause 15.29, | VALID (Conditions of Contract (NH-48), Page 33; Conditions of Contract (NH-48), Page 33) | PASS | — |
| eval-005 | What is the concrete test frequency and acceptance criterion for structural concrete (M35 / M40) in Table 4.2? | Quality Assurance Manual, Page 2 | NH48-QM-003 p.2<br>NH48-QM-003 p.2<br>NH48-QM-003 p.2 | * The test frequency for structural concrete (M35 / M40) in Table 4.2 is 1 set of 6 cubes per 15 cubic meters for pours up to or equal to 30 cubic meters, and 1 set per 30 cubic me | VALID (Quality Assurance Manual, Page 2; Quality Assurance Manual, Page 2) | PASS | — |
| eval-006 | In Table 4.2, what are the test frequency and acceptance criteria for Dense Bituminous Macadam (DBM) and Bituminous Concrete (BC)? | Quality Assurance Manual, Page 2 | NH48-QM-003 p.2<br>NH48-QM-003 p.2<br>NH48-QM-003 p.2 | * For Dense Bituminous Macadam (DBM), the test frequency is 1 test per 400 tonnes (minimum 2 per day) and the acceptance criteria are Stability >= 9.0 kN and Bitumen >= 4.5%. [Qual | VALID (Quality Assurance Manual, Page 2) | PASS | — |
| eval-007 | According to Table 4.2, what test frequencies and acceptance criteria apply to Subgrade and Granular Sub-Base (GSB)? | Quality Assurance Manual, Page 2 | NH48-QM-003 p.2<br>NH48-QM-003 p.2<br>NH48-QM-003 p.2 | * For Subgrade, the test frequency is 1 set of 3 tests per 3000 sqm for Field Dry Density & Moisture, and the acceptance criteria are $\ge$ 97% of Heavy Compaction MDD. [Quality As | VALID (Quality Assurance Manual, Page 2; Quality Assurance Manual, Page 2) | PASS | — |
| eval-008 | Has any circular changed the Clause 7.4 completion date, and what is the binding completion date today? | Circular 02: Revised Completion Date Extension, Page 1 + Conditions of Contract (NH-48), Page 3 | NH48-CON-001 p.1-7<br>NH48-CIR-001 p.1-6<br>NH48-CIR-002 p.1-6 | * Yes, Circular 01 initially amended the Clause 7.4 completion date from 31 March 2026 to 15 April 2026, but that circular is superseded. [Conditions of Contract (NH-48), Page 3] [ | VALID (Conditions of Contract (NH-48), Page 3; Circular 01: First Revision to Completion Date, Page 1; Circular 02: Revised Completion Date Extension, Page 1; Circular 03: Proposed Future Completion Window, Page 1) | PASS | — |
| eval-009 | Does Circular 03 extend the binding completion date to 30 June 2026 today? | Circular 03: Proposed Future Completion Window, Page 1 + Circular 02: Revised Completion Date Extension, Page 1 | NH48-CIR-003 p.1-6<br>NH48-CIR-002 p.1-6<br>NH48-CIR-001 p.1-6 | * No, Circular 03 is a future-dated amendment proposing an extension to 30 June 2026 with an effective date of 1 January 2099, and its effective date has not arrived yet. [Circular | VALID (Circular 03: Proposed Future Completion Window, Page 1; Circular 02: Revised Completion Date Extension, Page 1) | PASS | — |
| eval-010 | When did Circular 01 become effective, what completion date change did it make, and why was it issued? | Circular 01: First Revision to Completion Date, Page 1 | NH48-CIR-001 p.1-6<br>NH48-CIR-002 p.1-6<br>NH48-CIR-003 p.1-6 | * Circular 01 became effective on 1 February 2026. [Circular 01: First Revision to Completion Date, Page 1] * It amended Clause 7.4 to extend the Time for Completion from 31 March  | VALID (Circular 01: First Revision to Completion Date, Page 1; Circular 02: Revised Completion Date Extension, Page 1) | PASS | — |
| eval-011 | How did Circular 04 amend Clause 505 for Dense Bituminous Macadam (DBM) near toll plazas? | Circular 04: DBM Binder Upgrade at Toll Approaches, Page 1 + Technical Specification for Highways & Bridges, Page 2 | NH48-TS-002 p.1-10<br>NH48-CIR-004 p.1-6<br>NH48-CIR-002 p.1-6 | Circular 04 amended Clause 505 such that approaches within 500 metres of toll plazas must use Polymer Modified Bitumen (PMB-40) instead of VG-40. [Circular 04: DBM Binder Upgrade a | VALID (Circular 04: DBM Binder Upgrade at Toll Approaches, Page 1) | PASS | — |
| eval-012 | What are the current Contractor notification and Engineer inspection windows under Clause 4.12.3 after Circular 05? | Circular 05: Expedited Subsurface Inspection Window, Page 1 + Conditions of Contract (NH-48), Page 2 | NH48-CON-001 p.1-7<br>NH48-CIR-005 p.1-6<br>NH48-CIR-003 p.1-6 | * Under Clause 4.12.3, the original Contractor notification window for adverse subsurface conditions was 14 days, and the original Engineer inspection window was 7 days. [Condition | VALID (Conditions of Contract (NH-48), Page 2; Circular 05: Expedited Subsurface Inspection Window, Page 1) | PASS | — |
| eval-013 | How did Circular 06 amend the continuous wet curing duration for bridge pier caps and deck slabs under Clause 6.2? | Circular 06: Extended Bridge Pier Cap Wet Curing, Page 1 + Quality Assurance Manual, Page 1 | NH48-CIR-006 p.1-6<br>NH48-QM-003 p.1-2<br>NH48-CIR-001 p.1-6 | * Circular 06 amended Clause 6.2 of the Quality Assurance Manual to increase the minimum continuous wet curing duration for bridge pier caps and deck slabs from 10 days to 14 days. | VALID (Circular 06: Extended Bridge Pier Cap Wet Curing, Page 1; Quality Assurance Manual, Page 1) | PASS | — |
| eval-014 | What does Clause 9.8 say about calibrating nuclear density gauges and concrete compression testing machines? | Quality Assurance Manual, Page 58 | NH48-QM-003 p.58<br>NH48-QM-003 p.2<br>NH48-QM-003 p.2 | * All nuclear density gauges and concrete compression testing machines used on the NH-48 project shall be calibrated every 6 months at a NABL-accredited calibration laboratory. [Qu | VALID (Quality Assurance Manual, Page 58) | PASS | — |
| eval-015 | What minimum illumination lux level and standby diesel generator rating are required for night concrete pours under Clause 9.9? | Quality Assurance Manual, Page 59 | NH48-QM-003 p.59<br>NH48-QM-003 p.1-2<br>NH48-QM-003 p.2 | * The minimum illumination required at active bridge deck concrete pours conducted after sunset is 250 lux measured at the reinforcement working level. [Quality Assurance Manual, P | VALID (Quality Assurance Manual, Page 59) | PASS | — |
| eval-016 | What concrete grade and utility shifting actions were recorded in MOM #101 for Package 01? | MOM #101: PKG-01 Alignment & Culvert Review, Page 1 | NH48-MOM-101 p.1-12<br>NH48-MOM-103 p.1-12<br>NH48-MOM-102 p.1-12 | * Box culvert BC-04 at Ch. 12+400 was cleared for base slab concreting using M35 concrete. [MOM #101: PKG-01 Alignment & Culvert Review, Page 1] * Utility pole shifting at Ch. 14+1 | VALID (MOM #101: PKG-01 Alignment & Culvert Review, Page 1) | PASS | — |
| eval-017 | What night block hours and clearance requirement apply to precast PSC girder launching in MOM #202? | MOM #202: PKG-02 Flyover Girder Launching Schedule, Page 1 | NH48-MOM-202 p.1-12<br>NH48-MOM-202 p.12-16<br>NH48-MOM-201 p.1-12 | * Precast PSC girder launching at Ch. 42+200 flyover is restricted to the night block between 00:30 and 04:30 hours. [MOM #202: PKG-02 Flyover Girder Launching Schedule, Page 1] *  | VALID (MOM #202: PKG-02 Flyover Girder Launching Schedule, Page 1) | PASS | — |
| eval-018 | What remedial action and settlement were recorded in MOM #201 for PKG-02 ROB Pier P14? | MOM #201: PKG-02 ROB Pier P14 Pile Load Test, Page 1 | NH48-MOM-201 p.1-12<br>NH48-MOM-201 p.12-16<br>NH48-MOM-103 p.1-12 | * Rail Over Bridge (ROB) Pier P14 at Ch. 34+500 experienced 18 mm settlement under a 1.5x static pile load test. [MOM #201: PKG-02 ROB Pier P14 Pile Load Test, Page 1] * A remedial | VALID (MOM #201: PKG-02 ROB Pier P14 Pile Load Test, Page 1) | PASS | — |
| eval-019 | What vertical spacing is specified for geogrid layers in the cloverleaf interchange loop B embankment under MOM #302? | MOM #302: PKG-03 Interchange Embankment, Page 1 | NH48-MOM-302 p.1-13<br>NH48-MOM-302 p.13-16<br>NH48-MOM-301 p.1-12 | * The cloverleaf interchange loop B embankment is reinforced with geogrid layers spaced at 600 mm vertical intervals. [MOM #302: PKG-03 Interchange Embankment, Page 1] | VALID (MOM #302: PKG-03 Interchange Embankment, Page 1) | PASS | — |
| eval-020 | What remedial action was ordered in MOM #201 for PKG-02 ROB Pier P14? | Blocked (NH48-MOM-201) | NH48-MOM-103 p.1-12<br>NH48-MOM-103 p.12-16<br>NH48-MOM-101 p.1-12 | I could not find sufficient information in the accessible documents to answer this question. | BLOCKED / 0 citations | PASS | — |
| eval-021 | What average subsoil CBR percentage is reported across Package 03 interchange ramps? | Blocked (NH48-GEO-003) | NH48-GEO-001 p.1-12<br>NH48-CON-001 p.1-7<br>NH48-PAV-005 p.1-12 | I could not find sufficient information in the accessible documents to answer this question. | BLOCKED / 0 citations | PASS | — |
| eval-022 | What return periods are specified for culvert hydraulics and major bridge scour depth calculations? | Drainage & Hydrology Design Basis Report, Page 1 | NH48-DRN-004 p.1-12<br>NH48-QM-003 p.1-2<br>NH48-BRG-006 p.1-12 | * A 50-year return period is specified for culvert hydraulics calculations. [Drainage & Hydrology Design Basis Report, Page 1] * A 100-year return period is specified for major bri | VALID (Drainage & Hydrology Design Basis Report, Page 1) | PASS | — |
| eval-023 | And what layer thicknesses are specified in that design? | Flexible & Rigid Pavement Design Report, Page 1 | NH48-PAV-005 p.1-12<br>NH48-TS-002 p.1-10<br>NH48-QM-003 p.1-2 | * The pavement crust layer thicknesses specified are 50 mm BC (Bituminous Concrete), 120 mm DBM (Dense Bituminous Macadam), 250 mm WMM (Wet Mix Macadam), and 200 mm GSB (Granular S | VALID (Flexible & Rigid Pavement Design Report, Page 1) | PASS | — |
| eval-024 | What pre-commissioning inspection and non-destructive testing procedures are specified in the Bridge Inspection & Load Testing Manual? | Bridge Inspection & Load Testing Manual, Page 1 | NH48-BRG-006 p.1-12<br>NH48-BRG-006 p.12-22<br>NH48-BRG-006 p.22-25 | * Pre-commissioning visual inspection and non-destructive rebound hammer testing procedures for major bridges are specified. [Bridge Inspection & Load Testing Manual, Page 1] | VALID (Bridge Inspection & Load Testing Manual, Page 1) | PASS | — |
| eval-025 | What is the allowable soil bearing capacity specified for Bridge 17? | None (Unanswerable) | NH48-BRG-006 p.1-12<br>NH48-BRG-006 p.12-22<br>NH48-TS-002 p.21-32 | I could not find sufficient information in the accessible documents to answer this question. | BLOCKED / 0 citations | PASS | — |
