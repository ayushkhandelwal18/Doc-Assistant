import { HttpError } from '../utils/http-error.js';
import { logSafeFailure } from '../utils/safe-diagnostics.js';

export function errorHandler(error, request, response, _next) {
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
    ? error.status
    : 500;

  if (status >= 500) {
    logSafeFailure({
      event: 'http.request.failed',
      requestId: request.id,
      route: request.route?.path ?? request.baseUrl,
      stage: 'request',
      error,
    });
  }

  response.status(status).json({
    error: error instanceof HttpError
      ? error.message
      : status === 400
        ? 'Invalid request.'
        : 'Internal server error.',
  });
}
