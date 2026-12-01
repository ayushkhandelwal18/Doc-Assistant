import { HttpError } from '../utils/http-error.js';

export function notFoundHandler(_request, _response, next) {
  next(new HttpError(404, 'Route not found.'));
}
