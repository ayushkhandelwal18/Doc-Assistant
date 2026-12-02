import unittest
from unittest.mock import Mock

from fastapi import HTTPException

from main import extract_page, validate_pdf_content


class PdfExtractionTests(unittest.TestCase):
    def test_text_page_preserves_one_based_page_number_without_ocr(self):
        page = Mock()
        page.get_text.return_value = (
            "Clause 4.2 Payment must be approved before work begins and documented in the project register."
        )

        result = extract_page(page, 7)

        self.assertEqual(result["pageNumber"], 7)
        self.assertEqual(
            result["text"],
            "Clause 4.2 Payment must be approved before work begins and documented in the project register.",
        )
        self.assertFalse(result["isOcr"])
        page.get_textpage_ocr.assert_not_called()

    def test_scanned_page_runs_ocr_and_preserves_one_based_page_number(self):
        page = Mock()
        page.get_text.side_effect = ["", "Scanned safety instructions were extracted."]
        page.get_textpage_ocr.return_value = object()

        result = extract_page(page, 3)

        self.assertEqual(result["pageNumber"], 3)
        self.assertEqual(result["text"], "Scanned safety instructions were extracted.")
        self.assertTrue(result["isOcr"])
        page.get_textpage_ocr.assert_called_once_with(
            language="eng",
            dpi=300,
            full=True,
        )

    def test_rejects_non_pdf_content_and_invalid_signature(self):
        with self.assertRaises(HTTPException) as wrong_type:
            validate_pdf_content(b"%PDF-1.7", "text/plain")
        self.assertEqual(wrong_type.exception.status_code, 415)

        with self.assertRaises(HTTPException) as wrong_signature:
            validate_pdf_content(b"not a pdf", "application/pdf")
        self.assertEqual(wrong_signature.exception.status_code, 415)


if __name__ == "__main__":
    unittest.main()
