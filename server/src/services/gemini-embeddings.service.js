import { config } from '../config/env.js';
import { providerErrorCode, withProviderDiagnostics } from '../utils/chat-diagnostics.js';
import { HttpError } from '../utils/http-error.js';

const maxAttempts = 5;

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function parseGoogleRetryMilliseconds(payload) {
  const details = payload?.error?.details;
  if (!Array.isArray(details)) return null;
  const retryInfo = details.find((item) => typeof item?.retryDelay === 'string');
  if (!retryInfo) return null;
  const seconds = Number.parseFloat(retryInfo.retryDelay);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(Math.ceil((seconds + 1) * 1000), 65_000);
}

function retryDelay(response, attempt, payload = null) {
  const retryAfter = Number(response?.headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1000, 10_000);
  }
  const googleDelay = parseGoogleRetryMilliseconds(payload);
  if (googleDelay !== null) {
    return googleDelay;
  }

  return Math.min((250 * (2 ** attempt)) + Math.floor(Math.random() * 150), 5000);
}

export async function createEmbedding(text, {
  title,
  apiKey = config.geminiApiKey,
  model = config.geminiEmbeddingModel,
  dimensions = config.geminiEmbeddingDimensions,
  fetchImpl = fetch,
} = {}) {
  if (!apiKey) {
    throw withProviderDiagnostics(
      new HttpError(503, 'Gemini embedding is not configured.'),
      'gemini',
      { code: 'API_KEY_UNCONFIGURED' },
    );
  }
  if (!Number.isInteger(dimensions) || dimensions < 128 || dimensions > 3072) {
    throw new Error('Embedding dimensions must be between 128 and 3072.');
  }

  const contents = `title: ${title || 'none'} | text: ${text}`;
  let lastError;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let response;
    try {
      response = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:embedContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            model: `models/${model}`,
            content: { parts: [{ text: contents }] },
            outputDimensionality: dimensions,
          }),
          signal: AbortSignal.timeout(30_000),
        },
      );
    } catch (error) {
      lastError = withProviderDiagnostics(
        new HttpError(503, 'Gemini embedding request failed before a response was received.'),
        'gemini',
        { code: error?.cause?.code ?? error?.code ?? 'NETWORK_ERROR' },
      );
      if (attempt + 1 < maxAttempts) await wait(retryDelay(null, attempt));
      continue;
    }

    if (!response.ok) {
      let payload;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      const error = withProviderDiagnostics(
        new HttpError(
          response.status === 429 || response.status >= 500 ? 503 : 502,
          `Gemini embedding request failed (HTTP ${response.status}).`,
        ),
        'gemini',
        { status: response.status, code: providerErrorCode(payload) },
      );
      if ((response.status === 429 || response.status >= 500) && attempt + 1 < maxAttempts) {
        lastError = error;
        await wait(retryDelay(response, attempt, payload));
        continue;
      }
      throw error;
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw withProviderDiagnostics(
        new HttpError(502, 'Gemini embedding returned malformed data.'),
        'gemini',
        { status: response.status, code: 'MALFORMED_RESPONSE' },
      );
    }
    const values = result?.embedding?.values;
    if (!Array.isArray(values)
      || values.length !== dimensions
      || !values.every((value) => Number.isFinite(value))) {
      throw withProviderDiagnostics(
        new HttpError(502, `Gemini returned an invalid embedding; expected ${dimensions} finite values.`),
        'gemini',
        { status: response.status, code: 'INVALID_EMBEDDING_RESPONSE' },
      );
    }

    return values;
  }

  throw lastError ?? withProviderDiagnostics(
    new HttpError(503, 'Gemini embedding retry limit was reached.'),
    'gemini',
    { code: 'RETRY_LIMIT_REACHED' },
  );
}
