import hmac
import os
import re
from typing import Any

import fitz
from fastapi import FastAPI, File, Header, HTTPException, UploadFile

MAX_PDF_BYTES = int(os.environ.get("MAX_PDF_BYTES", str(25 * 1024 * 1024)))
MAX_PDF_PAGES = int(os.environ.get("MAX_PDF_PAGES", "500"))
OCR_MIN_TEXT_CHARS = int(os.environ.get("OCR_MIN_TEXT_CHARS", "50"))
TESSERACT_LANGUAGE = os.environ.get("TESSERACT_LANGUAGE", "eng")
PDF_SERVICE_TOKEN = os.environ.get("PDF_SERVICE_TOKEN", "")

app = FastAPI(
    title="InfraDocs PDF Processor",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


def validate_pdf_content(content: bytes, content_type: str | None) -> None:
    if content_type != "application/pdf":
        raise HTTPException(status_code=415, detail="Only PDF files are accepted.")
    if not content or len(content) > MAX_PDF_BYTES:
        raise HTTPException(status_code=413, detail="The PDF is empty or exceeds the size limit.")
    if b"%PDF-" not in content[:1024]:
        raise HTTPException(status_code=415, detail="The uploaded file is not a valid PDF.")


def count_visible_characters(text: str) -> int:
    return len(re.sub(r"\s+", "", text))


def extract_structured_tables(page: Any) -> list[str]:
    find_tables = getattr(page, "find_tables", None)
    if not callable(find_tables):
        return []
    try:
        finder = find_tables()
    except Exception:
        return []
    tables = getattr(finder, "tables", None)
    if not isinstance(tables, list) or not tables:
        return []

    formatted_tables: list[str] = []
    for table in tables:
        extract_rows = getattr(table, "extract", None)
        if not callable(extract_rows):
            continue
        rows = extract_rows()
        if not isinstance(rows, list) or len(rows) < 2:
            continue
        lines: list[str] = []
        for row in rows:
            if not isinstance(row, list):
                continue
            cells = [re.sub(r"\s+", " ", str(cell or "")).strip() for cell in row]
            if any(cells):
                lines.append(" | ".join(cells))
        if len(lines) >= 2 and "|" in lines[0]:
            formatted_tables.append("\n".join(lines))
    return formatted_tables


def extract_page(page: Any, page_number: int) -> dict[str, Any]:
    text = page.get_text("text", sort=True).strip()
    is_ocr = False

    if count_visible_characters(text) < OCR_MIN_TEXT_CHARS:
        try:
            text_page = page.get_textpage_ocr(
                language=TESSERACT_LANGUAGE,
                dpi=300,
                full=True,
            )
            text = page.get_text("text", textpage=text_page, sort=True).strip()
            is_ocr = True
        except Exception as error:
            raise HTTPException(
                status_code=422,
                detail=f"OCR failed on page {page_number}. Check the Tesseract language data.",
            ) from error
    else:
        tables = extract_structured_tables(page)
        if tables:
            text = f"{text}\n\n" + "\n\n".join(tables)

    return {
        "pageNumber": page_number,
        "text": text,
        "isOcr": is_ocr,
    }


def extract_pdf_pages(content: bytes) -> list[dict[str, Any]]:
    try:
        with fitz.open(stream=content, filetype="pdf") as document:
            if document.needs_pass:
                raise HTTPException(status_code=422, detail="Encrypted PDFs are not supported.")
            if len(document) == 0:
                raise HTTPException(status_code=422, detail="The PDF contains no pages.")
            if len(document) > MAX_PDF_PAGES:
                raise HTTPException(status_code=413, detail="The PDF exceeds the page limit.")

            return [
                extract_page(page, page_number)
                for page_number, page in enumerate(document, start=1)
            ]
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=422, detail="The uploaded PDF could not be read.") from error


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/extract")
def extract(
    file: UploadFile = File(...),
    authorization: str | None = Header(default=None),
) -> dict[str, list[dict[str, Any]]]:
    if not PDF_SERVICE_TOKEN:
        raise HTTPException(status_code=503, detail="PDF service authentication is not configured.")

    scheme, _, supplied_token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(supplied_token, PDF_SERVICE_TOKEN):
        raise HTTPException(status_code=401, detail="Invalid PDF service credentials.")

    content = file.file.read(MAX_PDF_BYTES + 1)
    validate_pdf_content(content, file.content_type)
    return {"pages": extract_pdf_pages(content)}
