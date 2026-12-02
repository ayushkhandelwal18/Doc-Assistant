import { config } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';

export async function extractPdf(buffer, fileName) {
  if (!config.pdfServiceToken) {
    throw new HttpError(503, 'PDF processing is not configured. Set PDF_SERVICE_TOKEN.');
  }

  const form = new FormData();
  form.set('file', new Blob([buffer], { type: 'application/pdf' }), fileName || 'document.pdf');

  let response;
  try {
    response = await fetch(`${config.pdfServiceUrl}/extract`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.pdfServiceToken}` },
      body: form,
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new Error('PDF extraction service is unavailable or timed out.');
  }

  const responseText = await response.text();
  let result;
  try {
    result = responseText ? JSON.parse(responseText) : null;
  } catch {
    throw new Error('PDF extraction service returned an invalid response.');
  }

  if (!response.ok) {
    const detail = typeof result?.detail === 'string' ? result.detail : 'PDF extraction failed.';
    throw new Error(detail.slice(0, 500));
  }

  if (!Array.isArray(result?.pages)
    || !result.pages.every((page) => (
      Number.isInteger(page.pageNumber)
      && page.pageNumber > 0
      && typeof page.text === 'string'
      && typeof page.isOcr === 'boolean'
    ))) {
    throw new Error('PDF extraction service returned malformed page data.');
  }

  if (result.pages.some((page) => page.error)) {
    const failedPages = result.pages
      .filter((page) => page.error)
      .map((page) => page.pageNumber)
      .join(', ');
    throw new Error(`OCR failed on page${failedPages.includes(',') ? 's' : ''} ${failedPages}.`);
  }

  return result.pages;
}
