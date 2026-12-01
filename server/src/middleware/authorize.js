import { HttpError } from '../utils/http-error.js';

export function requireRoles(...roles) {
  return (request, _response, next) => {
    if (!request.user) {
      return next(new HttpError(401, 'Authentication required.'));
    }

    if (!roles.includes(request.user.role)) {
      return next(new HttpError(403, 'You do not have permission to perform this action.'));
    }

    return next();
  };
}
