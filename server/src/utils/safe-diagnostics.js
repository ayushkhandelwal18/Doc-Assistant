function safeValue(value) {
  if (Number.isSafeInteger(value)) return value;
  if (typeof value === 'string' && /^[a-z0-9_.:/-]{1,160}$/i.test(value)) return value;
  return null;
}

export function redactSecrets(value, extraSecrets = []) {
  if (typeof value !== 'string') return null;
  let sanitized = value;
  for (const secret of extraSecrets) {
    if (typeof secret === 'string' && secret.trim().length >= 4) {
      sanitized = sanitized.replaceAll(secret, '[REDACTED_SECRET]');
    }
  }
  return sanitized
    .replace(/((?:postgres(?:ql)?|mongodb(?:\+srv)?|rediss?|https?):\/\/)([^/\s:@]+):([^/\s@]+)@/gi, '$1[REDACTED_USER]:[REDACTED_PASS]@')
    .replace(/([?&](?:api_?key|key|token|access_token|secret|password|auth)=)([^&\s"']+)/gi, '$1[REDACTED_SECRET]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED_TOKEN]')
    .replace(/\b(?:AIza[0-9A-Za-z_-]{16,}|AQ\.[0-9A-Za-z_-]{16,}|sk-[0-9A-Za-z_-]{16,})\b/g, '[REDACTED_KEY]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

function sanitizeScalar(value, extraSecrets = []) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || Number.isSafeInteger(value)) return value;
  if (typeof value === 'string') return redactSecrets(value, extraSecrets);
  return null;
}

export function sanitizeDiagnosticDetail(detail, extraSecrets = []) {
  if (!detail || typeof detail !== 'object') return null;
  const output = {};
  for (const [key, rawValue] of Object.entries(detail)) {
    if (!/^[a-z0-9_]{1,40}$/i.test(key) || rawValue === null || rawValue === undefined) continue;
    if (Array.isArray(rawValue)) {
      const items = rawValue
        .slice(0, 5)
        .map((item) => (typeof item === 'object' && item !== null
          ? sanitizeDiagnosticDetail(item, extraSecrets)
          : sanitizeScalar(item, extraSecrets)))
        .filter((item) => item !== null);
      if (items.length) output[key] = items;
    } else if (typeof rawValue === 'object') {
      const nested = sanitizeDiagnosticDetail(rawValue, extraSecrets);
      if (nested && Object.keys(nested).length) output[key] = nested;
    } else {
      const scalar = sanitizeScalar(rawValue, extraSecrets);
      if (scalar !== null && scalar !== '') output[key] = scalar;
    }
  }
  return Object.keys(output).length ? output : null;
}

function extractCauseDetail(error, extraSecrets = []) {
  const cause = error?.cause;
  if (!cause || typeof cause !== 'object') return null;
  return sanitizeDiagnosticDetail({
    causeName: cause.name,
    causeCode: cause.code,
    causeErrno: cause.errno,
    causeSyscall: cause.syscall,
    causeAddress: cause.address,
    causePort: cause.port,
    causeMessage: cause.message,
    causeErrors: Array.isArray(cause.errors)
      ? cause.errors.map((entry) => ({
        code: entry?.code,
        address: entry?.address,
        port: entry?.port,
        message: entry?.message,
      }))
      : null,
  }, extraSecrets);
}

export function buildSafeFailureRecord({
  event,
  requestId = null,
  resourceId = null,
  route = null,
  stage = null,
  error,
  extraSecrets = [],
}) {
  const providerDetail = sanitizeDiagnosticDetail(error?.providerDetail, extraSecrets)
    ?? extractCauseDetail(error, extraSecrets);
  return {
    event: safeValue(event) ?? 'application.failure',
    requestId: safeValue(requestId),
    resourceId: safeValue(resourceId),
    route: safeValue(route),
    stage: safeValue(stage),
    errorName: safeValue(error?.name) ?? 'Error',
    errorCode: safeValue(error?.providerCode ?? error?.code),
    databaseCode: safeValue(error?.meta?.code),
    httpStatus: Number.isInteger(error?.status) ? error.status : null,
    provider: safeValue(error?.provider),
    providerStatus: Number.isInteger(error?.providerStatus) ? error.providerStatus : null,
    providerCode: safeValue(error?.providerCode),
    providerDetail,
  };
}

export function logSafeFailure(options) {
  console.error(JSON.stringify(buildSafeFailureRecord(options)));
}
