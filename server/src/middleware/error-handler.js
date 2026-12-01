import { HttpError } from '../utils/http-error.js';

export function errorHandler(error, _request, response, _next) {
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
    ? error.status
    : 500;

  if (status >= 500) {
    console.error(error);
  }

  response.status(status).json({
    error: error instanceof HttpError
      ? error.message
      : status === 400
        ? 'Invalid request.'
        : 'Internal server error.',
  });
}
