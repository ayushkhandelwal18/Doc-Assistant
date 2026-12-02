function safeCode(value) {
  if (Number.isSafeInteger(value)) return value;
  if (typeof value === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(value)) return value;
  return null;
}

export function providerErrorCode(payload) {
  const providerError = payload?.error;
  const detail = Array.isArray(providerError?.details)
    ? providerError.details.find((item) => typeof item?.reason === 'string')
    : null;
  return safeCode(providerError?.status ?? detail?.reason ?? providerError?.code);
}

export function withProviderDiagnostics(error, provider, {
  status = null,
  code = null,
  detail = null,
  cause = null,
} = {}) {
  const diagnosticError = error instanceof Error ? error : new Error('Provider request failed.');
  diagnosticError.provider = provider;
  diagnosticError.providerStatus = Number.isInteger(status) ? status : null;
  diagnosticError.providerCode = safeCode(code);
  if (detail && typeof detail === 'object') {
    diagnosticError.providerDetail = detail;
  }
  if (cause && !diagnosticError.cause) {
    diagnosticError.cause = cause;
  }
  return diagnosticError;
}

export function logChatFailure({ requestId, conversationId, stage, error }) {
  console.error(JSON.stringify({
    event: 'chat.stream.failed',
    requestId: safeCode(requestId),
    conversationId: safeCode(conversationId),
    stage: safeCode(stage),
    errorName: safeCode(error?.name) ?? 'Error',
    errorCode: safeCode(error?.providerCode ?? error?.code),
    databaseCode: safeCode(error?.meta?.code),
    httpStatus: Number.isInteger(error?.status) ? error.status : null,
    provider: safeCode(error?.provider),
    providerStatus: Number.isInteger(error?.providerStatus) ? error.providerStatus : null,
    providerCode: safeCode(error?.providerCode),
  }));
}

export function logChatDiagnostics(event, details = {}) {
  if (process.env.NODE_ENV === 'test' && process.env.CHAT_DIAGNOSTICS !== 'true') {
    return;
  }
  console.info(JSON.stringify({
    event: safeCode(event) ?? 'chat.diagnostics',
    timestamp: new Date().toISOString(),
    ...details,
  }));
}
