import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { API_BASE_URL } from '../lib/api.js';
import { isDummyDocumentLabel } from '../pages/chat-data.js';
import {
  cleanExtractedPassage,
  findMatchingTextIndices,
  scorePageForCitation,
} from '../lib/pdf-highlight.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MIN_ZOOM = 0.6;
const MAX_ZOOM = 2.4;
const ZOOM_STEP = 0.2;

function PdfCitationModalBody({ citation, viewerError, onClose }) {
  const [pdfDoc, setPdfDoc] = useState(null);
  const [loadingDoc, setLoadingDoc] = useState(Boolean(citation?.documentId));
  const [loadError, setLoadError] = useState('');
  const [pageNumber, setPageNumber] = useState(citation?.pageNumber ?? 1);
  const [pageInput, setPageInput] = useState(null);
  const [totalPages, setTotalPages] = useState(0);
  const [zoomMode, setZoomMode] = useState('fit');
  const [manualScale, setManualScale] = useState(1.2);
  const [activeScale, setActiveScale] = useState(1);
  const [renderingPage, setRenderingPage] = useState(false);
  const [highlightBoxes, setHighlightBoxes] = useState([]);
  const [highlightCount, setHighlightCount] = useState(0);
  const [isScannedPage, setIsScannedPage] = useState(false);
  const [showPassage, setShowPassage] = useState(false);

  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const textLayerRef = useRef(null);
  const firstHighlightRef = useRef(null);
  const renderTaskRef = useRef(null);
  const textLayerTaskRef = useRef(null);
  const renderGenerationRef = useRef(0);

  const citationContent = citation?.content ?? '';
  const citationHint = citation?.searchHint ?? '';
  const citationClause = citation?.clauseNumber ?? null;
  const citationDocId = citation?.documentId ?? null;
  const citationPageNumber = citation?.pageNumber ?? 1;
  const citationPageStart = citation?.pageStart ?? citationPageNumber;
  const citationPageEnd = citation?.pageEnd ?? citationPageStart;

  const cleanedPassage = useMemo(
    () => cleanExtractedPassage(citationContent),
    [citationContent],
  );

  const isDummy = Boolean(
    citation?.isDummyContent || isDummyDocumentLabel(citation?.documentTitle),
  );

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!citationDocId) return undefined;

    const abortController = new AbortController();
    let loadingTask = null;

    (async () => {
      try {
        const response = await fetch(
          `${API_BASE_URL}/documents/${citationDocId}/pages/${citationPageNumber}`,
          { credentials: 'include', signal: abortController.signal },
        );
        if (!response.ok) {
          let message = 'Unable to load the PDF document.';
          try {
            const payload = await response.json();
            if (payload?.error) message = payload.error;
          } catch {
            // keep default message
          }
          throw new Error(message);
        }
        const buffer = await response.arrayBuffer();
        if (abortController.signal.aborted) return;

        loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(buffer),
          useSystemFonts: true,
        });
        const loadedDocument = await loadingTask.promise;
        if (abortController.signal.aborted) {
          await loadingTask.destroy();
          return;
        }

        const startPage = Math.max(1, Math.min(citationPageStart, loadedDocument.numPages));
        const endPage = Math.max(startPage, Math.min(citationPageEnd, loadedDocument.numPages));

        let bestPage = startPage;
        if (endPage > startPage) {
          let bestScore = -1;
          for (let candidate = startPage; candidate <= endPage; candidate += 1) {
            const page = await loadedDocument.getPage(candidate);
            const content = await page.getTextContent();
            if (abortController.signal.aborted) return;
            const score = scorePageForCitation(
              content.items,
              citationContent,
              citationHint,
              citationClause,
            );
            if (score > bestScore) {
              bestScore = score;
              bestPage = candidate;
            }
          }
        }

        setPdfDoc(loadedDocument);
        setTotalPages(loadedDocument.numPages);
        setPageNumber(bestPage);
        setZoomMode('fit');
      } catch (error) {
        if (!abortController.signal.aborted) {
          setLoadError(error.message || 'Unable to display PDF.');
        }
      } finally {
        if (!abortController.signal.aborted) {
          setLoadingDoc(false);
        }
      }
    })();

    return () => {
      abortController.abort();
      loadingTask?.destroy?.();
    };
  }, [
    citationDocId,
    citationPageNumber,
    citationPageStart,
    citationPageEnd,
    citationContent,
    citationHint,
    citationClause,
  ]);

  const renderCurrentPage = useCallback(async () => {
    if (!pdfDoc || !canvasRef.current || !stageRef.current || pageNumber < 1 || pageNumber > pdfDoc.numPages) {
      return;
    }

    const generation = ++renderGenerationRef.current;

    if (renderTaskRef.current) {
      const priorTask = renderTaskRef.current;
      renderTaskRef.current = null;
      try {
        priorTask.cancel();
        await priorTask.promise;
      } catch {
        // ignore cancellation of superseded render task
      }
    }
    if (textLayerTaskRef.current) {
      const priorTextLayer = textLayerTaskRef.current;
      textLayerTaskRef.current = null;
      try {
        priorTextLayer.cancel();
      } catch {
        // ignore cancellation
      }
    }

    if (renderGenerationRef.current !== generation || !canvasRef.current || !stageRef.current) {
      return;
    }

    setRenderingPage(true);
    try {
      const page = await pdfDoc.getPage(pageNumber);
      if (renderGenerationRef.current !== generation || !canvasRef.current || !stageRef.current) {
        return;
      }
      const baseViewport = page.getViewport({ scale: 1 });
      const availableWidth = Math.max(320, (stageRef.current?.clientWidth ?? 800) - 48);
      const computedScale = zoomMode === 'fit'
        ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, availableWidth / baseViewport.width))
        : manualScale;
      setActiveScale(computedScale);

      const viewport = page.getViewport({ scale: computedScale });
      const outputScale = Math.min(window.devicePixelRatio || 1, 2);

      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');
      canvas.width = Math.floor(viewport.width * outputScale);
      canvas.height = Math.floor(viewport.height * outputScale);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      const transform = outputScale !== 1
        ? [outputScale, 0, 0, outputScale, 0, 0]
        : null;

      const renderTask = page.render({
        canvasContext: context,
        transform,
        viewport,
      });
      renderTaskRef.current = renderTask;
      await renderTask.promise;
      if (renderTaskRef.current === renderTask) {
        renderTaskRef.current = null;
      }
      if (renderGenerationRef.current !== generation) {
        return;
      }

      const textContent = await page.getTextContent();
      if (renderGenerationRef.current !== generation) {
        return;
      }
      if (textLayerRef.current) {
        textLayerRef.current.innerHTML = '';
        textLayerRef.current.style.width = `${Math.floor(viewport.width)}px`;
        textLayerRef.current.style.height = `${Math.floor(viewport.height)}px`;
        textLayerRef.current.style.setProperty('--scale-factor', String(computedScale));

        const textLayer = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container: textLayerRef.current,
          viewport,
        });
        textLayerTaskRef.current = textLayer;
        await textLayer.render();
        if (textLayerTaskRef.current === textLayer) {
          textLayerTaskRef.current = null;
        }
      }
      if (renderGenerationRef.current !== generation) {
        return;
      }

      const hasEmbeddedText = textContent.items.some((item) => item?.str && item.str.trim());
      setIsScannedPage(!hasEmbeddedText);
      if (!hasEmbeddedText && citationContent) {
        setShowPassage(true);
      }

      const hasHighlightQuery = Boolean(citationContent || citationHint);
      const matchedIndices = hasHighlightQuery
        ? findMatchingTextIndices(textContent.items, citationContent, citationHint)
        : [];

      const boxes = [];
      for (const idx of matchedIndices) {
        const item = textContent.items[idx];
        if (!item || !item.str || !item.str.trim()) continue;
        const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        const fontHeight = Math.max(8, Math.hypot(tx[2], tx[3]) || item.height * computedScale || 12);
        const width = Math.max(6, item.width * computedScale);
        const left = tx[4];
        const top = tx[5] - fontHeight * 0.92;
        boxes.push({
          key: `${idx}-${Math.round(left)}-${Math.round(top)}`,
          left,
          top,
          width,
          height: fontHeight * 1.18,
        });
      }

      setHighlightBoxes(boxes);
      setHighlightCount(boxes.length);
      setLoadError('');
    } catch (error) {
      if (
        renderGenerationRef.current === generation
        && error?.name !== 'RenderingCancelledException'
        && error?.name !== 'AbortException'
      ) {
        setLoadError('Unable to render this PDF page.');
      }
    } finally {
      if (renderGenerationRef.current === generation) {
        setRenderingPage(false);
      }
    }
  }, [pdfDoc, pageNumber, zoomMode, manualScale, citationContent, citationHint]);

  useEffect(() => {
    renderCurrentPage();
  }, [renderCurrentPage]);

  useEffect(() => {
    if (zoomMode !== 'fit' || !stageRef.current || !pdfDoc) return undefined;
    const observer = new ResizeObserver(() => {
      renderCurrentPage();
    });
    observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, [zoomMode, pdfDoc, renderCurrentPage]);

  useEffect(() => {
    if (highlightBoxes.length > 0 && firstHighlightRef.current) {
      firstHighlightRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
        inline: 'nearest',
      });
    }
  }, [highlightBoxes]);

  function handleZoomIn() {
    const next = Math.min(MAX_ZOOM, Number((activeScale + ZOOM_STEP).toFixed(2)));
    setZoomMode('manual');
    setManualScale(next);
  }

  function handleZoomOut() {
    const next = Math.max(MIN_ZOOM, Number((activeScale - ZOOM_STEP).toFixed(2)));
    setZoomMode('manual');
    setManualScale(next);
  }

  function handleFitWidth() {
    setZoomMode('fit');
  }

  function handlePageChange(nextPage) {
    if (totalPages < 1) return;
    const clamped = Math.max(1, Math.min(totalPages, nextPage));
    setPageInput(null);
    setPageNumber(clamped);
  }

  function commitPageInput() {
    if (pageInput === null || totalPages < 1) {
      setPageInput(null);
      return;
    }
    const parsed = Number.parseInt(pageInput.trim(), 10);
    if (!Number.isNaN(parsed)) {
      setPageNumber(Math.max(1, Math.min(totalPages, parsed)));
    }
    setPageInput(null);
  }

  return (
    <div
      className="pdf-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="pdf-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-modal-title"
      >
        <header className="pdf-modal-header">
          <div className="pdf-modal-title-group">
            <div className="pdf-modal-title-row">
              <h2 id="pdf-modal-title">{citation?.documentTitle || 'Source document'}</h2>
              {isDummy && <span className="status-tag status-dummy">Test / Dummy</span>}
              {citation?.clauseNumber && (
                <span className="pdf-clause-pill">Clause {citation.clauseNumber}</span>
              )}
            </div>
            <div className="pdf-modal-submeta">
              <span>
                {totalPages > 0
                  ? `Page ${pageNumber} of ${totalPages}`
                  : citation?.pageNumber
                    ? `Page ${citation.pageNumber}`
                    : 'Loading document'}
              </span>
              {highlightCount > 0 && (
                <span className="pdf-highlight-status">
                  Citation highlighted on page
                </span>
              )}
              {isScannedPage && (
                <span className="pdf-highlight-status">
                  {citationContent ? 'Scanned page (OCR text in Supporting passage)' : 'Scanned page'}
                </span>
              )}
            </div>
          </div>

          <div className="pdf-modal-toolbar" role="toolbar" aria-label="PDF viewer controls">
            <div className="pdf-toolbar-group">
              <button
                type="button"
                className="button button-quiet pdf-tool-btn"
                aria-label="Previous page"
                disabled={!pdfDoc || pageNumber <= 1 || renderingPage}
                onClick={() => handlePageChange(pageNumber - 1)}
              >
                ‹ Prev
              </button>
              <form
                className="pdf-page-jump"
                onSubmit={(event) => {
                  event.preventDefault();
                  commitPageInput();
                }}
              >
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={Math.max(1, totalPages)}
                  className="pdf-page-input"
                  aria-label="Jump to page number"
                  disabled={!pdfDoc || totalPages < 1 || renderingPage}
                  value={pageInput ?? String(pageNumber)}
                  onChange={(event) => setPageInput(event.target.value)}
                  onBlur={commitPageInput}
                />
                <span className="pdf-page-readout" aria-live="polite">
                  {totalPages > 0 ? `/ ${totalPages}` : '/ —'}
                </span>
              </form>
              <button
                type="button"
                className="button button-quiet pdf-tool-btn"
                aria-label="Next page"
                disabled={!pdfDoc || pageNumber >= totalPages || renderingPage}
                onClick={() => handlePageChange(pageNumber + 1)}
              >
                Next ›
              </button>
            </div>

            <div className="pdf-toolbar-group">
              <button
                type="button"
                className="button button-quiet pdf-tool-btn"
                aria-label="Zoom out"
                disabled={!pdfDoc || activeScale <= MIN_ZOOM}
                onClick={handleZoomOut}
              >
                −
              </button>
              <span className="pdf-zoom-readout">{Math.round(activeScale * 100)}%</span>
              <button
                type="button"
                className="button button-quiet pdf-tool-btn"
                aria-label="Zoom in"
                disabled={!pdfDoc || activeScale >= MAX_ZOOM}
                onClick={handleZoomIn}
              >
                +
              </button>
              <button
                type="button"
                className={`button button-quiet pdf-tool-btn${zoomMode === 'fit' ? ' is-active' : ''}`}
                aria-pressed={zoomMode === 'fit'}
                disabled={!pdfDoc}
                onClick={handleFitWidth}
              >
                Fit width
              </button>
            </div>

            <div className="pdf-toolbar-group">
              {citationContent && (
                <button
                  type="button"
                  className={`button button-quiet pdf-tool-btn${showPassage ? ' is-active' : ''}`}
                  aria-expanded={showPassage}
                  onClick={() => setShowPassage((open) => !open)}
                >
                  {showPassage ? 'Hide passage' : 'Supporting passage'}
                </button>
              )}
              {citationDocId && (
                <a
                  className="button button-quiet pdf-tool-btn"
                  href={`${API_BASE_URL}/documents/${citationDocId}/download`}
                >
                  Download
                </a>
              )}
              <button
                type="button"
                className="pdf-close-btn"
                aria-label="Close document viewer"
                onClick={onClose}
              >
                ×
              </button>
            </div>
          </div>
        </header>

        {(viewerError || loadError) && (
          <p className="chat-alert pdf-modal-alert" role="alert">
            {viewerError || loadError}
          </p>
        )}

        {showPassage && citationContent && (
          <aside className="pdf-passage-drawer" aria-label="Supporting passage">
            <div className="pdf-passage-drawer-header">
              <strong>Extracted supporting passage</strong>
              <span>
                {citationPageEnd > citationPageStart
                  ? `Pages ${citationPageStart}–${citationPageEnd}`
                  : `Page ${citationPageStart}`}
              </span>
            </div>
            {cleanedPassage.isCorrupted && (
              <p className="pdf-passage-warning" role="status">{cleanedPassage.notice}</p>
            )}
            <p className="pdf-passage-text">{cleanedPassage.text}</p>
          </aside>
        )}

        <div className="pdf-stage" ref={stageRef}>
          {loadingDoc && (
            <div className="pdf-stage-state" role="status">
              <span className="loading-mark" aria-hidden="true" />
              <span>Loading authorized PDF…</span>
            </div>
          )}
          {!loadingDoc && pdfDoc && (
            <div className="pdf-page-sheet">
              <canvas ref={canvasRef} className="pdf-canvas" />
              <div className="pdf-highlight-layer" aria-hidden="true">
                {highlightBoxes.map((box, index) => (
                  <div
                    key={box.key}
                    ref={index === 0 ? firstHighlightRef : null}
                    className="pdf-highlight-box"
                    style={{
                      left: `${box.left}px`,
                      top: `${box.top}px`,
                      width: `${box.width}px`,
                      height: `${box.height}px`,
                    }}
                  />
                ))}
              </div>
              <div ref={textLayerRef} className="pdf-text-layer" />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export default function PdfCitationModal({ citation, viewerError, onClose }) {
  if (!citation && !viewerError) return null;
  const modalKey = citation
    ? `${citation.documentId}-${citation.id ?? citation.chunkId ?? citation.pageNumber}`
    : 'viewer-error';
  return (
    <PdfCitationModalBody
      key={modalKey}
      citation={citation}
      viewerError={viewerError}
      onClose={onClose}
    />
  );
}
