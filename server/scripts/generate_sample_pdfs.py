import json
import os
import sys
import fitz

OUT_DIR = sys.argv[1] if len(sys.argv) > 1 else "/out"
os.makedirs(OUT_DIR, exist_ok=True)


def add_text_page(doc, header, body_lines, footer_note="NH-48 Road Modernization Project"):
    page = doc.new_page(width=595, height=842)
    y = 48
    page.insert_text((48, y), header, fontsize=13, fontname="helv", color=(0.08, 0.16, 0.22))
    y += 14
    page.draw_line((48, y), (547, y), color=(0.75, 0.8, 0.84), width=0.8)
    y += 22
    for line in body_lines:
        if y > 775:
            break
        is_heading = (
            line[:6].strip().split(" ")[0].replace(".", "").isdigit()
            or line.startswith("Clause ")
            or line.startswith("Table ")
        )
        font = "hebo" if is_heading else "helv"
        size = 11 if is_heading else 10
        rect = fitz.Rect(48, y, 547, 785)
        rc = page.insert_textbox(rect, line, fontsize=size, fontname=font, color=(0.12, 0.16, 0.2), align=0)
        # Estimate lines consumed
        approx_lines = max(1, (len(line) // 84) + 1)
        y += approx_lines * (size + 4) + 6
    page_num = len(doc)
    page.insert_text((48, 812), f"{footer_note}  |  Page {page_num}", fontsize=8.5, fontname="helv", color=(0.45, 0.5, 0.55))
    return page


def add_table_page(doc, header, intro, table_title, headers, rows):
    page = doc.new_page(width=595, height=842)
    page.insert_text((48, 48), header, fontsize=13, fontname="helv", color=(0.08, 0.16, 0.22))
    page.draw_line((48, 62), (547, 62), color=(0.75, 0.8, 0.84), width=0.8)
    page.insert_textbox(fitz.Rect(48, 76, 547, 130), intro, fontsize=10, fontname="helv", color=(0.12, 0.16, 0.2))
    page.insert_text((48, 146), table_title, fontsize=11, fontname="hebo", color=(0.1, 0.22, 0.25))

    x_start = 48
    total_w = 499
    ncols = len(headers)
    col_widths = [total_w / ncols] * ncols
    if ncols == 4:
        col_widths = [100, 110, 189, 100]

    y = 160
    row_h = 54

    def draw_row(cells, is_head=False):
        nonlocal y
        x = x_start
        fill = (0.91, 0.95, 0.94) if is_head else (1, 1, 1)
        for idx, cell in enumerate(cells):
            w = col_widths[idx]
            r = fitz.Rect(x, y, x + w, y + row_h)
            page.draw_rect(r, color=(0.6, 0.67, 0.72), fill=fill, width=0.6)
            page.insert_textbox(
                fitz.Rect(x + 5, y + 5, x + w - 5, y + row_h - 4),
                cell,
                fontsize=8.2 if not is_head else 9.0,
                fontname="hebo" if is_head else "helv",
                color=(0.1, 0.15, 0.2),
            )
            x += w
        y += row_h

    draw_row(headers, is_head=True)
    for row in rows:
        draw_row(row, is_head=False)

    page_num = len(doc)
    page.insert_text((48, 812), f"NH-48 Road Modernization Project  |  Page {page_num}", fontsize=8.5, fontname="helv", color=(0.45, 0.5, 0.55))


def add_scanned_image_page(doc, header, lines):
    # Render a clean page in a temporary PDF, rasterize to PNG (no text layer!), and embed image
    tmp = fitz.open()
    tp = tmp.new_page(width=595, height=842)
    tp.insert_text((48, 60), header, fontsize=15, fontname="hebo", color=(0.08, 0.12, 0.18))
    tp.draw_line((48, 80), (547, 80), color=(0.3, 0.3, 0.3), width=1.0)
    y = 110
    for line in lines:
        tp.insert_textbox(fitz.Rect(48, y, 547, y + 110), line, fontsize=12.5, fontname="helv", color=(0.08, 0.1, 0.12))
        y += 85
    tp.insert_text((48, 790), "SCANNED FIELD ADDENDUM - SIGNED & STAMPED", fontsize=10, fontname="hebo", color=(0.3, 0.3, 0.3))
    pix = tp.get_pixmap(dpi=200)
    img_bytes = pix.tobytes("png")
    tmp.close()

    page = doc.new_page(width=595, height=842)
    page.insert_image(fitz.Rect(0, 0, 595, 842), stream=img_bytes)


def make_filler_pages(doc, title, start_clause, target_pages, domain_prefix):
    idx = 0
    while len(doc) < target_pages:
        idx += 1
        c_num = f"{start_clause}.{idx}"
        add_text_page(
            doc,
            f"{title} — Section {c_num}",
            [
                f"{c_num} {domain_prefix} Control",
                (
                    f"Clause {c_num}: Maintain survey logs, inspection hold-point approvals, and test calibration records "
                    f"for {domain_prefix.lower()} works across active chainages prior to billing."
                ),
            ],
        )


def save_pdf(doc, filename):
    path = os.path.join(OUT_DIR, filename)
    doc.save(path)
    pages = len(doc)
    doc.close()
    return pages


manifest = []

# 1. Contract Conditions (80 pages)
doc = fitz.open()
add_text_page(doc, "CONDITIONS OF CONTRACT — NH-48 FOUR-LANING PROJECT", [
    "1.1 General Definitions and Interpretation",
    "This Contract governs civil, structural, pavement, drainage, and ancillary works across Packages PKG-01, PKG-02, and PKG-03.",
    "The Employer's Representative administers Variations, Extensions of Time, and official Project Circulars.",
])
add_text_page(doc, "CONDITIONS OF CONTRACT — CLAUSE 4", [
    "4.12.3 Unforeseeable Physical Conditions and Subsurface Verification",
    "If the Contractor encounters adverse subsurface conditions not reasonably foreseeable from the Baseline Geotechnical Report, the Contractor shall notify the Engineer within 14 days of discovery and preserve undisturbed strata samples for joint inspection.",
    "Upon receipt of notice under Clause 4.12.3, the Engineer shall inspect the site within 7 days and issue instructions regarding foundation depth adjustment or ground improvement.",
])
add_text_page(doc, "CONDITIONS OF CONTRACT — CLAUSE 7", [
    "7.4 Time for Completion",
    "The whole of the Works for all Project Packages shall be completed on or before 31 March 2026 unless formally extended by an approved Project Circular issued by the Employer's Representative.",
    "Milestones for intermediate bridge substructures and carriageway readiness shall align with the 31 March 2026 baseline completion date.",
])
add_text_page(doc, "CONDITIONS OF CONTRACT — CLAUSE 13", [
    "13.3 Variation Procedure",
    "If the Engineer requests a proposal prior to instructing a Variation, the Contractor shall respond in writing within 14 days with a technical description of the proposed work, an updated programme impact assessment, and a detailed rate analysis.",
    "The Contractor shall not delay execution of unaffected works while the Variation valuation is under review by the Engineer.",
    "Each approved Variation shall be recorded in a sequentially numbered Variation Order referencing Clause 13.3.",
])
make_filler_pages(doc, "CONDITIONS OF CONTRACT", 15, 80, "Contractual Administration")
pages = save_pdf(doc, "01-contract-conditions.pdf")
manifest.append({
    "file": "01-contract-conditions.pdf",
    "key": "contract",
    "title": "Conditions of Contract (NH-48)",
    "type": "CONTRACT",
    "documentNumber": "NH48-CON-001",
    "allPackages": True,
    "packageCodes": [],
    "issueDate": "2025-10-01",
    "effectiveDate": "2025-10-15",
    "description": "General and Particular Conditions of Contract for NH-48 Road Modernization.",
    "pages": pages,
})

# 2. Technical Specification (100 pages)
doc = fitz.open()
add_text_page(doc, "HIGHWAY & BRIDGE TECHNICAL SPECIFICATION — SECTION 400", [
    "Clause 406 Wet Mix Macadam (WMM)",
    "Wet Mix Macadam (WMM) shall consist of clean, crushed, graded aggregates premixed with water in a pugmill or mechanical mixer to the required optimum moisture content.",
    "For WMM, the Aggregate Impact Value (AIV) shall not exceed 30 percent, Combined Flakiness and Elongation Index shall not exceed 35 percent, and compacted field dry density shall be at least 98 percent of Maximum Dry Density (MDD).",
    "WMM shall be laid in compacted layers not exceeding 200 mm thickness using a self-propelled paver finisher.",
])
add_text_page(doc, "HIGHWAY & BRIDGE TECHNICAL SPECIFICATION — SECTION 500", [
    "Clause 505 Dense Bituminous Macadam (DBM)",
    "Dense Bituminous Macadam (DBM) shall be constructed as a binder course using crushed coarse and fine aggregates and VG-40 paving bitumen conforming to IS 73.",
    "The required specification for DBM includes: minimum bitumen content 4.5 percent by weight of total mix, minimum Marshall Stability 9.0 kN at 60 degrees Celsius, flow value 2.0 to 4.0 mm, air voids 3.0 to 5.0 percent, and Voids in Mineral Aggregate (VMA) minimum 12 percent for 26.5 mm nominal maximum aggregate size.",
    "DBM compacted layer thickness shall be 50 mm to 100 mm, laid at a minimum mixing and rolling temperature of 150 degrees Celsius and compacted to at least 98 percent of laboratory Marshall density.",
])
add_text_page(doc, "HIGHWAY & BRIDGE TECHNICAL SPECIFICATION — SECTION 1700", [
    "Clause 1704 Structural Concrete Grades and Mix Design",
    "All bridge deck slabs, girders, and pier caps shall utilize Grade M40 structural concrete produced in an automated batching plant with minimum cementitious content of 360 kg per cubic metre and maximum water-cement ratio of 0.42.",
    "Substructure foundations and abutments shall utilize Grade M35 concrete unless higher exposure class requires M40.",
])
make_filler_pages(doc, "TECHNICAL SPECIFICATION", 600, 100, "Highway Pavement and Bridge Works")
pages = save_pdf(doc, "02-technical-specification.pdf")
manifest.append({
    "file": "02-technical-specification.pdf",
    "key": "techspec",
    "title": "Technical Specification for Highways & Bridges",
    "type": "TECHNICAL_SPECIFICATION",
    "documentNumber": "NH48-TS-002",
    "allPackages": True,
    "packageCodes": [],
    "issueDate": "2025-10-05",
    "effectiveDate": "2025-10-15",
    "description": "Material, WMM, DBM, and structural concrete specifications.",
    "pages": pages,
})

# 3. Quality Manual (60 pages, including Table 4.2 + 2 scanned OCR pages on pages 58-59)
doc = fitz.open()
add_text_page(doc, "QUALITY ASSURANCE & CONTROL MANUAL", [
    "Clause 6.2 Concrete Curing Requirements",
    "Bridge pier caps, abutments, and deck slabs shall undergo continuous wet burlap or ponding curing for a minimum duration of 10 days immediately after initial setting.",
])
add_table_page(
    doc,
    "QUALITY ASSURANCE & CONTROL MANUAL — SECTION 4",
    "Clause 4.5 Routine Field and Laboratory Sampling Frequency. Table 4.2 specifies the mandatory minimum testing frequency per pavement and structural layer across all packages.",
    "Table 4.2: Material and Concrete Test Frequency per Layer",
    ["Layer / Material", "Test Parameter", "Concrete / Material Test Frequency", "Acceptance Criteria"],
    [
        ["Subgrade", "Field Dry Density & Moisture", "1 set of 3 tests per 3000 sqm", ">= 97% of Heavy Compaction MDD"],
        ["Granular Sub-Base (GSB)", "Gradation & Atterberg Limits", "1 test per 400 cum", "LL <= 25%, PI <= 6%"],
        ["Wet Mix Macadam (WMM)", "Aggregate Impact & Density", "1 test per 200 cum; 1 density per 1000 sqm", "AIV <= 30%; Density >= 98% MDD"],
        ["Dense Bituminous Macadam (DBM)", "Bitumen Content & Marshall", "1 test per 400 tonnes (min 2 per day)", "Stability >= 9.0 kN; Bitumen >= 4.5%"],
        ["Bituminous Concrete (BC)", "Binder Content & Core Density", "1 test per 400 tonnes; 1 core per 700 sqm", "Density >= 98% lab density"],
        ["Structural Concrete (M35 / M40)", "Compressive Strength Cubes", "1 set of 6 cubes per 15 cum (pours <= 30 cum); 1 per 30 cum (> 30 cum)", "28-day strength >= fck + 4 MPa"],
    ],
)
make_filler_pages(doc, "QUALITY MANUAL", 7, 57, "Quality Assurance Procedures")
add_scanned_image_page(doc, "QUALITY MANUAL — SCANNED ADDENDUM PAGE A", [
    "Clause 9.8 Field Calibration Protocol (Scanned Addendum):",
    "All nuclear density gauges and concrete compression testing machines used on the NH-48 project shall be calibrated every 6 months at a NABL-accredited calibration laboratory.",
    "Calibration stickers showing expiry date must be affixed visibly on each instrument prior to concrete cube testing.",
])
add_scanned_image_page(doc, "QUALITY MANUAL — SCANNED ADDENDUM PAGE B", [
    "Clause 9.9 Night Concrete Pour Lighting Standard (Scanned Addendum):",
    "Minimum illumination at active bridge deck concrete pours conducted after sunset shall be 250 lux measured at the reinforcement working level.",
    "A standby diesel generator of minimum 62.5 kVA rating must remain connected before pouring begins.",
])
add_text_page(doc, "QUALITY MANUAL — APPENDIX", [
    "10.1 Quality Record Retention",
    "All signed quality checklists and NABL test reports shall be retained for 10 years post-Defect Notification Period.",
])
pages = save_pdf(doc, "03-quality-manual.pdf")
manifest.append({
    "file": "03-quality-manual.pdf",
    "key": "quality",
    "title": "Quality Assurance Manual",
    "type": "QUALITY_MANUAL",
    "documentNumber": "NH48-QM-003",
    "allPackages": True,
    "packageCodes": [],
    "issueDate": "2025-10-10",
    "effectiveDate": "2025-10-20",
    "description": "Quality manual with Table 4.2 test frequency per layer and 2 scanned addendum pages.",
    "pages": pages,
})

# 4-9. Six Circulars (6 pages each = 36 pages)
circular_specs = [
    ("04-circular-01-completion.pdf", "Circular 01: First Revision to Completion Date", "NH48-CIR-001", "2026-01-20", "2026-02-01", "contract", "7.4",
     "Amends Contract Clause 7.4 completion date from 31 March 2026 to 15 April 2026.",
     [
         "Clause 7.4 Amendment — Circular 01",
         "This Circular amends Clause 7.4 (Time for Completion) of the Conditions of Contract.",
         "Effective from 1 February 2026, the Time for Completion in Clause 7.4 is extended from 31 March 2026 to 15 April 2026 due to monsoon utility clearance delays.",
     ]),
    ("05-circular-02-completion-latest.pdf", "Circular 02: Revised Completion Date Extension", "NH48-CIR-002", "2026-04-01", "2026-04-10", "contract", "7.4",
     "Supersedes Circular 01 and amends Contract Clause 7.4 completion date to 30 April 2026.",
     [
         "Clause 7.4 Latest Amendment — Circular 02",
         "This Circular supersedes Circular 01 and amends Clause 7.4 (Time for Completion) of the Conditions of Contract.",
         "Effective from 10 April 2026, the revised completion date under Clause 7.4 is 30 April 2026 across all project packages.",
     ]),
    ("06-circular-03-completion-future.pdf", "Circular 03: Proposed Future Completion Window", "NH48-CIR-003", "2026-11-15", "2099-01-01", "contract", "7.4",
     "Future-dated amendment proposing Clause 7.4 extension to 30 June 2026 (effective 2099-01-01).",
     [
         "Clause 7.4 Future-Dated Amendment — Circular 03",
         "This Circular proposes extending Clause 7.4 completion date to 30 June 2026, taking effect only on 1 January 2099.",
         "Until its effective date of 2099-01-01 arrives, the prior effective rule of 30 April 2026 remains binding.",
     ]),
    ("07-circular-04-dbm-pmb.pdf", "Circular 04: DBM Binder Upgrade at Toll Approaches", "NH48-CIR-004", "2026-03-01", "2026-03-10", "techspec", "505",
     "Amends Technical Specification Clause 505 to require PMB-40 binder on toll-plaza approaches.",
     [
         "Clause 505 Amendment — Circular 04",
         "Effective from 10 March 2026, Clause 505 (Dense Bituminous Macadam) is amended such that approaches within 500 metres of toll plazas shall use Polymer Modified Bitumen (PMB-40) instead of VG-40, with minimum Marshall Stability of 12.0 kN.",
     ]),
    ("08-circular-05-subsurface-notice.pdf", "Circular 05: Expedited Subsurface Inspection Window", "NH48-CIR-005", "2026-03-05", "2026-03-15", "contract", "4.12.3",
     "Amends Contract Clause 4.12.3 notice period from 14 days to 7 days.",
     [
         "Clause 4.12.3 Amendment — Circular 05",
         "Effective from 15 March 2026, under Clause 4.12.3 of the Conditions of Contract, the Contractor notification window for adverse subsurface conditions is reduced from 14 days to 7 days, and the Engineer's inspection window is reduced to 3 working days.",
     ]),
    ("09-circular-06-curing-duration.pdf", "Circular 06: Extended Bridge Pier Cap Wet Curing", "NH48-CIR-006", "2026-03-10", "2026-03-20", "quality", "6.2",
     "Amends Quality Manual Clause 6.2 concrete curing duration from 10 days to 14 days.",
     [
         "Clause 6.2 Amendment — Circular 06",
         "Effective from 20 March 2026, Clause 6.2 of the Quality Assurance Manual is amended to increase minimum continuous wet curing for bridge pier caps and deck slabs from 10 days to 14 days.",
     ]),
]

for fname, title, docnum, idate, edate, target_key, tclause, adesc, body in circular_specs:
    doc = fitz.open()
    add_text_page(doc, f"PROJECT CIRCULAR {docnum} — {title.upper()}", body)
    make_filler_pages(doc, title, 20, 6, f"Circular {docnum} Distribution and Compliance")
    pages = save_pdf(doc, fname)
    manifest.append({
        "file": fname,
        "title": title,
        "type": "CIRCULAR",
        "documentNumber": docnum,
        "allPackages": True,
        "packageCodes": [],
        "issueDate": idate,
        "effectiveDate": edate,
        "amendsKey": target_key,
        "targetClauseNumber": tclause,
        "amendmentDescription": adesc,
        "description": adesc,
        "pages": pages,
    })

# 10-17. Eight sets of MOMs (16 pages each = 128 pages), package-restricted
mom_specs = [
    ("10-mom-pkg01-01.pdf", "MOM #101: PKG-01 Alignment & Culvert Review", "NH48-MOM-101", "PKG-01",
     "Package 01 Progress Review Meeting: Box culvert BC-04 at Ch. 12+400 cleared for base slab concreting with M35 concrete; utility pole shifting at Ch. 14+100 assigned to state discom."),
    ("11-mom-pkg01-02.pdf", "MOM #102: PKG-01 Crusher & WMM Trial Stretch", "NH48-MOM-102", "PKG-01",
     "Package 01 Quality Review: Stone crusher plant at Km 18 approved after AIV test result of 24%; 500-metre WMM trial stretch scheduled for Package 01."),
    ("12-mom-pkg01-03.pdf", "MOM #103: PKG-01 Minor Bridge Pier P2 Clearance", "NH48-MOM-103", "PKG-01",
     "Package 01 Structural Meeting: Pier P2 reinforcement cage inspected and cleared for concreting at Ch. 21+800 in PKG-01."),
    ("13-mom-pkg02-01.pdf", "MOM #201: PKG-02 ROB Pier P14 Pile Load Test", "NH48-MOM-201", "PKG-02",
     "CONFIDENTIAL TO PACKAGE PKG-02: Rail Over Bridge (ROB) Pier P14 at Ch. 34+500 experienced 18 mm settlement under 1.5x static pile load test; remedial micro-piling directive issued strictly for PKG-02."),
    ("14-mom-pkg02-02.pdf", "MOM #202: PKG-02 Flyover Girder Launching Schedule", "NH48-MOM-202", "PKG-02",
     "PACKAGE PKG-02 ONLY: Precast PSC girder launching at Ch. 42+200 flyover restricted to night block 00:30 to 04:30 hrs with crane boom clearance certificate."),
    ("15-mom-pkg02-03.pdf", "MOM #203: PKG-02 Stormwater Drain Realignment", "NH48-MOM-203", "PKG-02",
     "PACKAGE PKG-02 ONLY: Covered RCC stormwater drain from Ch. 38+000 to Ch. 40+500 shifted 1.5 m outward to clear high-pressure water main."),
    ("16-mom-pkg03-01.pdf", "MOM #301: PKG-03 Toll Plaza Canopy Foundation", "NH48-MOM-301", "PKG-03",
     "PACKAGE PKG-03 ONLY: 16-lane Toll Plaza at Ch. 58+200 approved for isolated footing excavation and FASTag overhead gantry ducts."),
    ("17-mom-pkg03-02.pdf", "MOM #302: PKG-03 Interchange Embankment", "NH48-MOM-302", "PKG-03",
     "PACKAGE PKG-03 ONLY: Cloverleaf interchange loop B embankment reinforced with geogrid layers spaced at 600 mm vertical intervals."),
]

for fname, title, docnum, pkg, decision in mom_specs:
    doc = fitz.open()
    add_text_page(doc, f"MINUTES OF MEETING — {title.upper()}", [
        f"1.1 Attendance and Package Scope ({pkg})",
        f"This Minutes of Meeting applies strictly to {pkg} personnel and authorized Head Office reviewers.",
        f"1.2 Key Engineering Decision ({pkg})",
        decision,
    ])
    make_filler_pages(doc, title, 2, 16, f"{pkg} Meeting Action Items")
    pages = save_pdf(doc, fname)
    manifest.append({
        "file": fname,
        "title": title,
        "type": "MOM",
        "documentNumber": docnum,
        "allPackages": False,
        "packageCodes": [pkg],
        "issueDate": "2026-03-18",
        "effectiveDate": "2026-03-18",
        "description": f"Package-restricted Minutes of Meeting for {pkg}.",
        "pages": pages,
    })

# 18-25. Eight additional technical/project reports (196 pages total -> 600 pages total!)
extra_specs = [
    ("18-geotech-report-pkg01.pdf", "Geotechnical Investigation Report — PKG-01", "OTHER", "NH48-GEO-001", False, ["PKG-01"], 24,
     "Borehole logs from Ch. 0+000 to Ch. 25+000 showing silty clay overburden and weathered basalt at 6.5 m depth."),
    ("19-geotech-report-pkg02.pdf", "Geotechnical Investigation Report — PKG-02", "OTHER", "NH48-GEO-002", False, ["PKG-02"], 24,
     "Borehole logs for PKG-02 ROB piers showing alluvial sand lenses and water table at 3.2 m depth."),
    ("20-geotech-report-pkg03.pdf", "Geotechnical Investigation Report — PKG-03", "OTHER", "NH48-GEO-003", False, ["PKG-03"], 24,
     "Subsoil CBR values averaging 7.2 percent across Package 03 interchange ramps."),
    ("21-drainage-hydrology-design.pdf", "Drainage & Hydrology Design Basis Report", "TECHNICAL_SPECIFICATION", "NH48-DRN-004", True, [], 24,
     "50-year return period culvert hydraulics and 100-year major bridge scour depth calculations."),
    ("22-pavement-design-report.pdf", "Flexible & Rigid Pavement Design Report", "TECHNICAL_SPECIFICATION", "NH48-PAV-005", True, [], 25,
     "IRC:37-2018 pavement crust design for 100 MSA design traffic: 50 mm BC, 120 mm DBM, 250 mm WMM, 200 mm GSB."),
    ("23-bridge-inspection-manual.pdf", "Bridge Inspection & Load Testing Manual", "QUALITY_MANUAL", "NH48-BRG-006", True, [], 25,
     "Pre-commissioning visual inspection and non-destructive rebound hammer testing procedures for major bridges."),
    ("24-safety-traffic-plan.pdf", "Work Zone Safety & Traffic Management Plan", "OTHER", "NH48-SAF-007", True, [], 25,
     "Barricading, retro-reflective signage, and night-work PPE rules along active NH-48 carriageway diversions."),
    ("25-environmental-compliance-manual.pdf", "Environmental & Dust Control Compliance Manual", "OTHER", "NH48-ENV-008", True, [], 25,
     "Water sprinkling frequency, noise limits near habitations, and batching plant effluent settling tanks."),
]

for fname, title, dtype, docnum, all_pkg, pkgs, target_p, summary in extra_specs:
    doc = fitz.open()
    add_text_page(doc, title.upper(), [
        "1.1 Executive Engineering Summary",
        summary,
        "1.2 Scope Applicability",
        "Applies to the designated NH-48 project packages and shall be read alongside the Technical Specification and Quality Assurance Manual.",
    ])
    make_filler_pages(doc, title, 2, target_p, title)
    pages = save_pdf(doc, fname)
    manifest.append({
        "file": fname,
        "title": title,
        "type": dtype,
        "documentNumber": docnum,
        "allPackages": all_pkg,
        "packageCodes": pkgs,
        "issueDate": "2025-11-10",
        "effectiveDate": "2025-11-20",
        "description": summary,
        "pages": pages,
    })

manifest_path = os.path.join(OUT_DIR, "manifest.json")
with open(manifest_path, "w", encoding="utf-8") as f:
    json.dump({"totalPdfs": len(manifest), "totalPages": sum(item["pages"] for item in manifest), "documents": manifest}, f, indent=2)

print(f"Generated {len(manifest)} PDFs totaling {sum(item['pages'] for item in manifest)} pages in {OUT_DIR}")
