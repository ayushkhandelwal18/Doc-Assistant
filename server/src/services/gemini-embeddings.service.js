import { config } from '../config/env.js';
import { providerErrorCode, withProviderDiagnostics } from '../utils/chat-diagnostics.js';
import { HttpError } from '../utils/http-error.js';
import { logSafeFailure, redactSecrets } from '../utils/safe-diagnostics.js';

const maxAttempts = 5;

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function classifyNetworkFailure(error, code) {
  const normalizedCode = String(code ?? '').toUpperCase();
  if (normalizedCode === 'UND_ERR_CONNECT_TIMEOUT' || normalizedCode === 'ETIMEDOUT') {
    return 'connect-timeout';
  }
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError' || normalizedCode === 'ABORT_ERR') {
    return 'request-timeout';
  }
  if (normalizedCode.includes('TLS') || normalizedCode.includes('CERT') || normalizedCode.includes('SSL')) {
    return 'tls-error';
  }
  return 'network-error';
}

function extractNetworkDetail(error, { model, dimensions, attempt, extraSecrets = [] }) {
  const cause = error?.cause ?? error;
  const code = error?.cause?.code ?? error?.code ?? (error?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR');
  return {
    category: classifyNetworkFailure(error, code),
    model,
    dimensions,
    attempt: attempt + 1,
    maxAttempts,
    causeName: cause?.name ?? error?.name ?? null,
    causeCode: code,
    causeErrno: cause?.errno ?? null,
    causeSyscall: cause?.syscall ?? null,
    causeAddress: cause?.address ?? null,
    causePort: cause?.port ?? null,
    causeMessage: redactSecrets(cause?.message ?? error?.message ?? '', extraSecrets),
    causeErrors: Array.isArray(cause?.errors)
      ? cause.errors.slice(0, 5).map((entry) => ({
        code: entry?.code ?? null,
        address: entry?.address ?? null,
        port: entry?.port ?? null,
        message: redactSecrets(entry?.message ?? '', extraSecrets),
      }))
      : null,
  };
}

function classifyHttpFailure(status, payload) {
  const errorStatus = String(payload?.error?.status ?? '').toUpperCase();
  if (status === 429) {
    return errorStatus === 'RESOURCE_EXHAUSTED' ? 'quota-exhausted' : 'rate-limited';
  }
  if (status === 401 || status === 403) return 'auth-permission-error';
  if (status === 400 || status === 404) return 'invalid-request';
  if (status === 503) return 'service-unavailable';
  if (status >= 500) return 'server-error';
  return 'http-error';
}

function extractHttpDetail(response, payload, rawBody, { model, dimensions, attempt, extraSecrets = [] }) {
  const details = Array.isArray(payload?.error?.details) ? payload.error.details : [];
  const quotaViolation = details.find((item) => Array.isArray(item?.violations))?.violations?.[0] ?? null;
  const retryInfo = details.find((item) => typeof item?.retryDelay === 'string') ?? null;
  return {
    category: classifyHttpFailure(response.status, payload),
    model,
    dimensions,
    attempt: attempt + 1,
    maxAttempts,
    providerMessage: redactSecrets(payload?.error?.message ?? rawBody ?? '', extraSecrets),
    quotaMetric: quotaViolation?.quotaMetric ?? null,
    quotaId: quotaViolation?.quotaId ?? null,
    quotaValue: quotaViolation?.quotaValue ?? null,
    retryDelay: retryInfo?.retryDelay ?? null,
    retryAfterHeader: response.headers?.get('retry-after') ?? null,
  };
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
  delay = wait,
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
      const detail = extractNetworkDetail(error, {
        model,
        dimensions,
        attempt,
        extraSecrets: [apiKey],
      });
      const willRetry = attempt + 1 < maxAttempts;
      lastError = withProviderDiagnostics(
        new HttpError(503, 'Gemini embedding request failed before a response was received.'),
        'gemini',
        {
          code: detail.causeCode,
          detail,
          cause: error,
        },
      );
      logSafeFailure({
        event: 'gemini.embedding.request.failed',
        stage: willRetry ? 'retrying' : 'failed',
        error: lastError,
        extraSecrets: [apiKey],
      });
      if (willRetry) await delay(retryDelay(null, attempt));
      continue;
    }

    if (!response.ok) {
      let rawBody = '';
      let payload = null;
      try {
        rawBody = await response.text();
        payload = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        payload = null;
      }
      const detail = extractHttpDetail(response, payload, rawBody, {
        model,
        dimensions,
        attempt,
        extraSecrets: [apiKey],
      });
      const willRetry = (response.status === 429 || response.status >= 500) && attempt + 1 < maxAttempts;
      const error = withProviderDiagnostics(
        new HttpError(
          response.status === 429 || response.status >= 500 ? 503 : 502,
          `Gemini embedding request failed (HTTP ${response.status}).`,
        ),
        'gemini',
        {
          status: response.status,
          code: providerErrorCode(payload) ?? detail.category.toUpperCase(),
          detail,
        },
      );
      logSafeFailure({
        event: 'gemini.embedding.http.failed',
        stage: willRetry ? 'retrying' : 'failed',
        error,
        extraSecrets: [apiKey],
      });
      if (willRetry) {
        lastError = error;
        await delay(retryDelay(response, attempt, payload));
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
