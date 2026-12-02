function safeValue(value) {
  if (Number.isSafeInteger(value)) return value;
  if (typeof value === 'string' && /^[a-z0-9_.:/-]{1,160}$/i.test(value)) return value;
  return null;
}

export function logSafeFailure({
  event,
  requestId = null,
  resourceId = null,
  route = null,
  stage = null,
  error,
}) {
  console.error(JSON.stringify({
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
  }));
}
